import './temporal';
import {
  type ApplyRequest,
  ApplyRequestSchema,
  type ApplyResponse,
  coded,
  ForbiddenOriginError,
  type HealthResponse,
  InvalidRequestError,
  MAX_REQUEST_BYTES,
  PayloadTooLargeError,
  RateLimitedError,
  ServiceUnavailableError,
  type SponsorRequest,
  SponsorRequestSchema,
  type SponsorResponse,
  TurnstileError,
} from '@goblet/api';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';
import { loadAppConfig, loadPublicConfig, type WorkerEnv } from './config';
import { hmacIpHash, normalizeClientIp } from './crypto';
import { purgeExpiredIpHashes, submitApplicationAtomic } from './db';
import { handleDecideRequest } from './decide';
import { renderSponsorOwnerEmail } from './emails';
import { clientIp, isCrossSite, readBodyWithCap } from './http';
import { getDevEmails } from './mail';
import { drainOutbox, sendWithGlobalLease } from './outbox';
import { verifyTurnstile } from './turnstile';

export type { WorkerEnv } from './config';

export const APPLY_DRAIN = { maxJobs: 2, allowWaitMs: 3_500 } as const;
export const SPONSOR_LEASE_WAIT_MS = 5_000;
export const CRON_DRAIN = { maxJobs: 20, allowWaitMs: 45_000 } as const;

export const API_MESSAGES = {
  forbiddenOrigin: 'Applications can only be submitted from the Goblet itself.',
  burst: 'Too many applications from this connection just now. Wait a minute, then try again.',
  email: 'This email address has reached its application limit for now. Try again later.',
  ip: 'Too many applications from this connection recently. Try again later.',
  capacity: 'Today’s application limit has been reached. Try again tomorrow.',
  misconfigured: 'Applications are temporarily unavailable. Try again later.',
  unavailable: 'Something went wrong while recording your application. Try again in a moment.',
  tooLarge: 'This application is too large to submit.',
  invalidJson: 'The application could not be read.',
  invalid: 'Some fields in this application are not valid.',
  notFound: 'No endpoint matches this method and path.',
  methodNotAllowed: 'This endpoint does not accept that method.',
  submissionConflict:
    'This application draft has changed since it was sent. Fold and throw again to submit the updated version.',
  sponsorBurst:
    'Too many sponsor enquiries from this connection just now. Wait a minute, then try again.',
  sponsorInvalid: 'Some fields in this enquiry are not valid.',
  sponsorUnavailable: 'Something went wrong while sending your enquiry. Try again in a moment.',
} as const;

const API_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
} as const;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers: { ...API_HEADERS, ...headers } });

type ApiError =
  | InvalidRequestError
  | TurnstileError
  | ForbiddenOriginError
  | PayloadTooLargeError
  | RateLimitedError
  | ServiceUnavailableError;

/** Encodes a typed API error into its `{ code, message, ... }` wire shape. */
const encodeApiError = (error: ApiError): unknown => {
  switch (error._tag) {
    case 'InvalidRequestError':
      return Schema.encodeSync(coded(InvalidRequestError))(error);
    case 'TurnstileError':
      return Schema.encodeSync(coded(TurnstileError))(error);
    case 'ForbiddenOriginError':
      return Schema.encodeSync(coded(ForbiddenOriginError))(error);
    case 'PayloadTooLargeError':
      return Schema.encodeSync(coded(PayloadTooLargeError))(error);
    case 'RateLimitedError':
      return Schema.encodeSync(coded(RateLimitedError))(error);
    case 'ServiceUnavailableError':
      return Schema.encodeSync(coded(ServiceUnavailableError))(error);
  }
};

const STATUS_BY_TAG: Readonly<Record<ApiError['_tag'], number>> = {
  InvalidRequestError: 400,
  TurnstileError: 400,
  ForbiddenOriginError: 403,
  PayloadTooLargeError: 413,
  RateLimitedError: 429,
  ServiceUnavailableError: 503,
};

const errorResponse = (error: ApiError, headers: Record<string, string> = {}): Response =>
  json(STATUS_BY_TAG[error._tag], encodeApiError(error), headers);

const APPLY_FIELDS: ReadonlySet<string> = new Set([
  'email',
  'company',
  'senderRole',
  'role',
  'salaryGbp',
  'arrangement',
  'jobSpecUrl',
  'pitch',
  'isRealJob',
  'turnstileToken',
  'submissionId',
]);

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

