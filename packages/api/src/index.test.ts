import * as Schema from 'effect/Schema';
import { describe, expect, it } from 'vitest';
import {
  ApplyRequestSchema,
  canonicalizeEmailForQuota,
  formatGbp,
  isValidEmail,
  isValidJobSpecUrl,
  MAX_SALARY_GBP,
  normalizeJobSpecUrl,
  parseSalaryInput,
  SPONSOR_PRICE_GBP_MONTHLY,
  SponsorRequestSchema,
  sanitizeAsciiForSubject,
  sanitizeRoleForApplicantEmail,
} from './index';

describe('canonicalizeEmailForQuota', () => {
  it('lowercases, trims, and strips +tags across all domains', () => {
    expect(canonicalizeEmailForQuota('  Sarah+test@Hogwarts.AC.UK ')).toBe('sarah@hogwarts.ac.uk');
  });

  it('strips dots and normalizes googlemail.com for Gmail addresses', () => {
    expect(canonicalizeEmailForQuota('s.a.r.a.h+promo@gmail.com')).toBe('sarah@gmail.com');
    expect(canonicalizeEmailForQuota('s.arah@googlemail.com')).toBe('sarah@gmail.com');
  });

  it('preserves dots for non-Gmail domains', () => {
    expect(canonicalizeEmailForQuota('first.last+tag@company.co.uk')).toBe(
      'first.last@company.co.uk',
    );
  });
});

describe('sanitizeRoleForApplicantEmail', () => {
  it('accepts normal role titles and collapses whitespace', () => {
    expect(sanitizeRoleForApplicantEmail('  Head of Defence   Against the Dark Arts ')).toBe(
      'Head of Defence Against the Dark Arts',
    );
    expect(sanitizeRoleForApplicantEmail('Staff Engineer (L6) - Core/Infra & AI')).toBe(
      'Staff Engineer (L6) - Core/Infra & AI',
    );
  });

  it('rejects URLs, domains, emails, and non-ASCII confusables', () => {
    expect(sanitizeRoleForApplicantEmail('Visit evil.com now')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('https://phish.example/login')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('Email scam@attacker.org')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('Senіor Engineer')).toBeNull(); // Cyrillic і
  });

  it('rejects spaced phone numbers exceeding four total digits', () => {
    expect(sanitizeRoleForApplicantEmail('Call 07 12 34 56 78')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('Role 12345')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('Engineer 2026')).toBe('Engineer 2026');
  });

  it('rejects overly short or overly long titles', () => {
    expect(sanitizeRoleForApplicantEmail('A')).toBeNull();
    expect(sanitizeRoleForApplicantEmail('Senior '.repeat(12))).toBeNull();
  });
});

describe('sanitizeAsciiForSubject', () => {
  it('maps smart punctuation and strips non-ASCII / control characters', () => {
    expect(sanitizeAsciiForSubject('Lead — £95k “Wizard”\r\nBcc: bad@x.com')).toBe(
      'Lead - GBP 95k "Wizard" Bcc: bad@x.com',
    );
  });

  it('caps subject fragments cleanly', () => {
    expect(sanitizeAsciiForSubject('abcdefghij', 5)).toBe('abcde');
  });
});

describe('parseSalaryInput', () => {
  it('parses integer, comma-formatted, pound-prefixed, and k-shorthand inputs', () => {
    expect(parseSalaryInput('95000')).toBe(95_000);
    expect(parseSalaryInput('£95,000')).toBe(95_000);
    expect(parseSalaryInput('95 000')).toBe(95_000);
    expect(parseSalaryInput('95k')).toBe(95_000);
    expect(parseSalaryInput('£95.5K')).toBe(95_500);
  });

  it('rejects zero, negatives, non-numeric text, decimals without k, and overflows', () => {
    expect(parseSalaryInput('')).toBeNull();
    expect(parseSalaryInput('0')).toBeNull();
    expect(parseSalaryInput('-50000')).toBeNull();
    expect(parseSalaryInput('competitive')).toBeNull();
    expect(parseSalaryInput('95000.50')).toBeNull();
    expect(parseSalaryInput(String(MAX_SALARY_GBP + 1))).toBeNull();
  });
});

describe('formatGbp & isValidEmail', () => {
  it('formats GBP integers with en-GB grouping', () => {
    expect(formatGbp(95_000)).toBe('£95,000');
  });

  it('validates email addresses strictly', () => {
    expect(isValidEmail('sarah@hogwarts.ac.uk')).toBe(true);
    expect(isValidEmail('bad\r\n@hogwarts.ac.uk')).toBe(false);
    expect(isValidEmail('missing-tld@localhost')).toBe(false);
    expect(isValidEmail('a..b@bad..com')).toBe(false);
  });
  it('validates and canonicalises job spec links strictly', () => {
    expect(isValidJobSpecUrl('https://hogwarts.ac.uk/careers/defence?ref=owl')).toBe(true);
    expect(isValidJobSpecUrl('http://jobs.example.com/123')).toBe(true);
    expect(normalizeJobSpecUrl('https://аpple.com/job')).toBe('https://xn--pple-43d.com/job');
    expect(isValidJobSpecUrl('https:a.b/c')).toBe(false);
    expect(isValidJobSpecUrl('https:/a.b/../x')).toBe(false);
    expect(isValidJobSpecUrl('\nhttps://jobs.example.com/job')).toBe(false);
    expect(isValidJobSpecUrl('javascript:alert(1)')).toBe(false);
    expect(isValidJobSpecUrl('data:text/html,hi')).toBe(false);
    expect(isValidJobSpecUrl('https://user:pass@evil.example/job')).toBe(false);
    expect(isValidJobSpecUrl('https://localhost/job')).toBe(false);
    expect(isValidJobSpecUrl('not a url')).toBe(false);
    expect(isValidJobSpecUrl('')).toBe(false);
  });
});

