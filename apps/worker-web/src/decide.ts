/**
 * Private SSR decision pages (`/decide/:token/*`) for Jason only.
 *
 * `GET` never changes a decision (safe for link scanners); decisions and resends run only on
 * `POST` and answer `303 See Other` to the status view. Every response carries strict
 * no-store / noindex / CSP headers, and no page ever shows Jason's own contact details.
 */
import {
  ARRANGEMENT_LABELS,
  MAX_CUSTOM_REJECTION_CHARS,
  MAX_REQUEST_BYTES,
  normalizeJobSpecUrl,
} from '@goblet/api';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import type { AppConfig } from './config';
import { generateRandomToken, sha256Hex } from './crypto';
import {
  commitDecisionAtomic,
  consumeResendAndRequeueAtomic,
  type DbError,
  type DecisionLookup,
  findApplicationByTokenHash,
  issueResendNonce,
} from './db';
import { PITCH_CAUTION, PITCH_LABEL, STANDARD_REJECTION_PARAGRAPHS } from './emails';
import { escapeHtml, escapeHtmlMultiline, formatLondonDate, formatSalaryDigits } from './format';
import { isCrossSite, readBodyWithCap } from './http';
import type { ApplicationRecord, OutboxRecord } from './model';
import { drainOutbox } from './outbox';

export const DECIDE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;
const ROUTE_PATTERN = /^\/decide\/([^/]+)\/(accept|reject|status|resend)\/?$/;

export const DECISION_DRAIN = { maxJobs: 1, allowWaitMs: 3_500 } as const;

export interface DecideDeps {
  readonly db: D1Database;
  /** `null` when runtime secrets are missing: decisions still record, mail waits for config. */
  readonly config: AppConfig | null;
}

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