const decodeApplyRequest = (input: unknown): Effect.Effect<ApplyRequest, InvalidRequestError> =>
  Schema.decodeUnknownEffect(ApplyRequestSchema)(input, { errors: 'first' }).pipe(
    Effect.mapError(error => {
      const first = formatIssues(error.issue).issues[0];
      const key = first?.path?.[0];
      const field = typeof key === 'string' && APPLY_FIELDS.has(key) ? key : undefined;
      return new InvalidRequestError({
        message: API_MESSAGES.invalid,
        ...(field === undefined ? {} : { field: field as InvalidRequestError['field'] }),
      });
    }),
  );

const SPONSOR_FIELDS: ReadonlySet<string> = new Set([
  'email',
  'brandName',
  'websiteUrl',
  'iconUrl',
  'note',
  'turnstileToken',
  'submissionId',
]);

const decodeSponsorRequest = (input: unknown): Effect.Effect<SponsorRequest, InvalidRequestError> =>
  Schema.decodeUnknownEffect(SponsorRequestSchema)(input, { errors: 'first' }).pipe(
    Effect.mapError(error => {
      const first = formatIssues(error.issue).issues[0];
      const key = first?.path?.[0];
      const field = typeof key === 'string' && SPONSOR_FIELDS.has(key) ? key : undefined;
      return new InvalidRequestError({
        message: API_MESSAGES.sponsorInvalid,
        ...(field === undefined ? {} : { field: field as InvalidRequestError['field'] }),
      });
    }),
  );

const invalidJson: unique symbol = Symbol('invalidJson');

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return invalidJson;
  }
};

const checkRateLimit = (binding: RateLimit | undefined, key: string): Effect.Effect<boolean> =>
  binding === undefined
    ? Effect.succeed(true)
    : Effect.tryPromise(() => binding.limit({ key })).pipe(
        Effect.map(result => result.success),
        // Fail open on binding hiccups (`POST /api/apply` also enforces D1 quotas downstream;
        // `POST /api/sponsor` still requires a single-use Turnstile token).
        Effect.orElseSucceed(() => true),
      );

const handleApply = (
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
  run: Runner,
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const publicConfig = loadPublicConfig(env);
    const origin = request.headers.get('origin');
    if (isCrossSite(request) || origin === null || !publicConfig.allowedOrigins.has(origin)) {
      return errorResponse(new ForbiddenOriginError({ message: API_MESSAGES.forbiddenOrigin }));
    }

    const rawIp = clientIp(request);
    const rateKey = normalizeClientIp(rawIp);
    const burstOk = yield* checkRateLimit(env.APPLY_BURST_LIMIT, rateKey);
    const minuteOk = burstOk ? yield* checkRateLimit(env.APPLY_MINUTE_LIMIT, rateKey) : false;
    if (!burstOk || !minuteOk) {
      return errorResponse(new RateLimitedError({ message: API_MESSAGES.burst, scope: 'burst' }), {
        'Retry-After': '60',
      });
    }

    const configResult = yield* Effect.result(loadAppConfig(env));
    if (configResult._tag === 'Failure') {
      yield* Effect.logError('apply misconfigured').pipe(
        Effect.annotateLogs({ problems: configResult.failure.problems.join(',') }),
      );
      return errorResponse(
        new ServiceUnavailableError({
          message: API_MESSAGES.misconfigured,
          reason: 'misconfigured',
        }),
      );
    }
    const config = configResult.success;

    const body = yield* readBodyWithCap(request, MAX_REQUEST_BYTES);
    if (body._tag === 'TooLarge') {
      return errorResponse(new PayloadTooLargeError({ message: API_MESSAGES.tooLarge }));
    }
    if (body._tag === 'Unreadable') {
      return errorResponse(new InvalidRequestError({ message: API_MESSAGES.invalidJson }));
    }

    const payload = parseJson(body.text);
    if (payload === invalidJson) {
      return errorResponse(new InvalidRequestError({ message: API_MESSAGES.invalidJson }));
    }

    const decoded = yield* Effect.result(decodeApplyRequest(payload));
    if (decoded._tag === 'Failure') {
      return errorResponse(decoded.failure);
    }
    const parsed = decoded.success;

    const turnstile = yield* Effect.result(
      verifyTurnstile({
        secret: config.turnstileSecretKey,
        token: parsed.turnstileToken,
        remoteIp: rawIp === '' ? null : rawIp,
        idempotencyKey: parsed.submissionId,
        expectedHost: config.turnstileExpectedHost,
      }),
    );
    if (turnstile._tag === 'Failure') {
      return errorResponse(turnstile.failure);
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const hmacSecret = Redacted.value(config.hmacSecret);
    const ipHash = yield* Effect.promise(() => hmacIpHash(hmacSecret, rawIp));
    const submitted = yield* Effect.result(
      submitApplicationAtomic(env.GOBLET_DB, {
        request: parsed,
        nowMs,
        minSalaryGbp: Redacted.value(config.minSalaryGbp),
        hmacSecret,
        ipHash,
        maxDailyApplications: config.maxDailyApplications,
      }),
    );
    if (submitted._tag === 'Failure') {
      yield* Effect.logError('apply insert failed').pipe(
        Effect.annotateLogs({ operation: submitted.failure.operation }),
      );
      return errorResponse(
        new ServiceUnavailableError({ message: API_MESSAGES.unavailable, reason: 'unavailable' }),
      );
    }

    const result = submitted.success;
    if (result._tag === 'Limited') {
      if (result.scope === 'capacity') {
        return errorResponse(
          new ServiceUnavailableError({ message: API_MESSAGES.capacity, reason: 'capacity' }),
        );
      }
      return errorResponse(
        new RateLimitedError({
          message: result.scope === 'email' ? API_MESSAGES.email : API_MESSAGES.ip,
          scope: result.scope,
        }),
      );
    }

    if (result._tag === 'Inserted') {
      ctx.waitUntil(
        run(
          drainOutbox(env.GOBLET_DB, config, {
            ...APPLY_DRAIN,
            onlyApplicationId: result.application.id,
          }).pipe(
            Effect.catch(error =>
              Effect.logWarning('apply drain failed').pipe(
                Effect.annotateLogs({ operation: error.operation }),
              ),
            ),
          ),
        ),
      );
    }

    if (result._tag === 'SubmissionIdConflict') {
      return errorResponse(
        new InvalidRequestError({
          message: API_MESSAGES.submissionConflict,
          field: 'submissionId',
        }),
      );
    }

    const email = result._tag === 'Duplicate' ? result.applicantEmail : parsed.email.trim();
    const response: ApplyResponse = { received: true, email };
    return json(200, response);
  });

