import './temporal';
import { describe, expect, it } from 'vitest';
import {
  APPLICANT_SUBJECTS,
  buildOwnerSubject,
  OWL_PREFIX,
  type RenderedEmail,
  renderApplicantSubmissionEmail,
  renderDecisionEmail,
  renderOwnerEmail,
  STANDARD_REJECTION_PARAGRAPHS,
} from './emails';
import { isAsciiSubject } from './format';
import { type ApplicationRecord, DECISION_TOKEN_TTL_MS } from './model';
import { T0, TEST_BOOKING_URL, TEST_MIN_SALARY, TEST_PHONE } from './test-harness';

const COMPANY = 'Gringotts Wizarding Bank';
const SENDER_ROLE = 'Head of Vault Recruitment';
const JOB_SPEC_URL = 'https://gringotts.example/careers/staff-engineer';
const PITCH = 'Vault-cart telemetry rewrite. See https://gringotts.example/brief for details.';
const SALARY = 187_654;

const base: ApplicationRecord = {
  id: '3f6c1b2a-0000-4000-8000-000000000001',
  shortId: '3f6c1b',
  submissionId: '3f6c1b2a-0000-4000-8000-0000000000aa',
  createdAtMs: T0,
  applicantEmail: 'griphook@gringotts.example',
  company: COMPANY,
  senderRole: SENDER_ROLE,
  role: 'Staff Engineer',
  roleSafeApplicant: 'Staff Engineer',
  salaryGbp: SALARY,
  arrangement: 'remote',
  jobSpecUrl: JOB_SPEC_URL,
  pitch: PITCH,
  isRealJob: true,
  outcome: 'pending_review',
  rejectionReasons: [],
  decisionTokenExpiresAtMs: T0 + DECISION_TOKEN_TTL_MS,
  decidedAtMs: null,
  customRejectionReason: null,
};

const variant = (overrides: Partial<ApplicationRecord>): ApplicationRecord => ({
  ...base,
  ...overrides,
});

const applicantCtx = { senderAlias: 'no-reply@ycmjason.com' };
const decisionCtx = {
  senderAlias: 'no-reply@ycmjason.com',
  contactEmail: 'me@ycmjason.com',
  contactPhone: TEST_PHONE,
  bookingUrl: TEST_BOOKING_URL,
};
const links = {
  acceptUrl: 'https://goblet.ycmjason.com/decide/TOKEN_abc/accept',
  rejectUrl: 'https://goblet.ycmjason.com/decide/TOKEN_abc/reject',
  expiresAtMs: T0 + DECISION_TOKEN_TTL_MS,
};

const fictional = variant({
  isRealJob: false,
  outcome: 'auto_rejected_fictional',
  rejectionReasons: ['fictional'],
});
const hybridOnly = variant({
  arrangement: 'hybrid',
  outcome: 'auto_rejected_criteria',
  rejectionReasons: ['arrangement'],
});
const salaryOnly = variant({
  salaryGbp: 50_000,
  outcome: 'auto_rejected_criteria',
  rejectionReasons: ['salary'],
});
const both = variant({
  arrangement: 'onsite',
  salaryGbp: 50_000,
  outcome: 'auto_rejected_criteria',
  rejectionReasons: ['arrangement', 'salary'],
});
const accepted = variant({ outcome: 'accepted', decidedAtMs: T0 + 2 * 86_400_000 });
const rejectedNote = variant({
  outcome: 'rejected',
  decidedAtMs: T0 + 86_400_000,
  customRejectionReason: 'We went with someone local.\n<b>Sorry</b> & "thanks"',
});
const rejectedBlank = variant({ outcome: 'rejected', decidedAtMs: T0 + 86_400_000 });

const all: Record<string, RenderedEmail> = {
  '1': renderApplicantSubmissionEmail(base, applicantCtx),
  '2': renderApplicantSubmissionEmail(fictional, applicantCtx),
  '3a': renderApplicantSubmissionEmail(hybridOnly, applicantCtx),
  '3b': renderApplicantSubmissionEmail(salaryOnly, applicantCtx),
  '3c': renderApplicantSubmissionEmail(both, applicantCtx),
  '4a': renderOwnerEmail(base, { ownerEmail: 'me@ycmjason.com', decisionLinks: links }),
  '4b': renderOwnerEmail(both, { ownerEmail: 'me@ycmjason.com', decisionLinks: null }),
  '4c': renderOwnerEmail(fictional, { ownerEmail: 'me@ycmjason.com', decisionLinks: null }),
  '5': renderDecisionEmail(accepted, decisionCtx),
  '6a': renderDecisionEmail(rejectedNote, decisionCtx),
  '6b': renderDecisionEmail(rejectedBlank, decisionCtx),
};

