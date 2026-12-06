-- Initial schema for The Goblet of Fire (`goblet.ycmjason.com`).
-- Plaintext decision tokens are never stored; tokens are derived via HMAC-SHA256 from `HMAC_SECRET`
-- and matched against SHA-256 digests in `decision_token_hash`.

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY NOT NULL,
  short_id TEXT NOT NULL,
  submission_id TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL,
  applicant_email TEXT NOT NULL,
  applicant_email_canonical TEXT NOT NULL,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  role_safe_applicant TEXT,
  salary_gbp INTEGER NOT NULL,
  arrangement TEXT NOT NULL CHECK (arrangement IN ('remote', 'hybrid', 'onsite')),
  tech_stack TEXT NOT NULL DEFAULT '',
  pitch TEXT NOT NULL,
  is_real_job INTEGER NOT NULL CHECK (is_real_job IN (0, 1)),
  outcome TEXT NOT NULL CHECK (
    outcome IN (
      'pending_review',
      'auto_rejected_fictional',
      'auto_rejected_criteria',
      'accepted',
      'rejected'
    )
  ),
  rejection_reasons_json TEXT NOT NULL DEFAULT '[]',
  decision_token_hash TEXT UNIQUE,
  decision_token_expires_at_ms INTEGER,
  decided_at_ms INTEGER,
  custom_rejection_reason TEXT,
  resend_nonce_hash TEXT,
  ip_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_applications_token_hash
  ON applications (decision_token_hash)
  WHERE decision_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_applications_email_canon_created
  ON applications (applicant_email_canonical, created_at_ms);

CREATE INDEX IF NOT EXISTS idx_applications_ip_created
  ON applications (ip_hash, created_at_ms)
  WHERE ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_applications_created
  ON applications (created_at_ms);

CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('applicant', 'owner', 'decision')),
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'sending', 'sent', 'uncertain', 'undeliverable', 'dead')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at_ms INTEGER NOT NULL,
  next_attempt_at_ms INTEGER NOT NULL,
  lease_until_ms INTEGER,
  sent_at_ms INTEGER,
  last_status_code INTEGER,
  last_error TEXT,
  provider_message_id TEXT,
  UNIQUE (application_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_outbox_drain
  ON email_outbox (status, next_attempt_at_ms, created_at_ms);

CREATE TABLE IF NOT EXISTS outbox_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_send_after_ms INTEGER NOT NULL DEFAULT 0,
  lease_until_ms INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT
);

INSERT OR IGNORE INTO outbox_meta (id, next_send_after_ms, lease_until_ms, lease_owner)
VALUES (1, 0, 0, NULL);