const handleSponsor = (request: Request, env: WorkerEnv): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const publicConfig = loadPublicConfig(env);
    const origin = request.headers.get('origin');
    if (isCrossSite(request) || origin === null || !publicConfig.allowedOrigins.has(origin)) {
      return errorResponse(new ForbiddenOriginError({ message: API_MESSAGES.forbiddenOrigin }));
    }

    const rawIp = clientIp(request);
    const rateKey = `sponsor:${normalizeClientIp(rawIp)}`;
    const burstOk = yield* checkRateLimit(env.APPLY_BURST_LIMIT, rateKey);
    const minuteOk = burstOk ? yield* checkRateLimit(env.APPLY_MINUTE_LIMIT, rateKey) : false;
    if (!burstOk || !minuteOk) {
      return errorResponse(
        new RateLimitedError({ message: API_MESSAGES.sponsorBurst, scope: 'burst' }),
        { 'Retry-After': '60' },
      );
    }

    const configResult = yield* Effect.result(loadAppConfig(env));
    if (configResult._tag === 'Failure') {
      yield* Effect.logError('sponsor enquiry misconfigured').pipe(
        Effect.annotateLogs({ problems: configResult.failure.problems.join(',') }),
      );
      return errorResponse(
        new ServiceUnavailableError({
          message: API_MESSAGES.misconfigured,
          reason: 'misconfigured',
        }),
      );
    }
    const config = configResult.success;

    const body = yield* readBodyWithCap(request, MAX_REQUEST_BYTES);
    if (body._tag === 'TooLarge') {
      return errorResponse(new PayloadTooLargeError({ message: API_MESSAGES.tooLarge }));
    }
    if (body._tag === 'Unreadable') {
      return errorResponse(new InvalidRequestError({ message: API_MESSAGES.invalidJson }));
    }

    const payload = parseJson(body.text);
    if (payload === invalidJson) {
      return errorResponse(new InvalidRequestError({ message: API_MESSAGES.invalidJson }));
    }

    const decoded = yield* Effect.result(decodeSponsorRequest(payload));
    if (decoded._tag === 'Failure') {
      return errorResponse(decoded.failure);
    }
    const parsed = decoded.success;

    // Omit `idempotencyKey` so Cloudflare Turnstile treats the token as strictly single-use
    // (`POST /api/sponsor` does not store a submission table for server-side replay dedup).
    const turnstile = yield* Effect.result(
      verifyTurnstile({
        secret: config.turnstileSecretKey,
        token: parsed.turnstileToken,
        remoteIp: rawIp === '' ? null : rawIp,
        expectedHost: config.turnstileExpectedHost,
      }),
    );
    if (turnstile._tag === 'Failure') {
      return errorResponse(turnstile.failure);
    }

    const sentAtMs = yield* Clock.currentTimeMillis;
    const shortId = parsed.submissionId.replaceAll('-', '').slice(0, 6).toLowerCase();
    const email = renderSponsorOwnerEmail({
      shortId,
      email: parsed.email,
      brandName: parsed.brandName,
      websiteUrl: parsed.websiteUrl,
      iconUrl: parsed.iconUrl ?? '',
      note: parsed.note ?? '',
      sentAtMs,
      ownerEmail: config.ownerEmail,
    });
    const sendOutcome = yield* Effect.result(
      sendWithGlobalLease(env.GOBLET_DB, config, email, SPONSOR_LEASE_WAIT_MS),
    );
    if (sendOutcome._tag === 'Failure' || sendOutcome.success._tag !== 'Sent') {
      const outcomeTag =
        sendOutcome._tag === 'Failure' ? sendOutcome.failure.operation : sendOutcome.success._tag;
      yield* Effect.logWarning('sponsor enquiry email failed').pipe(
        Effect.annotateLogs({ outcome: outcomeTag, shortId }),
      );
      return errorResponse(
        new ServiceUnavailableError({
          message: API_MESSAGES.sponsorUnavailable,
          reason: 'unavailable',
        }),
      );
    }

    const response: SponsorResponse = { received: true, email: parsed.email };
    return json(200, response);
  });

