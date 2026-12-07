-- Add `sender_role` (who is reaching out) and optional `job_spec_url`, replacing `tech_stack`
-- on the application form. Keep `tech_stack` untouched so existing rows remain intact and this
-- additive migration can be applied before deploying the updated Worker bundle.

ALTER TABLE applications ADD COLUMN sender_role TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN job_spec_url TEXT NOT NULL DEFAULT '';
