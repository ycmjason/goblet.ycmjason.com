import { MAX_REQUEST_BYTES } from '@goblet/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearDevEmails } from './mail';
import {
  applyBody,
  callWorker,
  makeHarness,
  sentMails,
  submit,
  TEST_MIN_SALARY,
  TEST_ORIGIN,
} from './test-harness';

const HOUR = 3_600_000;

interface AppRow {
  outcome: string;
  rejection_reasons_json: string;
  decision_token_hash: string | null;
  ip_hash: string | null;
  applicant_email: string;
}

const rows = (harness: ReturnType<typeof makeHarness>) =>
  harness.db.query<AppRow>('SELECT * FROM applications ORDER BY created_at_ms');

describe('POST /api/apply — uniform receipt', () => {
  it.each([
    ['qualifying', {}, 'pending_review'],
    ['below minimum', { salaryGbp: 50_000 }, 'auto_rejected_criteria'],
    ['hybrid', { arrangement: 'hybrid' as const }, 'auto_rejected_criteria'],
    ['fictional', { isRealJob: false, salaryGbp: 1 }, 'auto_rejected_fictional'],
  ])('returns the same 200 receipt for a %s application', async (_label, overrides, outcome) => {
    const harness = makeHarness();
    const response = await submit(
      harness,
      applyBody({ ...overrides, email: '  Sarah@Example.com ' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ received: true, email: 'Sarah@Example.com' });
    expect(text).not.toContain(TEST_MIN_SALARY);
    expect(rows(harness)[0]?.outcome).toBe(outcome);
    expect(rows(harness)[0]?.decision_token_hash !== null).toBe(outcome === 'pending_review');
  });

  it('qualifies at exactly the minimum and stores criteria reasons otherwise', async () => {
    const harness = makeHarness();
    await submit(harness, applyBody({ salaryGbp: Number(TEST_MIN_SALARY) }));
    await submit(
      harness,
      applyBody({
        email: 'b@example.com',
        salaryGbp: Number(TEST_MIN_SALARY) - 1,
        arrangement: 'onsite',
      }),
    );
    const [first, second] = rows(harness);
    expect(first?.outcome).toBe('pending_review');
    expect(second?.outcome).toBe('auto_rejected_criteria');
    expect(JSON.parse(second?.rejection_reasons_json ?? '[]')).toEqual(['arrangement', 'salary']);
  });

  it('drains the applicant then owner email, at least 2 seconds apart', async () => {
    const harness = makeHarness();
    await submit(harness, applyBody());
    const calls = harness.fetch.mailCalls();
    expect(calls).toHaveLength(2);
    const [applicant, owner] = sentMails(harness);
    expect(applicant?.to).toBe('sarah@hogwarts.example');
    expect(applicant?.subject).toBe('🦉 Your application to Jason Yu - under review');
    expect(owner?.to).toBe('me@ycmjason.com');
    expect(owner?.subject).toMatch(/^🦉 \[Goblet - Application\] .* \[#[0-9a-f]{6}\]$/);
    expect((calls[1]?.atMs ?? 0) - (calls[0]?.atMs ?? 0)).toBeGreaterThanOrEqual(2_000);
    for (const mail of sentMails(harness)) {
      expect(`${mail.html}${mail.text}`).not.toContain(TEST_MIN_SALARY);
    }
  });

  it('replays an identical submissionId idempotently without touching quota or mail', async () => {
    const harness = makeHarness();
    const body = applyBody({ email: 'victim@example.com' });
    await submit(harness, body);
    const replay = await submit(harness, { ...body, email: '  Victim+x@example.com ' });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, email: 'victim@example.com' });
    expect(rows(harness)).toHaveLength(1);
    expect(harness.fetch.mailCalls()).toHaveLength(2);
  });

  it.each([
    ['email', { email: 'attacker@example.com' }],
    ['pitch', { pitch: 'An edited pitch.' }],
    ['salary', { salaryGbp: 999_999 }],
    ['real job', { isRealJob: false }],
    ['sender role', { senderRole: 'Agency recruiter' }],
    ['job spec link', { jobSpecUrl: undefined }],
  ])('refuses a reused submissionId with an edited %s (400, no leak)', async (_label, edit) => {
    const harness = makeHarness();
    const body = applyBody({ email: 'victim@example.com' });
    await submit(harness, body);
    const edited = await submit(harness, { ...body, ...edit });
    expect(edited.status).toBe(400);
    const text = await edited.text();
    expect(JSON.parse(text)).toEqual({
      code: 'InvalidRequestError',
      field: 'submissionId',
      message:
        'This application draft has changed since it was sent. Fold and throw again to submit the updated version.',
    });
    expect(text).not.toContain('victim');
    expect(rows(harness)).toHaveLength(1);
    expect(harness.fetch.mailCalls()).toHaveLength(2);
  });

  it('applies the same check when a concurrent insert wins the UNIQUE(submission_id) race', async () => {
    for (const [label, replayEmail, expectedStatus] of [
      ['identical', 'racer@example.com', 200],
      ['edited', 'someone-else@example.com', 400],
    ] as const) {
      const harness = makeHarness();
      const body = applyBody({ email: replayEmail });
      let raced = false;
      harness.db.beforeExecute = sql => {
        if (!raced && sql === 'BEGIN IMMEDIATE') {
          raced = true;
          harness.db.run(
            `INSERT INTO applications (id, short_id, submission_id, created_at_ms, applicant_email,
              applicant_email_canonical, company, sender_role, role, salary_gbp, arrangement,
              job_spec_url, pitch, is_real_job, outcome)
            VALUES ('race-1', 'race01', ?, ?, 'racer@example.com', 'racer@example.com', ?, ?, ?, ?, ?, ?, ?, 1, 'pending_review')`,
            body.submissionId,
            harness.clock.now,
            body.company,
            body.senderRole,
            body.role,
            body.salaryGbp,
            body.arrangement,
            body.jobSpecUrl ?? '',
            body.pitch,
          );
        }
      };
      const response = await submit(harness, body);
      expect(response.status, label).toBe(expectedStatus);
      expect(rows(harness), label).toHaveLength(1);
      if (expectedStatus === 200) {
        expect(await response.json()).toEqual({ received: true, email: 'racer@example.com' });
      }
    }
  });
});

describe('POST /api/apply — guards', () => {
  it('rejects bodies over MAX_REQUEST_BYTES with 413 before JSON parsing', async () => {
    const harness = makeHarness();
    const response = await submit(harness, null, { rawBody: `{${'x'.repeat(MAX_REQUEST_BYTES)}` });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'PayloadTooLargeError' });
    expect(harness.fetch.turnstileCalls()).toHaveLength(0);
  });

  it('rejects malformed JSON and schema failures with 400 InvalidRequestError', async () => {
    const harness = makeHarness();
    const malformed = await submit(harness, null, { rawBody: '{nope' });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: 'InvalidRequestError' });
    const invalid = await submit(harness, applyBody({ email: 'not-an-email' }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'InvalidRequestError', field: 'email' });
    expect(rows(harness)).toHaveLength(0);
  });

  it.each([
    ['missing Origin', { origin: '' }],
    ['foreign Origin', { origin: 'https://evil.example' }],
    ['cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
  ])('rejects %s with 403 ForbiddenOriginError', async (_label, headers) => {
    const harness = makeHarness();
    const request = new Request(`${TEST_ORIGIN}/api/apply`, {
      method: 'POST',
      headers: Object.fromEntries(
        Object.entries({
          'content-type': 'application/json',
          origin: TEST_ORIGIN,
          'cf-connecting-ip': '203.0.113.7',
          ...headers,
        }).filter(([, value]) => value !== ''),
      ),
      body: JSON.stringify(applyBody()),
    });
    const response = await callWorker(harness, request);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'ForbiddenOriginError' });
  });

  it('applies the burst/minute rate-limit bindings keyed on the normalized IP', async () => {
    const harness = makeHarness();
    harness.burst.allow = false;
    const response = await submit(harness, applyBody(), {
      headers: { 'cf-connecting-ip': '2001:db8:0:1::77' },
    });
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'RateLimitedError', scope: 'burst' });
    expect(harness.burst.keys).toEqual(['2001:db8:0:1::/64']);
  });

  it('fails closed with 503 misconfigured when a runtime secret is missing', async () => {
    for (const missing of [
      'MIN_SALARY_GBP',
      'FORWARDEMAIL_PASSWORD',
      'TURNSTILE_SECRET_KEY',
      'CONTACT_PHONE',
      'HMAC_SECRET',
    ] as const) {
      const harness = makeHarness({ [missing]: undefined });
      const response = await submit(harness, applyBody());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: 'ServiceUnavailableError',
        reason: 'misconfigured',
      });
      expect(rows(harness)).toHaveLength(0);
      expect(harness.fetch.turnstileCalls()).toHaveLength(0);
    }

    const badBooking = makeHarness({ BOOKING_URL: 'http://insecure.example/book' });
    const badRes = await submit(badBooking, applyBody());
    expect(badRes.status).toBe(503);
    expect(await badRes.json()).toMatchObject({
      code: 'ServiceUnavailableError',
      reason: 'misconfigured',
    });
  });

  it('maps Turnstile failures to 400 TurnstileError with retryable flags', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = {
      kind: 'json',
      body: { success: false, 'error-codes': ['timeout-or-duplicate'] },
    };
    const retryable = await submit(harness, applyBody());
    expect(retryable.status).toBe(400);
    expect(await retryable.json()).toMatchObject({ code: 'TurnstileError', retryable: true });

    harness.fetch.turnstile = { kind: 'json', body: { success: true, hostname: 'evil.example' } };
    const mismatch = await submit(harness, applyBody());
    expect(await mismatch.json()).toMatchObject({ code: 'TurnstileError', retryable: false });
    expect(rows(harness)).toHaveLength(0);
  });
});

