/**
 * Branded 600px HTML + exact plaintext email templates (variants `#1`–`#6b`).
 *
 * Copy is verbatim from the final copy reference. Applicant emails never echo company, sender
 * role, job spec link, pitch, salary, or any threshold; their subjects start with `OWL_PREFIX` (`🦉 `) followed
 * by fixed 7-bit ASCII. Contact details appear only in `#5`. Owner emails (`#4a–c`) carry
 * `OWL_PREFIX`, an ASCII-sanitised role/company, and `[#shortId]` in the subject so Gmail never
 * threads distinct applications together. HTML `<title>` and all email bodies stay emoji-free.
 */
import {
  ARRANGEMENT_LABELS,
  normalizeExternalUrl,
  normalizeJobSpecUrl,
  SPONSOR_PRICE_GBP_MONTHLY,
  sanitizeAsciiForSubject,
} from '@goblet/api';
import {
  escapeHtml,
  escapeHtmlMultiline,
  formatLondonDate,
  formatSalaryDigits,
  OWL_PREFIX,
  withOwlPrefix,
} from './format';
import type { OutgoingEmail } from './mail';
import type { ApplicationRecord } from './model';

export type EmailVariant =
  | '1'
  | '2'
  | '3a'
  | '3b'
  | '3c'
  | '4a'
  | '4b'
  | '4c'
  | '5'
  | '6a'
  | '6b'
  | 'sponsor';

export interface RenderedEmail extends OutgoingEmail {
  readonly variant: EmailVariant;
}

export const SITE_HOST = 'goblet.ycmjason.com';
export const SITE_URL = 'https://goblet.ycmjason.com/';

export { OWL_PREFIX };

const APPLICANT_TITLES = {
  underReview: 'Your application to Jason Yu - under review',
  update: 'Update on your application to Jason Yu',
  selected: 'Your application to Jason Yu - selected',
} as const;

export const APPLICANT_SUBJECTS = {
  underReview: withOwlPrefix(APPLICANT_TITLES.underReview),
  update: withOwlPrefix(APPLICANT_TITLES.update),
  selected: withOwlPrefix(APPLICANT_TITLES.selected),
} as const;

/** Exact `#6b` paragraphs — also shown in the reject page's `Preview standard message`. */
export const STANDARD_REJECTION_PARAGRAPHS = [
  'After reviewing the details personally, Jason has decided not to move forward with this role at this time. Unfortunately, we are unable to share more specific feedback regarding this decision.',
  'We wish you every luck in finding your candidate, and we welcome another application in the future.',
] as const;

export const PITCH_CAUTION = 'External submission — do not open unfamiliar links in the pitch.';
export const PITCH_LABEL = 'Why should Jason pick this job?';

// ---------------------------------------------------------------------------------------------
// Stationery (Sketch B): gold-on-dark banner above a gilt-ruled cream sheet.
// ---------------------------------------------------------------------------------------------

const C = {
  ground: '#0b0a09',
  page: '#efe7d5',
  ink: '#131c2e',
  wet: '#1b2b4b',
  faded: '#55535f',
  gilt: '#ab8340',
  giltDeep: '#7d5f2a',
  pencil: '#c3b8a6',
  well: '#e7ddc8',
  rule: '#cfc5b0',
  hairline: '#ddd3bf',
  crimson: '#4a1d1f',
} as const;

const F = "Georgia, 'Times New Roman', Times, serif";

type Stamp =
  | 'UNDER REVIEW'
  | 'NOT SELECTED'
  | 'SELECTED'
  | 'PENDING REVIEW'
  | 'AUTO-REJECTED'
  | 'FICTIONAL'
  | 'SPONSORSHIP';

const STAMP_STYLES: Readonly<Record<Stamp, string>> = {
  'UNDER REVIEW': `border:1px solid ${C.faded};color:${C.faded};`,
  'NOT SELECTED': `border:1px solid ${C.ink};color:${C.ink};`,
  SELECTED: `border:3px double ${C.giltDeep};color:${C.giltDeep};`,
  'PENDING REVIEW': `border:1px solid ${C.wet};color:${C.wet};background:#e9e1cf;`,
  'AUTO-REJECTED': `border:1px solid ${C.crimson};color:${C.crimson};`,
  FICTIONAL: `border:1px dashed ${C.faded};color:${C.faded};`,
  SPONSORSHIP: `border:3px double ${C.giltDeep};color:${C.giltDeep};background:#e9e1cf;`,
};

const p = (html: string, extra = ''): string =>
  `<p style="margin:0 0 16px;font-family:${F};font-size:16px;line-height:1.6;color:${C.ink};${extra}">${html}</p>`;

const label = (text: string): string =>
  `<span style="font-family:${F};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${C.faded};">${escapeHtml(text)}</span>`;

const link = (href: string, text: string): string =>
  `<a href="${escapeHtml(href)}" style="color:${C.wet};text-decoration:underline;">${escapeHtml(text)}</a>`;

const siteLink = link(SITE_URL, SITE_HOST);

const stampRow = (stamp: Stamp, date: string): string => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  <td align="left" valign="middle"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.page}" style="${STAMP_STYLES[stamp]}padding:6px 12px 5px;font-family:${F};font-size:12px;letter-spacing:3px;font-weight:bold;">${stamp}</td></tr></table></td>
  <td align="right" valign="middle">${label(date)}</td>
</tr></table>`;

const rule = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${C.rule};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table>`;

const signoff = (greeting: string, name: string, role: string): string =>
  `<p style="margin:26px 0 0;font-family:${F};font-size:16px;line-height:1.6;color:${C.ink};">${greeting}<br><strong style="font-weight:bold;">${name}</strong><br><em style="color:${C.faded};">${role}</em></p>`;

