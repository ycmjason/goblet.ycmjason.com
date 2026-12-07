/**
 * Domain types shared by the D1 repository, outbox, email templates, and decision pages.
 */
import type { Arrangement } from '@goblet/api';

export type ApplicationOutcome =
  | 'pending_review'
  | 'auto_rejected_fictional'
  | 'auto_rejected_criteria'
  | 'accepted'
  | 'rejected';

export type RejectionReason = 'fictional' | 'arrangement' | 'salary';

export type OutboxKind = 'applicant' | 'owner' | 'decision';

export type OutboxStatus = 'pending' | 'sending' | 'sent' | 'uncertain' | 'undeliverable' | 'dead';

export interface ApplicationRecord {
  readonly id: string;
  readonly shortId: string;
  readonly submissionId: string;
  readonly createdAtMs: number;
  readonly applicantEmail: string;
  readonly company: string;
  readonly senderRole: string;
  readonly role: string;
  readonly roleSafeApplicant: string | null;
  readonly salaryGbp: number;
  readonly arrangement: Arrangement;
  readonly jobSpecUrl: string;
  readonly pitch: string;
  readonly isRealJob: boolean;
  readonly outcome: ApplicationOutcome;
  readonly rejectionReasons: ReadonlyArray<RejectionReason>;
  readonly decisionTokenExpiresAtMs: number | null;
  readonly decidedAtMs: number | null;
  readonly customRejectionReason: string | null;
}

export interface OutboxRecord {
  readonly id: string;
  readonly applicationId: string;
  readonly kind: OutboxKind;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly nextAttemptAtMs: number;
  readonly leaseUntilMs: number | null;
  readonly sentAtMs: number | null;
  readonly lastStatusCode: number | null;
  readonly lastError: string | null;
  readonly providerMessageId: string | null;
}

/** Decision links stay valid for 90 days after the application is received. */
export const DECISION_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
