import { describe, expect, it } from 'vitest';
import { sha256Hex } from './crypto';
import { consumeResendAndRequeueAtomic } from './db';
import { DECIDE_SECURITY_HEADERS, RESEND_BANNER } from './decide';
import { STANDARD_REJECTION_PARAGRAPHS } from './emails';
import { escapeHtml } from './format';
import {
  applyBody,
  callWorker,
  decideRequest,
  type Harness,
  makeHarness,
  sentMails,
  submit,
  TEST_BOOKING_URL,
  TEST_PHONE,
} from './test-harness';

const DAY = 86_400_000;

/** Submits a qualifying application and returns its decision token from the #4a email. */
const setup = async (overrides: Parameters<typeof makeHarness>[0] = {}) => {
  const harness = makeHarness(overrides);
  await submit(harness, applyBody({ pitch: 'Pitch with <b>markup</b> & "quotes"' }));
  const owner = sentMails(harness).find(mail => mail.to === 'me@ycmjason.com');
  const token = /\/decide\/([A-Za-z0-9_-]+)\/accept/.exec(owner?.text ?? '')?.[1];
  if (token === undefined) {
    throw new Error('no decision token in owner email');
  }
  return { harness, token };
};

const outcome = (harness: Harness) =>
  harness.db.one<{ outcome: string; custom_rejection_reason: string | null }>(
    'SELECT outcome, custom_rejection_reason FROM applications',
  );

const expectSecurityHeaders = (response: Response) => {
  for (const [name, value] of Object.entries(DECIDE_SECURITY_HEADERS)) {
    expect(response.headers.get(name)).toBe(value);
  }
};

const mailCount = (harness: Harness) => harness.fetch.mailCalls().length;

describe('GET /decide/:token/* is read-only', () => {
  it('renders the accept confirmation without changing state or mailing', async () => {
    const { harness, token } = await setup();
    const before = mailCount(harness);
    const response = await callWorker(harness, decideRequest(`/decide/${token}/accept`));
    expect(response.status).toBe(200);
    expectSecurityHeaders(response);
    const html = await response.text();
    expect(html).toContain('Accept this application and send your contact details?');
    expect(html).toContain('Confirm acceptance &amp; send contact details');
    expect(html).toContain(`href="/decide/${token}/reject"`);
    expect(html).toContain('Reject instead');
    expect(html).toContain('Close this tab to leave this application pending.');
    expect(html).toContain('External submission — do not open unfamiliar links in the pitch.');
    expect(html).toContain(escapeHtml('Pitch with <b>markup</b> & "quotes"'));
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('me@ycmjason.com');
    expect(html).not.toContain(TEST_PHONE);
    expect(html).toContain('your direct email address and phone number.');
    expect(outcome(harness)?.outcome).toBe('pending_review');
    expect(mailCount(harness)).toBe(before);
  });

  it('mentions the booking link when BOOKING_URL is set without exposing the raw URL', async () => {
    const { harness, token } = await setup({ BOOKING_URL: TEST_BOOKING_URL });
    const confirm = await callWorker(harness, decideRequest(`/decide/${token}/accept`));
    const confirmHtml = await confirm.text();
    expect(confirmHtml).toContain('your direct email address, phone number, and booking link.');
    expect(confirmHtml).not.toContain(TEST_BOOKING_URL);
    expect(confirmHtml).not.toContain('calendar.example');

    await callWorker(harness, decideRequest(`/decide/${token}/accept`, { method: 'POST' }));
    const selected = sentMails(harness).at(-1);
    expect(selected?.html).toContain(TEST_BOOKING_URL);
    expect(selected?.text).toContain(`Book: ${TEST_BOOKING_URL}`);

    const status = await (
      await callWorker(harness, decideRequest(`/decide/${token}/status`))
    ).text();
    expect(status).not.toContain(TEST_BOOKING_URL);
    expect(status).not.toContain('calendar.example');
  });

  it('renders the reject confirmation with a collapsed standard-message preview', async () => {
    const { harness, token } = await setup();
    const response = await callWorker(harness, decideRequest(`/decide/${token}/reject`));
    const html = await response.text();
    expect(html).toContain('Reject this application?');
    expect(html).toContain('Reason for rejection');
    expect(html).toContain('<details>\n<summary>Preview standard message</summary>');
    for (const paragraph of STANDARD_REJECTION_PARAGRAPHS) {
      expect(html).toContain(paragraph);
    }
    expect(html).toContain('Confirm rejection &amp; send email');
    expect(html).toContain(`href="/decide/${token}/accept"`);
    expect(outcome(harness)?.outcome).toBe('pending_review');
  });

  it('answers unknown or malformed tokens with 404 and full security headers', async () => {
    const { harness } = await setup();
    for (const path of [
      '/decide/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/accept',
      '/decide/x/accept',
      '/decide/',
    ]) {
      const response = await callWorker(harness, decideRequest(path));
      expect(response.status).toBe(404);
      expectSecurityHeaders(response);
      const html = await response.text();
      expect(html).toContain('This decision link was not recognised.');
      expect(html).toContain('Link not recognised');
    }
  });
});

