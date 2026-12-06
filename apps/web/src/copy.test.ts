import { describe, expect, it } from 'vitest';
import {
  BURNING,
  FORM,
  HALL,
  HUMAN_CHECK,
  MISS_LINES,
  PRACTICE,
  RECEIPT,
  SUBMIT_ERRORS,
  THROW,
} from './copy';

const collectStrings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

describe('rate-limit copy', () => {
  it('states the real per-address limits', () => {
    expect(SUBMIT_ERRORS['rate-email'].reason).toContain(
      'ten applications per hour, or thirty per day',
    );
  });

  it('never promises a one-minute wait for the connection limit', () => {
    expect(SUBMIT_ERRORS['rate-ip'].reason).not.toMatch(/minute/i);
    expect(SUBMIT_ERRORS['rate-ip'].reason).toContain('try again in a little while');
  });
});

describe('public web copy invariants', () => {
  it('stays emoji-free, never says "slip", and omits arrival text hints', () => {
    const all = collectStrings([
      HALL,
      FORM,
      THROW,
      PRACTICE,
      MISS_LINES,
      BURNING,
      HUMAN_CHECK,
      RECEIPT,
      SUBMIT_ERRORS,
    ]).join('\n');
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(all).not.toMatch(/\bslip\b/i);
    expect(all.toLowerCase()).not.toContain('click the goblet');
  });
});
