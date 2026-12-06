import { describe, expect, it } from 'vitest';
import { SUBMIT_ERRORS } from './copy';

describe('rate-limit copy', () => {
  it('states the real per-address limits', () => {
    expect(SUBMIT_ERRORS['rate-email'].reason).toContain(
      'two applications per hour, or three per day',
    );
  });

  it('never promises a one-minute wait for the connection limit', () => {
    expect(SUBMIT_ERRORS['rate-ip'].reason).not.toMatch(/minute/i);
    expect(SUBMIT_ERRORS['rate-ip'].reason).toContain('try again in a little while');
  });
});
