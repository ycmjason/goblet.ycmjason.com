/**
 * Cloudflare Turnstile server-side verification (`siteverify`).
 */
import { TurnstileError } from '@goblet/api';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_TIMEOUT_MS = 8_000;

export const TURNSTILE_MESSAGES = {
  expired: 'The human check expired or was already used. Complete it again, then resubmit.',
  failed: 'The human check did not pass. Complete it again, then resubmit.',
  unavailable: 'The human check could not be verified right now. Try again in a moment.',
} as const;

export interface TurnstileVerifyInput {
  readonly secret: Redacted.Redacted<string>;
  readonly token: string;
  readonly remoteIp: string | null;
  /** Optional Cloudflare idempotency key; omit for single-use token routes without server dedup. */
  readonly idempotencyKey?: string;
  /** Empty string disables the hostname check. */
  readonly expectedHost: string;
}

interface SiteverifyResponse {
  readonly success?: unknown;
  readonly hostname?: unknown;
  readonly 'error-codes'?: unknown;
}

const unavailable = () =>
  new TurnstileError({ message: TURNSTILE_MESSAGES.unavailable, retryable: true });

export const verifyTurnstile = (input: TurnstileVerifyInput): Effect.Effect<void, TurnstileError> =>
  Effect.gen(function* () {
    const fetchFn = yield* FetchHttpClient.Fetch;
    const body = new URLSearchParams({
      secret: Redacted.value(input.secret),
      response: input.token,
    });
    if (input.idempotencyKey !== undefined && input.idempotencyKey !== '') {
      body.set('idempotency_key', input.idempotencyKey);
    }
    if (input.remoteIp !== null && input.remoteIp !== '') {
      body.set('remoteip', input.remoteIp);
    }

    const maybeData = yield* Effect.tryPromise({
      try: async signal => {
        const response = await fetchFn(TURNSTILE_VERIFY_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal,
        });
        if (!response.ok) {
          throw new Error(`siteverify responded ${response.status}`);
        }
        return (await response.json()) as SiteverifyResponse;
      },
      catch: unavailable,
    }).pipe(Effect.timeoutOption(TURNSTILE_TIMEOUT_MS));

    if (Option.isNone(maybeData)) {
      return yield* unavailable();
    }
    const data = maybeData.value;

    if (data.success !== true) {
      const codes = Array.isArray(data['error-codes']) ? data['error-codes'] : [];
      if (codes.includes('internal-error')) {
        return yield* unavailable();
      }
      if (codes.includes('timeout-or-duplicate')) {
        return yield* new TurnstileError({ message: TURNSTILE_MESSAGES.expired, retryable: true });
      }
      return yield* new TurnstileError({ message: TURNSTILE_MESSAGES.failed, retryable: false });
    }

    if (input.expectedHost !== '') {
      const hostname = typeof data.hostname === 'string' ? data.hostname.toLowerCase() : '';
      if (hostname !== input.expectedHost.toLowerCase()) {
        return yield* new TurnstileError({ message: TURNSTILE_MESSAGES.failed, retryable: false });
      }
    }
  });
