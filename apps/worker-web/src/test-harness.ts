/**
 * Shared Vitest harness: fake clock, scripted fetch (Turnstile + ForwardEmail), fake execution
 * context, env builder, and helpers to call the Worker exactly as Cloudflare would.
 *
 * Fixture values are synthetic: `MIN_SALARY_GBP = '123456'`, Ofcom dummy phone `+44 7700 900123`.
 */
import './temporal';
import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import type { WorkerEnv } from './config';
import { createWorker } from './index';
import { FORWARDEMAIL_URL } from './mail';
import { TestD1 } from './test-d1';
import { TURNSTILE_VERIFY_URL } from './turnstile';

export const TEST_MIN_SALARY = '123456';
export const TEST_PHONE = '+44 7700 900123';
export const TEST_BOOKING_URL = 'https://calendar.example/book/jason';
export const TEST_HMAC_SECRET = 'test-hmac-secret-0123456789abcdef';
export const TEST_ORIGIN = 'https://goblet.ycmjason.com';
/** 6 December 2026 12:00:00 UTC. */
export const T0 = 1_796_558_400_000;

export interface FakeClock extends Clock.Clock {
  now: number;
  advance(ms: number): void;
}

/** Time only moves when a sleep actually completes (after a macrotask), or via `advance`. */
export const makeFakeClock = (startMs = T0): FakeClock => {
  const clock: FakeClock = {
    now: startMs,
    advance(ms) {
      clock.now += ms;
    },
    currentTimeMillisUnsafe: () => clock.now,
    currentTimeMillis: Effect.sync(() => clock.now),
    currentTimeNanosUnsafe: () => BigInt(clock.now) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(clock.now) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(clock.now) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(clock.now) * 1_000_000n),
    sleep: duration =>
      Effect.callback<void>(resume => {
        const timer = setTimeout(() => {
          clock.now += Duration.toMillis(duration);
          resume(Effect.void);
        }, 0);
        return Effect.sync(() => clearTimeout(timer));
      }),
  };
  return clock;
};

export interface FetchCall {
  readonly url: string;
  readonly atMs: number;
  readonly init: RequestInit | undefined;
  readonly body: string;
}

export type MailReply =
  | { readonly kind: 'status'; readonly status: number; readonly body?: string }
  | { readonly kind: 'throw'; readonly error: Error }
  | { readonly kind: 'hang' };

export type TurnstileReply =
  | { readonly kind: 'json'; readonly body: Record<string, unknown>; readonly status?: number }
  | { readonly kind: 'throw' }
  | { readonly kind: 'hang' };

export interface FakeFetch {
  readonly fn: typeof globalThis.fetch;
  readonly calls: FetchCall[];
  readonly mailCalls: () => FetchCall[];
  readonly turnstileCalls: () => FetchCall[];
  /** Queue of ForwardEmail replies; defaults to 200 once exhausted. */
  readonly mailReplies: MailReply[];
  turnstile: TurnstileReply;
}

const hang = (signal: AbortSignal | null | undefined): Promise<Response> =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

export const makeFakeFetch = (clock: FakeClock): FakeFetch => {
  const calls: FetchCall[] = [];
  const fake: FakeFetch = {
    calls,
    mailCalls: () => calls.filter(call => call.url === FORWARDEMAIL_URL),
    turnstileCalls: () => calls.filter(call => call.url === TURNSTILE_VERIFY_URL),
    mailReplies: [],
    turnstile: {
      kind: 'json',
      body: { success: true, hostname: 'goblet.ycmjason.com', 'error-codes': [] },
    },
    fn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, atMs: clock.now, init, body });
      if (url === TURNSTILE_VERIFY_URL) {
        const reply = fake.turnstile;
        if (reply.kind === 'throw') {
          throw new TypeError('fetch failed');
        }
        if (reply.kind === 'hang') {
          return hang(init?.signal);
        }
        return Response.json(reply.body, { status: reply.status ?? 200 });
      }
      if (url === FORWARDEMAIL_URL) {
        const reply = fake.mailReplies.shift() ?? { kind: 'status', status: 200 };
        if (reply.kind === 'throw') {
          throw reply.error;
        }
        if (reply.kind === 'hang') {
          return hang(init?.signal);
        }
        return new Response(reply.body ?? JSON.stringify({ id: `msg-${calls.length}` }), {
          status: reply.status,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    }) as typeof globalThis.fetch,
  };
  return fake;
};

export interface FakeContext extends ExecutionContext {
  readonly pending: Promise<unknown>[];
  flush(): Promise<void>;
}

export const makeContext = (): FakeContext => {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
    async flush() {
      while (pending.length > 0) {
        await Promise.all(pending.splice(0));
      }
    },
  } as unknown as FakeContext;
};

export interface RateLimitStub extends RateLimit {
  allow: boolean;
  readonly keys: string[];
}