const callout = (innerHtml: string, border = C.gilt): string => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;"><tr>
  <td bgcolor="${C.well}" style="border-left:2px solid ${border};background:${C.well};padding:14px 18px;font-family:${F};font-size:16px;line-height:1.55;color:${C.ink};">${innerHtml}</td>
</tr></table>`;

const criteriaCallout = (rows: ReadonlyArray<readonly [string, string]>): string =>
  callout(
    rows
      .map(
        ([key, value]) =>
          `<p style="margin:0;font-family:${F};font-size:16px;line-height:1.55;color:${C.ink};"><strong>${key}:</strong> ${value}</p>`,
      )
      .join('<div style="height:8px;line-height:8px;font-size:0;">&nbsp;</div>'),
  );

interface FrameInput {
  readonly title: string;
  readonly preheader: string;
  readonly stamp: Stamp;
  readonly date: string;
  readonly heading: string;
  readonly subheading?: string;
  readonly body: string;
  readonly footer: string;
}

const frame = (input: FrameInput): string => {
  const headingMargin = input.subheading === undefined ? '20px' : '4px';
  const subheading =
    input.subheading === undefined
      ? ''
      : `<p style="margin:0 0 22px;font-family:${F};font-size:17px;font-style:italic;color:${C.faded};">${input.subheading}</p>`;
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(input.title)}</title>
<style>:root{color-scheme:light dark;supported-color-schemes:light dark;}</style>
</head>
<body bgcolor="${C.ground}" style="margin:0;padding:0;background:${C.ground};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.ground};opacity:0;">${escapeHtml(input.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.ground}" style="background:${C.ground};"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.ground}" style="width:600px;max-width:600px;background:${C.ground};">
  <tr><td align="center" style="padding:30px 24px 18px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="border-top:1px solid ${C.gilt};width:28px;font-size:0;">&nbsp;</td>
      <td style="padding:0 14px;font-family:${F};font-size:12px;letter-spacing:5px;text-transform:uppercase;color:${C.gilt};white-space:nowrap;">The Goblet of Fire</td>
      <td style="border-top:1px solid ${C.gilt};width:28px;font-size:0;">&nbsp;</td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:0 24px;">
    <table role="presentation" width="552" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="width:100%;max-width:552px;background:${C.page};border-top:3px solid ${C.gilt};">
      <tr><td bgcolor="${C.page}" style="padding:34px 44px 38px;background:${C.page};color:${C.ink};">
        ${stampRow(input.stamp, input.date)}
        <h1 style="margin:28px 0 ${headingMargin};font-family:${F};font-size:26px;line-height:1.25;font-weight:normal;color:${C.ink};">${input.heading}</h1>
        ${subheading}
        ${input.body}
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:20px 44px 32px;font-family:${F};font-size:12px;line-height:1.6;color:${C.pencil};">${input.footer}</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
};

const TEXT_RULE = '------------------------------------------------------------';

const textHeader = (stamp: Stamp, date: string): string =>
  `THE GOBLET OF FIRE — ${stamp}\n${date}\n${TEXT_RULE}`;

const joinText = (blocks: ReadonlyArray<string>): string => `${blocks.join('\n\n')}\n`;

const roleHtml = (role: string): string => `“<strong>${escapeHtml(role)}</strong>”`;
const roleText = (role: string): string => `"${role}"`;

const SIGNOFF_GOBLET_TEXT = 'With kind regards,\nThe Goblet of Fire\nOn behalf of Jason Yu';
const signoffGobletHtml = signoff(
  'With kind regards,',
  'The Goblet of Fire',
  'On behalf of Jason Yu',
);

// ---------------------------------------------------------------------------------------------
// Applicant submission emails (#1, #2, #3a–c)
// ---------------------------------------------------------------------------------------------

export interface ApplicantEmailContext {
  readonly senderAlias: string;
}

const submissionFooterHtml = (senderAlias: string, submitted: string, tail: string): string =>
  `This message was sent from an unmonitored address (${escapeHtml(senderAlias)}). You received it because this email address was entered at ${SITE_HOST} on ${submitted}. If that was not you, you may safely ignore it — ${tail}`;

const submissionFooterText = (senderAlias: string, submitted: string, tail: string): string =>
  `---\nThis message was sent from an unmonitored address (${senderAlias}).\nYou received it because this email address was entered at ${SITE_URL} on ${submitted}. If that was not you, you may safely ignore it — ${tail}`;

const TAIL_UNDER_REVIEW =
  'you will receive at most one further update if the application is reviewed.';
const TAIL_FINAL = 'no further emails will be sent.';

const renderUnderReview = (app: ApplicationRecord, ctx: ApplicantEmailContext): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const role = app.roleSafeApplicant;
  const openingHtml =
    role === null
      ? `We are pleased to confirm receipt of your recent application to Jason, placed into the Goblet on ${submitted}.`
      : `We are pleased to confirm receipt of your recent application to Jason for the role ${roleHtml(role)}, placed into the Goblet on ${submitted}.`;
  const openingText =
    role === null
      ? `We are pleased to confirm receipt of your recent application to Jason, placed into the Goblet on ${submitted}.`
      : `We are pleased to confirm receipt of your recent application to Jason for the role ${roleText(role)}, placed into the Goblet on ${submitted}.`;

  const html = frame({
    title: APPLICANT_TITLES.underReview,
    preheader: 'Thank you for your interest. Your application has been placed on file.',
    stamp: 'UNDER REVIEW',
    date: submitted,
    heading: 'Thank you for your application.',
    body: [
      p(openingHtml),
      p(
        'We receive a large volume of applications from organisations hoping to employ Jason, and we sincerely appreciate the time and precision you took to submit yours.',
      ),
      p(
        'Your application has met the initial screening requirements and has been placed on file for Jason’s personal review. If Jason sees fit, you will be contacted directly regarding next steps.',
        'margin-bottom:0;',
      ),
      signoffGobletHtml,
    ].join(''),
    footer: submissionFooterHtml(ctx.senderAlias, submitted, TAIL_UNDER_REVIEW),
  });

  const text = joinText([
    textHeader('UNDER REVIEW', submitted),
    'Thank you for your application.',
    openingText,
    'We receive a large volume of applications from organisations hoping to employ Jason, and we sincerely appreciate the time and precision you took to submit yours.',
    "Your application has met the initial screening requirements and has been placed on file for Jason's personal review. If Jason sees fit, you will be contacted directly regarding next steps.",
    SIGNOFF_GOBLET_TEXT,
    submissionFooterText(ctx.senderAlias, submitted, TAIL_UNDER_REVIEW),
  ]);

  return {
    variant: '1',
    to: app.applicantEmail,
    subject: APPLICANT_SUBJECTS.underReview,
    html,
    text,
  };
};

const renderFictional = (app: ApplicationRecord, ctx: ApplicantEmailContext): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const role = app.roleSafeApplicant;
  const openingHtml =
    role === null
      ? `Thank you for submitting your recent application to Jason, received on ${submitted}.`
      : `Thank you for submitting your recent application to Jason for the role ${roleHtml(role)}, received on ${submitted}.`;
  const openingText =
    role === null
      ? `Thank you for submitting your recent application to Jason, received on ${submitted}.`
      : `Thank you for submitting your recent application to Jason for the role ${roleText(role)}, received on ${submitted}.`;

  const html = frame({
    title: APPLICANT_TITLES.update,
    preheader: 'Thank you for your time. Unfortunately, we will not be proceeding.',
    stamp: 'NOT SELECTED',
    date: submitted,
    heading: 'Thank you for applying to Jason Yu.',
    body: [
      p(openingHtml),
      p(
        'After careful automated consideration, we regret to inform you that we will not be moving forward with your candidacy at this time.',
      ),
      callout(
        '<strong>Reason:</strong> The checkbox <em>“This is a real job”</em> was left unticked. As a matter of policy, Jason can only be employed in positions that exist.',
      ),
      p(
        `Your application has, however, still been delivered to Jason’s inbox — a good pitch is never wasted on the Goblet. Should this role unexpectedly become real in the future, you are warmly invited to throw a fresh application into the flame at ${siteLink} with the box ticked.`,
      ),
      p('We wish you every success in filling the vacancy, real or imagined.', 'margin-bottom:0;'),
      signoffGobletHtml,
    ].join(''),
    footer: submissionFooterHtml(ctx.senderAlias, submitted, TAIL_FINAL),
  });

  const text = joinText([
    textHeader('NOT SELECTED', submitted),
    'Thank you for applying to Jason Yu.',
    openingText,
    'After careful automated consideration, we regret to inform you that we will not be moving forward with your candidacy at this time.',
    'Reason: The checkbox "This is a real job" was left unticked. As a matter of policy, Jason can only be employed in positions that exist.',
    `Your application has, however, still been delivered to Jason's inbox — a good pitch is never wasted on the Goblet. Should this role unexpectedly become real in the future, you are warmly invited to throw a fresh application into the flame at ${SITE_URL} with the box ticked.`,
    'We wish you every success in filling the vacancy, real or imagined.',
    SIGNOFF_GOBLET_TEXT,
    submissionFooterText(ctx.senderAlias, submitted, TAIL_FINAL),
  ]);

  return { variant: '2', to: app.applicantEmail, subject: APPLICANT_SUBJECTS.update, html, text };
};

