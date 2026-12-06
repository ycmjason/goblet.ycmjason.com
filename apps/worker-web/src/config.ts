/**
 * Worker environment parsing.
 *
 * Public settings (origins, sender alias, caps) always parse with safe defaults. Runtime secrets
 * are validated strictly and wrapped in `Redacted` so they never stringify into logs; when any
 * required secret is missing or malformed, `loadAppConfig` fails and `POST /api/apply` fails
 * closed with `503 misconfigured`.
 */
import { MAX_SALARY_GBP } from '@goblet/api';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';

export interface WorkerEnv {
  readonly ASSETS?: Fetcher;
  readonly GOBLET_DB: D1Database;
  readonly FORWARDEMAIL_PASSWORD?: string;
  readonly TURNSTILE_SECRET_KEY?: string;
  readonly MIN_SALARY_GBP?: string;
  readonly CONTACT_PHONE?: string;
  readonly BOOKING_URL?: string;
  readonly HMAC_SECRET?: string;
  readonly ALLOWED_ORIGINS?: string;
  readonly PUBLIC_ORIGIN?: string;
  readonly TURNSTILE_EXPECTED_HOST?: string;
  readonly SENDER_ALIAS?: string;
  readonly OWNER_EMAIL?: string;
  readonly MAX_DAILY_APPLICATIONS?: string;
  readonly EMAIL_TRANSPORT?: string;
  /** `'true'` only in `cf dev --mode development`; gates `GET /api/__dev/emails`. */
  readonly DEV_EMAIL_PREVIEW_ENABLED?: string;
  readonly APPLY_BURST_LIMIT?: RateLimit;
  readonly APPLY_MINUTE_LIMIT?: RateLimit;
}

export type EmailTransport = 'forwardemail' | 'console';

export const DEFAULT_SENDER_ALIAS = 'no-reply@ycmjason.com';
export const DEFAULT_OWNER_EMAIL = 'me@ycmjason.com';
export const DEFAULT_PUBLIC_ORIGIN = 'https://goblet.ycmjason.com';
export const DEFAULT_MAX_DAILY_APPLICATIONS = 150;
export const MIN_HMAC_SECRET_CHARS = 16;
export const MAX_BOOKING_URL_CHARS = 512;

export interface PublicConfig {
  readonly allowedOrigins: ReadonlySet<string>;
  readonly publicOrigin: string;
  readonly turnstileExpectedHost: string;
  readonly senderAlias: string;
  readonly ownerEmail: string;
  readonly maxDailyApplications: number;
  /** `null` when `EMAIL_TRANSPORT` holds an unknown value (treated as misconfigured). */
  readonly emailTransport: EmailTransport | null;
}

export interface SecretConfig {
  /** `null` only in `console` transport mode, where no mail leaves the Worker. */
  readonly forwardEmailPassword: Redacted.Redacted<string> | null;
  readonly turnstileSecretKey: Redacted.Redacted<string>;
  readonly minSalaryGbp: Redacted.Redacted<number>;
  readonly contactPhone: Redacted.Redacted<string>;
  /** Optional runtime secret (`https:` URL) revealed only in manual acceptance email `#5`. */
  readonly bookingUrl: Redacted.Redacted<string> | null;
  readonly hmacSecret: Redacted.Redacted<string>;
}

export interface AppConfig extends PublicConfig, SecretConfig {
  readonly emailTransport: EmailTransport;
}

/** Lists which settings are missing or malformed — names only, never values. */
export class ConfigError extends Data.TaggedError('ConfigError')<{
  readonly problems: ReadonlyArray<string>;
}> {}

const trimmed = (value: string | undefined): string => (value ?? '').trim();

/** Strict positive decimal integer (no sign, exponent, decimals, or leading zeros). */
export const parseStrictPositiveInt = (raw: string | undefined, max: number): number | null => {
  const value = trimmed(raw);
  if (!/^[1-9]\d{0,15}$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > max) {
    return null;
  }
  return parsed;
};

const hasWhitespaceOrControl = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return /\s/.test(value);
};

const parseOptionalHttpsUrl = (
  raw: string | undefined,
  maxLength: number,
): { readonly ok: true; readonly value: string | null } | { readonly ok: false } => {
  const value = trimmed(raw);
  if (value === '') {
    return { ok: true, value: null };
  }
  if (value.length > maxLength || hasWhitespaceOrControl(value)) {
    return { ok: false };
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname === '' ||
      url.username !== '' ||
      url.password !== ''
    ) {
      return { ok: false };
    }
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
};

