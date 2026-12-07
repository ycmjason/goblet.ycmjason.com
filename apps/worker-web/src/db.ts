/**
 * D1 repository: atomic application intake with quotas, decision commits, resend nonces, outbox
 * rows, and the single-row global send lease. Schema: `migrations/*.sql`.
 */
import {
  type ApplyRequest,
  type Arrangement,
  canonicalizeEmailForQuota,
  sanitizeRoleForApplicantEmail,
} from '@goblet/api';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import { deriveDecisionToken, sha256Hex } from './crypto';
import {
  type ApplicationOutcome,
  type ApplicationRecord,
  DECISION_TOKEN_TTL_MS,
  type OutboxKind,
  type OutboxRecord,
  type OutboxStatus,
  type RejectionReason,
} from './model';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const EMAIL_HOURLY_LIMIT = 10;
export const EMAIL_DAILY_LIMIT = 30;
export const IP_HOURLY_LIMIT = 10;

export class DbError extends Data.TaggedError('DbError')<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

const d1 = <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, DbError> =>
  Effect.tryPromise({ try: run, catch: cause => new DbError({ operation, cause }) });

// ---------------------------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------------------------

interface ApplicationRow {
  readonly id: string;
  readonly short_id: string;
  readonly submission_id: string;
  readonly created_at_ms: number;
  readonly applicant_email: string;
  readonly company: string;
  readonly sender_role: string;
  readonly role: string;
  readonly role_safe_applicant: string | null;
  readonly salary_gbp: number;
  readonly arrangement: Arrangement;
  readonly job_spec_url: string;
  readonly pitch: string;
  readonly is_real_job: number;
  readonly outcome: ApplicationOutcome;
  readonly rejection_reasons_json: string;
  readonly decision_token_expires_at_ms: number | null;
  readonly decided_at_ms: number | null;
  readonly custom_rejection_reason: string | null;
}

interface OutboxRow {
  readonly id: string;
  readonly application_id: string;
  readonly kind: OutboxKind;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly created_at_ms: number;
  readonly next_attempt_at_ms: number;
  readonly lease_until_ms: number | null;
  readonly sent_at_ms: number | null;
  readonly last_status_code: number | null;
  readonly last_error: string | null;
  readonly provider_message_id: string | null;
}

const REJECTION_REASONS: ReadonlySet<string> = new Set(['fictional', 'arrangement', 'salary']);

const parseReasons = (json: string): RejectionReason[] => {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (value): value is RejectionReason =>
        typeof value === 'string' && REJECTION_REASONS.has(value),
    );
  } catch {
    return [];
  }
};

export const toApplication = (row: ApplicationRow): ApplicationRecord => ({
  id: row.id,
  shortId: row.short_id,
  submissionId: row.submission_id,
  createdAtMs: row.created_at_ms,
  applicantEmail: row.applicant_email,
  company: row.company,
  senderRole: row.sender_role,
  role: row.role,
  roleSafeApplicant: row.role_safe_applicant,
  salaryGbp: row.salary_gbp,
  arrangement: row.arrangement,
  jobSpecUrl: row.job_spec_url,
  pitch: row.pitch,
  isRealJob: row.is_real_job === 1,
  outcome: row.outcome,
  rejectionReasons: parseReasons(row.rejection_reasons_json),
  decisionTokenExpiresAtMs: row.decision_token_expires_at_ms,
  decidedAtMs: row.decided_at_ms,
  customRejectionReason: row.custom_rejection_reason,
});

const toOutbox = (row: OutboxRow): OutboxRecord => ({
  id: row.id,
  applicationId: row.application_id,
  kind: row.kind,
  status: row.status,
  attempts: row.attempts,
  createdAtMs: row.created_at_ms,
  nextAttemptAtMs: row.next_attempt_at_ms,
  leaseUntilMs: row.lease_until_ms,
  sentAtMs: row.sent_at_ms,
  lastStatusCode: row.last_status_code,
  lastError: row.last_error,
  providerMessageId: row.provider_message_id,
});