const renderCriteriaRejection = (
  app: ApplicationRecord,
  ctx: ApplicantEmailContext,
): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const role = app.roleSafeApplicant;
  const failsArrangement = app.rejectionReasons.includes('arrangement');
  const failsSalary = app.rejectionReasons.includes('salary');
  const arrangement = ARRANGEMENT_LABELS[app.arrangement];

  let variant: EmailVariant;
  if (failsArrangement && failsSalary) {
    variant = '3c';
  } else if (failsSalary) {
    variant = '3b';
  } else {
    variant = '3a';
  }

  const openingHtml =
    role === null
      ? `Thank you for your recent application to Jason, received on ${submitted}.`
      : `Thank you for your recent application to Jason for the role ${roleHtml(role)}, received on ${submitted}.`;
  const openingText =
    role === null
      ? `Thank you for your recent application to Jason, received on ${submitted}.`
      : `Thank you for your recent application to Jason for the role ${roleText(role)}, received on ${submitted}.`;
  const bridge =
    'We appreciate the time you took to apply. After reviewing your terms against Jason’s minimum requirements, we will not be moving forward with your application at this time. Unlike most hiring pipelines, we are happy to tell you why:';

  const salaryRow = [
    'Annual salary',
    'The stated annual compensation falls below Jason’s minimum requirements.',
  ] as const;
  const arrangementRow = [
    'Working arrangement',
    `Your application listed <strong>${escapeHtml(arrangement)}</strong>. Jason only considers <strong>Fully remote</strong> roles.`,
  ] as const;
  const salaryLine =
    "- Annual salary: The stated annual compensation falls below Jason's minimum requirements.";
  const arrangementLine = `- Working arrangement: Your application listed ${arrangement}. Jason only considers Fully remote roles.`;

  let rowsHtml: ReadonlyArray<readonly [string, string]>;
  let linesText: string;
  let reapplyHtml: string;
  let reapplyText: string;
  if (variant === '3c') {
    rowsHtml = [salaryRow, arrangementRow];
    linesText = `${salaryLine}\n${arrangementLine}`;
    reapplyHtml = `Should the role become <strong>Fully remote</strong> and the compensation budget open up, you are very welcome to throw a fresh application into the Goblet at ${siteLink}.`;
    reapplyText = `Should the role become Fully remote and the compensation budget open up, you are very welcome to throw a fresh application into the Goblet at ${SITE_URL}.`;
  } else if (variant === '3b') {
    rowsHtml = [salaryRow];
    linesText = salaryLine;
    reapplyHtml = `Your working arrangement meets Jason’s requirements. Should the compensation budget open up, you are very welcome to throw a fresh application into the Goblet at ${siteLink}.`;
    reapplyText = `Your working arrangement meets Jason's requirements. Should the compensation budget open up, you are very welcome to throw a fresh application into the Goblet at ${SITE_URL}.`;
  } else {
    rowsHtml = [arrangementRow];
    linesText = arrangementLine;
    reapplyHtml = `Your stated compensation meets Jason’s requirements. Should the role become <strong>Fully remote</strong>, you are very welcome to throw a fresh application into the Goblet at ${siteLink}.`;
    reapplyText = `Your stated compensation meets Jason's requirements. Should the role become Fully remote, you are very welcome to throw a fresh application into the Goblet at ${SITE_URL}.`;
  }

  const close =
    'A copy of your application has still been logged for Jason’s records, though no further review is scheduled. We wish you every luck in finding the right candidate.';

  const html = frame({
    title: APPLICANT_TITLES.update,
    preheader:
      'Thank you for applying. We have included the criteria your application did not meet.',
    stamp: 'NOT SELECTED',
    date: submitted,
    heading: 'Thank you for applying to Jason Yu.',
    body: [
      p(openingHtml),
      p(bridge),
      criteriaCallout(rowsHtml),
      p(reapplyHtml),
      p(close, 'margin-bottom:0;'),
      signoffGobletHtml,
    ].join(''),
    footer: submissionFooterHtml(ctx.senderAlias, submitted, TAIL_FINAL),
  });

  const text = joinText([
    textHeader('NOT SELECTED', submitted),
    'Thank you for applying to Jason Yu.',
    openingText,
    bridge.replaceAll('’', "'"),
    linesText,
    reapplyText,
    close.replaceAll('’', "'"),
    SIGNOFF_GOBLET_TEXT,
    submissionFooterText(ctx.senderAlias, submitted, TAIL_FINAL),
  ]);

  return { variant, to: app.applicantEmail, subject: APPLICANT_SUBJECTS.update, html, text };
};