const handleApi = (
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
  url: URL,
  run: Runner,
): Effect.Effect<Response> => {
  const method = request.method.toUpperCase();
  if (url.pathname === '/api/apply') {
    if (method !== 'POST') {
      return Effect.succeed(
        json(
          405,
          { code: 'MethodNotAllowed', message: API_MESSAGES.methodNotAllowed },
          { Allow: 'POST' },
        ),
      );
    }
    return handleApply(request, env, ctx, run);
  }
  if (url.pathname === '/api/sponsor') {
    if (method !== 'POST') {
      return Effect.succeed(
        json(
          405,
          { code: 'MethodNotAllowed', message: API_MESSAGES.methodNotAllowed },
          { Allow: 'POST' },
        ),
      );
    }
    return handleSponsor(request, env);
  }
  if (url.pathname === '/api/health' && (method === 'GET' || method === 'HEAD')) {
    const health: HealthResponse = { ok: true };
    return Effect.succeed(json(200, health));
  }
  if (
    url.pathname === '/api/__dev/emails' &&
    method === 'GET' &&
    isDevEmailPreviewAllowed(env, url)
  ) {
    return Effect.succeed(json(200, { emails: getDevEmails() }));
  }
  return Effect.succeed(json(404, { code: 'NotFound', message: API_MESSAGES.notFound }));
};

const SPONSOR_EMBED_ANCESTOR = 'https://diary.ycmjason.com';

