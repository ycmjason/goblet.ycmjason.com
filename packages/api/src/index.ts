/**
 * Shared Effect v4 HTTP API contract for The Goblet of Fire (`goblet.ycmjason.com`).
 *
 * Declares request/response schemas, typed API errors (`code` on the wire), and pure
 * sanitization/formatting helpers shared by `@goblet/worker-web` and `@goblet/web`.
 *
 * IMPORTANT: Never declare the server compensation threshold here — this package is bundled
 * into the public browser SPA.
 */
import * as HttpApi from 'effect/http-api/HttpApi';
import * as HttpApiEndpoint from 'effect/http-api/HttpApiEndpoint';
import * as HttpApiGroup from 'effect/http-api/HttpApiGroup';
import * as HttpApiMiddleware from 'effect/http-api/HttpApiMiddleware';
import * as OpenApi from 'effect/http-api/OpenApi';
import * as Schema from 'effect/Schema';

/** Strict UTF-8 request body cap enforced before JSON parsing on `POST /api/apply`. */
export const MAX_REQUEST_BYTES = 16_384;

export const MAX_EMAIL_CHARS = 254;
export const MAX_COMPANY_CHARS = 120;
export const MAX_SENDER_ROLE_CHARS = 80;
export const MAX_ROLE_CHARS = 120;
export const MAX_JOB_SPEC_URL_CHARS = 512;
export const MAX_PITCH_CHARS = 400;
export const MAX_SALARY_GBP = 100_000_000;
export const MAX_TURNSTILE_TOKEN_CHARS = 4_096;
export const MAX_CUSTOM_REJECTION_CHARS = 1_000;

export const SPONSOR_PRICE_GBP_MONTHLY = 200;
export const MAX_SPONSOR_BRAND_CHARS = 80;
export const MAX_SPONSOR_URL_CHARS = 512;
export const MAX_SPONSOR_NOTE_CHARS = 400;

/** Max length for a role string echoed inside automatic applicant emails. */
export const MAX_APPLICANT_SAFE_ROLE_CHARS = 60;

/** Max total decimal digits allowed in a role string echoed to applicants (blocks phone numbers). */
export const MAX_APPLICANT_SAFE_ROLE_DIGITS = 4;

/** Conservative RFC-style email format check without ReDoS backtracking. */
const EMAIL_PATTERN = /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]{2,}$/;

/** Strict allowlist for applicant-email role echo: zero dots, `@`, `:`, or non-ASCII confusables. */
const SAFE_APPLICANT_ROLE_PATTERN = /^[A-Za-z0-9 &(),+'/-]{2,60}$/;

const isControlCode = (code: number): boolean =>
  (code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f);

const containsControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    if (isControlCode(value.charCodeAt(i))) {
      return true;
    }
  }
  return false;
};

const containsUnsafeMultilineControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      continue;
    }
    if (isControlCode(code)) {
      return true;
    }
  }
  return false;
};

/** Lightweight client/server email validity check shared with `ApplyRequestSchema`. */
export const isValidEmail = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_EMAIL_CHARS) {
    return false;
  }
  if (containsControlChars(trimmed)) {
    return false;
  }
  const parts = trimmed.split('@');
  if (parts.length !== 2) {
    return false;
  }
  const [local = '', domain = ''] = parts;
  if (local.length === 0 || local.length > 64 || domain.length === 0 || domain.length > 253) {
    return false;
  }
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return false;
  }
  return EMAIL_PATTERN.test(trimmed);
};

const EXPLICIT_HTTP_PREFIX = /^https?:\/\//i;

/**
 * Validates and canonicalises an optional external job-spec link (`http://` or `https://` only,
 * no embedded credentials, no whitespace or control characters, and a dotted hostname).
 * Returns the canonical ASCII/punycode `URL.href`, or `null` if invalid.
 */