/** Automatic applicant email (`#1`, `#2`, `#3a–c`) chosen by the stored outcome. */
export const renderApplicantSubmissionEmail = (
  app: ApplicationRecord,
  ctx: ApplicantEmailContext,
): RenderedEmail => {
  if (app.outcome === 'auto_rejected_fictional') {
    return renderFictional(app, ctx);
  }
  if (app.outcome === 'auto_rejected_criteria') {
    return renderCriteriaRejection(app, ctx);
  }
  // `pending_review` — and decided rows retried late still describe the original receipt.
  return renderUnderReview(app, ctx);
};

// ---------------------------------------------------------------------------------------------
// Owner inbox emails (#4a, #4b, #4c) — compact 2-column ledger (Sketch A)
// ---------------------------------------------------------------------------------------------

export interface OwnerEmailContext {
  readonly ownerEmail: string;
  /** Required for `#4a` (qualifying); ignored for `#4b` / `#4c`. */
  readonly decisionLinks: {
    readonly acceptUrl: string;
    readonly rejectUrl: string;
    readonly expiresAtMs: number;
  } | null;
}

type OwnerKind = 'Application' | 'Rejected' | 'Fictional';

export const buildOwnerSubject = (
  kind: OwnerKind,
  role: string,
  company: string,
  shortId: string,
): string => {
  const prefix = `[Goblet - ${kind}]`;
  const roleAscii = sanitizeAsciiForSubject(role, 40);
  const companyAscii = sanitizeAsciiForSubject(company, 30);
  const idAscii = sanitizeAsciiForSubject(shortId, 12);
  let middle: string;
  if (roleAscii !== '' && companyAscii !== '') {
    middle = `${roleAscii} at ${companyAscii}`;
  } else if (roleAscii !== '') {
    middle = roleAscii;
  } else if (companyAscii !== '') {
    middle = `Submission from ${companyAscii}`;
  } else {
    middle = 'New submission';
  }
  return withOwlPrefix(`${prefix} ${middle} [#${idAscii}]`);
};

const shortReason = (app: ApplicationRecord): string => {
  const arrangement = app.rejectionReasons.includes('arrangement');
  const salary = app.rejectionReasons.includes('salary');
  if (arrangement && salary) {
    return 'not fully remote & below minimum';
  }
  if (arrangement) {
    return 'not fully remote';
  }
  return 'below minimum';
};

const ledgerCell = (
  labelText: string,
  valueHtml: string,
  side: 'left' | 'right',
  last: boolean,
) => {
  const padding = side === 'left' ? 'padding:7px 10px 7px 0;' : 'padding:7px 0 7px 10px;';
  const border = last ? '' : 'border-bottom:1px solid #e2dac7;';
  const width = side === 'left' ? ' width="52%"' : ' width="48%"';
  return `<td${width} valign="top" style="${padding}${border}font-family:${F};font-size:14px;line-height:1.45;color:${C.ink};"><span style="display:block;font-family:${F};font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:${C.faded};">${escapeHtml(labelText)}</span>${valueHtml}</td>`;
};

const cueHtml = (cue: string): string =>
  ` <span style="font-style:italic;color:${C.faded};">&middot; ${escapeHtml(cue)}</span>`;

const notProvidedHtml = `<em style="color:${C.faded};">Not provided</em>`;

const ownerButton = (href: string, text: string, filled: boolean): string =>
  `<td bgcolor="${filled ? C.ink : C.page}" style="background:${filled ? C.ink : C.page};border:1px solid ${C.ink};"><a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 20px;font-family:${F};font-size:12px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;white-space:nowrap;color:${filled ? C.page : C.ink};">${escapeHtml(text)}</a></td>`;

