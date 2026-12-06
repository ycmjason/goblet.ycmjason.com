import { describe, expect, it } from 'vitest';
import { isHumanCheckOpen } from './humanCheck';
import { turnstileSizeFor } from './turnstile';

describe('isHumanCheckOpen', () => {
  it('opens only while the flame holds an application and Cloudflare needs the visitor', () => {
    expect(isHumanCheckOpen('burning', 'interactive', false)).toBe(true);
    expect(isHumanCheckOpen('burning', 'error', false)).toBe(true);
    expect(isHumanCheckOpen('burning', 'verifying', false)).toBe(false);
    expect(isHumanCheckOpen('throw', 'interactive', true)).toBe(false);
    expect(isHumanCheckOpen('form', 'interactive', false)).toBe(false);
  });

  it('stays open while verifying after a solve, and closes once the token is ready', () => {
    expect(isHumanCheckOpen('burning', 'verifying', true)).toBe(true);
    expect(isHumanCheckOpen('burning', 'ready', true)).toBe(false);
  });
});

describe('turnstileSizeFor', () => {
  it('uses the compact widget on narrow phones', () => {
    expect(turnstileSizeFor(320)).toBe('compact');
    expect(turnstileSizeFor(375)).toBe('compact');
    expect(turnstileSizeFor(430)).toBe('normal');
    expect(turnstileSizeFor(1440)).toBe('normal');
  });
});