const APPLICATION_COLUMNS = `id, short_id, submission_id, created_at_ms, applicant_email, company, sender_role, role,
  role_safe_applicant, salary_gbp, arrangement, job_spec_url, pitch, is_real_job, outcome,
  rejection_reasons_json, decision_token_expires_at_ms, decided_at_ms, custom_rejection_reason`;

const OUTBOX_COLUMNS = `id, application_id, kind, status, attempts, created_at_ms, next_attempt_at_ms,
  lease_until_ms, sent_at_ms, last_status_code, last_error, provider_message_id`;

// ---------------------------------------------------------------------------------------------
// Qualification
// ---------------------------------------------------------------------------------------------

export interface Qualification {
  readonly outcome: 'pending_review' | 'auto_rejected_fictional' | 'auto_rejected_criteria';
  readonly reasons: ReadonlyArray<RejectionReason>;
}

/** Fictional takes precedence; otherwise a real job must be fully remote AND meet the minimum. */
export const qualify = (
  request: Pick<ApplyRequest, 'isRealJob' | 'arrangement' | 'salaryGbp'>,
  minSalaryGbp: number,
): Qualification => {
  if (!request.isRealJob) {
    return { outcome: 'auto_rejected_fictional', reasons: ['fictional'] };
  }
  const reasons: RejectionReason[] = [];
  if (request.arrangement !== 'remote') {
    reasons.push('arrangement');
  }
  if (request.salaryGbp < minSalaryGbp) {
    reasons.push('salary');
  }
  return reasons.length === 0
    ? { outcome: 'pending_review', reasons: [] }
    : { outcome: 'auto_rejected_criteria', reasons };
};

// ---------------------------------------------------------------------------------------------
// Intake
// ---------------------------------------------------------------------------------------------

export type LimitScope = 'email' | 'ip' | 'capacity';

export type SubmitResult =
  | { readonly _tag: 'Inserted'; readonly application: ApplicationRecord }
  /** Same `submissionId` with an identical payload: idempotent replay of the stored row. */
  | { readonly _tag: 'Duplicate'; readonly applicantEmail: string }
  /** Same `submissionId` but edited fields: never pretend the edit was recorded. */
  | { readonly _tag: 'SubmissionIdConflict' }
  | { readonly _tag: 'Limited'; readonly scope: LimitScope };

export interface SubmitInput {
  readonly request: ApplyRequest;
  readonly nowMs: number;
  readonly minSalaryGbp: number;
  readonly hmacSecret: string;
  readonly ipHash: string;
  readonly maxDailyApplications: number;
}

interface SubmissionFingerprintRow {
  readonly applicant_email: string;
  readonly applicant_email_canonical: string;
  readonly company: string;
  readonly sender_role: string;
  readonly role: string;
  readonly salary_gbp: number;
  readonly arrangement: string;
  readonly job_spec_url: string;
  readonly pitch: string;
  readonly is_real_job: number;
}

const findBySubmissionId = (db: D1Database, submissionId: string) =>
  d1('findBySubmissionId', () =>
    db
      .prepare(
        `SELECT applicant_email, applicant_email_canonical, company, sender_role, role, salary_gbp,
          arrangement, job_spec_url, pitch, is_real_job
        FROM applications WHERE submission_id = ?`,
      )
      .bind(submissionId)
      .first<SubmissionFingerprintRow>(),
  );

/** Compares the stored row against a replayed request on its normalized core fields. */
export const isSameSubmission = (row: SubmissionFingerprintRow, request: ApplyRequest): boolean =>
  row.applicant_email_canonical === canonicalizeEmailForQuota(request.email) &&
  row.company === request.company &&
  row.sender_role === request.senderRole &&
  row.role === request.role &&
  row.salary_gbp === request.salaryGbp &&
  row.arrangement === request.arrangement &&
  row.job_spec_url === (request.jobSpecUrl ?? '') &&
  row.pitch === request.pitch &&
  row.is_real_job === (request.isRealJob ? 1 : 0);