const padLabel = (text: string): string => text.padEnd(19, ' ');

/** Owner inbox email: `#4a` (pending, with decision links), `#4b` (criteria), `#4c` (fictional). */
export const renderOwnerEmail = (app: ApplicationRecord, ctx: OwnerEmailContext): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const salary = `£${formatSalaryDigits(app.salaryGbp)} / year`;
  const arrangement = ARRANGEMENT_LABELS[app.arrangement];
  const senderRole = app.senderRole.trim();
  const jobSpecUrl = app.jobSpecUrl.trim();
  const roleOmitted = app.roleSafeApplicant === null;

  let variant: EmailVariant;
  let kind: OwnerKind;
  let stamp: Stamp;
  let preheader: string;
  let salaryCue: string | null;
  let arrangementCue: string | null;
  let status: string;

  if (app.outcome === 'auto_rejected_fictional') {
    variant = '4c';
    kind = 'Fictional';
    stamp = 'FICTIONAL';
    preheader = 'Unticked real job — auto-rejected, saved for your desk.';
    salaryCue = null;
    arrangementCue = null;
    status = 'No (unticked) · Fictional auto-rejection sent';
  } else if (app.outcome === 'auto_rejected_criteria') {
    const reason = shortReason(app);
    variant = '4b';
    kind = 'Rejected';
    stamp = 'AUTO-REJECTED';
    preheader = `Auto-rejected (${reason}) — already emailed, no action needed.`;
    salaryCue = app.rejectionReasons.includes('salary') ? 'Below minimum' : 'Meets bar';
    arrangementCue = app.rejectionReasons.includes('arrangement')
      ? 'Not fully remote'
      : 'Meets bar';
    status = `Yes · Auto-rejection sent (${reason})`;
  } else {
    variant = '4a';
    kind = 'Application';
    stamp = 'PENDING REVIEW';
    preheader = `£${formatSalaryDigits(app.salaryGbp)}/yr, Fully remote — review and decide.`;
    salaryCue = 'Meets bar';
    arrangementCue = 'Meets bar';
    status = 'Yes · Under review notice sent';
  }

  const links = variant === '4a' ? ctx.decisionLinks : null;
  if (variant === '4a' && links === null) {
    throw new Error('Owner email #4a requires decision links.');
  }

  const salaryHtml = `<strong>${escapeHtml(salary)}</strong>${salaryCue === null ? '' : cueHtml(salaryCue)}`;
  const arrangementHtml = `<strong>${escapeHtml(arrangement)}</strong>${arrangementCue === null ? '' : cueHtml(arrangementCue)}`;
  const senderRoleHtml = senderRole === '' ? notProvidedHtml : escapeHtml(senderRole);
  let jobSpecHtml = notProvidedHtml;
  const canonicalJobSpecUrl = jobSpecUrl === '' ? null : normalizeJobSpecUrl(jobSpecUrl);
  if (canonicalJobSpecUrl !== null) {
    const safeUrl = escapeHtml(canonicalJobSpecUrl);
    jobSpecHtml = `<a href="${safeUrl}" style="color:${C.wet};text-decoration:underline;word-break:break-all;">${safeUrl}</a>`;
  } else if (jobSpecUrl !== '') {
    jobSpecHtml = `<span style="word-break:break-all;">${escapeHtml(jobSpecUrl)}</span>`;
  }
  const omittedRow = roleOmitted
    ? `<tr><td colspan="2" valign="top" style="padding:7px 0;border-top:1px solid #e2dac7;font-family:${F};font-size:14px;line-height:1.45;color:${C.ink};"><span style="display:block;font-family:${F};font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:${C.faded};">Applicant email note</span>Role text was omitted from the applicant email (flagged pattern).</td></tr>`
    : '';

  const ledger = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:1px solid #d5ccb8;border-bottom:1px solid #d5ccb8;">
  <tr>${ledgerCell('From', `<span style="color:${C.wet};">${escapeHtml(app.applicantEmail)}</span>`, 'left', false)}${ledgerCell('Sender role', senderRoleHtml, 'right', false)}</tr>
  <tr>${ledgerCell('Annual salary', salaryHtml, 'left', false)}${ledgerCell('Arrangement', arrangementHtml, 'right', false)}</tr>
  <tr>${ledgerCell('Job spec', jobSpecHtml, 'left', false)}${ledgerCell('Submitted', escapeHtml(submitted), 'right', false)}</tr>
  <tr><td colspan="2" valign="top" style="padding:7px 0;font-family:${F};font-size:14px;line-height:1.45;color:${C.ink};"><span style="display:block;font-family:${F};font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:${C.faded};">Real job · Status</span>${escapeHtml(status)}</td></tr>
  ${omittedRow}