const htmlResponse = (status: number, html: string): Response =>
  new Response(html, {
    status,
    headers: { ...DECIDE_SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' },
  });

const redirect = (location: string): Response =>
  new Response(null, { status: 303, headers: { ...DECIDE_SECURITY_HEADERS, Location: location } });

const path = (token: string, action: 'accept' | 'reject' | 'status' | 'resend'): string =>
  `/decide/${token}/${action}`;

// ---------------------------------------------------------------------------------------------
// Stationery (Sketch B): unlit desk, cream deckled sheet, gilt rules, Georgia stack.
// ---------------------------------------------------------------------------------------------

/** Deterministic irregular edge so the sheet reads as deckled paper without any script. */
const deckle = (() => {
  let seed = 0x5eed1234;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const depth = () => (rand() * 3.2).toFixed(1);
  const points: string[] = [];
  for (let i = 0; i <= 100; i += 2) {
    points.push(`${i}% ${depth()}px`);
  }
  for (let i = 2; i <= 100; i += 2) {
    points.push(`calc(100% - ${depth()}px) ${i}%`);
  }
  for (let i = 98; i >= 0; i -= 2) {
    points.push(`${i}% calc(100% - ${depth()}px)`);
  }
  for (let i = 98; i > 0; i -= 2) {
    points.push(`${depth()}px ${i}%`);
  }
  return `polygon(${points.join(', ')})`;
})();

const CSS = `
:root { color-scheme: light; --ink:#131c2e; --ink-wet:#1b2b4b; --ink-faded:#55535f; --gilt:#ab8340; --gilt-deep:#7d5f2a; --paper:#efe7d5; --well:rgba(19,28,46,.045); --crimson:#4a1d1f; --navy:#172030; }
* { box-sizing: border-box; }
html, body { margin: 0; }
body { min-height: 100vh; background-color: #0b0a09; background-image: radial-gradient(1100px 640px at 50% 32%, #1a1712 0%, #0b0a09 62%, #060505 100%); font-family: Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif; color: var(--ink); -webkit-font-smoothing: antialiased; }
.desk { padding: 44px 24px 56px; display: flex; justify-content: center; }
.shadow { width: 100%; max-width: 1020px; filter: drop-shadow(0 26px 44px rgba(0,0,0,.6)); }
.shadow--narrow { max-width: 720px; }
.sheet { background-color: var(--paper); background-image: radial-gradient(circle at 18% 12%, rgba(255,255,255,.35), transparent 42%), radial-gradient(circle at 82% 88%, rgba(171,131,64,.08), transparent 46%); padding: 34px 48px 42px; clip-path: ${deckle}; }
.top { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding-bottom: 16px; border-bottom: 3px double rgba(171,131,64,.75); }
.stamp { display: inline-block; border: 1px solid var(--ink-wet); color: var(--ink-wet); background: rgba(27,43,75,.05); padding: 6px 12px 5px; font-size: 12px; letter-spacing: .28em; font-weight: 600; text-transform: uppercase; }
.stamp--done { border: 3px double var(--gilt-deep); color: var(--gilt-deep); background: transparent; }
.stamp--warn { border-color: var(--crimson); color: var(--crimson); background: rgba(74,29,31,.05); }
.stamp--muted { border-color: var(--ink-faded); color: var(--ink-faded); background: transparent; }
.mark { font-size: 12px; letter-spacing: .4em; text-transform: uppercase; color: var(--gilt-deep); white-space: nowrap; }
.cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 430px); gap: 52px; margin-top: 24px; }
.kv { width: 100%; border-collapse: collapse; border-top: 1px solid rgba(19,28,46,.18); }
.kv th { text-align: left; font-weight: 400; font-size: 11px; letter-spacing: .17em; text-transform: uppercase; color: var(--ink-faded); padding: 9px 12px 9px 0; width: 150px; vertical-align: top; border-bottom: 1px solid rgba(19,28,46,.1); }
.kv td { font-size: 16px; line-height: 1.45; padding: 7px 0; color: var(--ink); border-bottom: 1px solid rgba(19,28,46,.1); overflow-wrap: anywhere; }
.kv td em { color: var(--ink-faded); }
.lbl { font-size: 11px; letter-spacing: .17em; text-transform: uppercase; color: var(--ink-faded); display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.lbl .opt { font-style: italic; text-transform: none; letter-spacing: .02em; font-size: 13px; }
.pitch { margin: 8px 0 0; padding: 12px 16px; border-left: 2px solid rgba(85,83,95,.45); background: var(--well); font-size: 15.5px; line-height: 1.55; color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
.ext { margin: 6px 0 0; font-style: italic; font-size: 13px; color: var(--ink-faded); }
h1.q { margin: 0; font-weight: 400; font-size: 34px; line-height: 1.1; color: var(--ink); }
.cons { margin: 12px 0 22px; font-size: 17px; line-height: 1.5; color: var(--ink); }
.cons b { font-weight: 600; color: var(--ink-wet); overflow-wrap: anywhere; }
textarea { display: block; width: 100%; margin-top: 6px; min-height: 112px; resize: vertical; border: 1px solid rgba(19,28,46,.38); background: rgba(255,255,255,.32); padding: 9px 12px; font: inherit; font-size: 15px; line-height: 1.5; color: var(--ink); border-radius: 0; }
textarea::placeholder { font-style: italic; color: rgba(85,83,95,.8); }
textarea:focus-visible { outline: 2px solid var(--gilt); outline-offset: 1px; }
.help { margin: 6px 0 0; font-style: italic; font-size: 13.5px; line-height: 1.45; color: var(--ink-faded); }
details { margin-top: 16px; }
summary { font-size: 12px; letter-spacing: .2em; text-transform: uppercase; color: var(--ink); cursor: pointer; list-style: none; display: inline-flex; gap: 8px; align-items: center; }
summary::-webkit-details-marker { display: none; }
summary::before { content: ""; width: 0; height: 0; border-top: 4px solid transparent; border-bottom: 4px solid transparent; border-left: 6px solid var(--ink); }
details[open] summary::before { border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 6px solid var(--ink); border-bottom: 0; }
.preview { margin-top: 10px; padding: 10px 14px; background: var(--well); border-left: 2px solid rgba(171,131,64,.7); font-size: 14.5px; line-height: 1.5; color: var(--ink); }
.preview p { margin: 0 0 8px; } .preview p:last-child { margin: 0; }
.commit { margin-top: 24px; display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
.press { appearance: none; -webkit-appearance: none; cursor: pointer; font: inherit; font-size: 13px; letter-spacing: .22em; text-transform: uppercase; color: #f3ecdc; padding: 15px 24px; border: 1px solid var(--gilt); border-radius: 0; box-shadow: inset 0 0 0 3px var(--btn), inset 0 0 0 4px rgba(171,131,64,.55); background: var(--btn); text-align: center; }
.press:hover { filter: brightness(1.12); }
.press:focus-visible { outline: 2px solid var(--gilt); outline-offset: 3px; }
.press--accept { --btn: var(--navy); }
.press--reject { --btn: var(--crimson); }
.press--quiet { --btn: var(--ink-wet); }
.escape { margin: 0; font-style: italic; font-size: 14.5px; line-height: 1.5; color: var(--ink-faded); }
a { color: var(--ink-wet); }
.cross { font-style: normal; font-size: 12px; letter-spacing: .18em; text-transform: uppercase; color: var(--ink-wet); text-decoration: none; border-bottom: 1px solid rgba(27,43,75,.35); }
.cross:hover, .cross:focus-visible { border-bottom-color: var(--ink-wet); }
.sep { color: rgba(85,83,95,.6); padding: 0 6px; }
.banner { margin: 0 0 18px; padding: 10px 14px; border-left: 2px solid var(--gilt); background: rgba(171,131,64,.1); font-size: 15px; line-height: 1.5; }
.banner--error { border-left-color: var(--crimson); background: rgba(74,29,31,.07); color: var(--crimson); }
.status { margin-top: 26px; max-width: 600px; }
.status .kv { margin-top: 26px; }
.note { margin: 0 0 8px; }
.controls { margin: 4px 0 0; }
@media (max-width: 819px) {
  .desk { padding: 18px 10px 32px; }
  .sheet { padding: 26px 22px 32px; }
  .cols { grid-template-columns: 1fr; gap: 34px; }
  h1.q { font-size: 28px; }
  .kv th { width: 118px; }
  .top { flex-wrap: wrap; }
  .mark { letter-spacing: .28em; font-size: 11px; white-space: normal; }
}
`;

type StampTone = 'pending' | 'done' | 'warn' | 'muted';

const page = (input: {
  readonly title: string;
  readonly stamp: string;
  readonly tone: StampTone;
  readonly body: string;
  readonly narrow: boolean;
}): string => {
  const toneClass = input.tone === 'pending' ? '' : ` stamp--${input.tone}`;
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="same-origin">
<title>${escapeHtml(input.title)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="desk"><div class="shadow${input.narrow ? ' shadow--narrow' : ''}"><main class="sheet">
<header class="top"><span class="stamp${toneClass}">${escapeHtml(input.stamp)}</span><span class="mark">The Goblet of Fire</span></header>
${input.body}
</main></div></div>
</body>
</html>`;
};

const TITLE_RECORDED = 'Decision recorded — The Goblet of Fire';
const TITLE_UNAVAILABLE = 'Decision link unavailable — The Goblet of Fire';

const notProvided = '<em>Not provided</em>';

const ledger = (app: ApplicationRecord): string => {
  const senderRole = app.senderRole.trim();
  const jobSpecUrl = app.jobSpecUrl.trim();
  let jobSpecHtml = notProvided;
  const canonicalJobSpecUrl = jobSpecUrl === '' ? null : normalizeJobSpecUrl(jobSpecUrl);
  if (canonicalJobSpecUrl !== null) {
    const safeUrl = escapeHtml(canonicalJobSpecUrl);
    jobSpecHtml = `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" style="overflow-wrap:anywhere">${safeUrl}</a>`;
  } else if (jobSpecUrl !== '') {
    jobSpecHtml = `<span style="overflow-wrap:anywhere">${escapeHtml(jobSpecUrl)}</span>`;
  }
  return `<section aria-label="Application">
<table class="kv">
<tr><th scope="row">Role offered</th><td>${escapeHtml(app.role)}</td></tr>
<tr><th scope="row">Company</th><td>${escapeHtml(app.company)}</td></tr>
<tr><th scope="row">Sender role</th><td>${senderRole === '' ? notProvided : escapeHtml(senderRole)}</td></tr>
<tr><th scope="row">Applicant email</th><td>${escapeHtml(app.applicantEmail)}</td></tr>
<tr><th scope="row">Annual salary</th><td>£${formatSalaryDigits(app.salaryGbp)} / year</td></tr>
<tr><th scope="row">Arrangement</th><td>${escapeHtml(ARRANGEMENT_LABELS[app.arrangement])}</td></tr>
<tr><th scope="row">Job spec</th><td>${jobSpecHtml}</td></tr>
<tr><th scope="row">Submitted</th><td>${formatLondonDate(app.createdAtMs)}</td></tr>
</table>
<div class="lbl" style="margin-top:20px">${escapeHtml(PITCH_LABEL)}</div>
<blockquote class="pitch">${escapeHtml(app.pitch)}</blockquote>
<p class="ext">${escapeHtml(PITCH_CAUTION)}</p>
</section>`;
};

const compactSummary = (app: ApplicationRecord, showNote: boolean): string => {
  const note = (app.customRejectionReason ?? '').trim();
  const noteRow =
    showNote && app.outcome === 'rejected' && note !== ''
      ? `<tr><th scope="row">Note sent</th><td>${escapeHtmlMultiline(note)}</td></tr>`
      : '';
  return `<table class="kv">
<tr><th scope="row">Role offered</th><td>${escapeHtml(app.role)}</td></tr>
<tr><th scope="row">Company</th><td>${escapeHtml(app.company)}</td></tr>
<tr><th scope="row">Applicant email</th><td>${escapeHtml(app.applicantEmail)}</td></tr>
<tr><th scope="row">Submitted</th><td>${formatLondonDate(app.createdAtMs)}</td></tr>
${noteRow}
</table>`;
};

const errorBanner = (message: string | null): string =>
  message === null ? '' : `<p class="banner banner--error" role="alert">${escapeHtml(message)}</p>`;

export const ACCEPT_FAILURE =
  'The acceptance could not be recorded right now. No decision was saved and no email was sent — try confirming again.';
export const REJECT_FAILURE =
  'The rejection could not be recorded right now. No decision was saved and your note is still here — try confirming again.';
export const RESEND_FAILURE =
  'The resend request could not be completed right now. Try again in a moment.';
export const LOAD_FAILURE = 'No decision was changed. Try again in a moment.';
export const RESEND_BANNER = 'Resend requested — check the updated status below.';

export const overLimitMessage = (over: number): string =>
  `Shorten your note by ${over} ${over === 1 ? 'character' : 'characters'} to stay within 1,000.`;

const acceptForm = (
  token: string,
  app: ApplicationRecord | null,
  error: string | null,
  hasBookingUrl: boolean,
): string => {
  const email = app === null ? 'the applicant' : `<b>${escapeHtml(app.applicantEmail)}</b>`;
  const shared = hasBookingUrl
    ? 'your direct email address, phone number, and booking link'
    : 'your direct email address and phone number';
  return `<form method="post" action="${path(token, 'accept')}" aria-labelledby="q">
<h1 class="q" id="q">Accept this application and send your contact details?</h1>
<p class="cons">Confirming emails ${email} with ${shared}. This cannot be undone.</p>
${errorBanner(error)}
<div class="commit">
<button class="press press--accept" type="submit">Confirm acceptance &amp; send contact details</button>
<p class="escape"><a class="cross" href="${path(token, 'reject')}">Reject instead</a><span class="sep" aria-hidden="true">·</span>Close this tab to leave this application pending.</p>
</div>
</form>`;
};

const rejectForm = (
  token: string,
  app: ApplicationRecord | null,
  note: string,
  error: string | null,
): string => {
  const email = app === null ? 'the applicant' : `<b>${escapeHtml(app.applicantEmail)}</b>`;
  const [first, second] = STANDARD_REJECTION_PARAGRAPHS;
  return `<form method="post" action="${path(token, 'reject')}" aria-labelledby="q">
<h1 class="q" id="q">Reject this application?</h1>
<p class="cons">Confirming sends a rejection email to ${email}. This cannot be undone.</p>
${errorBanner(error)}
<label class="lbl" for="reason">Reason for rejection <span class="opt">Optional</span></label>
<textarea id="reason" name="reason" rows="5" maxlength="${MAX_CUSTOM_REJECTION_CHARS}" placeholder="Write a brief note if you would like to share feedback." aria-describedby="reason-help">${escapeHtml(note)}</textarea>
<p class="help" id="reason-help">Included verbatim in the rejection email. Leave blank to send the standard polite rejection with no specific feedback.</p>
<details>
<summary>Preview standard message</summary>
<div class="preview"><p>${escapeHtml(first)}</p><p>${escapeHtml(second)}</p></div>
</details>
<div class="commit">
<button class="press press--reject" type="submit">Confirm rejection &amp; send email</button>
<p class="escape"><a class="cross" href="${path(token, 'accept')}">Accept instead</a><span class="sep" aria-hidden="true">·</span>Close this tab to leave this application pending.</p>
</div>
</form>`;
};

const confirmPage = (
  action: 'accept' | 'reject',
  token: string,
  app: ApplicationRecord | null,
  options: {
    readonly note?: string;
    readonly error?: string | null;
    readonly hasBookingUrl?: boolean;
  } = {},
): string => {
  const error = options.error ?? null;
  const form =
    action === 'accept'
      ? acceptForm(token, app, error, options.hasBookingUrl === true)
      : rejectForm(token, app, options.note ?? '', error);
  const body =
    app === null
      ? `<div class="status">${form}</div>`
      : `<div class="cols">${ledger(app)}${form}</div>`;
  return page({
    title:
      action === 'accept'
        ? 'Accept application — The Goblet of Fire'
        : 'Reject application — The Goblet of Fire',
    stamp: 'Pending review',
    tone: 'pending',
    body,
    narrow: app === null,
  });
};

const simpleStatusPage = (input: {
  readonly title: string;
  readonly stamp: string;
  readonly tone: StampTone;
  readonly heading: string;
  readonly bodyHtml: string;
  readonly extraHtml?: string;
}): string =>
  page({
    title: input.title,
    stamp: input.stamp,
    tone: input.tone,
    narrow: true,
    body: `<div class="status"><h1 class="q">${escapeHtml(input.heading)}</h1><p class="cons">${input.bodyHtml}</p>${input.extraHtml ?? ''}</div>`,
  });

export const invalidPage = (): Response =>
  htmlResponse(
    404,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Link not recognised',
      tone: 'muted',
      heading: 'This decision link was not recognised.',
      bodyHtml:
        'It may have been copied incompletely or altered. Open the original email in your inbox and follow the link again.',
    }),
  );