describe('POST /api/apply — D1 quotas', () => {
  it('shares Gmail dot/+tag aliases: 10 per hour, 30 per 24 hours', async () => {
    const harness = makeHarness();
    const aliases = [
      's.arah+one@gmail.com',
      'SARAH@googlemail.com',
      'sa.rah+two@gmail.com',
      'sar.ah+three@gmail.com',
      'sara.h@gmail.com',
    ];
    for (let i = 0; i < 10; i += 1) {
      const response = await submit(
        harness,
        applyBody({ email: aliases[i % aliases.length] ?? 'sarah@gmail.com' }),
        { headers: { 'cf-connecting-ip': `203.0.113.${i + 1}` } },
      );
      expect(response.status, `hour 0 #${i + 1}`).toBe(200);
    }
    const blocked = await submit(harness, applyBody({ email: 'sa.rah+x@gmail.com' }), {
      headers: { 'cf-connecting-ip': '203.0.113.99' },
    });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: 'RateLimitedError', scope: 'email' });

    for (let hour = 1; hour <= 2; hour += 1) {
      harness.clock.advance(HOUR + 1);
      for (let i = 0; i < 10; i += 1) {
        const response = await submit(harness, applyBody({ email: 'sarah@gmail.com' }), {
          headers: { 'cf-connecting-ip': `203.0.113.${hour * 20 + i + 1}` },
        });
        expect(response.status, `hour ${hour} #${i + 1}`).toBe(200);
      }
    }
    harness.clock.advance(HOUR + 1);
    const daily = await submit(harness, applyBody({ email: 'sarah@gmail.com' }), {
      headers: { 'cf-connecting-ip': '203.0.113.200' },
    });
    expect(daily.status).toBe(429);
    expect(await daily.json()).toMatchObject({ scope: 'email' });
    expect(rows(harness)).toHaveLength(30);
  });

  it('caps one IPv6 /64 at 10 applications per hour', async () => {
    const harness = makeHarness();
    for (let i = 0; i < 10; i += 1) {
      const response = await submit(harness, applyBody({ email: `p${i}@example.com` }), {
        headers: { 'cf-connecting-ip': `2001:db8:0:1::${(i + 1).toString(16)}` },
      });
      expect(response.status).toBe(200);
    }
    const blocked = await submit(harness, applyBody({ email: 'p10@example.com' }), {
      headers: { 'cf-connecting-ip': '2001:0db8:0000:0001:ffff::1' },
    });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ scope: 'ip' });
    const otherNet = await submit(harness, applyBody({ email: 'p11@example.com' }), {
      headers: { 'cf-connecting-ip': '2001:db8:0:2::1' },
    });
    expect(otherNet.status).toBe(200);
    expect(rows(harness).every(row => /^[0-9a-f]{64}$/.test(row.ip_hash ?? ''))).toBe(true);
  });

  it('returns 503 capacity once the global daily cap is reached', async () => {
    const harness = makeHarness({ MAX_DAILY_APPLICATIONS: '2' });
    await submit(harness, applyBody({ email: 'a@example.com' }));
    await submit(harness, applyBody({ email: 'b@example.com' }));
    const full = await submit(harness, applyBody({ email: 'c@example.com' }));
    expect(full.status).toBe(503);
    expect(await full.json()).toMatchObject({
      code: 'ServiceUnavailableError',
      reason: 'capacity',
    });
  });
});