const buildSponsorEmbedCsp = (allowLoopback: boolean): string => {
  const ancestors = allowLoopback
    ? `${SPONSOR_EMBED_ANCESTOR} http://localhost:* http://127.0.0.1:* http://[::1]:*`
    : SPONSOR_EMBED_ANCESTOR;
  return [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://challenges.cloudflare.com https://*.posthog.com https://*.i.posthog.com",
    'frame-src https://challenges.cloudflare.com',
    `frame-ancestors ${ancestors}`,
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
};

const handleSponsorEmbed = async (
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response> => {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return json(
      405,
      { code: 'MethodNotAllowed', message: API_MESSAGES.methodNotAllowed },
      { Allow: 'GET, HEAD' },
    );
  }
  if (env.ASSETS === undefined) {
    return json(404, { code: 'NotFound', message: API_MESSAGES.notFound });
  }
  // Fetch `/` rather than `/index.html`: Cloudflare's default `auto-trailing-slash` HTML handling
  // redirects `/index.html` with `307 Location: /`, which would drop the embed CSP headers. Strip
  // conditional headers so `ASSETS` always returns the full document body for rewriting.
  const assetHeaders = new Headers(request.headers);
  assetHeaders.delete('if-none-match');
  assetHeaders.delete('if-modified-since');
  const indexRequest = new Request(new URL('/', url), {
    method,
    headers: assetHeaders,
  });
  const assetResponse = await env.ASSETS.fetch(indexRequest);
  if (assetResponse.status !== 200) {
    return json(503, {
      code: 'ServiceUnavailableError',
      message: API_MESSAGES.sponsorUnavailable,
    });
  }
  const headers = new Headers(assetResponse.headers);
  headers.set('content-security-policy', buildSponsorEmbedCsp(isDevEmailPreviewAllowed(env, url)));
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-robots-tag', 'noindex');
  headers.set('cache-control', 'no-store');
  headers.delete('location');
  headers.delete('x-frame-options');
  headers.delete('cross-origin-opener-policy');
  headers.delete('content-length');
  headers.delete('etag');

  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  // Mark the document transparent before first paint so Diary's overlay never flashes dark void,
  // and strip hall-only low-priority preloads (3D engine, paper physics) unneeded by the modal.
  const html = (await assetResponse.text())
    .replace('<html lang="en-GB">', '<html lang="en-GB" data-sponsor-embed="">')
    .replace(/<meta name="color-scheme" content="dark">\s*/i, '')
    .replace(/<link\b[^>]*rel="modulepreload"[^>]*fetchpriority="low"[^>]*>\s*/gi, '');
  headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(html, { status: 200, headers });
};

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Dev mail previews need console transport, the explicit dev binding, AND a loopback host. */
export const isDevEmailPreviewAllowed = (env: WorkerEnv, url: URL): boolean =>
  env.EMAIL_TRANSPORT === 'console' &&
  env.DEV_EMAIL_PREVIEW_ENABLED === 'true' &&
  LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase());

type Runner = <A>(effect: Effect.Effect<A>) => Promise<A>;

export interface WorkerPlatform {
  /** Replaces `globalThis.fetch` for Turnstile and ForwardEmail (tests). */
  readonly fetch?: typeof globalThis.fetch;
  /** Replaces the live clock (tests). */
  readonly clock?: Clock.Clock;
}

const makeRunner = (platform: WorkerPlatform): Runner => {
  const { fetch: fetchOverride, clock } = platform;
  return effect => {
    let program = effect;
    if (fetchOverride !== undefined) {
      program = Effect.provideService(program, FetchHttpClient.Fetch, fetchOverride);
    }
    if (clock !== undefined) {
      program = Effect.provideService(program, Clock.Clock, clock);
    }
    return Effect.runPromise(program);
  };
};

export const createWorker = (platform: WorkerPlatform = {}) => {
  const run = makeRunner(platform);
  return {
    async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        return run(handleApi(request, env, ctx, url, run));
      }
      if (url.pathname === '/decide' || url.pathname.startsWith('/decide/')) {
        const configResult = await run(Effect.result(loadAppConfig(env)));
        return run(
          handleDecideRequest(request, {
            db: env.GOBLET_DB,
            config: configResult._tag === 'Success' ? configResult.success : null,
          }),
        );
      }
      if (url.pathname === '/sponsor-embed') {
        return handleSponsorEmbed(request, env, url);
      }
      if (env.ASSETS !== undefined) {
        return env.ASSETS.fetch(request);
      }
      return new Response('Not found', { status: 404 });
    },

    async scheduled(_controller: ScheduledController, env: WorkerEnv): Promise<void> {
      const program = Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        yield* purgeExpiredIpHashes(env.GOBLET_DB, nowMs).pipe(
          Effect.catch(error =>
            Effect.logWarning('ip hash purge failed').pipe(
              Effect.annotateLogs({ operation: error.operation }),
              Effect.as(0),
            ),
          ),
        );
        const configResult = yield* Effect.result(loadAppConfig(env));
        if (configResult._tag === 'Failure') {
          yield* Effect.logError('cron skipped: runtime configuration missing').pipe(
            Effect.annotateLogs({ problems: configResult.failure.problems.join(',') }),
          );
          return;
        }
        yield* drainOutbox(env.GOBLET_DB, configResult.success, CRON_DRAIN).pipe(
          Effect.catch(error =>
            Effect.logWarning('cron drain failed').pipe(
              Effect.annotateLogs({ operation: error.operation }),
            ),
          ),
        );
      });
      await run(program);
    },
  } satisfies ExportedHandler<WorkerEnv>;
};

const worker = createWorker();

export default worker;