const expiredPage = (): Response =>
  htmlResponse(
    410,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Link expired',
      tone: 'muted',
      heading: 'This decision link has expired.',
      bodyHtml:
        'Decision links remain active for 90 days after an application is received. Open the original email in your inbox if you want to reply to the applicant directly.',
    }),
  );

const forbiddenPage = (): Response =>
  htmlResponse(
    403,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Not allowed',
      tone: 'muted',
      heading: 'This request was blocked.',
      bodyHtml:
        'Decisions can only be confirmed from the decision page itself. Open the link from the original email and confirm there.',
    }),
  );

const unreadablePage = (): Response =>
  htmlResponse(
    400,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Not recorded',
      tone: 'warn',
      heading: 'This request could not be read.',
      bodyHtml: 'No decision was saved. Go back and try confirming again.',
    }),
  );

const tooLargePage = (): Response =>
  htmlResponse(
    413,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Not recorded',
      tone: 'warn',
      heading: 'This request was too large.',
      bodyHtml: 'No decision was saved. Go back, shorten your note, and try confirming again.',
    }),
  );

const loadFailurePage = (): Response =>
  htmlResponse(
    503,
    simpleStatusPage({
      title: TITLE_UNAVAILABLE,
      stamp: 'Unavailable',
      tone: 'muted',
      heading: 'This page could not be loaded.',
      bodyHtml: escapeHtml(LOAD_FAILURE),
    }),
  );