describe('POST /decide/:token/accept|reject', () => {
  it('accepts with a 303 to status, sends #5, and locks the direction', async () => {
    const { harness, token } = await setup();
    const response = await callWorker(
      harness,
      decideRequest(`/decide/${token}/accept`, { method: 'POST' }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/decide/${token}/status`);
    expectSecurityHeaders(response);
    expect(outcome(harness)?.outcome).toBe('accepted');
    const selected = sentMails(harness).at(-1);
    expect(selected?.subject).toBe('🦉 Your application to Jason Yu - selected');
    expect(selected?.replyTo).toBe('me@ycmjason.com');

    const status = await callWorker(harness, decideRequest(`/decide/${token}/status`));
    const statusHtml = await status.text();
    expect(statusHtml).toContain('Acceptance sent.');
    expect(statusHtml).not.toContain(TEST_PHONE);

    const mails = mailCount(harness);
    const switchAttempt = await callWorker(
      harness,
      decideRequest(`/decide/${token}/reject`, {
        method: 'POST',
        form: { reason: 'Changed my mind' },
      }),
    );
    expect(switchAttempt.status).toBe(303);
    expect(outcome(harness)?.outcome).toBe('accepted');
    expect(mailCount(harness)).toBe(mails);
    const lockedView = await callWorker(harness, decideRequest(`/decide/${token}/reject`));
    expect(await lockedView.text()).toContain('This application was already accepted.');
  });

  it('rejects with a custom note, escaped verbatim in #6a and the status page', async () => {
    const { harness, token } = await setup();
    const note = 'Not quite right.\n<script>alert(1)</script> & thanks';
    await callWorker(
      harness,
      decideRequest(`/decide/${token}/reject`, { method: 'POST', form: { reason: `  ${note}  ` } }),
    );
    expect(outcome(harness)).toEqual({ outcome: 'rejected', custom_rejection_reason: note });
    const mail = sentMails(harness).at(-1);
    expect(mail?.subject).toBe('🦉 Update on your application to Jason Yu');
    expect(mail?.html).toContain(
      'Not quite right.<br>&lt;script&gt;alert(1)&lt;/script&gt; &amp; thanks',
    );
    expect(mail?.html).not.toContain('<script>');
    const status = await (
      await callWorker(harness, decideRequest(`/decide/${token}/status`))
    ).text();
    expect(status).toContain('A rejection email including your note was sent to');
    expect(status).toContain('Note sent');
    expect(status).not.toContain('<script>alert');
  });

  it('rejects with a blank note using the standard #6b message', async () => {
    const { harness, token } = await setup();
    await callWorker(
      harness,
      decideRequest(`/decide/${token}/reject`, { method: 'POST', form: { reason: '   ' } }),
    );
    expect(outcome(harness)).toEqual({ outcome: 'rejected', custom_rejection_reason: null });
    expect(sentMails(harness).at(-1)?.text).toContain(STANDARD_REJECTION_PARAGRAPHS[0]);
    const status = await (
      await callWorker(harness, decideRequest(`/decide/${token}/status`))
    ).text();
    expect(status).toContain('The standard rejection email was sent to');
  });

  it('refuses notes over 1,000 characters without deciding, keeping the note', async () => {
    const { harness, token } = await setup();
    const response = await callWorker(
      harness,
      decideRequest(`/decide/${token}/reject`, {
        method: 'POST',
        form: { reason: 'x'.repeat(1_001) },
      }),
    );
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain('Shorten your note by 1 character to stay within 1,000.');
    expect(html).toContain('x'.repeat(1_001));
    expect(outcome(harness)?.outcome).toBe('pending_review');
  });

  it('blocks Sec-Fetch-Site: cross-site but allows requests without Origin', async () => {
    const { harness, token } = await setup();
    const blocked = await callWorker(
      harness,
      decideRequest(`/decide/${token}/accept`, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
      }),
    );
    expect(blocked.status).toBe(403);
    expectSecurityHeaders(blocked);
    expect(outcome(harness)?.outcome).toBe('pending_review');

    const bare = new Request(`https://goblet.ycmjason.com/decide/${token}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    });
    expect((await callWorker(harness, bare)).status).toBe(303);
    expect(outcome(harness)?.outcome).toBe('accepted');
  });

  it('expires decision links after 90 days', async () => {
    const { harness, token } = await setup();
    harness.clock.advance(90 * DAY);
    const view = await callWorker(harness, decideRequest(`/decide/${token}/accept`));
    expect(view.status).toBe(410);
    const html = await view.text();
    expect(html).toContain('This decision link has expired.');
    expect(html).not.toContain('sarah@hogwarts.example');
    const post = await callWorker(
      harness,
      decideRequest(`/decide/${token}/accept`, { method: 'POST' }),
    );
    expect(post.status).toBe(410);
    expectSecurityHeaders(post);
    expect(outcome(harness)?.outcome).toBe('pending_review');
  });

  it('refuses an unreadable reject body with 400 instead of a blank rejection', async () => {
    const { harness, token } = await setup();
    const request = new Request(`https://goblet.ycmjason.com/decide/${token}/reject`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'sec-fetch-site': 'same-origin',
      },
      body: new Uint8Array([0x72, 0x65, 0x61, 0x73, 0x6f, 0x6e, 0x3d, 0xff, 0xfe]),
    });
    const before = mailCount(harness);
    const response = await callWorker(harness, request);
    expect(response.status).toBe(400);
    expectSecurityHeaders(response);
    expect(await response.text()).toContain('This request could not be read.');
    expect(outcome(harness)?.outcome).toBe('pending_review');
    expect(mailCount(harness)).toBe(before);
  });

  it('shows the load-failure copy when D1 is unavailable on GET', async () => {
    const { harness, token } = await setup();
    harness.db.failWhen = sql => sql.includes('WHERE decision_token_hash = ?');
    const response = await callWorker(harness, decideRequest(`/decide/${token}/accept`));
    expect(response.status).toBe(503);
    expectSecurityHeaders(response);
    const html = await response.text();
    expect(html).toContain('This page could not be loaded.');
    expect(html).toContain('No decision was changed. Try again in a moment.');
  });

  it('shows the pre-commit failure copy (with the note kept) when D1 fails', async () => {
    const { harness, token } = await setup();
    harness.db.failWhen = sql => sql.includes('UPDATE applications SET outcome');
    const response = await callWorker(
      harness,
      decideRequest(`/decide/${token}/reject`, { method: 'POST', form: { reason: 'Keep me' } }),
    );
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain('The rejection could not be recorded right now.');
    expect(html).toContain('>Keep me</textarea>');
    expect(outcome(harness)?.outcome).toBe('pending_review');
  });
});