export const makeRateLimit = (): RateLimitStub => {
  const stub = {
    allow: true,
    keys: [] as string[],
    async limit(options: { key: string }) {
      stub.keys.push(options.key);
      return { success: stub.allow };
    },
  };
  return stub as RateLimitStub;
};

export interface Harness {
  readonly db: TestD1;
  readonly clock: FakeClock;
  readonly fetch: FakeFetch;
  readonly env: WorkerEnv;
  readonly burst: RateLimitStub;
  readonly minute: RateLimitStub;
  readonly worker: ReturnType<typeof createWorker>;
  /** Runs an Effect with the harness clock + fetch. */
  readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
}

export const makeHarness = (overrides: Partial<WorkerEnv> = {}): Harness => {
  const db = new TestD1();
  const clock = makeFakeClock();
  const fetch = makeFakeFetch(clock);
  const burst = makeRateLimit();
  const minute = makeRateLimit();
  const env: WorkerEnv = {
    GOBLET_DB: db.asD1(),
    FORWARDEMAIL_PASSWORD: 'test-forwardemail-password',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    MIN_SALARY_GBP: TEST_MIN_SALARY,
    CONTACT_PHONE: TEST_PHONE,
    HMAC_SECRET: TEST_HMAC_SECRET,
    ALLOWED_ORIGINS: `${TEST_ORIGIN}, http://localhost:5174`,
    PUBLIC_ORIGIN: TEST_ORIGIN,
    TURNSTILE_EXPECTED_HOST: 'goblet.ycmjason.com',
    SENDER_ALIAS: 'no-reply@ycmjason.com',
    OWNER_EMAIL: 'me@ycmjason.com',
    MAX_DAILY_APPLICATIONS: '150',
    EMAIL_TRANSPORT: 'forwardemail',
    APPLY_BURST_LIMIT: burst,
    APPLY_MINUTE_LIMIT: minute,
    ...overrides,
  };
  const worker = createWorker({ fetch: fetch.fn, clock });
  const run = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch.fn),
        Effect.provideService(Clock.Clock, clock),
      ),
    );
  return { db, clock, fetch, env, burst, minute, worker, run };
};

export interface ApplyBody {
  submissionId: string;
  email: string;
  company: string;
  senderRole: string;
  role: string;
  salaryGbp: number;
  arrangement: 'remote' | 'hybrid' | 'onsite';
  jobSpecUrl?: string;
  pitch: string;
  isRealJob: boolean;
  turnstileToken: string;
}

export const applyBody = (overrides: Partial<ApplyBody> = {}): ApplyBody => ({
  submissionId: crypto.randomUUID(),
  email: 'sarah@hogwarts.example',
  company: 'Hogwarts School',
  senderRole: 'Founder / Co-founder',
  role: 'Head of Defence Against the Dark Arts',
  salaryGbp: 200_000,
  arrangement: 'remote',
  jobSpecUrl: 'https://hogwarts.example/careers/defence',
  pitch: 'We need someone who can hold a room and rebuild our owl-post booking system.',
  isRealJob: true,
  turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
  ...overrides,
});

export const applyRequest = (
  body: unknown,
  init: { headers?: Record<string, string>; rawBody?: string } = {},
): Request =>
  new Request(`${TEST_ORIGIN}/api/apply`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: TEST_ORIGIN,
      'sec-fetch-site': 'same-origin',
      'cf-connecting-ip': '203.0.113.7',
      ...init.headers,
    },
    body: init.rawBody ?? JSON.stringify(body),
  });

/** Submits an application, then flushes `waitUntil` work (the post-apply drain). */
export const submit = async (
  harness: Harness,
  body: unknown,
  init: { headers?: Record<string, string>; rawBody?: string } = {},
): Promise<Response> => {
  const ctx = makeContext();
  const response = await harness.worker.fetch(applyRequest(body, init), harness.env, ctx);
  await ctx.flush();
  return response;
};

export const decideRequest = (
  path: string,
  init: { method?: string; form?: Record<string, string>; headers?: Record<string, string> } = {},
): Request => {
  const method = init.method ?? 'GET';
  return new Request(`${TEST_ORIGIN}${path}`, {
    method,
    headers: {
      ...(method === 'POST'
        ? { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin' }
        : {}),
      ...init.headers,
    },
    ...(method === 'POST' ? { body: new URLSearchParams(init.form ?? {}).toString() } : {}),
    redirect: 'manual',
  });
};

export const callWorker = async (harness: Harness, request: Request): Promise<Response> => {
  const ctx = makeContext();
  const response = await harness.worker.fetch(request, harness.env, ctx);
  await ctx.flush();
  return response;
};

export interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly replyTo?: string;
  readonly from: string;
}

export const sentMails = (harness: Harness): SentMail[] =>
  harness.fetch.mailCalls().map(call => JSON.parse(call.body) as SentMail);