// ---------------------------------------------------------------------------------------------
// Status views
// ---------------------------------------------------------------------------------------------

type Delivery = 'sent' | 'queued' | 'uncertain' | 'undeliverable' | 'dead';

const deliveryOf = (outbox: OutboxRecord | null): Delivery => {
  if (outbox === null) {
    return 'queued';
  }
  switch (outbox.status) {
    case 'sent':
      return 'sent';
    case 'pending':
    case 'sending':
      return 'queued';
    case 'uncertain':
      return 'uncertain';
    case 'undeliverable':
      return 'undeliverable';
    case 'dead':
      return 'dead';
  }
};

const isResendable = (delivery: Delivery): boolean =>
  delivery === 'uncertain' || delivery === 'undeliverable' || delivery === 'dead';

const resendForm = (token: string, nonce: string): string =>
  `<form method="post" action="${path(token, 'resend')}" class="controls"><input type="hidden" name="nonce" value="${escapeHtml(nonce)}"><button class="press press--quiet" type="submit">Resend decision email</button></form>`;

interface StatusViewInput {
  readonly token: string;
  readonly app: ApplicationRecord;
  readonly delivery: Delivery;
  readonly nonce: string | null;
  readonly banner: string | null;
}

const deliveryView = ({ token, app, delivery, nonce, banner }: StatusViewInput): string => {
  const accepted = app.outcome === 'accepted';
  const word = accepted ? 'acceptance' : 'rejection';
  const email = `<b>${escapeHtml(app.applicantEmail)}</b>`;
  const decided = formatLondonDate(app.decidedAtMs ?? app.createdAtMs);
  const hasNote = (app.customRejectionReason ?? '').trim() !== '';

  let stamp: string;
  let tone: StampTone;
  let heading: string;
  let bodyHtml: string;
  let controls = '';

  switch (delivery) {
    case 'sent':
      stamp = accepted ? 'Accepted' : 'Rejected';
      tone = 'done';
      heading = accepted ? 'Acceptance sent.' : 'Rejection sent.';
      if (accepted) {
        bodyHtml = `An acceptance email with your direct contact details was sent to ${email} on ${decided}. This link can no longer be used.`;
      } else if (hasNote) {
        bodyHtml = `A rejection email including your note was sent to ${email} on ${decided}. This link can no longer be used.`;
      } else {
        bodyHtml = `The standard rejection email was sent to ${email} on ${decided}. This link can no longer be used.`;
      }
      break;
    case 'queued':
      stamp = accepted ? 'Accepted · Sending' : 'Rejected · Sending';
      tone = 'pending';
      heading = 'Decision recorded. Email queued.';
      bodyHtml = `Your ${word} was recorded on ${decided} and the email to ${email} is queued for delivery. Refresh this page in a moment to check whether it has been sent.`;
      controls = `<p class="controls"><a class="cross" href="${path(token, 'status')}">Refresh status</a></p>`;
      break;
    case 'uncertain':
      stamp = 'Delivery uncertain';
      tone = 'warn';
      heading = 'Decision recorded, but delivery could not be confirmed.';
      bodyHtml = `Your ${word} was recorded on ${decided}, but the mail request to ${email} timed out before delivery was confirmed. Check whether the message was sent before resending to avoid sending a duplicate.`;
      break;
    case 'undeliverable':
      stamp = 'Undeliverable';
      tone = 'warn';
      heading = 'Decision recorded, but the recipient address was rejected.';
      bodyHtml = `Your ${word} was recorded on ${decided}, but the mail server rejected ${email}. Check the address for typos, reach out personally if needed, or try resending below.`;
      break;
    case 'dead':
      stamp = 'Delivery failed';
      tone = 'warn';
      heading = 'Decision recorded, but the email could not be sent.';
      bodyHtml = `Your ${word} was recorded on ${decided}, but delivery to ${email} failed after repeated attempts. You can try sending the decision email again below.`;
      break;
  }
  if (isResendable(delivery) && nonce !== null) {
    controls = resendForm(token, nonce);
  }

  const bannerHtml =
    banner === null ? '' : `<p class="banner" role="status">${escapeHtml(banner)}</p>`;
  return page({
    title: TITLE_RECORDED,
    stamp,
    tone,
    narrow: true,
    body: `<div class="status">${bannerHtml}<h1 class="q">${escapeHtml(heading)}</h1><p class="cons">${bodyHtml}</p>${controls}${compactSummary(app, true)}</div>`,
  });
};