describe('status page and one-time resend', () => {
  const uncertainSetup = async () => {
    const { harness, token } = await setup();
    harness.fetch.mailReplies.push({ kind: 'hang' });
    await callWorker(harness, decideRequest(`/decide/${token}/accept`, { method: 'POST' }));
    return { harness, token };
  };

  const nonceFrom = (html: string) => /name="nonce" value="([^"]+)"/.exec(html)?.[1] ?? '';

  it('shows delivery uncertain with a resend form after a decision-mail timeout', async () => {
    const { harness, token } = await uncertainSetup();
    const html = await (await callWorker(harness, decideRequest(`/decide/${token}/status`))).text();
    expect(html).toContain('Decision recorded, but delivery could not be confirmed.');
    expect(html).toContain('Delivery uncertain');
    expect(html).toContain(`action="/decide/${token}/resend"`);
    expect(nonceFrom(html)).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('requeues only with the current nonce and refuses replays', async () => {
    const { harness, token } = await uncertainSetup();
    const html = await (await callWorker(harness, decideRequest(`/decide/${token}/status`))).text();
    const nonce = nonceFrom(html);
    const before = mailCount(harness);

    const wrong = await callWorker(
      harness,
      decideRequest(`/decide/${token}/resend`, { method: 'POST', form: { nonce: 'forged-nonce' } }),
    );
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get('location')).toBe(`/decide/${token}/status`);
    expect(mailCount(harness)).toBe(before);

    const ok = await callWorker(
      harness,
      decideRequest(`/decide/${token}/resend`, { method: 'POST', form: { nonce } }),
    );
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe(`/decide/${token}/status?resent=1`);
    expect(mailCount(harness)).toBe(before + 1);
    expect(sentMails(harness).at(-1)?.subject).toBe('🦉 Your application to Jason Yu - selected');

    const replay = await callWorker(
      harness,
      decideRequest(`/decide/${token}/resend`, { method: 'POST', form: { nonce } }),
    );
    expect(replay.headers.get('location')).toBe(`/decide/${token}/status`);
    expect(mailCount(harness)).toBe(before + 1);

    const after = await (
      await callWorker(harness, decideRequest(`/decide/${token}/status?resent=1`))
    ).text();
    expect(after).toContain(RESEND_BANNER);
    expect(after).toContain('Acceptance sent.');
  });

  it('shows queued with a refresh link while the decision email waits', async () => {
    const { harness, token } = await setup({ FORWARDEMAIL_PASSWORD: 'pw' });
    harness.db.run(
      "UPDATE outbox_meta SET lease_owner = 'other', lease_until_ms = ?",
      harness.clock.now + 60_000,
    );
    await callWorker(harness, decideRequest(`/decide/${token}/accept`, { method: 'POST' }));
    const html = await (await callWorker(harness, decideRequest(`/decide/${token}/status`))).text();
    expect(html).toContain('Decision recorded. Email queued.');
    expect(html).toContain('Accepted · Sending');
    expect(html).toContain('Refresh status');
    expect(html).not.toContain('name="nonce"');
  });

  it('expires status, confirm views, and resend 90 days after receipt even once decided', async () => {
    const { harness, token } = await uncertainSetup();
    const html = await (await callWorker(harness, decideRequest(`/decide/${token}/status`))).text();
    const nonce = nonceFrom(html);
    expect(nonce).not.toBe('');
    const before = mailCount(harness);

    harness.clock.advance(90 * DAY);
    for (const path of [
      `/decide/${token}/status`,
      `/decide/${token}/accept`,
      `/decide/${token}/reject`,
    ]) {
      const response = await callWorker(harness, decideRequest(path));
      expect(response.status, path).toBe(410);
      expectSecurityHeaders(response);
      const page = await response.text();
      expect(page).toContain('This decision link has expired.');
      expect(page).not.toContain('sarah@hogwarts.example');
      expect(page).not.toContain('Hogwarts School');
    }

    const resend = await callWorker(
      harness,
      decideRequest(`/decide/${token}/resend`, { method: 'POST', form: { nonce } }),
    );
    expect(resend.status).toBe(410);
    expect(mailCount(harness)).toBe(before);
    expect(
      harness.db.one<{ status: string }>("SELECT status FROM email_outbox WHERE kind = 'decision'"),
    ).toEqual({ status: 'uncertain' });
  });

  it('refuses an expired resend in SQL even if the nonce matches', async () => {
    const { harness, token } = await uncertainSetup();
    const html = await (await callWorker(harness, decideRequest(`/decide/${token}/status`))).text();
    const nonceHash = await sha256Hex(nonceFrom(html));
    const app = harness.db.one<{ id: string }>('SELECT id FROM applications');
    const result = await harness.run(
      consumeResendAndRequeueAtomic(harness.db.asD1(), {
        applicationId: app?.id ?? '',
        nonceHash,
        nowMs: harness.clock.now + 90 * DAY,
      }),
    );
    expect(result.requeued).toBe(false);
  });

  it('redirects status to the accept page while still pending', async () => {
    const { harness, token } = await setup();
    const response = await callWorker(harness, decideRequest(`/decide/${token}/status`));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/decide/${token}/accept`);
  });
});
