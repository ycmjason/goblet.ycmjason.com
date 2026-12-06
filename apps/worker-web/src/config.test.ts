import * as Redacted from 'effect/Redacted';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadPublicConfig, parseAppConfig, type WorkerEnv } from './config';
import { TestD1 } from './test-d1';
import { TEST_BOOKING_URL, TEST_MIN_SALARY, TEST_PHONE } from './test-harness';

const baseEnv = (overrides: Partial<WorkerEnv> = {}): WorkerEnv => ({
  GOBLET_DB: new TestD1().asD1(),
  FORWARDEMAIL_PASSWORD: 'pw',
  TURNSTILE_SECRET_KEY: 'ts',
  MIN_SALARY_GBP: TEST_MIN_SALARY,
  CONTACT_PHONE: TEST_PHONE,
  HMAC_SECRET: '0123456789abcdef',
  ...overrides,
});

describe('loadPublicConfig', () => {
  it('applies safe defaults (sender alias keeps its hyphen)', () => {
    const config = loadPublicConfig(baseEnv());
    expect(config.senderAlias).toBe('no-reply@ycmjason.com');
    expect(config.ownerEmail).toBe('me@ycmjason.com');
    expect(config.maxDailyApplications).toBe(150);
    expect(config.emailTransport).toBe('forwardemail');
    expect(config.allowedOrigins.size).toBe(0);
  });

  it('parses origins, trims the public origin, and lowercases the Turnstile host', () => {
    const config = loadPublicConfig(
      baseEnv({
        ALLOWED_ORIGINS: ' https://goblet.ycmjason.com , http://localhost:5174/ ,nonsense',
        PUBLIC_ORIGIN: 'https://goblet.ycmjason.com/',
        TURNSTILE_EXPECTED_HOST: 'Example.COM',
        MAX_DAILY_APPLICATIONS: '0',
        EMAIL_TRANSPORT: 'console',
      }),
    );
    expect([...config.allowedOrigins]).toEqual([
      'https://goblet.ycmjason.com',
      'http://localhost:5174',
    ]);
    expect(config.publicOrigin).toBe('https://goblet.ycmjason.com');
    expect(config.turnstileExpectedHost).toBe('example.com');
    expect(config.maxDailyApplications).toBe(150);
    expect(config.emailTransport).toBe('console');
  });
});

describe('parseAppConfig', () => {
  it('wraps secrets in Redacted', () => {
    const config = parseAppConfig(baseEnv());
    if (config instanceof ConfigError) {
      throw new Error('expected config');
    }
    expect(Redacted.value(config.minSalaryGbp)).toBe(123456);
    expect(String(config.contactPhone)).not.toContain('7700');
    expect(JSON.stringify(config)).not.toContain(TEST_MIN_SALARY);
  });

  it('lists every missing or malformed secret by name only', () => {
    const result = parseAppConfig(
      baseEnv({
        FORWARDEMAIL_PASSWORD: '',
        TURNSTILE_SECRET_KEY: ' ',
        MIN_SALARY_GBP: '12.5',
        CONTACT_PHONE: undefined,
        HMAC_SECRET: 'short',
      }),
    );
    expect(result).toBeInstanceOf(ConfigError);
    expect((result as ConfigError).problems).toEqual([
      'FORWARDEMAIL_PASSWORD',
      'TURNSTILE_SECRET_KEY',
      'MIN_SALARY_GBP',
      'CONTACT_PHONE',
      'HMAC_SECRET',
    ]);
  });

  it.each(['0', '-5', '01000', '1e6', '100000001', 'abc', ''])(
    'rejects MIN_SALARY_GBP %j',
    value => {
      expect(parseAppConfig(baseEnv({ MIN_SALARY_GBP: value }))).toBeInstanceOf(ConfigError);
    },
  );

  it('allows a missing ForwardEmail password only in console mode', () => {
    const consoleMode = parseAppConfig(
      baseEnv({ FORWARDEMAIL_PASSWORD: undefined, EMAIL_TRANSPORT: 'console' }),
    );
    expect(consoleMode).not.toBeInstanceOf(ConfigError);
    expect(parseAppConfig(baseEnv({ EMAIL_TRANSPORT: 'carrier-pigeon' }))).toBeInstanceOf(
      ConfigError,
    );
  });

  it('treats BOOKING_URL as optional and validates non-empty values as strict https URLs', () => {
    for (const empty of [undefined, '', '   ']) {
      const cfg = parseAppConfig(baseEnv({ BOOKING_URL: empty }));
      if (cfg instanceof ConfigError) {
        throw new Error(`expected valid config for BOOKING_URL=${JSON.stringify(empty)}`);
      }
      expect(cfg.bookingUrl).toBeNull();
    }

    const withBooking = parseAppConfig(baseEnv({ BOOKING_URL: `  ${TEST_BOOKING_URL}?slot=30  ` }));
    if (withBooking instanceof ConfigError) {
      throw new Error('expected valid config with BOOKING_URL');
    }
    if (withBooking.bookingUrl === null) {
      throw new Error('expected non-null bookingUrl');
    }
    expect(Redacted.value(withBooking.bookingUrl)).toBe(`${TEST_BOOKING_URL}?slot=30`);
    expect(String(withBooking.bookingUrl)).not.toContain('calendar.example');
    expect(JSON.stringify(withBooking)).not.toContain('calendar.example');

    for (const bad of [
      'http://calendar.example/book/jason',
      'https://user:pass@calendar.example/book/jason',
      'javascript:alert(1)',
      'not-a-url',
      'https://calendar.example/book jason',
      'https://calendar.example/book\njason',
      'https://calendar.example/book\u0000jason',
      `https://calendar.example/${'a'.repeat(500)}`,
    ]) {
      const result = parseAppConfig(baseEnv({ BOOKING_URL: bad }));
      expect(result, bad).toBeInstanceOf(ConfigError);
      expect((result as ConfigError).problems, bad).toEqual(['BOOKING_URL']);
    }
  });
});