const alreadyDecidedView = (app: ApplicationRecord): string => {
  const email = `<b>${escapeHtml(app.applicantEmail)}</b>`;
  if (app.outcome === 'accepted') {
    return page({
      title: TITLE_RECORDED,
      stamp: 'Already accepted',
      tone: 'done',
      narrow: true,
      body: `<div class="status"><h1 class="q">This application was already accepted.</h1><p class="cons">An acceptance email with your direct contact details was recorded for ${email} on ${formatLondonDate(app.decidedAtMs ?? app.createdAtMs)}. No new email was sent.</p>${compactSummary(app, false)}</div>`,
    });
  }
  if (app.outcome === 'rejected') {
    return page({
      title: TITLE_RECORDED,
      stamp: 'Already rejected',
      tone: 'done',
      narrow: true,
      body: `<div class="status"><h1 class="q">This application was already rejected.</h1><p class="cons">A rejection email was recorded for ${email} on ${formatLondonDate(app.decidedAtMs ?? app.createdAtMs)}. No new email was sent.</p>${compactSummary(app, true)}</div>`,
    });
  }
  return page({
    title: TITLE_RECORDED,
    stamp: 'Auto-rejected',
    tone: 'muted',
    narrow: true,
    body: `<div class="status"><h1 class="q">This application was already auto-rejected.</h1><p class="cons">An automated rejection was sent to ${email} on ${formatLondonDate(app.createdAtMs)}. No new email was sent.</p>${compactSummary(app, false)}</div>`,
  });
};