export const normalizeJobSpecUrl = (raw: string): string | null => {
  if (containsControlChars(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_JOB_SPEC_URL_CHARS) {
    return null;
  }
  if (!EXPLICIT_HTTP_PREFIX.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  const host = parsed.hostname;
  if (
    host.length === 0 ||
    !host.includes('.') ||
    host.startsWith('.') ||
    host.endsWith('.') ||
    host.includes('..')
  ) {
    return null;
  }
  return parsed.href;
};

/** Returns whether `raw` is a valid optional external job-spec link. */
export const isValidJobSpecUrl = (raw: string): boolean => normalizeJobSpecUrl(raw) !== null;

/** Canonicalises an external `http(s)` URL without embedded credentials, or returns `null`. */
export const normalizeExternalUrl = normalizeJobSpecUrl;

/** Returns whether `raw` is a valid external `http(s)` URL without embedded credentials. */
export const isValidExternalUrl = isValidJobSpecUrl;

const replaceControlChars = (value: string, replacement: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += isControlCode(code) ? replacement : (value[i] ?? '');
  }
  return out;
};

export const ErrorMessageSchema = Schema.String.annotate({
  description:
    'Human-readable explanation of what went wrong. Match on `code`, not on this message text.',
});

const wireSchemas = new WeakMap<object, unknown>();

const toWire = <
  S extends Schema.Top & {
    readonly fields: { readonly _tag: Schema.Top; readonly message: Schema.Top };
    readonly identifier: string;
  },
>(
  error: S,
) =>
  error.pipe(
    Schema.encodeKeys({ _tag: 'code' }),
    Schema.annotateEncoded({ identifier: error.identifier }),
  );

/**
 * Memoized wire encoding for `Schema.TaggedError` API errors: renames `_tag` to `code` so the
 * server returns `{ code, message, ... }` and `HttpApiClient` decodes it back into the tagged class.
 */
export const coded = <S extends Parameters<typeof toWire>[0]>(
  error: S,
): ReturnType<typeof toWire<S>> => {
  const known = wireSchemas.get(error);
  if (known !== undefined) {
    return known as ReturnType<typeof toWire<S>>;
  }
  const wire = toWire(error);
  wireSchemas.set(error, wire);
  return wire;
};

export const ApplyFieldSchema = Schema.Literals([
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
export type ApplyField = typeof ApplyFieldSchema.Type;

export const SponsorFieldSchema = Schema.Literals([
  'email',
  'brandName',
  'websiteUrl',
  'iconUrl',
  'note',
  'turnstileToken',
  'submissionId',
]);
export type SponsorField = typeof SponsorFieldSchema.Type;

export const RequestFieldSchema = Schema.Literals([
  'email',
  'company',
  'senderRole',
  'role',
  'salaryGbp',
  'arrangement',
  'jobSpecUrl',
  'pitch',
  'isRealJob',
  'brandName',
  'websiteUrl',
  'iconUrl',
  'note',
  'turnstileToken',
  'submissionId',
]);
export type RequestField = typeof RequestFieldSchema.Type;

export const RateLimitScopeSchema = Schema.Literals(['burst', 'email', 'ip']);
export type RateLimitScope = typeof RateLimitScopeSchema.Type;

export const UnavailableReasonSchema = Schema.Literals([
  'capacity',
  'misconfigured',
  'unavailable',
]);
export type UnavailableReason = typeof UnavailableReasonSchema.Type;

/** Request body or headers failed schema validation. */
export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>()(
  'InvalidRequestError',
  {
    message: ErrorMessageSchema,
    field: Schema.optionalKey(RequestFieldSchema),
  },
  { httpApiStatus: 400 },
) {}

/** Cloudflare Turnstile verification failed, expired, or had already been consumed. */
export class TurnstileError extends Schema.TaggedError<TurnstileError>()(
  'TurnstileError',
  {
    message: ErrorMessageSchema,
    retryable: Schema.Boolean,
  },
  { httpApiStatus: 400 },
) {}

/** Request originated from an untrusted or missing `Origin` / cross-site fetch metadata. */
export class ForbiddenOriginError extends Schema.TaggedError<ForbiddenOriginError>()(
  'ForbiddenOriginError',
  { message: ErrorMessageSchema },
  { httpApiStatus: 403 },
) {}

/** Request body exceeded `MAX_REQUEST_BYTES`. */
export class PayloadTooLargeError extends Schema.TaggedError<PayloadTooLargeError>()(
  'PayloadTooLargeError',
  { message: ErrorMessageSchema },
  { httpApiStatus: 413 },
) {}

/** Caller exceeded per-IP, burst, or per-recipient-email submission limits. */
export class RateLimitedError extends Schema.TaggedError<RateLimitedError>()(
  'RateLimitedError',
  {
    message: ErrorMessageSchema,
    scope: RateLimitScopeSchema,
  },
  { httpApiStatus: 429 },
) {}

/** Global daily outbound capacity exhausted or required runtime configuration absent. */
export class ServiceUnavailableError extends Schema.TaggedError<ServiceUnavailableError>()(
  'ServiceUnavailableError',
  {
    message: ErrorMessageSchema,
    reason: UnavailableReasonSchema,
  },
  { httpApiStatus: 503 },
) {}

export const ArrangementSchema = Schema.Literals(['remote', 'hybrid', 'onsite']).annotate({
  description: 'Working arrangement offered for the role.',
});
export type Arrangement = typeof ArrangementSchema.Type;

export const ARRANGEMENT_LABELS: Readonly<Record<Arrangement, string>> = {
  remote: 'Fully remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

const hasNoControlChars = (label: string) =>
  Schema.makeFilter<string>(value => !containsControlChars(value), {
    identifier: `NoControlChars_${label}`,
    description: `${label} must not contain control characters.`,
    message: `${label} contains invalid characters.`,
  });

const hasValidEmailFormat = Schema.makeFilter<string>(isValidEmail, {
  identifier: 'ValidEmailFormat',
  description: 'Must be a valid email address.',
  message: 'Enter a valid email address.',
});

const hasValidOptionalJobSpecUrl = Schema.makeFilter<string>(
  value => value === '' || isValidJobSpecUrl(value),
  {
    identifier: 'ValidOptionalJobSpecUrl',
    description: 'Must be empty or a valid http(s) URL without credentials.',
    message: 'Enter a link starting with https:// or http://.',
  },
);

const hasValidRequiredExternalUrl = Schema.makeFilter<string>(isValidExternalUrl, {
  identifier: 'ValidRequiredExternalUrl',
  description: 'Must be a valid http(s) URL without credentials.',
  message: 'Enter a link starting with https:// or http://.',
});

const hasNoUnsafePitchControlChars = Schema.makeFilter<string>(
  value => !containsUnsafeMultilineControlChars(value),
  {
    identifier: 'NoUnsafePitchControlChars',
    description: 'Pitch must not contain binary or non-whitespace control characters.',
    message: 'Pitch contains invalid control characters.',
  },
);

const singleLineField = (label: string, maxLength: number) =>
  Schema.Trim.pipe(
    Schema.annotateEncoded({ description: `${label} (trimmed, 1-${maxLength} characters).` }),
    Schema.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(maxLength),
      hasNoControlChars(label.replaceAll(/\s+/g, '')),
    ),
  );

export const SubmissionIdSchema = Schema.String.pipe(
  Schema.check(Schema.isUUID()),
  Schema.annotate({
    description: 'Client-generated idempotency UUID for this application draft.',
  }),
);

export const ApplyRequestSchema = Schema.Struct({
  submissionId: SubmissionIdSchema,
  email: Schema.Trim.pipe(
    Schema.annotateEncoded({ description: 'Applicant email address (always required).' }),
    Schema.check(hasValidEmailFormat),
  ),
  company: singleLineField('Company', MAX_COMPANY_CHARS),
  senderRole: singleLineField('Your role', MAX_SENDER_ROLE_CHARS),
  role: singleLineField('Role', MAX_ROLE_CHARS),
  salaryGbp: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(MAX_SALARY_GBP)),
    Schema.annotate({
      description: `Exact annual compensation in whole GBP pounds (1-${MAX_SALARY_GBP}).`,
    }),
  ),
  arrangement: ArrangementSchema,
  jobSpecUrl: Schema.optionalKey(
    Schema.Trim.pipe(
      Schema.annotateEncoded({
        description: `Optional link to the job specification (http/https, up to ${MAX_JOB_SPEC_URL_CHARS} characters).`,
      }),
      Schema.check(Schema.isMaxLength(MAX_JOB_SPEC_URL_CHARS), hasValidOptionalJobSpecUrl),
    ),
  ),
  pitch: Schema.Trim.pipe(
    Schema.annotateEncoded({
      description: `Why should Jason pick this job? (1-${MAX_PITCH_CHARS} characters).`,
    }),
    Schema.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_PITCH_CHARS),
      hasNoUnsafePitchControlChars,
    ),
  ),
  isRealJob: Schema.Boolean.annotate({
    description: 'Whether the applicant confirms this is a real job.',
  }),
  turnstileToken: Schema.Trim.pipe(
    Schema.annotateEncoded({ description: 'Single-use Cloudflare Turnstile verification token.' }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TURNSTILE_TOKEN_CHARS)),
  ),
}).annotate({ description: 'Payload accepted by `POST /api/apply`.' });
export type ApplyRequest = typeof ApplyRequestSchema.Type;