</table>`;

  const pitchBlock = [
    `<p style="margin:0 0 8px;">${label(PITCH_LABEL)}</p>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.well}" style="border-left:2px solid #b9ad94;background:${C.well};padding:14px 18px;font-family:${F};font-size:15px;line-height:1.6;color:${C.ink};white-space:pre-wrap;word-break:break-word;">${escapeHtml(app.pitch)}</td></tr></table>`,
    `<p style="margin:8px 0 24px;font-family:${F};font-size:13px;font-style:italic;color:${C.faded};">${escapeHtml(PITCH_CAUTION)}</p>`,
  ].join('');

  const noActionHtml = `No action needed — an automated rejection has already been sent to ${escapeHtml(app.applicantEmail)}. Write to them directly from your own inbox if you ever want to follow up.`;
  const noActionText = `No action needed — an automated rejection has already been sent to ${app.applicantEmail}. Write to them directly from your own inbox if you ever want to follow up.`;

  let actionHtml: string;
  let actionText: string;
  if (links !== null) {
    const expires = formatLondonDate(links.expiresAtMs);
    actionHtml = [
      rule,
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 14px;"><tr>${ownerButton(links.acceptUrl, 'Accept application', true)}<td width="14" style="font-size:0;">&nbsp;</td>${ownerButton(links.rejectUrl, 'Reject application', false)}</tr></table>`,
      `<p style="margin:0 0 10px;font-family:${F};font-size:13px;line-height:1.55;font-style:italic;color:${C.faded};">Links open a confirmation page — clicking alone does not email the applicant. Each application can be decided once. Links expire on ${expires}.</p>`,
      `<p style="margin:0;font-family:${F};font-size:12px;line-height:1.55;color:${C.faded};word-break:break-all;">Direct links: Accept (${link(links.acceptUrl, links.acceptUrl)}) · Reject (${link(links.rejectUrl, links.rejectUrl)})</p>`,
    ].join('');
    actionText = [
      'DECIDE (links open a confirmation page; clicking alone does not email the applicant; each application can be decided once):',
      `Accept application: ${links.acceptUrl}`,
      `Reject application: ${links.rejectUrl}`,
      `Links expire on ${expires}.`,
    ].join('\n');
  } else {
    actionHtml = `${rule}${p(noActionHtml, 'margin:20px 0 0;font-size:15px;')}`;
    actionText = noActionText;
  }

  const html = frame({
    title: 'The Goblet of Fire internal record',
    preheader,
    stamp,
    date: submitted,
    heading: escapeHtml(app.role),
    subheading: escapeHtml(app.company),
    body: [ledger, pitchBlock, actionHtml].join(''),
    footer: `Goblet of Fire internal record · ${SITE_HOST} · #${escapeHtml(app.shortId)}`,
  });

  const ledgerLines = [
    `${padLabel('From:')}${app.applicantEmail}`,
    `${padLabel('Sender role:')}${senderRole === '' ? 'Not provided' : senderRole}`,
    `${padLabel('Submitted:')}${submitted}`,
    `${padLabel('Annual salary:')}${salary}${salaryCue === null ? '' : ` (${salaryCue})`}`,
    `${padLabel('Arrangement:')}${arrangement}${arrangementCue === null ? '' : ` (${arrangementCue})`}`,
    `${padLabel('Job spec:')}${jobSpecUrl === '' ? 'Not provided' : jobSpecUrl}`,
    `${padLabel('Real job / Status:')}${status}`,
    ...(roleOmitted
      ? [
          `${padLabel('Applicant note:')}Role text was omitted from the applicant email (flagged pattern).`,
        ]
      : []),
  ].join('\n');

  const text = joinText([
    textHeader(stamp, submitted),
    `${app.role}\n${app.company}`,
    ledgerLines,
    `${PITCH_LABEL}\n---\n${app.pitch}\n---\n${PITCH_CAUTION}`,
    actionText,
    `---\nGoblet of Fire internal record · ${SITE_URL} · #${app.shortId}`,
  ]);

  return {
    variant,
    to: ctx.ownerEmail,
    subject: buildOwnerSubject(kind, app.role, app.company, app.shortId),
    html,
    text,
  };
};

// ---------------------------------------------------------------------------------------------
// Decision emails (#5 accept, #6a / #6b reject)
// ---------------------------------------------------------------------------------------------

export interface DecisionEmailContext {
  readonly senderAlias: string;
  /** `me@ycmjason.com` — appears ONLY in `#5`. */
  readonly contactEmail: string;
  /** Runtime secret — appears ONLY in `#5`. */
  readonly contactPhone: string;
  /** Optional runtime secret — appears ONLY in `#5`. */
  readonly bookingUrl?: string | null;
}

const renderSelected = (
  app: ApplicationRecord,
  decided: string,
  ctx: DecisionEmailContext,
): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const role = app.roleSafeApplicant;
  const openingHtml =
    role === null
      ? `Following careful review of your application to Jason, submitted on ${submitted}, we are pleased to let you know that your candidacy has progressed to the next stage: an actual conversation.`
      : `Following careful review of your application to Jason for the role ${roleHtml(role)}, submitted on ${submitted}, we are pleased to let you know that your candidacy has progressed to the next stage: an actual conversation.`;
  const openingText =
    role === null
      ? `Following careful review of your application to Jason, submitted on ${submitted}, we are pleased to let you know that your candidacy has progressed to the next stage: an actual conversation.`
      : `Following careful review of your application to Jason for the role ${roleText(role)}, submitted on ${submitted}, we are pleased to let you know that your candidacy has progressed to the next stage: an actual conversation.`;

  const contactEmail = escapeHtml(ctx.contactEmail);
  const bookingUrl = (ctx.bookingUrl ?? '').trim();
  const hasBooking = bookingUrl !== '';
  const bookingRow = hasBooking
    ? `\n      <tr><td width="90" style="padding:4px 0;">${label('Book')}</td><td style="padding:4px 0;font-family:${F};font-size:18px;color:${C.ink};"><a href="${escapeHtml(bookingUrl)}" style="color:${C.wet};text-decoration:underline;">Book a time with Jason</a></td></tr>`
    : '';
  const privacyLine = hasBooking
    ? 'You may reach Jason directly using the details below. Please keep the phone number and booking link private.'
    : 'You may reach Jason directly using the details below. Please keep the phone number private.';
  const closingLine = hasBooking
    ? 'Book a time directly using the link above, or reply to this email with a few times that work for you and any extra context on the role.'
    : 'Send a short email with a few times that work for you and any extra context on the role.';
  const contactText = hasBooking
    ? `  Email: ${ctx.contactEmail}\n  Phone: ${ctx.contactPhone}\n  Book: ${bookingUrl}`
    : `  Email: ${ctx.contactEmail}\n  Phone: ${ctx.contactPhone}`;
  const contactBox = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;"><tr><td bgcolor="${C.page}" style="border:1px solid ${C.giltDeep};padding:4px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.page}" style="border:1px solid #cdbf9f;padding:18px 22px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr><td width="90" style="padding:4px 0;">${label('Email')}</td><td style="padding:4px 0;font-family:${F};font-size:18px;color:${C.ink};"><a href="mailto:${contactEmail}" style="color:${C.wet};">${contactEmail}</a></td></tr>
      <tr><td width="90" style="padding:4px 0;">${label('Phone')}</td><td style="padding:4px 0;font-family:${F};font-size:18px;color:${C.ink};letter-spacing:.5px;">${escapeHtml(ctx.contactPhone)}</td></tr>${bookingRow}
    </table>
  </td></tr></table>
