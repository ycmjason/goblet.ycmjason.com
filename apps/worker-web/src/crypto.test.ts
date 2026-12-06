import { describe, expect, it } from 'vitest';
import {
  deriveDecisionToken,
  generateRandomToken,
  hmacIpHash,
  normalizeClientIp,
  sha256Hex,
  timingSafeEqual,
} from './crypto';

describe('deriveDecisionToken', () => {
  it('is deterministic, unpadded base64url, and bound to secret + id', async () => {
    const a = await deriveDecisionToken('secret-one-0123456789', 'app-1');
    const b = await deriveDecisionToken('secret-one-0123456789', 'app-1');
    expect(a).toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await deriveDecisionToken('secret-one-0123456789', 'app-2')).not.toBe(a);
    expect(await deriveDecisionToken('secret-two-0123456789', 'app-1')).not.toBe(a);
  });
});

describe('sha256Hex', () => {
  it('returns the lowercase hex digest', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('normalizeClientIp', () => {
  it('canonicalises IPv4 and IPv4-mapped IPv6', () => {
    expect(normalizeClientIp(' 203.0.113.7 ')).toBe('203.0.113.7');
    expect(normalizeClientIp('203.000.113.007')).toBe('203.0.113.7');
    expect(normalizeClientIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeClientIp('::ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('truncates IPv6 to /64 after full expansion so :: forms match', () => {
    const expected = '2001:db8:0:1::/64';
    expect(normalizeClientIp('2001:db8:0:1::1')).toBe(expected);
    expect(normalizeClientIp('2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd')).toBe(expected);
    expect(normalizeClientIp('2001:DB8::1:ffff:0:0:1')).toBe(expected);
    expect(normalizeClientIp('[2001:db8:0:1::42]')).toBe(expected);
    expect(normalizeClientIp('2001:db8:0:2::1')).not.toBe(expected);
  });

  it('falls back safely for garbage', () => {
    expect(normalizeClientIp('')).toBe('unknown');
    expect(normalizeClientIp('not-an-ip')).toBe('not-an-ip');
  });
});

describe('hmacIpHash', () => {
  it('maps addresses in the same /64 to the same hash', async () => {
    const secret = 'ip-secret-0123456789';
    const a = await hmacIpHash(secret, '2001:db8:0:1::1');
    const b = await hmacIpHash(secret, '2001:db8:0:1:ffff::9');
    const c = await hmacIpHash(secret, '2001:db8:0:2::1');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('generateRandomToken / timingSafeEqual', () => {
  it('generates distinct base64url tokens', () => {
    const a = generateRandomToken();
    const b = generateRandomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
  });

  it('compares strings byte for byte', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('é', 'e')).toBe(false);
  });
});
