/**
 * Unified outbox drainer and shared send-pacing lease. Application emails flow through
 * `email_outbox`; direct notifications (such as `POST /api/sponsor`) acquire the same single-row
 * CAS lease on `outbox_meta` so every isolate respects `GLOBAL_SEND_SPACING_MS` between sends
 * (ForwardEmail severs bursts with ECONNRESET).
 */
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Random from 'effect/Random';
import * as Redacted from 'effect/Redacted';
import type { AppConfig } from './config';
import { deriveDecisionToken } from './crypto';
import {
  claimOutboxRow,
  type DbError,
  getApplicationById,
  MAX_ATTEMPTS,
  type OutboxClaim,
  type OutboxUpdate,
  pickNextOutboxRow,
  readOutboxMeta,
  reclaimStaleSending,
  releaseGlobalLease,
  tryAcquireGlobalLease,
  updateOutboxRow,
} from './db';
import {
  type RenderedEmail,
  renderApplicantSubmissionEmail,
  renderDecisionEmail,
  renderOwnerEmail,
} from './emails';
import { type OutgoingEmail, type SendResult, sendEmail } from './mail';
import type { ApplicationRecord, OutboxRecord } from './model';

export const GLOBAL_SEND_SPACING_MS = 2_000;
export const ROW_LEASE_MS = 120_000;
/** Covers the 12s ForwardEmail timeout plus slow D1 round-trips around it. */
export const GLOBAL_LEASE_MS = 35_000;
export { MAX_ATTEMPTS };
/**
 * Base retry delays (±20% jitter) after attempts 1–5; attempt 6 failing marks the row `dead`.
 * Spans ~5.5 hours so a multi-hour ForwardEmail outage does not kill automatic mail.
 */
export const RETRY_BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000, 14_400_000] as const;
/** Gateway errors where ForwardEmail may still have accepted the message. */
const AMBIGUOUS_GATEWAY_STATUSES: ReadonlySet<number> = new Set([502, 504]);
const LEASE_POLL_MS = 250;

export interface DrainOptions {
  readonly maxJobs: number;
  /** Total budget for waiting on the global lease / send spacing before leaving work to cron. */
  readonly allowWaitMs: number;
  readonly onlyApplicationId?: string;
}

export interface DrainSummary {
  readonly reclaimed: number;
  readonly attempted: number;
  readonly sent: number;
  readonly stoppedBy: 'empty' | 'maxJobs' | 'busy';
}

export const decisionUrl = (
  publicOrigin: string,
  token: string,
  action: 'accept' | 'reject' | 'status',
): string => `${publicOrigin}/decide/${token}/${action}`;

const renderForRow = (
  row: OutboxRecord,
  app: ApplicationRecord,
  config: AppConfig,
): Effect.Effect<RenderedEmail, string> =>
  Effect.gen(function* () {
    if (row.kind === 'applicant') {
      return renderApplicantSubmissionEmail(app, { senderAlias: config.senderAlias });
    }
    if (row.kind === 'owner') {
      const qualifying =
        app.outcome !== 'auto_rejected_criteria' && app.outcome !== 'auto_rejected_fictional';
      let decisionLinks = null;
      if (qualifying) {
        const token = yield* Effect.promise(() =>
          deriveDecisionToken(Redacted.value(config.hmacSecret), app.id),
        );
        decisionLinks = {
          acceptUrl: decisionUrl(config.publicOrigin, token, 'accept'),
          rejectUrl: decisionUrl(config.publicOrigin, token, 'reject'),
          expiresAtMs: app.decisionTokenExpiresAtMs ?? app.createdAtMs,
        };
      }
      const links = decisionLinks;
      return yield* Effect.try({
        try: () => renderOwnerEmail(app, { ownerEmail: config.ownerEmail, decisionLinks: links }),
        catch: error => String(error),
      });
    }
    return yield* Effect.try({
      try: () =>
        renderDecisionEmail(app, {
          senderAlias: config.senderAlias,
          contactEmail: config.ownerEmail,
          contactPhone: Redacted.value(config.contactPhone),
          bookingUrl: config.bookingUrl === null ? null : Redacted.value(config.bookingUrl),
        }),
      catch: error => String(error),
    });
  });