const isDecided = (app: ApplicationRecord): boolean =>
  app.outcome === 'accepted' || app.outcome === 'rejected';

/** Links die 90 days after receipt for every view — pending or decided — and for resends. */
const isExpired = (app: ApplicationRecord, nowMs: number): boolean =>
  app.decisionTokenExpiresAtMs === null || app.decisionTokenExpiresAtMs <= nowMs;

const freshNonce = (db: D1Database, app: ApplicationRecord): Effect.Effect<string, DbError> =>
  Effect.gen(function* () {
    const nonce = generateRandomToken();
    const nonceHash = yield* Effect.promise(() => sha256Hex(nonce));
    yield* issueResendNonce(db, app.id, nonceHash);
    return nonce;
  });

/** Delivery view for a decided application, issuing a resend nonce when a resend is offered. */
const renderDecidedStatus = (
  db: D1Database,
  token: string,
  lookup: DecisionLookup,
  banner: string | null,
): Effect.Effect<Response, DbError> =>
  Effect.gen(function* () {
    const delivery = deliveryOf(lookup.decisionOutbox);
    const nonce = isResendable(delivery) ? yield* freshNonce(db, lookup.application) : null;
    return htmlResponse(
      200,
      deliveryView({ token, app: lookup.application, delivery, nonce, banner }),
    );
  });