const replayResult = (row: SubmissionFingerprintRow, request: ApplyRequest): SubmitResult =>
  isSameSubmission(row, request)
    ? { _tag: 'Duplicate', applicantEmail: row.applicant_email }
    : { _tag: 'SubmissionIdConflict' };

const isUniqueViolation = (cause: unknown): boolean =>
  cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message);

const classifyLimit = (
  db: D1Database,
  canonicalEmail: string,
  nowMs: number,
  maxDailyApplications: number,
): Effect.Effect<LimitScope, DbError> =>
  Effect.gen(function* () {
    const counts = yield* d1('classifyLimit', () =>
      db
        .prepare(
          `SELECT
            (SELECT COUNT(*) FROM applications WHERE created_at_ms > ?) AS total_day,
            (SELECT COUNT(*) FROM applications WHERE applicant_email_canonical = ? AND created_at_ms > ?) AS email_hour,
            (SELECT COUNT(*) FROM applications WHERE applicant_email_canonical = ? AND created_at_ms > ?) AS email_day`,
        )
        .bind(nowMs - DAY_MS, canonicalEmail, nowMs - HOUR_MS, canonicalEmail, nowMs - DAY_MS)
        .first<{ total_day: number; email_hour: number; email_day: number }>(),
    );
    if (counts === null) {
      return 'ip';
    }
    if (counts.total_day >= maxDailyApplications) {
      return 'capacity';
    }
    if (counts.email_hour >= EMAIL_HOURLY_LIMIT || counts.email_day >= EMAIL_DAILY_LIMIT) {
      return 'email';
    }
    return 'ip';
  });

/**
 * Idempotent, quota-guarded insert of an application plus its `applicant` and `owner` outbox
 * rows in one D1 batch (one SQLite transaction). Never touches quota for a duplicate
 * `submissionId`.
 */
