import * as Redacted from 'effect/Redacted';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDevEmails,
  FORWARDEMAIL_URL,
  getDevEmails,
  MAX_DEV_EMAILS,
  type MailTransportConfig,
  sendEmail,
} from './mail';
import { makeHarness } from './test-harness';

const live: MailTransportConfig = {
  emailTransport: 'forwardemail',
  senderAlias: 'no-reply@ycmjason.com',
  forwardEmailPassword: Redacted.make('alias-password'),
};

const email = { to: 'a@example.com', subject: 'Hello', html: '<p>Hi</p>', text: 'Hi' };

describe('sendEmail (ForwardEmail)', () => {
  it('posts JSON with AliasAuth Basic credentials and a display-name From', async () => {
    const harness = makeHarness();
    const result = await harness.run(sendEmail(live, { ...email, replyTo: 'me@ycmjason.com' }));
    expect(result).toEqual({ _tag: 'Sent', messageId: 'msg-1' });
    const call = harness.fetch.calls[0];
    expect(call?.url).toBe(FORWARDEMAIL_URL);
    const headers = new Headers(call?.init?.headers);
    expect(headers.get('authorization')).toBe(
      `Basic ${btoa('no-reply@ycmjason.com:alias-password')}`,
    );
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(call?.body ?? '{}')).toEqual({
      from: 'Jason Yu <no-reply@ycmjason.com>',
      to: 'a@example.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      replyTo: 'me@ycmjason.com',
    });
  });

  it('omits replyTo when absent', async () => {
    const harness = makeHarness();
    await harness.run(sendEmail(live, email));
    expect(JSON.parse(harness.fetch.calls[0]?.body ?? '{}')).not.toHaveProperty('replyTo');
  });

  it('classifies 500 as Undeliverable and 400/401/403/429/502/503/504 as RetryableHttp', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push({ kind: 'status', status: 500, body: 'no such user' });
    expect(await harness.run(sendEmail(live, email))).toMatchObject({
      _tag: 'Undeliverable',
      status: 500,
    });
    for (const status of [400, 401, 403, 429, 502, 503, 504]) {
      harness.fetch.mailReplies.push({ kind: 'status', status });
      expect(await harness.run(sendEmail(live, email))).toMatchObject({
        _tag: 'RetryableHttp',
        status,
      });
    }
  });

  it('classifies thrown fetches (ECONNRESET) and timeouts as UncertainNetwork', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push({
      kind: 'throw',
      error: new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    });
    const reset = await harness.run(sendEmail(live, email));
    expect(reset).toMatchObject({ _tag: 'UncertainNetwork' });
    expect(reset._tag === 'UncertainNetwork' && reset.detail).toContain('ECONNRESET');

    harness.fetch.mailReplies.push({ kind: 'hang' });
    const before = harness.clock.now;
    expect(await harness.run(sendEmail(live, email))).toMatchObject({
      _tag: 'UncertainNetwork',
    });
    expect(harness.clock.now - before).toBe(12_000);
  });
});

describe('sendEmail (console dev sink)', () => {
  beforeEach(clearDevEmails);

  it('stores newest-first previews, capped at 50, without calling fetch', async () => {
    const harness = makeHarness();
    const config: MailTransportConfig = {
      emailTransport: 'console',
      senderAlias: 'no-reply@ycmjason.com',
      forwardEmailPassword: null,
    };
    for (let i = 0; i < MAX_DEV_EMAILS + 5; i += 1) {
      const result = await harness.run(sendEmail(config, { ...email, subject: `S${i}` }));
      expect(result._tag).toBe('Sent');
    }
    const emails = getDevEmails();
    expect(emails).toHaveLength(MAX_DEV_EMAILS);
    expect(emails[0]?.subject).toBe(`S${MAX_DEV_EMAILS + 4}`);
    expect(emails[0]).toMatchObject({
      from: 'Jason Yu <no-reply@ycmjason.com>',
      to: 'a@example.com',
      replyTo: null,
    });
    expect(emails[0]?.id).toMatch(/^dev-/);
    expect(harness.fetch.calls).toHaveLength(0);
  });
});