describe('ApplyRequestSchema', () => {
  const decode = Schema.decodeUnknownSync(ApplyRequestSchema);

  it('accepts a valid application payload', () => {
    const parsed = decode({
      submissionId: '550e8400-e29b-41d4-a716-446655440000',
      email: 'sarah@hogwarts.ac.uk',
      company: 'Hogwarts School',
      senderRole: 'Founder / Co-founder',
      role: 'Head of Defence Against the Dark Arts',
      salaryGbp: 95_000,
      arrangement: 'remote',
      pitch: 'Quietly rebuild the owl-post booking system in TypeScript.',
      isRealJob: false,
      turnstileToken: 'test-token-123',
    });
    expect(parsed.salaryGbp).toBe(95_000);
    expect(parsed.senderRole).toBe('Founder / Co-founder');
    expect(parsed.jobSpecUrl).toBeUndefined();
  });

  it('rejects control characters, missing senderRole, bad jobSpecUrl, non-integer salaries, and oversized pitches', () => {
    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'sarah@hogwarts.ac.uk',
        company: 'Hogwarts\nBcc: bad@example.com',
        senderRole: 'CEO',
        role: 'Wizard',
        salaryGbp: 95_000,
        arrangement: 'remote',
        pitch: 'Great role.',
        isRealJob: true,
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'sarah@hogwarts.ac.uk',
        company: 'Hogwarts',
        senderRole: '   ',
        role: 'Wizard',
        salaryGbp: 95_000,
        arrangement: 'remote',
        pitch: 'Great role.',
        isRealJob: true,
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'sarah@hogwarts.ac.uk',
        company: 'Hogwarts',
        senderRole: 'Internal recruiter',
        role: 'Wizard',
        salaryGbp: 95_000,
        arrangement: 'remote',
        jobSpecUrl: 'javascript:alert(1)',
        pitch: 'Great role.',
        isRealJob: true,
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'sarah@hogwarts.ac.uk',
        company: 'Hogwarts',
        senderRole: 'CEO',
        role: 'Wizard',
        salaryGbp: 95_000.5,
        arrangement: 'remote',
        pitch: 'Great role.',
        isRealJob: true,
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'sarah@hogwarts.ac.uk',
        company: 'Hogwarts',
        senderRole: 'CEO',
        role: 'Wizard',
        salaryGbp: 95_000,
        arrangement: 'remote',
        pitch: 'x'.repeat(401),
        isRealJob: true,
        turnstileToken: 'tok',
      }),
    ).toThrow();
  });
});

describe('SponsorRequestSchema', () => {
  const decode = Schema.decodeUnknownSync(SponsorRequestSchema);

  it('trims valid sponsor enquiry payloads and allows an optional note', () => {
    expect(SPONSOR_PRICE_GBP_MONTHLY).toBe(200);
    const minimal = decode({
      submissionId: '550e8400-e29b-41d4-a716-446655440000',
      email: '  founder@acme.example ',
      brandName: '  Acme Tools ',
      websiteUrl: '  https://acme.example/ ',
      turnstileToken: '  tok-123 ',
    });
    expect(minimal.email).toBe('founder@acme.example');
    expect(minimal.brandName).toBe('Acme Tools');
    expect(minimal.websiteUrl).toBe('https://acme.example/');
    expect(minimal.note).toBeUndefined();

    const withNote = decode({
      submissionId: '550e8400-e29b-41d4-a716-446655440000',
      email: 'founder@acme.example',
      brandName: 'Acme Tools',
      websiteUrl: 'https://acme.example',
      iconUrl: '  https://acme.dynm.link/icon.svg ',
      note: '  Starting January please.\nTwo months preferred.  ',
      turnstileToken: 'tok-123',
    });
    expect(withNote.iconUrl).toBe('https://acme.dynm.link/icon.svg');
    expect(withNote.note).toBe('Starting January please.\nTwo months preferred.');
  });

  it('rejects bad emails, non-http(s) links, control characters, and overlong notes', () => {
    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'not-an-email',
        brandName: 'Acme',
        websiteUrl: 'https://acme.example',
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'founder@acme.example',
        brandName: 'Acme',
        websiteUrl: 'javascript:alert(1)',
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'founder@acme.example',
        brandName: 'Acme\r\nBcc: evil@example.com',
        websiteUrl: 'https://acme.example',
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'founder@acme.example',
        brandName: 'Acme',
        websiteUrl: 'https://acme.example',
        iconUrl: 'data:image/svg+xml,<svg/>',
        turnstileToken: 'tok',
      }),
    ).toThrow();

    expect(() =>
      decode({
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
        email: 'founder@acme.example',
        brandName: 'Acme',
        websiteUrl: 'https://acme.example',
        note: 'x'.repeat(401),
        turnstileToken: 'tok',
      }),
    ).toThrow();
  });
});