describe('other routes', () => {
  beforeEach(clearDevEmails);

  it('serves health, JSON 404s, and the SPA assets', async () => {
    const harness = makeHarness({
      ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
    });
    const health = await callWorker(harness, new Request(`${TEST_ORIGIN}/api/health`));
    expect(await health.json()).toEqual({ ok: true });
    const missing = await callWorker(harness, new Request(`${TEST_ORIGIN}/api/nope`));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'NotFound' });
    const wrongMethod = await callWorker(harness, new Request(`${TEST_ORIGIN}/api/apply`));
    expect(wrongMethod.status).toBe(405);
    const spa = await callWorker(harness, new Request(`${TEST_ORIGIN}/some/page`));
    expect(await spa.text()).toBe('spa');
  });

  const devEnv = {
    EMAIL_TRANSPORT: 'console',
    DEV_EMAIL_PREVIEW_ENABLED: 'true',
    FORWARDEMAIL_PASSWORD: undefined,
  } as const;

  it('exposes /api/__dev/emails only with console transport + dev binding + loopback host', async () => {
    const dev = makeHarness(devEnv);
    await submit(dev, applyBody());
    expect(dev.fetch.mailCalls()).toHaveLength(0);
    for (const origin of ['http://127.0.0.1:8788', 'http://localhost:8788', 'http://[::1]:8788']) {
      const preview = await callWorker(dev, new Request(`${origin}/api/__dev/emails`));
      expect(preview.status, origin).toBe(200);
      const { emails } = (await preview.json()) as { emails: { to: string }[] };
      expect(emails.map(email => email.to)).toEqual(['me@ycmjason.com', 'sarah@hogwarts.example']);
    }
  });

  it.each([
    ['public host', devEnv, TEST_ORIGIN],
    [
      'forwardemail transport',
      { ...devEnv, EMAIL_TRANSPORT: 'forwardemail' },
      'http://127.0.0.1:8788',
    ],
    [
      'missing dev binding',
      { ...devEnv, DEV_EMAIL_PREVIEW_ENABLED: undefined },
      'http://127.0.0.1:8788',
    ],
    ['dev binding false', { ...devEnv, DEV_EMAIL_PREVIEW_ENABLED: 'false' }, 'http://localhost'],
  ])('hides /api/__dev/emails (404) with %s', async (_label, env, origin) => {
    const harness = makeHarness(env);
    const response = await callWorker(harness, new Request(`${origin}/api/__dev/emails`));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'NotFound' });
  });
});

describe('scheduled', () => {
  it('drains the backlog and purges IP hashes older than 24 hours', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push(
      { kind: 'status', status: 429 },
      { kind: 'status', status: 429 },
    );
    await submit(harness, applyBody({ email: 'old@example.com' }));
    expect(
      harness.db.query('SELECT status FROM email_outbox WHERE status = ?', 'sent'),
    ).toHaveLength(0);

    harness.clock.advance(25 * HOUR);
    await submit(harness, applyBody({ email: 'new@example.com' }));
    expect(
      harness.db.query('SELECT id FROM email_outbox WHERE status = ?', 'pending'),
    ).toHaveLength(2);
    await harness.worker.scheduled({} as ScheduledController, harness.env);

    const statuses = harness.db.query<{ status: string }>('SELECT status FROM email_outbox');
    expect(statuses.every(row => row.status === 'sent')).toBe(true);
    const [oldRow, newRow] = rows(harness);
    expect(oldRow?.ip_hash).toBeNull();
    expect(newRow?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
