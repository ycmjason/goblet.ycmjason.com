import { MAX_REQUEST_BYTES } from '@goblet/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearDevEmails } from './mail';
import { callWorker, makeHarness, sentMails, TEST_MIN_SALARY, TEST_ORIGIN } from './test-harness';

const sponsorBody = (overrides: Record<string, unknown> = {}) => ({
  submissionId: '7f9b2c10-4b88-4f2d-a123-0123456789ab',
  email: 'founder@acme.example',
  brandName: 'Acme Tools',
  websiteUrl: 'https://acme.example/',
  iconUrl: 'https://acme.dynm.link/icon.svg',
  note: 'Keen on a January slot.',
  turnstileToken: 'valid-token',
  ...overrides,
});

const postSponsor = (
  harness: ReturnType<typeof makeHarness>,
  body: unknown = sponsorBody(),
  headers: Record<string, string> = {},
) =>
  callWorker(
    harness,
    new Request(`${TEST_ORIGIN}/api/sponsor`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.42',
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

describe('POST /api/sponsor', () => {
  beforeEach(() => clearDevEmails());

  it('emails only the owner with replyTo set and escapes HTML safely', async () => {
    const harness = makeHarness();
    const response = await postSponsor(
      harness,
      sponsorBody({
        email: '  Founder@Acme.example ',
        brandName: 'Acme <Script> & Co',
        note: 'Hi <img src=x onerror=alert(1)>',
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ received: true, email: 'Founder@Acme.example' });

    const mails = sentMails(harness);
    expect(mails).toHaveLength(1);
    const owner = mails[0];
    expect(owner?.to).toBe('me@ycmjason.com');
    expect(owner?.replyTo).toBe('Founder@Acme.example');
    expect(owner?.subject).toBe(
      '🦉 [Goblet - Sponsor] Acme <Script> & Co (GBP 200/month) [#7f9b2c]',
    );
    expect(owner?.html).toContain('£200 / month');
    expect(owner?.html).toContain('Acme &lt;Script&gt; &amp; Co');
    expect(owner?.html).not.toContain('<img src=x');
    expect(owner?.html).not.toContain(TEST_MIN_SALARY);
    expect(owner?.html).toContain('https://acme.dynm.link/icon.svg');
    expect(owner?.text).toContain('£200 / month');
    expect(owner?.text).toContain('https://acme.example/');
    expect(owner?.text).toContain('https://acme.dynm.link/icon.svg');
    expect(owner?.text).toContain('Hi <img src=x onerror=alert(1)>');
  });

  it('rejects non-POST methods with 405 and Allow: POST', async () => {
    const harness = makeHarness();
    const response = await callWorker(harness, new Request(`${TEST_ORIGIN}/api/sponsor`));
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });

  it('omits idempotency_key on Turnstile verification so sponsor tokens remain single-use', async () => {
    const harness = makeHarness();
    const first = await postSponsor(harness);
    expect(first.status).toBe(200);
    const verifyBody = new URLSearchParams(harness.fetch.turnstileCalls()[0]?.body ?? '');
    expect(verifyBody.has('idempotency_key')).toBe(false);
    expect(verifyBody.get('response')).toBe('valid-token');

    harness.fetch.turnstile = {
      kind: 'json',
      body: { success: false, 'error-codes': ['timeout-or-duplicate'] },
    };
    const replay = await postSponsor(harness);
    expect(replay.status).toBe(400);
    expect(harness.fetch.mailCalls()).toHaveLength(1);
  });

  it('spaces consecutive sponsor emails through the shared global outbox lease', async () => {
    const harness = makeHarness();
    const first = await postSponsor(harness);
    expect(first.status).toBe(200);
    const second = await postSponsor(harness, sponsorBody({ turnstileToken: 'second-token' }));
    expect(second.status).toBe(200);
    const calls = harness.fetch.mailCalls();
    expect(calls).toHaveLength(2);
    expect((calls[1]?.atMs ?? 0) - (calls[0]?.atMs ?? 0)).toBeGreaterThanOrEqual(2_000);
  });

  it('rejects missing, disallowed, or cross-site origins with 403', async () => {
    const harness = makeHarness();
    const missing = await callWorker(
      harness,
      new Request(`${TEST_ORIGIN}/api/sponsor`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(sponsorBody()),
      }),
    );
    expect(missing.status).toBe(403);

    const disallowed = await callWorker(
      harness,
      new Request(`${TEST_ORIGIN}/api/sponsor`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: JSON.stringify(sponsorBody()),
      }),
    );
    expect(disallowed.status).toBe(403);

    const crossSite = await postSponsor(harness, sponsorBody(), {
      'sec-fetch-site': 'cross-site',
    });
    expect(crossSite.status).toBe(403);
    expect(harness.fetch.mailCalls()).toHaveLength(0);
  });

  it('returns 400 with field metadata on invalid websiteUrl or email', async () => {
    const harness = makeHarness();
    const badUrl = await postSponsor(harness, sponsorBody({ websiteUrl: 'javascript:alert(1)' }));
    expect(badUrl.status).toBe(400);
    expect(await badUrl.json()).toMatchObject({ code: 'InvalidRequestError', field: 'websiteUrl' });

    const badIcon = await postSponsor(harness, sponsorBody({ iconUrl: 'javascript:alert(1)' }));
    expect(badIcon.status).toBe(400);
    expect(await badIcon.json()).toMatchObject({ code: 'InvalidRequestError', field: 'iconUrl' });

    const badEmail = await postSponsor(harness, sponsorBody({ email: 'nope' }));
    expect(badEmail.status).toBe(400);
    expect(await badEmail.json()).toMatchObject({ code: 'InvalidRequestError', field: 'email' });
  });

  it('rejects oversized payloads with 413', async () => {
    const harness = makeHarness();
    const response = await postSponsor(harness, 'x'.repeat(MAX_REQUEST_BYTES + 1));
    expect(response.status).toBe(413);
  });

  it('enforces isolated sponsor burst and minute rate limits with 429 and Retry-After', async () => {
    const seenKeys: string[] = [];
    const burstHarness = makeHarness({
      APPLY_BURST_LIMIT: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
    });
    const burst = await postSponsor(burstHarness);
    expect(burst.status).toBe(429);
    expect(burst.headers.get('retry-after')).toBe('60');
    expect(seenKeys[0]).toMatch(/^sponsor:/);
    expect(burstHarness.fetch.mailCalls()).toHaveLength(0);

    const minuteHarness = makeHarness({
      APPLY_BURST_LIMIT: { limit: async () => ({ success: true }) },
      APPLY_MINUTE_LIMIT: { limit: async () => ({ success: false }) },
    });
    const minute = await postSponsor(minuteHarness);
    expect(minute.status).toBe(429);
    expect(minute.headers.get('retry-after')).toBe('60');
    expect(minuteHarness.fetch.mailCalls()).toHaveLength(0);
  });

  it('returns 503 when server mail config is missing', async () => {
    const harness = makeHarness({ FORWARDEMAIL_PASSWORD: '' });
    const response = await postSponsor(harness);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'ServiceUnavailableError',
      reason: 'misconfigured',
    });
  });

  it('rejects failed Turnstile verification with 400 and sends no email', async () => {
    const harness = makeHarness();
    harness.fetch.turnstile = {
      kind: 'json',
      body: { success: false, 'error-codes': ['timeout-or-duplicate'] },
    };
    const response = await postSponsor(harness);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'TurnstileError', retryable: true });
    expect(harness.fetch.mailCalls()).toHaveLength(0);
  });

  it('returns 503 when ForwardEmail rejects delivery so leads are never silently dropped', async () => {
    const harness = makeHarness();
    harness.fetch.mailReplies.push({ kind: 'status', status: 500, body: 'upstream busy' });
    const response = await postSponsor(harness);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'ServiceUnavailableError',
      reason: 'unavailable',
    });
  });

  it('serves GET /sponsor-embed from `/` (never redirecting /index.html), strips hall preloads, and restricts frame-ancestors', async () => {
    const rawHtml = [
      '<!doctype html><html lang="en-GB"><head>',
      '<meta name="color-scheme" content="dark">',
      '<link rel="modulepreload" crossorigin href="/assets/boot-abc.js">',
      '<link rel="modulepreload" crossorigin href="/assets/gobletEngine-abc.js" fetchpriority="low">',
      '</head><body></body></html>',
    ].join('');
    const seenPaths: string[] = [];
    const seenIfNoneMatch: (string | null)[] = [];
    const harness = makeHarness({
      ASSETS: {
        fetch: async (input: RequestInfo | URL) => {
          const req = input instanceof Request ? input : new Request(input);
          const reqUrl = new URL(req.url);
          seenPaths.push(reqUrl.pathname);
          seenIfNoneMatch.push(req.headers.get('if-none-match'));
          // Mirror Cloudflare Workers Static Assets default `auto-trailing-slash` redirect.
          if (reqUrl.pathname === '/index.html') {
            return new Response(null, { status: 307, headers: { location: '/' } });
          }
          return new Response(rawHtml, {
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
              'x-frame-options': 'DENY',
            },
          });
        },
      } as unknown as Fetcher,
    });
    const response = await callWorker(
      harness,
      new Request(`${TEST_ORIGIN}/sponsor-embed`, {
        headers: { 'if-none-match': '"stale-etag"' },
      }),
    );
    expect(response.status).toBe(200);
    expect(seenPaths).toEqual(['/']);
    expect(seenIfNoneMatch).toEqual([null]);
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('frame-ancestors https://diary.ycmjason.com;');
    expect(csp).not.toContain("frame-ancestors 'none'");
    expect(response.headers.get('x-frame-options')).toBeNull();
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('<html lang="en-GB" data-sponsor-embed="">');
    expect(html).not.toContain('name="color-scheme"');
    expect(html).toContain('/assets/boot-abc.js');
    expect(html).not.toContain('gobletEngine-abc.js');

    const redirectHarness = makeHarness({
      ASSETS: {
        fetch: async () => new Response(null, { status: 307, headers: { location: '/' } }),
      } as unknown as Fetcher,
    });
    const redirectFallback = await callWorker(
      redirectHarness,
      new Request(`${TEST_ORIGIN}/sponsor-embed`),
    );
    expect(redirectFallback.status).toBe(503);
    expect(redirectFallback.headers.get('location')).toBeNull();

    const badMethod = await callWorker(
      harness,
      new Request(`${TEST_ORIGIN}/sponsor-embed`, { method: 'POST' }),
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('allow')).toBe('GET, HEAD');
  });
});
