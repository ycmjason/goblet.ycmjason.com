/**
 * ForwardEmail REST transport (`AliasAuth` HTTP Basic) plus an in-memory dev preview sink.
 *
 * Every outcome is a typed value — never a thrown error — so the outbox can decide between
 * `sent`, `undeliverable`, retry, and `uncertain` without guessing.
 */
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import type { EmailTransport } from './config';
import { generateRandomToken } from './crypto';

export const FORWARDEMAIL_URL = 'https://api.forwardemail.net/v1/emails';
export const FORWARDEMAIL_TIMEOUT_MS = 12_000;
export const MAX_DEV_EMAILS = 50;
export const SENDER_DISPLAY_NAME = 'Jason Yu';

export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly replyTo?: string;
}

export interface MailTransportConfig {
  readonly emailTransport: EmailTransport;
  readonly senderAlias: string;
  readonly forwardEmailPassword: Redacted.Redacted<string> | null;
}

export type SendResult =
  | { readonly _tag: 'Sent'; readonly messageId: string | null }
  | { readonly _tag: 'Undeliverable'; readonly status: number; readonly detail: string }
  | { readonly _tag: 'RetryableHttp'; readonly status: number; readonly detail: string }
  | { readonly _tag: 'UncertainNetwork'; readonly detail: string };

export interface DevEmail {
  readonly id: string;
  readonly sentAtMs: number;
  readonly from: string;
  readonly to: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

const devEmails: DevEmail[] = [];

/** Newest first; only exposed over HTTP when `EMAIL_TRANSPORT === 'console'`. */
export const getDevEmails = (): ReadonlyArray<DevEmail> => [...devEmails];

export const clearDevEmails = (): void => {
  devEmails.length = 0;
};

export const formatFrom = (senderAlias: string): string =>
  `${SENDER_DISPLAY_NAME} <${senderAlias}>`;

const MAX_DETAIL_CHARS = 300;

const truncateDetail = (detail: string): string =>
  detail.length > MAX_DETAIL_CHARS ? `${detail.slice(0, MAX_DETAIL_CHARS)}…` : detail;

const describeError = (error: unknown): string => {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const causeCode =
      typeof cause === 'object' && cause !== null && 'code' in cause
        ? ` (${String((cause as { code: unknown }).code)})`
        : '';
    return `${error.name}: ${error.message}${causeCode}`;
  }
  return String(error);
};

/** ForwardEmail wording for a recipient the receiving server refused. */
export const RECIPIENT_REJECTED_PATTERN =
  /550|undeliverable|invalid recipient|recipient rejected|no such user|mailbox unavailable|user unknown|mailbox not found/i;

type HttpOutcome =
  | { readonly kind: 'response'; readonly status: number; readonly body: string }
  | { readonly kind: 'network'; readonly detail: string };

const classify = (outcome: HttpOutcome): SendResult => {
  if (outcome.kind === 'network') {
    return { _tag: 'UncertainNetwork', detail: truncateDetail(outcome.detail) };
  }
  const { status, body } = outcome;
  if (status >= 200 && status < 300) {
    let messageId: string | null = null;
    try {
      const parsed: unknown = JSON.parse(body);
      if (typeof parsed === 'object' && parsed !== null) {
        const record = parsed as Record<string, unknown>;
        const id = record.id ?? record.messageId ?? record.message_id;
        messageId = typeof id === 'string' ? id : null;
      }
    } catch {
      messageId = null;
    }
    return { _tag: 'Sent', messageId };
  }
  const detail = truncateDetail(`HTTP ${status}: ${body}`);
  if ((status === 400 || status === 500) && RECIPIENT_REJECTED_PATTERN.test(body)) {
    return { _tag: 'Undeliverable', status, detail };
  }
  // A bare 500 (or any other status) may be a transient ForwardEmail fault: retry it.
  return { _tag: 'RetryableHttp', status, detail };
};

/** UTF-8 safe `Basic` credentials (plain `btoa` throws on non-Latin-1 characters). */
export const encodeBasicCredentials = (username: string, password: string): string => {
  let binary = '';
  for (const byte of new TextEncoder().encode(`${username}:${password}`)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const sendViaForwardEmail = (
  config: MailTransportConfig,
  email: OutgoingEmail,
): Effect.Effect<SendResult> =>
  Effect.gen(function* () {
    if (config.forwardEmailPassword === null) {
      return {
        _tag: 'RetryableHttp',
        status: 401,
        detail: 'ForwardEmail password is not configured.',
      } satisfies SendResult;
    }
    const fetchFn = yield* FetchHttpClient.Fetch;
    const credentials = encodeBasicCredentials(
      config.senderAlias,
      Redacted.value(config.forwardEmailPassword),
    );
    const payload = {
      from: formatFrom(config.senderAlias),
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(email.replyTo === undefined ? {} : { replyTo: email.replyTo }),
    };

    const outcome = yield* Effect.tryPromise({
      try: async (signal): Promise<HttpOutcome> => {
        const response = await fetchFn(FORWARDEMAIL_URL, {
          method: 'POST',
          headers: {
            authorization: `Basic ${credentials}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal,
        });
        const body = await response.text().catch(() => '');
        return { kind: 'response', status: response.status, body };
      },
      catch: describeError,
    }).pipe(
      Effect.timeoutOption(FORWARDEMAIL_TIMEOUT_MS),
      Effect.map(
        (maybe): HttpOutcome =>
          Option.isSome(maybe)
            ? maybe.value
            : { kind: 'network', detail: `Timed out after ${FORWARDEMAIL_TIMEOUT_MS}ms` },
      ),
      Effect.catch(detail => Effect.succeed<HttpOutcome>({ kind: 'network', detail })),
    );

    return classify(outcome);
  });

const sendViaConsole = (
  config: MailTransportConfig,
  email: OutgoingEmail,
): Effect.Effect<SendResult> =>
  Effect.gen(function* () {
    const sentAtMs = yield* Clock.currentTimeMillis;
    const id = `dev-${generateRandomToken(9)}`;
    devEmails.unshift({
      id,
      sentAtMs,
      from: formatFrom(config.senderAlias),
      to: email.to,
      replyTo: email.replyTo ?? null,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    devEmails.length = Math.min(devEmails.length, MAX_DEV_EMAILS);
    yield* Effect.logInfo('dev email captured').pipe(
      Effect.annotateLogs({ id, subject: email.subject }),
    );
    return { _tag: 'Sent', messageId: id } satisfies SendResult;
  });

export const sendEmail = (
  config: MailTransportConfig,
  email: OutgoingEmail,
): Effect.Effect<SendResult> =>
  config.emailTransport === 'console'
    ? sendViaConsole(config, email)
    : sendViaForwardEmail(config, email);