const retryOrDead = (
  attempts: number,
  nowMs: number,
  statusCode: number | null,
  error: string,
): Effect.Effect<OutboxUpdate> =>
  Effect.gen(function* () {
    if (attempts >= MAX_ATTEMPTS) {
      return { _tag: 'Final', status: 'dead', statusCode, error } as const;
    }
    const base =
      RETRY_BACKOFF_MS[Math.min(attempts, RETRY_BACKOFF_MS.length) - 1] ?? RETRY_BACKOFF_MS[0];
    const jitter = 0.8 + (yield* Random.next) * 0.4;
    return {
      _tag: 'Retry',
      nextAttemptAtMs: nowMs + Math.round(base * jitter),
      statusCode,
      error,
    } as const;
  });

const updateForResult = (
  row: OutboxRecord,
  attempts: number,
  result: SendResult,
  nowMs: number,
): Effect.Effect<OutboxUpdate> => {
  switch (result._tag) {
    case 'Sent':
      return Effect.succeed({ _tag: 'Sent', nowMs, providerMessageId: result.messageId });
    case 'Undeliverable':
      // Jason's own inbox is known good: a "rejected recipient" there is a transient fault.
      return row.kind === 'owner'
        ? retryOrDead(attempts, nowMs, result.status, result.detail)
        : Effect.succeed({
            _tag: 'Final',
            status: 'undeliverable',
            statusCode: result.status,
            error: result.detail,
          });
    case 'UncertainNetwork':
      // A decision email may already have gone out; never resend it without Jason's say-so.
      return row.kind === 'decision'
        ? Effect.succeed({
            _tag: 'Final',
            status: 'uncertain',
            statusCode: null,
            error: result.detail,
          })
        : retryOrDead(attempts, nowMs, null, result.detail);
    case 'RetryableHttp':
      // Never auto-duplicate a decision email after an ambiguous gateway error.
      return row.kind === 'decision' && AMBIGUOUS_GATEWAY_STATUSES.has(result.status)
        ? Effect.succeed({
            _tag: 'Final',
            status: 'uncertain',
            statusCode: result.status,
            error: result.detail,
          })
        : retryOrDead(attempts, nowMs, result.status, result.detail);
  }
};

/** Mutable marker set the moment a send returns, so the lease release can always see it. */
interface SendMark {
  atMs: number | null;
}

/**
 * Claims, renders, sends, and records one row. `mark.atMs` is set as soon as `sendEmail`
 * returns — before any D1 write — so spacing is enforced even if recording the result fails.
 */
const processRow = (
  db: D1Database,
  config: AppConfig,
  row: OutboxRecord,
  mark: SendMark,
): Effect.Effect<{ readonly sent: boolean }, DbError> =>
  Effect.gen(function* () {
    const claimNow = yield* Clock.currentTimeMillis;
    const attempts = row.attempts + 1;
    const claim: OutboxClaim = { id: row.id, attempts, leaseUntilMs: claimNow + ROW_LEASE_MS };
    const claimed = yield* claimOutboxRow(db, row.id, row.attempts, claim.leaseUntilMs);
    if (!claimed) {
      return { sent: false };
    }

    const app = yield* getApplicationById(db, row.applicationId);
    if (app === null) {
      yield* updateOutboxRow(db, claim, {
        _tag: 'Final',
        status: 'dead',
        statusCode: null,
        error: 'Application row is missing.',
      });
      return { sent: false };
    }

    const rendered = yield* Effect.result(renderForRow(row, app, config));
    if (rendered._tag === 'Failure') {
      yield* Effect.logError('outbox render failed').pipe(
        Effect.annotateLogs({ outboxId: row.id, kind: row.kind }),
      );
      yield* updateOutboxRow(db, claim, {
        _tag: 'Final',
        status: 'dead',
        statusCode: null,
        error: `Render failed: ${rendered.failure}`.slice(0, 300),
      });
      return { sent: false };
    }

    const result = yield* sendEmail(config, rendered.success);
    const sentAtMs = yield* Clock.currentTimeMillis;
    mark.atMs = sentAtMs;
    const update = yield* updateForResult(row, attempts, result, sentAtMs);
    const recorded = yield* updateOutboxRow(db, claim, update);
    if (!recorded) {
      yield* Effect.logWarning('outbox result fenced out by a newer claim').pipe(
        Effect.annotateLogs({ outboxId: row.id, kind: row.kind, attempt: attempts }),
      );
    }
    yield* Effect.logInfo('outbox send').pipe(
      Effect.annotateLogs({
        outboxId: row.id,
        kind: row.kind,
        attempt: attempts,
        result: result._tag,
        next: update._tag === 'Final' ? update.status : update._tag,
      }),
    );
    return { sent: result._tag === 'Sent' };
  });

