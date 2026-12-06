import { type ApplyRequest, ApplyRequestSchema } from '@goblet/api';
import * as Schema from 'effect/Schema';
import { describe, expect, it } from 'vitest';
import { type AppConfig, ConfigError, parseAppConfig } from './config';
import { deriveDecisionToken, sha256Hex } from './crypto';
import {
  claimOutboxRow,
  commitDecisionAtomic,
  reclaimStaleSending,
  submitApplicationAtomic,
  updateOutboxRow,
} from './db';
import {
  drainOutbox,
  GLOBAL_LEASE_MS,
  GLOBAL_SEND_SPACING_MS,
  MAX_ATTEMPTS,
  RETRY_BACKOFF_MS,
} from './outbox';
import {
  applyBody,
  type Harness,
  makeHarness,
  sentMails,
  TEST_BOOKING_URL,
  TEST_HMAC_SECRET,
  TEST_MIN_SALARY,
} from './test-harness';

const configOf = (harness: Harness): AppConfig => {
  const config = parseAppConfig(harness.env);
  if (config instanceof ConfigError) {
    throw new Error('test config invalid');
  }
  return config;
};

const insert = async (harness: Harness, overrides: Parameters<typeof applyBody>[0] = {}) => {
  const request: ApplyRequest = Schema.decodeUnknownSync(ApplyRequestSchema)(applyBody(overrides));
  const result = await harness.run(
    submitApplicationAtomic(harness.db.asD1(), {
      request,
      nowMs: harness.clock.now,
      minSalaryGbp: Number(TEST_MIN_SALARY),
      hmacSecret: TEST_HMAC_SECRET,
      ipHash: `ip-${overrides.email ?? 'default'}`,
      maxDailyApplications: 150,
    }),
  );
  if (result._tag !== 'Inserted') {
    throw new Error(`insert failed: ${result._tag}`);
  }
  return result.application;
};

const drain = (harness: Harness, options: Partial<Parameters<typeof drainOutbox>[2]> = {}) =>
  harness.run(
    drainOutbox(harness.db.asD1(), configOf(harness), {
      maxJobs: 20,
      allowWaitMs: 60_000,
      ...options,
    }),
  );

interface OutboxRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  next_attempt_at_ms: number;
  last_status_code: number | null;
  provider_message_id: string | null;
}

const outbox = (harness: Harness) =>
  harness.db.query<OutboxRow>('SELECT * FROM email_outbox ORDER BY created_at_ms, kind');