/**
 * Spoiler-free receipt returned for EVERY accepted application (qualifying, auto-rejected, or
 * fictional). Never includes outcome, qualification cues, or opaque status hints.
 */
export const ApplyResponseSchema = Schema.Struct({
  received: Schema.Literal(true),
  email: Schema.String.annotate({
    description:
      'Normalized copy of the submitted recipient address where the outcome will arrive.',
  }),
}).annotate({ description: 'Uniform confirmation returned by `POST /api/apply`.' });
export type ApplyResponse = typeof ApplyResponseSchema.Type;

export const SponsorRequestSchema = Schema.Struct({
  submissionId: SubmissionIdSchema,
  email: Schema.Trim.pipe(
    Schema.annotateEncoded({ description: 'Sponsor contact email address.' }),
    Schema.check(hasValidEmailFormat),
  ),
  brandName: singleLineField('Product or company', MAX_SPONSOR_BRAND_CHARS),
  websiteUrl: Schema.Trim.pipe(
    Schema.annotateEncoded({
      description: `Destination link for the sponsor slot (http/https, up to ${MAX_SPONSOR_URL_CHARS} characters).`,
    }),
    Schema.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_SPONSOR_URL_CHARS),
      hasValidRequiredExternalUrl,
    ),
  ),
  iconUrl: Schema.optionalKey(
    Schema.Trim.pipe(
      Schema.annotateEncoded({
        description: `Optional link to the square brand icon (http/https, up to ${MAX_SPONSOR_URL_CHARS} characters).`,
      }),
      Schema.check(Schema.isMaxLength(MAX_SPONSOR_URL_CHARS), hasValidOptionalJobSpecUrl),
    ),
  ),
  note: Schema.optionalKey(
    Schema.Trim.pipe(
      Schema.annotateEncoded({
        description: `Optional note (up to ${MAX_SPONSOR_NOTE_CHARS} characters).`,
      }),
      Schema.check(Schema.isMaxLength(MAX_SPONSOR_NOTE_CHARS), hasNoUnsafePitchControlChars),
    ),
  ),
  turnstileToken: Schema.Trim.pipe(
    Schema.annotateEncoded({ description: 'Single-use Cloudflare Turnstile verification token.' }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TURNSTILE_TOKEN_CHARS)),
  ),
}).annotate({ description: 'Payload accepted by `POST /api/sponsor`.' });
export type SponsorRequest = typeof SponsorRequestSchema.Type;

