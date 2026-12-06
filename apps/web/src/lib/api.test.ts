import { describe, expect, it } from 'vitest';
import { toSubmitFailure } from './api';

describe('toSubmitFailure', () => {
  it('asks for a fresh submission id when the server refuses it', () => {
    expect(
      toSubmitFailure({ _tag: 'InvalidRequestError', message: 'Bad id.', field: 'submissionId' }),
    ).toEqual({ kind: 'server', staleSubmission: true });
  });

  it('treats a refused token as a retryable human check', () => {
    expect(
      toSubmitFailure({ _tag: 'InvalidRequestError', message: 'x', field: 'turnstileToken' }),
    ).toEqual({ kind: 'turnstile', retryable: true });
  });

  it('maps field errors onto form fields', () => {
    expect(
      toSubmitFailure({ _tag: 'InvalidRequestError', message: 'Too big.', field: 'salaryGbp' }),
    ).toEqual({ kind: 'invalid', field: 'salary', message: 'Too big.' });
  });

  it('distinguishes per-address and per-connection limits', () => {
    expect(toSubmitFailure({ _tag: 'RateLimitedError', message: '', scope: 'email' })).toEqual({
      kind: 'rate-email',
    });
    expect(toSubmitFailure({ _tag: 'RateLimitedError', message: '', scope: 'ip' })).toEqual({
      kind: 'rate-ip',
    });
    expect(
      toSubmitFailure({ _tag: 'ServiceUnavailableError', message: '', reason: 'capacity' }),
    ).toEqual({ kind: 'capacity' });
  });
});