const parseOrigin = (raw: string): string | null => {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
};

export const parseAllowedOrigins = (raw: string | undefined): ReadonlySet<string> => {
  const origins = new Set<string>();
  for (const part of trimmed(raw).split(',')) {
    const origin = parseOrigin(part.trim());
    if (origin !== null) {
      origins.add(origin);
    }
  }
  return origins;
};

const parseEmailTransport = (raw: string | undefined): EmailTransport | null => {
  const value = trimmed(raw).toLowerCase();
  if (value === '' || value === 'forwardemail') {
    return 'forwardemail';
  }
  if (value === 'console') {
    return 'console';
  }
  return null;
};

export const loadPublicConfig = (env: WorkerEnv): PublicConfig => {
  const publicOrigin = parseOrigin(trimmed(env.PUBLIC_ORIGIN)) ?? DEFAULT_PUBLIC_ORIGIN;
  return {
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
    publicOrigin: publicOrigin.replace(/\/+$/, ''),
    turnstileExpectedHost: trimmed(env.TURNSTILE_EXPECTED_HOST).toLowerCase(),
    senderAlias: trimmed(env.SENDER_ALIAS) || DEFAULT_SENDER_ALIAS,
    ownerEmail: trimmed(env.OWNER_EMAIL) || DEFAULT_OWNER_EMAIL,
    maxDailyApplications:
      parseStrictPositiveInt(env.MAX_DAILY_APPLICATIONS, 1_000_000) ??
      DEFAULT_MAX_DAILY_APPLICATIONS,
    emailTransport: parseEmailTransport(env.EMAIL_TRANSPORT),
  };
};

/** Pure validation used by `loadAppConfig`; exported for tests. */
export const parseAppConfig = (env: WorkerEnv): AppConfig | ConfigError => {
  const publicConfig = loadPublicConfig(env);
  const problems: string[] = [];

  const transport = publicConfig.emailTransport;
  if (transport === null) {
    problems.push('EMAIL_TRANSPORT');
  }

  const password = trimmed(env.FORWARDEMAIL_PASSWORD);
  if (transport === 'forwardemail' && password === '') {
    problems.push('FORWARDEMAIL_PASSWORD');
  }

  const turnstileSecret = trimmed(env.TURNSTILE_SECRET_KEY);
  if (turnstileSecret === '') {
    problems.push('TURNSTILE_SECRET_KEY');
  }

  const minSalary = parseStrictPositiveInt(env.MIN_SALARY_GBP, MAX_SALARY_GBP);
  if (minSalary === null) {
    problems.push('MIN_SALARY_GBP');
  }

  const contactPhone = trimmed(env.CONTACT_PHONE);
  if (contactPhone === '') {
    problems.push('CONTACT_PHONE');
  }

  const bookingUrl = parseOptionalHttpsUrl(env.BOOKING_URL, MAX_BOOKING_URL_CHARS);
  if (!bookingUrl.ok) {
    problems.push('BOOKING_URL');
  }

  const hmacSecret = env.HMAC_SECRET ?? '';
  if (hmacSecret.trim().length < MIN_HMAC_SECRET_CHARS) {
    problems.push('HMAC_SECRET');
  }

  if (problems.length > 0 || transport === null || minSalary === null || !bookingUrl.ok) {
    return new ConfigError({ problems });
  }

  return {
    ...publicConfig,
    emailTransport: transport,
    forwardEmailPassword: password === '' ? null : Redacted.make(password),
    turnstileSecretKey: Redacted.make(turnstileSecret),
    minSalaryGbp: Redacted.make(minSalary),
    contactPhone: Redacted.make(contactPhone),
    bookingUrl: bookingUrl.value === null ? null : Redacted.make(bookingUrl.value),
    hmacSecret: Redacted.make(hmacSecret),
  };
};

export const loadAppConfig = (env: WorkerEnv): Effect.Effect<AppConfig, ConfigError> => {
  const parsed = parseAppConfig(env);
  return parsed instanceof ConfigError ? Effect.fail(parsed) : Effect.succeed(parsed);
};