/** What `GET`/`POST` accept|reject show once the application is no longer pending. */
const renderNotPending = (
  db: D1Database,
  token: string,
  lookup: DecisionLookup,
): Effect.Effect<Response, DbError> => {
  const app = lookup.application;
  if (isDecided(app) && deliveryOf(lookup.decisionOutbox) !== 'sent') {
    return renderDecidedStatus(db, token, lookup, null);
  }
  return Effect.succeed(htmlResponse(200, alreadyDecidedView(app)));
};

// ---------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------

const lookupToken = (db: D1Database, token: string) =>
  Effect.promise(() => sha256Hex(token)).pipe(
    Effect.flatMap(tokenHash =>
      findApplicationByTokenHash(db, tokenHash).pipe(Effect.map(lookup => ({ tokenHash, lookup }))),
    ),
  );

const drainDecision = (deps: DecideDeps, applicationId: string): Effect.Effect<void> => {
  const config = deps.config;
  if (config === null) {
    return Effect.logWarning('decision email waiting for runtime configuration');
  }
  return drainOutbox(deps.db, config, { ...DECISION_DRAIN, onlyApplicationId: applicationId }).pipe(
    Effect.asVoid,
    Effect.catch(error =>
      Effect.logWarning('decision drain failed').pipe(
        Effect.annotateLogs({ operation: error.operation }),
      ),
    ),
  );
};

const handleGetConfirm = (
  deps: DecideDeps,
  token: string,
  action: 'accept' | 'reject',
): Effect.Effect<Response, DbError> =>
  Effect.gen(function* () {
    const { lookup } = yield* lookupToken(deps.db, token);
    if (lookup === null) {
      return invalidPage();
    }
    const nowMs = yield* Clock.currentTimeMillis;
    if (isExpired(lookup.application, nowMs)) {
      return expiredPage();
    }
    if (lookup.application.outcome !== 'pending_review') {
      return yield* renderNotPending(deps.db, token, lookup);
    }
    return htmlResponse(
      200,
      confirmPage(action, token, lookup.application, {
        hasBookingUrl: deps.config?.bookingUrl !== null && deps.config?.bookingUrl !== undefined,
      }),
    );
  });

const parseForm = (text: string): URLSearchParams => {
  try {
    return new URLSearchParams(text);
  } catch {
    return new URLSearchParams();
  }
};

const handlePostDecision = (
  deps: DecideDeps,
  request: Request,
  token: string,
  action: 'accept' | 'reject',
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const body = yield* readBodyWithCap(request, MAX_REQUEST_BYTES);
    if (body._tag === 'TooLarge') {
      return tooLargePage();
    }
    if (body._tag === 'Unreadable' && action === 'reject') {
      // Never turn an unreadable note into a committed blank rejection.
      return unreadablePage();
    }
    const form = parseForm(body._tag === 'Ok' ? body.text : '');
    const note =
      action === 'reject' ? (form.get('reason') ?? '').replaceAll('\r\n', '\n').trim() : '';
    const failure = action === 'accept' ? ACCEPT_FAILURE : REJECT_FAILURE;

    const hasBookingUrl = deps.config?.bookingUrl !== null && deps.config?.bookingUrl !== undefined;
    const looked = yield* Effect.result(lookupToken(deps.db, token));
    if (looked._tag === 'Failure') {
      return htmlResponse(
        503,
        confirmPage(action, token, null, { note, error: failure, hasBookingUrl }),
      );
    }
    const { tokenHash, lookup } = looked.success;
    if (lookup === null) {
      return invalidPage();
    }
    const app = lookup.application;
    const nowMs = yield* Clock.currentTimeMillis;
    if (isExpired(app, nowMs)) {
      return expiredPage();
    }
    if (app.outcome !== 'pending_review') {
      return redirect(path(token, 'status'));
    }

    const noteLength = [...note].length;
    if (noteLength > MAX_CUSTOM_REJECTION_CHARS) {
      return htmlResponse(
        400,
        confirmPage(action, token, app, {
          note,
          error: overLimitMessage(noteLength - MAX_CUSTOM_REJECTION_CHARS),
        }),
      );
    }

    const committed = yield* Effect.result(
      commitDecisionAtomic(deps.db, {
        tokenHash,
        outcome: action === 'accept' ? 'accepted' : 'rejected',
        nowMs,
        customRejectionReason: note === '' ? null : note,
      }),
    );
    if (committed._tag === 'Failure') {
      yield* Effect.logError('decision commit failed');
      return htmlResponse(
        503,
        confirmPage(action, token, app, { note, error: failure, hasBookingUrl }),
      );
    }
    if (committed.success) {
      yield* drainDecision(deps, app.id);
    }
    return redirect(path(token, 'status'));
  });