/** Acquires the global lease, waiting (within `deadlineMs`) on spacing or a busy holder. */
const acquireLeaseWithin = (
  db: D1Database,
  owner: string,
  deadlineMs: number,
): Effect.Effect<boolean, DbError> =>
  Effect.gen(function* () {
    while (true) {
      const nowMs = yield* Clock.currentTimeMillis;
      if (yield* tryAcquireGlobalLease(db, owner, nowMs, GLOBAL_LEASE_MS)) {
        return true;
      }
      const meta = yield* readOutboxMeta(db);
      let delay: number;
      if (meta.leaseUntilMs > nowMs) {
        delay = Math.min(meta.leaseUntilMs - nowMs, LEASE_POLL_MS);
      } else {
        delay = Math.max(meta.nextSendAfterMs - nowMs, 10);
      }
      if (nowMs + delay > deadlineMs) {
        return false;
      }
      yield* Effect.sleep(delay);
    }
  });

/**
 * Sends a single direct email (e.g. `POST /api/sponsor`) under the shared cross-isolate
 * ForwardEmail pacing lease so direct sends never collide with `email_outbox` traffic.
 */
export const sendWithGlobalLease = (
  db: D1Database,
  config: AppConfig,
  email: OutgoingEmail,
  allowWaitMs: number,
) =>
  Effect.gen(function* () {
    const startMs = yield* Clock.currentTimeMillis;
    const owner = crypto.randomUUID();
    if (!(yield* acquireLeaseWithin(db, owner, startMs + allowWaitMs))) {
      return { _tag: 'LeaseBusy' } as const;
    }
    const mark: SendMark = { atMs: null };
    return yield* Effect.gen(function* () {
      const result: SendResult = yield* sendEmail(config, email);
      mark.atMs = yield* Clock.currentTimeMillis;
      return result;
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          releaseGlobalLease(
            db,
            owner,
            mark.atMs === null ? null : mark.atMs + GLOBAL_SEND_SPACING_MS,
          ),
        ).pipe(
          Effect.catch(error =>
            Effect.logWarning('outbox lease release failed').pipe(
              Effect.annotateLogs({ operation: error.operation }),
            ),
          ),
        ),
      ),
    );
  });

/**
 * Drains eligible `pending` rows (decision → applicant → owner, oldest first), one send per
 * lease. Leaves remaining work for the cron sweep when the wait budget runs out.
 */
export const drainOutbox = (
  db: D1Database,
  config: AppConfig,
  options: DrainOptions,
): Effect.Effect<DrainSummary, DbError> =>
  Effect.gen(function* () {
    const startMs = yield* Clock.currentTimeMillis;
    const deadlineMs = startMs + options.allowWaitMs;
    const reclaimed = yield* reclaimStaleSending(db, startMs);
    const owner = crypto.randomUUID();
    const onlyApplicationId = options.onlyApplicationId ?? null;

    let attempted = 0;
    let sent = 0;
    let stoppedBy: DrainSummary['stoppedBy'] = 'maxJobs';

    while (attempted < options.maxJobs) {
      const nowMs = yield* Clock.currentTimeMillis;
      const candidate = yield* pickNextOutboxRow(db, nowMs, onlyApplicationId);
      if (candidate === null) {
        stoppedBy = 'empty';
        break;
      }
      if (!(yield* acquireLeaseWithin(db, owner, deadlineMs))) {
        stoppedBy = 'busy';
        break;
      }

      const mark: SendMark = { atMs: null };
      const outcome = yield* Effect.gen(function* () {
        // Re-pick under the lease: another isolate may have taken the candidate meanwhile.
        const leaseNow = yield* Clock.currentTimeMillis;
        const row = yield* pickNextOutboxRow(db, leaseNow, onlyApplicationId);
        if (row === null) {
          return 'empty' as const;
        }
        return yield* processRow(db, config, row, mark);
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() =>
            releaseGlobalLease(
              db,
              owner,
              mark.atMs === null ? null : mark.atMs + GLOBAL_SEND_SPACING_MS,
            ),
          ).pipe(
            Effect.catch(error =>
              Effect.logWarning('outbox lease release failed').pipe(
                Effect.annotateLogs({ operation: error.operation }),
              ),
            ),
          ),
        ),
      );

      if (outcome === 'empty') {
        stoppedBy = 'empty';
        break;
      }
      attempted += 1;
      if (outcome.sent) {
        sent += 1;
      }
    }

    return { reclaimed, attempted, sent, stoppedBy };
  });