</td></tr></table>`;

  const html = frame({
    title: APPLICANT_TITLES.selected,
    preheader: 'The Goblet has chosen your application. Direct contact details inside.',
    stamp: 'SELECTED',
    date: decided,
    heading: 'Congratulations. The Goblet has chosen your application.',
    body: [
      p(openingHtml),
      p(privacyLine),
      contactBox,
      p(closingLine, 'margin-bottom:0;'),
      signoff('Warm regards,', 'Jason Yu', 'The Goblet of Fire'),
    ].join(''),
    footer: `Sent on ${decided} regarding your application of ${submitted} at ${SITE_HOST}. Replies to this email go to ${contactEmail} (${escapeHtml(ctx.senderAlias)} is unmonitored).`,
  });

  const text = joinText([
    textHeader('SELECTED', decided),
    'Congratulations. The Goblet has chosen your application.',
    openingText,
    privacyLine,
    contactText,
    closingLine,
    'Warm regards,\nJason Yu\nThe Goblet of Fire',
    `---\nSent on ${decided} regarding your application of ${submitted} at ${SITE_URL}.\nReplies to this email go to ${ctx.contactEmail} (${ctx.senderAlias} is unmonitored).`,
  ]);

  return {
    variant: '5',
    to: app.applicantEmail,
    replyTo: ctx.contactEmail,
    subject: APPLICANT_SUBJECTS.selected,
    html,
    text,
  };
};

const renderManualRejection = (
  app: ApplicationRecord,
  decided: string,
  ctx: DecisionEmailContext,
): RenderedEmail => {
  const submitted = formatLondonDate(app.createdAtMs);
  const role = app.roleSafeApplicant;
  const reason = (app.customRejectionReason ?? '').trim();
  const variant: EmailVariant = reason === '' ? '6b' : '6a';

  const openingHtml =
    role === null
      ? `Thank you again for your application to Jason, submitted on ${submitted}, and for your patience while it was reviewed.`
      : `Thank you again for your application to Jason for the role ${roleHtml(role)}, submitted on ${submitted}, and for your patience while it was reviewed.`;
  const openingText =
    role === null
      ? `Thank you again for your application to Jason, submitted on ${submitted}, and for your patience while it was reviewed.`
      : `Thank you again for your application to Jason for the role ${roleText(role)}, submitted on ${submitted}, and for your patience while it was reviewed.`;

  const [standardFirst, standardSecond] = STANDARD_REJECTION_PARAGRAPHS;
  const noteIntro =
    'After reviewing the details personally, Jason has decided not to move forward with this role at this time. He left the following note:';
  const noteClose =
    'We appreciate your interest, wish you every luck in finding your candidate, and welcome another application in the future should a different opportunity arise.';

  const bodyHtml =
    variant === '6a'
      ? [p(noteIntro), callout(escapeHtmlMultiline(reason)), p(noteClose, 'margin-bottom:0;')]
      : [p(standardFirst), p(standardSecond, 'margin-bottom:0;')];
  const bodyText =
    variant === '6a'
      ? [
          noteIntro,
          reason
            .replaceAll('\r\n', '\n')
            .split('\n')
            .map(line => `  ${line}`)
            .join('\n'),
          noteClose,
        ]
      : [standardFirst, standardSecond];

  const html = frame({
    title: APPLICANT_TITLES.update,
    preheader: 'Thank you for your patience. An update on your recent application.',
    stamp: 'NOT SELECTED',
    date: decided,
    heading: 'Thank you for your application to Jason Yu.',
    body: [p(openingHtml), ...bodyHtml, signoffGobletHtml].join(''),
    footer: `Sent on ${decided} regarding your application of ${submitted} at ${SITE_HOST}. This message was sent from an unmonitored address (${escapeHtml(ctx.senderAlias)}); no further emails will be sent regarding this submission.`,
  });

  const text = joinText([
    textHeader('NOT SELECTED', decided),
    'Thank you for your application to Jason Yu.',
    openingText,
    ...bodyText,
    SIGNOFF_GOBLET_TEXT,
    `---\nSent on ${decided} regarding your application of ${submitted} at ${SITE_URL}.\nThis message was sent from an unmonitored address (${ctx.senderAlias}); no further emails will be sent regarding this submission.`,
  ]);

  return { variant, to: app.applicantEmail, subject: APPLICANT_SUBJECTS.update, html, text };
};

export interface SponsorEnquiryEmailInput {
  readonly shortId: string;
  readonly email: string;
  readonly brandName: string;
  readonly websiteUrl: string;
  readonly iconUrl: string;
  readonly note: string;
  readonly sentAtMs: number;
  readonly ownerEmail: string;
}

const SPONSOR_CAUTION = 'External submission — inspect unfamiliar links before opening them.';

/** Owner-only notification for a banner sponsorship enquiry (`POST /api/sponsor`). */
export const renderSponsorOwnerEmail = (input: SponsorEnquiryEmailInput): RenderedEmail => {
  const submitted = formatLondonDate(input.sentAtMs);
  const idAscii = sanitizeAsciiForSubject(input.shortId, 12) || 'enq';
  const brandAscii = sanitizeAsciiForSubject(input.brandName, 48) || 'Sponsor';
  const subject = withOwlPrefix(
    `[Goblet - Sponsor] ${brandAscii} (GBP ${SPONSOR_PRICE_GBP_MONTHLY}/month) [#${idAscii}]`,
  );
  const rateDisplay = `£${SPONSOR_PRICE_GBP_MONTHLY} / month`;
  const canonicalUrl = normalizeExternalUrl(input.websiteUrl);
  const websiteDisplay = canonicalUrl ?? input.websiteUrl.trim();
  const websiteHtml =
    canonicalUrl === null
      ? `<span style="word-break:break-all;">${escapeHtml(websiteDisplay)}</span>`
      : `<a href="${escapeHtml(canonicalUrl)}" style="color:${C.wet};text-decoration:underline;word-break:break-all;">${escapeHtml(canonicalUrl)}</a>`;

  const trimmedIconUrl = input.iconUrl.trim();
  const canonicalIconUrl = trimmedIconUrl === '' ? null : normalizeExternalUrl(trimmedIconUrl);
  let iconHtml = notProvidedHtml;
  if (canonicalIconUrl !== null) {
    const safeIconUrl = escapeHtml(canonicalIconUrl);
    iconHtml = `<a href="${safeIconUrl}" style="color:${C.wet};text-decoration:underline;word-break:break-all;">${safeIconUrl}</a>`;
  } else if (trimmedIconUrl !== '') {
    iconHtml = `<span style="word-break:break-all;">${escapeHtml(trimmedIconUrl)}</span>`;
  }

  const ledger = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:1px solid #d5ccb8;border-bottom:1px solid #d5ccb8;">
  <tr>${ledgerCell('Reply to', `<span style="color:${C.wet};">${escapeHtml(input.email)}</span>`, 'left', false)}${ledgerCell('Listed rate', `<strong>${escapeHtml(rateDisplay)}</strong>`, 'right', false)}</tr>
  <tr>${ledgerCell('Website', websiteHtml, 'left', false)}${ledgerCell('Submitted', escapeHtml(submitted), 'right', false)}</tr>
  <tr><td colspan="2" valign="top" style="padding:7px 0;font-family:${F};font-size:14px;line-height:1.45;color:${C.ink};"><span style="display:block;font-family:${F};font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:${C.faded};">Icon link</span>${iconHtml}</td></tr>