const handleGetStatus = (
  deps: DecideDeps,
  request: Request,
  token: string,
): Effect.Effect<Response, DbError> =>
  Effect.gen(function* () {
    const { lookup } = yield* lookupToken(deps.db, token);
    if (lookup === null) {
      return invalidPage();
    }
    const app = lookup.application;
    const nowMs = yield* Clock.currentTimeMillis;
    if (isExpired(app, nowMs)) {
      return expiredPage();
    }
    if (app.outcome === 'pending_review') {
      return redirect(path(token, 'accept'));
    }
    if (!isDecided(app)) {
      return htmlResponse(200, alreadyDecidedView(app));
    }
    const resent = new URL(request.url).searchParams.get('resent') === '1';
    return yield* renderDecidedStatus(deps.db, token, lookup, resent ? RESEND_BANNER : null);
  });

const handlePostResend = (
  deps: DecideDeps,
  request: Request,
  token: string,
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const body = yield* readBodyWithCap(request, MAX_REQUEST_BYTES);
    if (body._tag === 'TooLarge') {
      return tooLargePage();
    }
    const nonce = (parseForm(body._tag === 'Ok' ? body.text : '').get('nonce') ?? '').trim();

    const outcome = yield* Effect.result(
      Effect.gen(function* () {
        const { lookup } = yield* lookupToken(deps.db, token);
        if (lookup === null) {
          return invalidPage();
        }
        const app = lookup.application;
        const nowMs = yield* Clock.currentTimeMillis;
        if (isExpired(app, nowMs)) {
          return expiredPage();
        }
        if (!isDecided(app) || nonce === '') {
          return redirect(path(token, 'status'));
        }
        const nonceHash = yield* Effect.promise(() => sha256Hex(nonce));
        const consumed = yield* consumeResendAndRequeueAtomic(deps.db, {
          applicationId: app.id,
          nonceHash,
          nowMs,
        });
        if (!consumed.requeued) {
          return redirect(path(token, 'status'));
        }
        yield* drainDecision(deps, app.id);
        return redirect(`${path(token, 'status')}?resent=1`);
      }),
    );
    if (outcome._tag === 'Failure') {
      return htmlResponse(
        503,
        simpleStatusPage({
          title: TITLE_RECORDED,
          stamp: 'Not resent',
          tone: 'warn',
          heading: 'Resend not completed.',
          bodyHtml: escapeHtml(RESEND_FAILURE),
          extraHtml: `<p class="controls"><a class="cross" href="${path(token, 'status')}">Refresh status</a></p>`,
        }),
      );
    }
    return outcome.success;
  });

/** Routes every `/decide/*` request. Always resolves to a response carrying security headers. */
export const handleDecideRequest = (
  request: Request,
  deps: DecideDeps,
): Effect.Effect<Response> => {
  const url = new URL(request.url);
  const match = ROUTE_PATTERN.exec(url.pathname);
  const token = match?.[1] ?? '';
  const action = match?.[2];
  if (match === null || action === undefined || !TOKEN_PATTERN.test(token)) {
    return Effect.succeed(invalidPage());
  }

  const method = request.method.toUpperCase();
  if (method === 'POST') {
    if (isCrossSite(request)) {
      return Effect.succeed(forbiddenPage());
    }
    if (action === 'accept' || action === 'reject') {
      return handlePostDecision(deps, request, token, action);
    }
    if (action === 'resend') {
      return handlePostResend(deps, request, token);
    }
    return Effect.succeed(redirect(path(token, 'status')));
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return Effect.succeed(
      new Response(null, {
        status: 405,
        headers: { ...DECIDE_SECURITY_HEADERS, Allow: 'GET, HEAD, POST' },
      }),
    );
  }

  let handled: Effect.Effect<Response, DbError>;
  if (action === 'accept' || action === 'reject') {
    handled = handleGetConfirm(deps, token, action);
  } else if (action === 'status') {
    handled = handleGetStatus(deps, request, token);
  } else {
    handled = Effect.succeed(redirect(path(token, 'status')));
  }
  return handled.pipe(
    Effect.catch(error =>
      Effect.logError('decide page failed').pipe(
        Effect.annotateLogs({ operation: error.operation }),
        Effect.as(loadFailurePage()),
      ),
    ),
  );
};