describe('drainOutbox', () => {
  it('spaces every send at least 2 seconds apart via the global lease', async () => {
    const harness = makeHarness();
    await insert(harness, { email: 'a@example.com' });
    await insert(harness, { email: 'b@example.com' });
    await insert(harness, { email: 'c@example.com' });
    const summary = await drain(harness);
    expect(summary).toMatchObject({ attempted: 6, sent: 6, stoppedBy: 'empty' });
    const times = harness.fetch.mailCalls().map(call => call.atMs);
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(GLOBAL_SEND_SPACING_MS);
    }
    const meta = harness.db.one<{ lease_owner: string | null; lease_until_ms: number }>(
      'SELECT lease_owner, lease_until_ms FROM outbox_meta',
    );
    expect(meta).toEqual({ lease_owner: null, lease_until_ms: 0 });
  });

  it('prioritises decision, then applicant, then owner mail', async () => {
    const harness = makeHarness({ BOOKING_URL: TEST_BOOKING_URL });
    const app = await insert(harness);
    const token = await deriveDecisionToken(TEST_HMAC_SECRET, app.id);
    await harness.run(
      commitDecisionAtomic(harness.db.asD1(), {
        tokenHash: await sha256Hex(token),
        outcome: 'accepted',
        nowMs: harness.clock.now,
        customRejectionReason: null,
      }),
    );
    await drain(harness);
    const mails = sentMails(harness);
    expect(mails.map(mail => mail.subject)).toEqual([
      '🦉 Your application to Jason Yu - selected',
      '🦉 Your application to Jason Yu - under review',
      expect.stringMatching(/^🦉 \[Goblet - Application\]/),
    ]);
    expect(mails[0]?.text).toContain(TEST_BOOKING_URL);
    expect(mails[1]?.text).not.toContain(TEST_BOOKING_URL);
    expect(mails[2]?.text).not.toContain(TEST_BOOKING_URL);
  });

  it('marks 200 sent (with provider id) and a rejected applicant recipient undeliverable', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push(
      { kind: 'status', status: 500, body: '550 recipient rejected' },
      { kind: 'status', status: 200, body: JSON.stringify({ id: 'fe-123' }) },
    );
    await insert(harness);
    await drain(harness);
    const [applicant, owner] = outbox(harness);
    expect(applicant).toMatchObject({ status: 'undeliverable', last_status_code: 500 });
    expect(owner).toMatchObject({ status: 'sent', provider_message_id: 'fe-123' });
  });

  it('retries a generic 500, and any 400/500 on owner mail, instead of giving up', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push(
      { kind: 'status', status: 500, body: 'Internal Server Error' },
      { kind: 'status', status: 400, body: 'Invalid recipient' },
    );
    await insert(harness);
    await drain(harness);
    const [applicant, owner] = outbox(harness);
    expect(applicant).toMatchObject({ status: 'pending', attempts: 1, last_status_code: 500 });
    expect(owner).toMatchObject({ status: 'pending', attempts: 1, last_status_code: 400 });
  });

  it('marks decision mail uncertain on 502/504 but retries other decision HTTP errors', async () => {
    for (const [status, expected] of [
      [502, 'uncertain'],
      [504, 'uncertain'],
      [503, 'pending'],
    ] as const) {
      const harness = makeHarness();
      const app = await insert(harness);
      harness.db.run("UPDATE email_outbox SET status = 'sent'");
      const token = await deriveDecisionToken(TEST_HMAC_SECRET, app.id);
      await harness.run(
        commitDecisionAtomic(harness.db.asD1(), {
          tokenHash: await sha256Hex(token),
          outcome: 'accepted',
          nowMs: harness.clock.now,
          customRejectionReason: null,
        }),
      );
      harness.fetch.mailReplies.push({ kind: 'status', status });
      await drain(harness, { maxJobs: 1 });
      expect(outbox(harness).find(row => row.kind === 'decision')?.status, String(status)).toBe(
        expected,
      );
    }
  });

  it('retries 401 with backoff and marks dead after MAX_ATTEMPTS', async () => {
    const harness = makeHarness();
    await insert(harness);
    harness.db.run("UPDATE email_outbox SET status = 'sent' WHERE kind = 'owner'");
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      harness.fetch.mailReplies.push({ kind: 'status', status: attempt === 1 ? 401 : 503 });
      const before = harness.clock.now;
      await drain(harness, { maxJobs: 1 });
      const [row] = outbox(harness);
      expect(row?.attempts).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) {
        expect(row?.status).toBe('pending');
        const delay = (row?.next_attempt_at_ms ?? 0) - before;
        const base = RETRY_BACKOFF_MS[attempt - 1] ?? 0;
        expect(delay).toBeGreaterThanOrEqual(base * 0.8 - 5_000);
        expect(delay).toBeLessThanOrEqual(base * 1.2 + 5_000);
        harness.clock.advance(delay + 1);
      } else {
        expect(row?.status).toBe('dead');
      }
    }
    expect(harness.fetch.mailCalls()).toHaveLength(MAX_ATTEMPTS);
  });

  it('retries a network failure on automatic mail but marks decision mail uncertain', async () => {
    const harness = makeHarness();
    const app = await insert(harness);
    harness.fetch.mailReplies.push({ kind: 'hang' });
    await drain(harness, { maxJobs: 1 });
    expect(outbox(harness).find(row => row.kind === 'applicant')).toMatchObject({
      status: 'pending',
      attempts: 1,
    });

    const token = await deriveDecisionToken(TEST_HMAC_SECRET, app.id);
    await harness.run(
      commitDecisionAtomic(harness.db.asD1(), {
        tokenHash: await sha256Hex(token),
        outcome: 'rejected',
        nowMs: harness.clock.now,
        customRejectionReason: null,
      }),
    );
    harness.fetch.mailReplies.push({
      kind: 'throw',
      error: new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    });
    await drain(harness, { maxJobs: 1 });
    expect(outbox(harness).find(row => row.kind === 'decision')).toMatchObject({
      status: 'uncertain',
      attempts: 1,
    });
  });

  it('reclaims stale sending rows: decision → uncertain, others → pending', async () => {
    const harness = makeHarness();
    const app = await insert(harness);
    const token = await deriveDecisionToken(TEST_HMAC_SECRET, app.id);
    await harness.run(
      commitDecisionAtomic(harness.db.asD1(), {
        tokenHash: await sha256Hex(token),
        outcome: 'accepted',
        nowMs: harness.clock.now,
        customRejectionReason: null,
      }),
    );
    harness.db.run(
      "UPDATE email_outbox SET status = 'sending', attempts = 1, lease_until_ms = ? WHERE kind IN ('decision', 'applicant')",
      harness.clock.now - 1,
    );
    harness.db.run("UPDATE email_outbox SET status = 'sent' WHERE kind = 'owner'");
    await drain(harness, { maxJobs: 0 });
    const byKind = Object.fromEntries(outbox(harness).map(row => [row.kind, row.status]));
    expect(byKind).toEqual({ applicant: 'pending', owner: 'sent', decision: 'uncertain' });
  });

  it('keeps #4a decision links identical across retries and matching the stored hash', async () => {
    const harness = makeHarness();
    const app = await insert(harness);
    harness.db.run("UPDATE email_outbox SET status = 'sent' WHERE kind = 'applicant'");
    harness.fetch.mailReplies.push({ kind: 'status', status: 429 });
    await drain(harness, { maxJobs: 1 });
    harness.clock.advance(80_000);
    await drain(harness, { maxJobs: 1 });
    const [first, second] = sentMails(harness);
    const urlOf = (html: string) => /href="(https:[^"]+\/decide\/[^"]+\/accept)"/.exec(html)?.[1];
    expect(urlOf(first?.html ?? '')).toBeDefined();
    expect(urlOf(first?.html ?? '')).toBe(urlOf(second?.html ?? ''));
    const token = /\/decide\/([^/]+)\/accept/.exec(urlOf(first?.html ?? '') ?? '')?.[1] ?? '';
    const stored = harness.db.one<{ decision_token_hash: string }>(
      'SELECT decision_token_hash FROM applications WHERE id = ?',
      app.id,
    );
    expect(stored?.decision_token_hash).toBe(await sha256Hex(token));
  });

  it('still enforces send spacing when recording the send result fails', async () => {
    const harness = makeHarness();
    await insert(harness);
    harness.db.failWhen = sql => sql.includes("SET status = 'sent'");
    await expect(drain(harness, { maxJobs: 1 })).rejects.toBeDefined();
    const sentAt = harness.fetch.mailCalls()[0]?.atMs ?? 0;
    expect(harness.db.one('SELECT lease_owner, next_send_after_ms FROM outbox_meta')).toEqual({
      lease_owner: null,
      next_send_after_ms: sentAt + GLOBAL_SEND_SPACING_MS,
    });
  });

  it('fences result writes to the exact claim so a stale claimant cannot overwrite', async () => {
    expect(GLOBAL_LEASE_MS).toBe(35_000);
    const harness = makeHarness();
    await insert(harness);
    const db = harness.db.asD1();
    const [row] = outbox(harness);
    const id = row?.id ?? '';
    const now = harness.clock.now;
    expect(await harness.run(claimOutboxRow(db, id, 0, now + 1))).toBe(true);
    harness.clock.advance(10);
    await harness.run(reclaimStaleSending(db, harness.clock.now));
    expect(await harness.run(claimOutboxRow(db, id, 0, now + 99))).toBe(false);
    expect(await harness.run(claimOutboxRow(db, id, 1, now + 99))).toBe(true);
    const sent = { _tag: 'Sent', nowMs: now, providerMessageId: 'x' } as const;
    expect(
      await harness.run(updateOutboxRow(db, { id, attempts: 1, leaseUntilMs: now + 1 }, sent)),
    ).toBe(false);
    expect(harness.db.one('SELECT status, attempts FROM email_outbox WHERE id = ?', id)).toEqual({
      status: 'sending',
      attempts: 2,
    });
    expect(
      await harness.run(updateOutboxRow(db, { id, attempts: 2, leaseUntilMs: now + 99 }, sent)),
    ).toBe(true);
  });

  it('leaves work for cron when another isolate holds the lease beyond the wait budget', async () => {
    const harness = makeHarness();
    await insert(harness);
    harness.db.run(
      "UPDATE outbox_meta SET lease_owner = 'other', lease_until_ms = ?",
      harness.clock.now + 20_000,
    );
    const summary = await drain(harness, { allowWaitMs: 1_000 });
    expect(summary.stoppedBy).toBe('busy');
    expect(harness.fetch.mailCalls()).toHaveLength(0);
    expect(harness.db.one('SELECT lease_owner FROM outbox_meta')).toEqual({ lease_owner: 'other' });
  });

  it('only drains the requested application when onlyApplicationId is set', async () => {
    const harness = makeHarness();
    await insert(harness, { email: 'first@example.com' });
    const second = await insert(harness, { email: 'second@example.com' });
    await drain(harness, { onlyApplicationId: second.id });
    expect(
      sentMails(harness)
        .filter(mail => mail.to !== 'me@ycmjason.com')
        .map(mail => mail.to),
    ).toEqual(['second@example.com']);
  });
});