</table>`;

  const trimmedNote = input.note.trim();
  const noteBlock =
    trimmedNote === ''
      ? `<p style="margin:0 0 22px;font-family:${F};font-size:13px;font-style:italic;color:${C.faded};">${escapeHtml(SPONSOR_CAUTION)}</p>`
      : [
          `<p style="margin:0 0 8px;">${label('Note')}</p>`,
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.well}" style="border-left:2px solid #b9ad94;background:${C.well};padding:14px 18px;font-family:${F};font-size:15px;line-height:1.6;color:${C.ink};white-space:pre-wrap;word-break:break-word;">${escapeHtml(trimmedNote)}</td></tr></table>`,
          `<p style="margin:8px 0 22px;font-family:${F};font-size:13px;font-style:italic;color:${C.faded};">${escapeHtml(SPONSOR_CAUTION)}</p>`,
        ].join('');

  const followUp = `No automated reply was sent to ${input.email}. Hit reply to get in touch directly.`;
  const html = frame({
    title: 'The Goblet of Fire sponsor enquiry',
    preheader: `${input.brandName} enquired about the £${SPONSOR_PRICE_GBP_MONTHLY}/month banner slot (Goblet + Diary).`,
    stamp: 'SPONSORSHIP',
    date: submitted,
    heading: escapeHtml(input.brandName),
    subheading: `Top banner slot (Goblet + Diary) · ${rateDisplay}`,
    body: [
      ledger,
      noteBlock,
      rule,
      p(escapeHtml(followUp), 'margin:20px 0 0;font-size:15px;'),
    ].join(''),
    footer: `Goblet of Fire internal record · ${SITE_HOST} · #${escapeHtml(idAscii)}`,
  });

  const iconDisplay = canonicalIconUrl ?? (trimmedIconUrl === '' ? 'Not provided' : trimmedIconUrl);
  const ledgerLines = [
    `${padLabel('Product / company:')}${input.brandName}`,
    `${padLabel('Listed rate:')}${rateDisplay}`,
    `${padLabel('Reply to:')}${input.email}`,
    `${padLabel('Website:')}${websiteDisplay}`,
    `${padLabel('Icon link:')}${iconDisplay}`,
    `${padLabel('Submitted:')}${submitted}`,
  ].join('\n');

  const textParts = [
    textHeader('SPONSORSHIP', submitted),
    `${input.brandName} — Top banner slot (Goblet + Diary, ${rateDisplay})`,
    ledgerLines,
    ...(trimmedNote === '' ? [] : [`NOTE\n${trimmedNote}`]),
    SPONSOR_CAUTION,
    followUp,
    `---\nGoblet of Fire internal record · ${SITE_URL} · #${idAscii}`,
  ];

  return {
    variant: 'sponsor',
    to: input.ownerEmail,
    replyTo: input.email,
    subject,
    html,
    text: joinText(textParts),
  };
};

/** Manual decision email: `#5` (accepted) or `#6a` / `#6b` (rejected). */
export const renderDecisionEmail = (
  app: ApplicationRecord,
  ctx: DecisionEmailContext,
): RenderedEmail => {
  const decided = formatLondonDate(app.decidedAtMs ?? app.createdAtMs);
  if (app.outcome === 'accepted') {
    return renderSelected(app, decided, ctx);
  }
  if (app.outcome === 'rejected') {
    return renderManualRejection(app, decided, ctx);
  }
  throw new Error(`No decision email for outcome ${app.outcome}.`);
};