const applicantVariants = ['1', '2', '3a', '3b', '3c', '5', '6a', '6b'];
const ownerVariants = ['4a', '4b', '4c'];
const body = (email: RenderedEmail) => `${email.html}\n${email.text}`;

describe('all 11 email variants', () => {
  it('route to the expected variant', () => {
    for (const [key, email] of Object.entries(all)) {
      expect(email.variant).toBe(key);
    }
  });

  it.each(Object.keys(all))(
    '#%s starts with the owl prefix followed by 7-bit ASCII and has both html + text',
    key => {
      const email = all[key]!;
      expect(email.subject.startsWith(OWL_PREFIX)).toBe(true);
      expect(isAsciiSubject(email.subject.slice(OWL_PREFIX.length))).toBe(true);
      expect(email.html.startsWith('<!doctype html>')).toBe(true);
      expect(email.html).toContain('color-scheme');
      expect(email.html).toContain('width="600"');
      expect(email.html).not.toMatch(/<img|@import|<link|https?:\/\/fonts\./i);
      expect(email.text.length).toBeGreaterThan(100);
    },
  );

  it.each(Object.keys(all))('#%s never says "slip", leaks the threshold, or uses emoji', key => {
    const content = body(all[key]!);
    expect(content).not.toMatch(/\bslip/i);
    expect(content).not.toContain(TEST_MIN_SALARY);
    expect(content).not.toContain('123,456');
    expect(content).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('uses fixed applicant subjects prefixed with an owl', () => {
    expect(all['1']!.subject).toBe(APPLICANT_SUBJECTS.underReview);
    expect(all['1']!.subject).toBe('🦉 Your application to Jason Yu - under review');
    for (const key of ['2', '3a', '3b', '3c', '6a', '6b']) {
      expect(all[key]!.subject).toBe('🦉 Update on your application to Jason Yu');
    }
    expect(all['5']!.subject).toBe('🦉 Your application to Jason Yu - selected');
  });

  it.each(applicantVariants)(
    '#%s never echoes company, sender role, job spec link, pitch, or salary',
    key => {
      const content = body(all[key]!);
      expect(content).not.toContain(COMPANY);
      expect(content).not.toContain(SENDER_ROLE);
      expect(content).not.toContain(JOB_SPEC_URL);
      expect(content).not.toContain('Vault-cart');
      expect(content).not.toContain('187,654');
      expect(content).not.toContain('50,000');
      expect(content).not.toContain('£');
    },
  );

  it('puts contact email, phone, booking link, and Reply-To ONLY in #5', () => {
    for (const [key, email] of Object.entries(all)) {
      const content = body(email);
      if (key === '5') {
        expect(content).toContain(TEST_PHONE);
        expect(content).toContain('mailto:me@ycmjason.com');
        expect(content).toContain(TEST_BOOKING_URL);
        expect(email.replyTo).toBe('me@ycmjason.com');
      } else {
        expect(content).not.toContain(TEST_PHONE);
        expect(content).not.toContain('7700');
        expect(content).not.toContain('me@ycmjason.com');
        expect(content).not.toContain(TEST_BOOKING_URL);
        expect(content).not.toContain('calendar.example');
        expect(content).not.toContain('booking link');
        expect(email.replyTo).toBeUndefined();
      }
    }
  });

  it('addresses owner emails to Jason and applicant emails to the applicant', () => {
    for (const key of ownerVariants) {
      expect(all[key]!.to).toBe('me@ycmjason.com');
    }
    for (const key of applicantVariants) {
      expect(all[key]!.to).toBe('griphook@gringotts.example');
    }
  });
});

describe('applicant role phrasing', () => {
  it('uses the named role when safe, else the exact generic fallback', () => {
    expect(all['1']!.text).toContain('application to Jason for the role "Staff Engineer", placed');
    expect(all['1']!.html).toContain('for the role “<strong>Staff Engineer</strong>”');
    const generic = renderApplicantSubmissionEmail(
      variant({ role: 'Call 07700 900123 now', roleSafeApplicant: null }),
      applicantCtx,
    );
    expect(generic.text).toContain(
      'We are pleased to confirm receipt of your recent application to Jason, placed into the Goblet on 6 December 2026.',
    );
    expect(generic.text).not.toContain('Call');
  });

  it('renders #1 plaintext verbatim', () => {
    expect(all['1']!.text).toBe(`THE GOBLET OF FIRE — UNDER REVIEW
6 December 2026
------------------------------------------------------------

Thank you for your application.

We are pleased to confirm receipt of your recent application to Jason for the role "Staff Engineer", placed into the Goblet on 6 December 2026.

We receive a large volume of applications from organisations hoping to employ Jason, and we sincerely appreciate the time and precision you took to submit yours.

Your application has met the initial screening requirements and has been placed on file for Jason's personal review. If Jason sees fit, you will be contacted directly regarding next steps.

With kind regards,
The Goblet of Fire
On behalf of Jason Yu

---
This message was sent from an unmonitored address (no-reply@ycmjason.com).
You received it because this email address was entered at https://goblet.ycmjason.com/ on 6 December 2026. If that was not you, you may safely ignore it — you will receive at most one further update if the application is reviewed.
`);
  });

  it('#3a names the arrangement; #3b/#3c never repeat salary figures', () => {
    expect(all['3a']!.text).toContain(
      '- Working arrangement: Your application listed Hybrid. Jason only considers Fully remote roles.',
    );
    expect(all['3a']!.text).toContain("Your stated compensation meets Jason's requirements.");
    expect(all['3b']!.text).toContain(
      "- Annual salary: The stated annual compensation falls below Jason's minimum requirements.",
    );
    expect(all['3b']!.text).not.toContain('Working arrangement:');
    expect(all['3c']!.text).toContain('Your application listed On-site.');
    expect(all['3c']!.text).toContain(
      'Should the role become Fully remote and the compensation budget open up',
    );
  });

  it('#2 explains the unticked real-job box', () => {
    expect(all['2']!.text).toContain(
      'Reason: The checkbox "This is a real job" was left unticked.',
    );
    expect(all['2']!.html).toContain('NOT SELECTED');
  });
});

describe('owner emails (#4a–c)', () => {
  it('include an owl prefix, ASCII role/company, and [#shortId] in the subject', () => {
    expect(all['4a']!.subject).toBe(
      '🦉 [Goblet - Application] Staff Engineer at Gringotts Wizarding Bank [#3f6c1b]',
    );
    expect(all['4b']!.subject).toMatch(/^🦉 \[Goblet - Rejected\] .* \[#3f6c1b\]$/);
    expect(all['4c']!.subject).toMatch(/^🦉 \[Goblet - Fictional\] .* \[#3f6c1b\]$/);
  });

  it('sanitises non-ASCII and handles empty fallbacks', () => {
    expect(buildOwnerSubject('Application', 'Développeur — Lead “X”', 'Café £ Ltd', 'abc123')).toBe(
      '🦉 [Goblet - Application] Dveloppeur - Lead "X" at Caf GBP Ltd [#abc123]',
    );
    expect(buildOwnerSubject('Application', '日本語', 'Acme', 'abc123')).toBe(
      '🦉 [Goblet - Application] Submission from Acme [#abc123]',
    );
    expect(buildOwnerSubject('Rejected', 'Lead', '日本', 'abc123')).toBe(
      '🦉 [Goblet - Rejected] Lead [#abc123]',
    );
    expect(buildOwnerSubject('Fictional', '', '', 'abc123')).toBe(
      '🦉 [Goblet - Fictional] New submission [#abc123]',
    );
  });

  it('#4a has Accept/Reject buttons, plaintext links, and the expiry date', () => {
    const email = all['4a']!;
    expect(email.html).toContain('PENDING REVIEW');
    expect(email.html).toContain(`href="${links.acceptUrl}"`);
    expect(email.html).toContain(`href="${links.rejectUrl}"`);
    expect(email.html).toContain('Accept application');
    expect(email.text).toContain(`Accept application: ${links.acceptUrl}`);
    expect(email.text).toContain(`Reject application: ${links.rejectUrl}`);
    expect(email.text).toContain('Links expire on 6 March 2027.');
    expect(email.text).toContain('Annual salary:     £187,654 / year (Meets bar)');
    expect(email.text).toContain(
      'External submission — do not open unfamiliar links in the pitch.',
    );
  });

  it('#4b / #4c are read-only with non-numeric cues', () => {
    for (const key of ['4b', '4c']) {
      const content = body(all[key]!);
      expect(content).not.toContain('/decide/');
      expect(content).not.toContain('Accept application');
      expect(content).toContain('No action needed — an automated rejection has already been sent');
    }
    expect(all['4b']!.text).toContain('(Below minimum)');
    expect(all['4b']!.text).toContain('On-site (Not fully remote)');
    expect(all['4b']!.text).toContain('Auto-rejection sent (not fully remote & below minimum)');
    const hybrid = renderOwnerEmail(hybridOnly, {
      ownerEmail: 'me@ycmjason.com',
      decisionLinks: null,
    });
    expect(hybrid.text).toContain('£187,654 / year (Meets bar)');
    expect(hybrid.text).toContain('Hybrid (Not fully remote)');
    expect(all['4c']!.text).toContain('No (unticked) · Fictional auto-rejection sent');
    expect(all['4c']!.text).not.toContain('Meets bar');
  });

  it('escapes every dynamic value and flags omitted applicant roles', () => {
    const hostile = variant({
      role: '<script>alert("x")</script>',
      roleSafeApplicant: null,
      company: `O'Brien & <Sons>`,
      senderRole: '<b>CEO</b>',
      jobSpecUrl: '',
      pitch: '<img src=x onerror=alert(1)>',
      applicantEmail: 'a"b@example.com',
    });
    const email = renderOwnerEmail(hostile, {
      ownerEmail: 'me@ycmjason.com',
      decisionLinks: links,
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img');
    expect(email.html).not.toContain('<b>CEO</b>');
    expect(email.html).toContain('&lt;b&gt;CEO&lt;/b&gt;');
    expect(email.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(email.html).toContain('O&#39;Brien &amp; &lt;Sons&gt;');
    expect(email.html).toContain('Not provided');

    const badUrl = renderOwnerEmail(variant({ jobSpecUrl: 'javascript:alert(1)' }), {
      ownerEmail: 'me@ycmjason.com',
      decisionLinks: links,
    });
    expect(badUrl.html).not.toContain('href="javascript:');

    const slashlessUrl = renderOwnerEmail(variant({ jobSpecUrl: 'https:a.b/c' }), {
      ownerEmail: 'me@ycmjason.com',
      decisionLinks: links,
    });
    expect(slashlessUrl.html).not.toContain('href="https:a.b/c"');

    const idnUrl = renderOwnerEmail(variant({ jobSpecUrl: 'https://аpple.com/job' }), {
      ownerEmail: 'me@ycmjason.com',
      decisionLinks: links,
    });
    expect(idnUrl.html).toContain('href="https://xn--pple-43d.com/job"');
    expect(idnUrl.html).toContain('>https://xn--pple-43d.com/job</a>');
    expect(email.html).toContain(
      'Role text was omitted from the applicant email (flagged pattern).',
    );
    expect(email.text).toContain('Applicant note:    Role text was omitted');
  });
});

describe('decision emails (#5, #6a, #6b)', () => {
  it('#5 uses the double-gold SELECTED stamp, decided date, and optional booking link', () => {
    expect(all['5']!.html).toContain('3px double');
    expect(all['5']!.html).toContain('SELECTED');
    expect(all['5']!.html).toContain(
      `<a href="${TEST_BOOKING_URL}" style="color:#1b2b4b;text-decoration:underline;">Book a time with Jason</a>`,
    );
    expect(all['5']!.html).toContain('Please keep the phone number and booking link private.');
    expect(all['5']!.text.split('\n')[1]).toBe('8 December 2026');
    expect(all['5']!.text).toContain(
      `  Email: me@ycmjason.com\n  Phone: +44 7700 900123\n  Book: ${TEST_BOOKING_URL}`,
    );
    expect(all['5']!.text).toContain(
      'Book a time directly using the link above, or reply to this email with a few times that work for you and any extra context on the role.',
    );

    const escaped = renderDecisionEmail(accepted, {
      ...decisionCtx,
      bookingUrl: `${TEST_BOOKING_URL}?a=1&b=2`,
    });
    expect(escaped.html).toContain(`href="${TEST_BOOKING_URL}?a=1&amp;b=2"`);
    expect(escaped.text).toContain(`  Book: ${TEST_BOOKING_URL}?a=1&b=2`);

    const withoutBooking = renderDecisionEmail(accepted, { ...decisionCtx, bookingUrl: null });
    expect(withoutBooking.html).not.toContain('Book a time with Jason');
    expect(withoutBooking.text).not.toContain('Book:');
    expect(withoutBooking.text).toContain('Please keep the phone number private.');
    expect(withoutBooking.text).toContain(
      'Send a short email with a few times that work for you and any extra context on the role.',
    );
  });

  it('#5 footer says replies go to the contact address', () => {
    const line =
      'Replies to this email go to me@ycmjason.com (no-reply@ycmjason.com is unmonitored).';
    expect(all['5']!.text).toContain(`\n${line}\n`);
    expect(all['5']!.html).toContain(
      'Replies to this email go to me@ycmjason.com (no-reply@ycmjason.com is unmonitored).',
    );
    expect(body(all['5']!)).not.toContain('Please do not reply');
  });

  it('#6a includes the escaped custom note with preserved line breaks', () => {
    const email = all['6a']!;
    expect(email.html).toContain(
      'We went with someone local.<br>&lt;b&gt;Sorry&lt;/b&gt; &amp; &quot;thanks&quot;',
    );
    expect(email.text).toContain('  We went with someone local.\n  <b>Sorry</b> & "thanks"');
    expect(email.text).toContain('He left the following note:');
  });

  it('#6b uses the standard paragraphs verbatim', () => {
    for (const paragraph of STANDARD_REJECTION_PARAGRAPHS) {
      expect(all['6b']!.text).toContain(paragraph);
    }
    expect(all['6b']!.text).not.toContain('He left the following note');
  });
});