export const SponsorResponseSchema = Schema.Struct({
  received: Schema.Literal(true),
  email: Schema.String.annotate({
    description: 'Normalized copy of the submitted contact email address.',
  }),
}).annotate({ description: 'Confirmation returned by `POST /api/sponsor`.' });
export type SponsorResponse = typeof SponsorResponseSchema.Type;

export const HealthResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});
export type HealthResponse = typeof HealthResponseSchema.Type;

export class RequestValidation extends HttpApiMiddleware.Service<RequestValidation>()(
  '@goblet/api/RequestValidation',
  { error: [coded(InvalidRequestError), coded(PayloadTooLargeError)] },
) {}

export class ApplyAbuseGuard extends HttpApiMiddleware.Service<ApplyAbuseGuard>()(
  '@goblet/api/ApplyAbuseGuard',
  { error: [coded(ForbiddenOriginError), coded(RateLimitedError)] },
) {}

export const ApplicationsGroup = HttpApiGroup.make('applications')
  .annotate(OpenApi.Title, 'Applications')
  .add(
    HttpApiEndpoint.post('submit', '/api/apply', {
      payload: ApplyRequestSchema,
      success: ApplyResponseSchema,
      error: [coded(TurnstileError), coded(ServiceUnavailableError)],
    }),
  )
  .middleware(ApplyAbuseGuard);

export const SponsorsGroup = HttpApiGroup.make('sponsors')
  .annotate(OpenApi.Title, 'Sponsors')
  .add(
    HttpApiEndpoint.post('enquire', '/api/sponsor', {
      payload: SponsorRequestSchema,
      success: SponsorResponseSchema,
      error: [coded(TurnstileError), coded(ServiceUnavailableError)],
    }),
  )
  .middleware(ApplyAbuseGuard);

export const SystemGroup = HttpApiGroup.make('system')
  .annotate(OpenApi.Title, 'System')
  .add(
    HttpApiEndpoint.get('health', '/api/health', {
      success: HealthResponseSchema,
    }),
  );