export const submitApplicationAtomic = (
  db: D1Database,
  input: SubmitInput,
): Effect.Effect<SubmitResult, DbError> =>
  Effect.gen(function* () {
    const { request, nowMs } = input;
    const existing = yield* findBySubmissionId(db, request.submissionId);
    if (existing !== null) {
      return replayResult(existing, request);
    }

    const id = crypto.randomUUID();
    const shortId = id.slice(0, 6);
    const canonicalEmail = canonicalizeEmailForQuota(request.email);
    const roleSafeApplicant = sanitizeRoleForApplicantEmail(request.role);
    const qualification = qualify(request, input.minSalaryGbp);

    let tokenHash: string | null = null;
    let tokenExpiresAtMs: number | null = null;
    if (qualification.outcome === 'pending_review') {
      const token = yield* Effect.promise(() => deriveDecisionToken(input.hmacSecret, id));
      tokenHash = yield* Effect.promise(() => sha256Hex(token));
      tokenExpiresAtMs = nowMs + DECISION_TOKEN_TTL_MS;
    }

    const insertApplication = db
      .prepare(
        `INSERT INTO applications (
          id, short_id, submission_id, created_at_ms, applicant_email, applicant_email_canonical,
          company, sender_role, role, role_safe_applicant, salary_gbp, arrangement, job_spec_url,
          pitch, is_real_job, outcome, rejection_reasons_json, decision_token_hash,
          decision_token_expires_at_ms, ip_hash
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE
          (SELECT COUNT(*) FROM applications WHERE applicant_email_canonical = ? AND created_at_ms > ?) < ?
          AND (SELECT COUNT(*) FROM applications WHERE applicant_email_canonical = ? AND created_at_ms > ?) < ?
          AND (SELECT COUNT(*) FROM applications WHERE ip_hash = ? AND created_at_ms > ?) < ?
          AND (SELECT COUNT(*) FROM applications WHERE created_at_ms > ?) < ?`,
      )
      .bind(
        id,
        shortId,
        request.submissionId,
        nowMs,
        request.email,
        canonicalEmail,
        request.company,
        request.senderRole,
        request.role,
        roleSafeApplicant,
        request.salaryGbp,
        request.arrangement,
        request.jobSpecUrl ?? '',
        request.pitch,
        request.isRealJob ? 1 : 0,
        qualification.outcome,
        JSON.stringify(qualification.reasons),
        tokenHash,
        tokenExpiresAtMs,
        input.ipHash,
        canonicalEmail,
        nowMs - HOUR_MS,
        EMAIL_HOURLY_LIMIT,
        canonicalEmail,
        nowMs - DAY_MS,
        EMAIL_DAILY_LIMIT,
        input.ipHash,
        nowMs - HOUR_MS,
        IP_HOURLY_LIMIT,
        nowMs - DAY_MS,
        input.maxDailyApplications,
      );

    const insertOutbox = (kind: OutboxKind) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO email_outbox
            (id, application_id, kind, status, attempts, created_at_ms, next_attempt_at_ms)
          SELECT ?, id, ?, 'pending', 0, ?, ? FROM applications WHERE id = ?`,
        )
        .bind(crypto.randomUUID(), kind, nowMs, nowMs, id);

    const batch = yield* d1('submitApplication', () =>
      db.batch([insertApplication, insertOutbox('applicant'), insertOutbox('owner')]),
    ).pipe(
      Effect.catchTag('DbError', error =>
        isUniqueViolation(error.cause)
          ? findBySubmissionId(db, request.submissionId).pipe(
              Effect.flatMap(row =>
                row === null ? Effect.fail(error) : Effect.succeed(replayResult(row, request)),
              ),
            )
          : Effect.fail(error),
      ),
    );

    if (!Array.isArray(batch)) {
      return batch;
    }

    if ((batch[0]?.meta.changes ?? 0) === 0) {
      const scope = yield* classifyLimit(db, canonicalEmail, nowMs, input.maxDailyApplications);
      return { _tag: 'Limited', scope } as const;
    }

    const application: ApplicationRecord = {
      id,
      shortId,
      submissionId: request.submissionId,
      createdAtMs: nowMs,
      applicantEmail: request.email,
      company: request.company,
      senderRole: request.senderRole,
      role: request.role,
      roleSafeApplicant,
      salaryGbp: request.salaryGbp,
      arrangement: request.arrangement,
      jobSpecUrl: request.jobSpecUrl ?? '',
      pitch: request.pitch,
      isRealJob: request.isRealJob,
      outcome: qualification.outcome,
      rejectionReasons: qualification.reasons,
      decisionTokenExpiresAtMs: tokenExpiresAtMs,
      decidedAtMs: null,
      customRejectionReason: null,
    };
    return { _tag: 'Inserted', application } as const;
  });

// ---------------------------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------------------------

export const getApplicationById = (
  db: D1Database,
  id: string,
): Effect.Effect<ApplicationRecord | null, DbError> =>
  d1('getApplicationById', () =>
    db
      .prepare(`SELECT ${APPLICATION_COLUMNS} FROM applications WHERE id = ?`)
      .bind(id)
      .first<ApplicationRow>(),
  ).pipe(Effect.map(row => (row === null ? null : toApplication(row))));

export interface DecisionLookup {
  readonly application: ApplicationRecord;
  readonly decisionOutbox: OutboxRecord | null;
}

export const findApplicationByTokenHash = (
  db: D1Database,
  tokenHash: string,
): Effect.Effect<DecisionLookup | null, DbError> =>
  Effect.gen(function* () {
    const row = yield* d1('findByTokenHash', () =>
      db
        .prepare(`SELECT ${APPLICATION_COLUMNS} FROM applications WHERE decision_token_hash = ?`)
        .bind(tokenHash)
        .first<ApplicationRow>(),
    );
    if (row === null) {
      return null;
    }
    const outbox = yield* d1('findDecisionOutbox', () =>
      db
        .prepare(
          `SELECT ${OUTBOX_COLUMNS} FROM email_outbox WHERE application_id = ? AND kind = 'decision'`,
        )
        .bind(row.id)
        .first<OutboxRow>(),
    );
    return {
      application: toApplication(row),
      decisionOutbox: outbox === null ? null : toOutbox(outbox),
    };
  });

// ---------------------------------------------------------------------------------------------
// Decisions & resend
// ---------------------------------------------------------------------------------------------

export interface CommitDecisionInput {
  readonly tokenHash: string;
  readonly outcome: 'accepted' | 'rejected';
  readonly nowMs: number;
  readonly customRejectionReason: string | null;
}

/**
 * Records a decision exactly once (only from `pending_review`, only before expiry) and enqueues
 * the `decision` email in the same transaction. Returns whether this call won.
 */
export const commitDecisionAtomic = (
  db: D1Database,
  input: CommitDecisionInput,
): Effect.Effect<boolean, DbError> =>
  Effect.gen(function* () {
    const reason = input.outcome === 'rejected' ? input.customRejectionReason : null;
    const results = yield* d1('commitDecision', () =>
      db.batch([
        db
          .prepare(
            `UPDATE applications SET outcome = ?, decided_at_ms = ?, custom_rejection_reason = ?
            WHERE decision_token_hash = ? AND outcome = 'pending_review'
              AND decision_token_expires_at_ms > ?`,
          )
          .bind(input.outcome, input.nowMs, reason, input.tokenHash, input.nowMs),
        db
          .prepare(
            `INSERT OR IGNORE INTO email_outbox
              (id, application_id, kind, status, attempts, created_at_ms, next_attempt_at_ms)
            SELECT ?, id, 'decision', 'pending', 0, ?, ? FROM applications
            WHERE decision_token_hash = ? AND outcome = ? AND decided_at_ms = ?`,
          )
          .bind(
            crypto.randomUUID(),
            input.nowMs,
            input.nowMs,
            input.tokenHash,
            input.outcome,
            input.nowMs,
          ),
      ]),
    );
    return (results[0]?.meta.changes ?? 0) > 0;
  });

/** Stores the SHA-256 of a freshly issued one-time resend nonce (replacing any previous one). */
export const issueResendNonce = (
  db: D1Database,
  applicationId: string,
  nonceHash: string,
): Effect.Effect<void, DbError> =>
  d1('issueResendNonce', () =>
    db
      .prepare('UPDATE applications SET resend_nonce_hash = ? WHERE id = ?')
      .bind(nonceHash, applicationId)
      .run(),
  ).pipe(Effect.asVoid);

export interface ConsumeResendInput {
  readonly applicationId: string;
  readonly nonceHash: string;
  readonly nowMs: number;
}

/**
 * Requeues a failed/uncertain `decision` row only when the nonce matches, then burns the nonce —
 * both in one transaction, so an invalid or replayed nonce can never requeue.
 */
export const consumeResendAndRequeueAtomic = (
  db: D1Database,
  input: ConsumeResendInput,
): Effect.Effect<{ readonly requeued: boolean; readonly nonceAccepted: boolean }, DbError> =>
  Effect.gen(function* () {
    const results = yield* d1('consumeResend', () =>
      db.batch([
        db
          .prepare(
            `UPDATE email_outbox
            SET status = 'pending', attempts = 0, next_attempt_at_ms = ?, lease_until_ms = NULL,
              last_error = NULL, last_status_code = NULL
            WHERE application_id = ? AND kind = 'decision'
              AND status IN ('uncertain', 'undeliverable', 'dead')
              AND EXISTS (
                SELECT 1 FROM applications
                WHERE id = ? AND resend_nonce_hash IS NOT NULL AND resend_nonce_hash = ?
                  AND decision_token_expires_at_ms > ?
              )`,
          )
          .bind(
            input.nowMs,
            input.applicationId,
            input.applicationId,
            input.nonceHash,
            input.nowMs,
          ),
        db
          .prepare(
            `UPDATE applications SET resend_nonce_hash = NULL
            WHERE id = ? AND resend_nonce_hash IS NOT NULL AND resend_nonce_hash = ?`,
          )
          .bind(input.applicationId, input.nonceHash),
      ]),
    );
    return {
      requeued: (results[0]?.meta.changes ?? 0) > 0,
      nonceAccepted: (results[1]?.meta.changes ?? 0) > 0,
    };
  });

/** Drops IP hashes older than 24 hours (only needed for the 1-hour IP quota). */
export const purgeExpiredIpHashes = (
  db: D1Database,
  nowMs: number,
): Effect.Effect<number, DbError> =>
  d1('purgeIpHashes', () =>
    db
      .prepare(
        'UPDATE applications SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at_ms < ?',
      )
      .bind(nowMs - DAY_MS)
      .run(),
  ).pipe(Effect.map(result => result.meta.changes ?? 0));

// ---------------------------------------------------------------------------------------------
// Outbox rows & global lease
// ---------------------------------------------------------------------------------------------

export const MAX_ATTEMPTS = 6;

/** Stale `sending` rows: decision mail becomes `uncertain` (ambiguous), others retry or die. */
export const reclaimStaleSending = (
  db: D1Database,
  nowMs: number,
): Effect.Effect<number, DbError> =>
  d1('reclaimStale', () =>
    db
      .prepare(
        `UPDATE email_outbox
        SET status = CASE
              WHEN kind = 'decision' THEN 'uncertain'
              WHEN attempts >= ? THEN 'dead'
              ELSE 'pending'
            END,
          next_attempt_at_ms = ?, lease_until_ms = NULL,
          last_error = 'Lease expired while sending; delivery state unknown.'
        WHERE status = 'sending' AND lease_until_ms IS NOT NULL AND lease_until_ms <= ?`,
      )
      .bind(MAX_ATTEMPTS, nowMs, nowMs)
      .run(),
  ).pipe(Effect.map(result => result.meta.changes ?? 0));

export const pickNextOutboxRow = (
  db: D1Database,
  nowMs: number,
  onlyApplicationId: string | null,
): Effect.Effect<OutboxRecord | null, DbError> =>
  d1('pickNextOutbox', () =>
    db
      .prepare(
        `SELECT ${OUTBOX_COLUMNS} FROM email_outbox
        WHERE status = 'pending' AND next_attempt_at_ms <= ?
          AND (? IS NULL OR application_id = ?)
        ORDER BY CASE kind WHEN 'decision' THEN 0 WHEN 'applicant' THEN 1 ELSE 2 END,
          created_at_ms, id
        LIMIT 1`,
      )
      .bind(nowMs, onlyApplicationId, onlyApplicationId)
      .first<OutboxRow>(),
  ).pipe(Effect.map(row => (row === null ? null : toOutbox(row))));

export const claimOutboxRow = (
  db: D1Database,
  id: string,
  expectedAttempts: number,
  leaseUntilMs: number,
): Effect.Effect<boolean, DbError> =>
  d1('claimOutbox', () =>
    db
      .prepare(
        `UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, lease_until_ms = ?
        WHERE id = ? AND status = 'pending' AND attempts = ?`,
      )
      .bind(leaseUntilMs, id, expectedAttempts)
      .run(),
  ).pipe(Effect.map(result => (result.meta.changes ?? 0) > 0));

export type OutboxUpdate =
  | {
      readonly _tag: 'Sent';
      readonly nowMs: number;
      readonly providerMessageId: string | null;
    }
  | {
      readonly _tag: 'Final';
      readonly status: 'undeliverable' | 'uncertain' | 'dead';
      readonly statusCode: number | null;
      readonly error: string;
    }
  | {
      readonly _tag: 'Retry';
      readonly nextAttemptAtMs: number;
      readonly statusCode: number | null;
      readonly error: string;
    };

/** Identifies one claim of a row: a stale claimant can never overwrite a newer attempt. */
export interface OutboxClaim {
  readonly id: string;
  readonly attempts: number;
  readonly leaseUntilMs: number;
}

const CLAIM_FENCE = "WHERE id = ? AND status = 'sending' AND attempts = ? AND lease_until_ms = ?";

export const updateOutboxRow = (
  db: D1Database,
  claim: OutboxClaim,
  update: OutboxUpdate,
): Effect.Effect<boolean, DbError> => {
  const fence = [claim.id, claim.attempts, claim.leaseUntilMs] as const;
  let statement: D1PreparedStatement;
  if (update._tag === 'Sent') {
    statement = db
      .prepare(
        `UPDATE email_outbox SET status = 'sent', sent_at_ms = ?, provider_message_id = ?,
          lease_until_ms = NULL, last_error = NULL
        ${CLAIM_FENCE}`,
      )
      .bind(update.nowMs, update.providerMessageId, ...fence);
  } else if (update._tag === 'Final') {
    statement = db
      .prepare(
        `UPDATE email_outbox SET status = ?, last_status_code = ?, last_error = ?,
          lease_until_ms = NULL
        ${CLAIM_FENCE}`,
      )
      .bind(update.status, update.statusCode, update.error, ...fence);
  } else {
    statement = db
      .prepare(
        `UPDATE email_outbox SET status = 'pending', next_attempt_at_ms = ?,
          last_status_code = ?, last_error = ?, lease_until_ms = NULL
        ${CLAIM_FENCE}`,
      )
      .bind(update.nextAttemptAtMs, update.statusCode, update.error, ...fence);
  }
  return d1('updateOutbox', () => statement.run()).pipe(
    Effect.map(result => (result.meta.changes ?? 0) > 0),
  );
};

export interface OutboxMeta {
  readonly nextSendAfterMs: number;
  readonly leaseUntilMs: number;
}

export const tryAcquireGlobalLease = (
  db: D1Database,
  owner: string,
  nowMs: number,
  leaseMs: number,
): Effect.Effect<boolean, DbError> =>
  d1('acquireLease', () =>
    db
      .prepare(
        `UPDATE outbox_meta SET lease_owner = ?, lease_until_ms = ?
        WHERE id = 1 AND lease_until_ms <= ? AND next_send_after_ms <= ?`,
      )
      .bind(owner, nowMs + leaseMs, nowMs, nowMs)
      .run(),
  ).pipe(Effect.map(result => (result.meta.changes ?? 0) > 0));

export const readOutboxMeta = (db: D1Database): Effect.Effect<OutboxMeta, DbError> =>
  d1('readOutboxMeta', () =>
    db
      .prepare('SELECT next_send_after_ms, lease_until_ms FROM outbox_meta WHERE id = 1')
      .first<{ next_send_after_ms: number; lease_until_ms: number }>(),
  ).pipe(
    Effect.map(row => ({
      nextSendAfterMs: row?.next_send_after_ms ?? 0,
      leaseUntilMs: row?.lease_until_ms ?? 0,
    })),
  );

/** Releases the lease; `nextSendAfterMs` is only pushed forward (never backwards). */
export const releaseGlobalLease = (
  db: D1Database,
  owner: string,
  nextSendAfterMs: number | null,
): Effect.Effect<void, DbError> =>
  d1('releaseLease', () =>
    db
      .prepare(
        `UPDATE outbox_meta
        SET lease_owner = NULL, lease_until_ms = 0,
          next_send_after_ms = MAX(next_send_after_ms, COALESCE(?, 0))
        WHERE id = 1 AND lease_owner = ?`,
      )
      .bind(nextSendAfterMs, owner)
      .run(),
  ).pipe(Effect.asVoid);
