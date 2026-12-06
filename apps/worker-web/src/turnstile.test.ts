import type { TurnstileError } from '@goblet/api';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { describe, expect, it } from 'vitest';
import { makeHarness } from './test-harness';
import { TURNSTILE_MESSAGES, verifyTurnstile } from './turnstile';

const verify = async (
  harness: ReturnType<typeof makeHarness>,
  expectedHost = 'goblet.ycmjason.com',
): Promise<TurnstileError | 'ok'> => {
  const result = await harness.run(
    Effect.result(
      verifyTurnstile({
        secret: Redacted.make('secret'),
        token: 'token',
        remoteIp: '203.0.113.7',
        idempotencyKey: '7b0c4c1e-7a51-4e2a-9d39-1c1f2f6b1a10',
        expectedHost,
      }),
    ),
  );
  return result._tag === 'Success' ? 'ok' : result.failure;
};

describe('verifyTurnstile', () => {
  it('posts form-encoded secret, response, remoteip, and idempotency_key', async () => {
    const harness = makeHarness();
    expect(await verify(harness)).toBe('ok');
    const call = harness.fetch.turnstileCalls()[0];
    const params = new URLSearchParams(call?.body ?? '');
    expect(params.get('secret')).toBe('secret');
    expect(params.get('response')).toBe('token');
    expect(params.get('remoteip')).toBe('203.0.113.7');
    expect(params.get('idempotency_key')).toBe('7b0c4c1e-7a51-4e2a-9d39-1c1f2f6b1a10');
  });

  it('rejects a hostname mismatch as non-retryable', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = { kind: 'json', body: { success: true, hostname: 'evil.example' } };
    expect(await verify(harness)).toMatchObject({ retryable: false });
  });

  it('matches the hostname case-insensitively and skips the check when unset', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = { kind: 'json', body: { success: true, hostname: 'Example.com' } };
    expect(await verify(harness, 'example.com')).toBe('ok');
    expect(await verify(harness, '')).toBe('ok');
  });

  it('classifies timeout-or-duplicate as retryable', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = {
      kind: 'json',
      body: { success: false, 'error-codes': ['timeout-or-duplicate'] },
    };
    expect(await verify(harness)).toMatchObject({
      retryable: true,
      message: TURNSTILE_MESSAGES.expired,
    });
  });

  it('classifies invalid tokens as non-retryable', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = {
      kind: 'json',
      body: { success: false, 'error-codes': ['invalid-input-response'] },
    };
    expect(await verify(harness)).toMatchObject({ retryable: false });
  });

  it('treats network failures, 5xx, and timeouts as retryable', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = { kind: 'throw' };
    expect(await verify(harness)).toMatchObject({ retryable: true });
    harness.fetch.turnstile = { kind: 'json', body: {}, status: 502 };
    expect(await verify(harness)).toMatchObject({ retryable: true });
    harness.fetch.turnstile = { kind: 'hang' };
    const before = harness.clock.now;
    expect(await verify(harness)).toMatchObject({ retryable: true });
    expect(harness.clock.now - before).toBe(8_000);
  });
});