export const GobletApi = HttpApi.make('goblet')
  .annotate(OpenApi.Title, 'The Goblet of Fire API')
  .add(ApplicationsGroup)
  .add(SponsorsGroup)
  .add(SystemGroup)
  .middleware(RequestValidation);

/**
 * Produces the canonical quota key for an email address so `+tag` sub-addressing and consumer
 * Gmail dot aliases share one rate-limit bucket. Always send mail to the user's trimmed raw
 * address rather than this canonical quota key.
 */
export const canonicalizeEmailForQuota = (rawEmail: string): string => {
  const normalized = rawEmail.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0) {
    return normalized;
  }
  let local = normalized.slice(0, atIndex);
  let domain = normalized.slice(atIndex + 1);
  if (domain === 'googlemail.com') {
    domain = 'gmail.com';
  }
  const plusIndex = local.indexOf('+');
  if (plusIndex > 0) {
    local = local.slice(0, plusIndex);
  }
  if (domain === 'gmail.com') {
    local = local.replaceAll('.', '');
  }
  return `${local}@${domain}`;
};

/**
 * Validates and normalizes a submitted role title before echoing it in applicant email bodies.
 *
 * Returns `null` (caller falls back to generic phrasing) whenever the text falls outside a strict
 * printable ASCII allowlist, contains `.`, `@`, or `:`, or includes more than four decimal digits
 * (preventing auto-linked URLs, email addresses, and spaced phone numbers from reaching third
 * parties).
 */
export const sanitizeRoleForApplicantEmail = (rawRole: string): string | null => {
  const collapsed = replaceControlChars(rawRole, ' ').replaceAll(/\s+/g, ' ').trim();
  if (collapsed.length < 2 || collapsed.length > MAX_APPLICANT_SAFE_ROLE_CHARS) {
    return null;
  }
  if (!SAFE_APPLICANT_ROLE_PATTERN.test(collapsed)) {
    return null;
  }
  let digits = 0;
  for (const ch of collapsed) {
    if (ch >= '0' && ch <= '9') {
      digits += 1;
      if (digits > MAX_APPLICANT_SAFE_ROLE_DIGITS) {
        return null;
      }
    }
  }
  return collapsed;
};

/**
 * Strips non-7-bit-ASCII and control characters for email `Subject:` headers (ForwardEmail's REST
 * API double-encodes non-ASCII subjects).
 */
export const sanitizeAsciiForSubject = (raw: string, maxLength = 80): string => {
  const mappedRaw = raw
    .replaceAll(/[\u2013\u2014\u2212]/g, '-')
    .replaceAll(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replaceAll(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replaceAll('\u00A3', 'GBP ');
  let ascii = '';
  for (let i = 0; i < mappedRaw.length; i += 1) {
    const code = mappedRaw.charCodeAt(i);
    if (isControlCode(code)) {
      ascii += ' ';
    } else if (code >= 0x20 && code <= 0x7e) {
      ascii += mappedRaw[i] ?? '';
    }
  }
  const mapped = ascii.replaceAll(/\s+/g, ' ').trim();
  if (mapped.length <= maxLength) {
    return mapped;
  }
  return mapped.slice(0, maxLength).trimEnd();
};

/**
 * Parses visitor-typed GBP salary strings (`95000`, `£95,000`, `95 000`, `95k`, `95.5k`) into a
 * strict positive whole-pound integer within `1..MAX_SALARY_GBP`, or `null` if invalid.
 */
export const parseSalaryInput = (raw: string): number | null => {
  const cleaned = raw
    .trim()
    .replace(/^£\s*/, '')
    .replaceAll(/[\s,_]/g, '');
  if (cleaned.length === 0) {
    return null;
  }
  const kMatch = /^(\d+(?:\.\d{1,3})?)[kK]$/.exec(cleaned);
  let value: number;
  if (kMatch !== null) {
    const num = Number(kMatch[1]);
    if (!Number.isFinite(num)) {
      return null;
    }
    value = Math.round(num * 1_000);
  } else if (/^\d+$/.test(cleaned)) {
    value = Number(cleaned);
  } else {
    return null;
  }
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_SALARY_GBP) {
    return null;
  }
  return value;
};

/** Formats a positive whole-pound integer as `£95,000` (en-GB). */
export const formatGbp = (amount: number): string =>
  `£${Math.round(amount).toLocaleString('en-GB')}`;
