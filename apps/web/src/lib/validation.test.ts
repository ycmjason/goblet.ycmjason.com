import { describe, expect, it } from 'vitest';
import { ERRORS } from '../copy';
import { type Draft, formatSalaryInput, salaryError, validateDraft } from './validation';

const valid: Draft = {
  email: 'head@hogwarts.example',
  company: 'Hogwarts School',
  senderRole: 'Founder / Co-founder',
  role: 'Head of Defence Against the Dark Arts',
  salaryRaw: '£95,000',
  arrangement: 'remote',
  jobSpecUrl: '',
  pitch: 'The castle is draughty but the commute is excellent.',
  isRealJob: true,
  submissionId: '6f1c3e1a-1d2b-4f4e-9a1b-2c3d4e5f6a7b',
};

describe('validateDraft', () => {
  it('accepts a complete application', () => {
    expect(validateDraft(valid)).toEqual({});
    expect(
      validateDraft({ ...valid, jobSpecUrl: 'https://hogwarts.example/careers/defence' }),
    ).toEqual({});
  });

  it('flags every blank required field in order', () => {
    const errors = validateDraft({
      ...valid,
      email: ' ',
      company: '',
      senderRole: ' ',
      role: '',
      salaryRaw: '',
      arrangement: '',
      pitch: '',
    });
    expect(Object.keys(errors)).toEqual([
      'email',
      'company',
      'senderRole',
      'role',
      'salary',
      'arrangement',
      'pitch',
    ]);
    expect(errors.email).toBe(ERRORS.emailEmpty);
    expect(errors.senderRole).toBe(ERRORS.senderRoleEmpty);
    expect(errors.arrangement).toBe(ERRORS.arrangementEmpty);
  });

  it('never requires the job spec link or the real-job tick', () => {
    expect(validateDraft({ ...valid, jobSpecUrl: '', isRealJob: false })).toEqual({});
  });

  it('rejects invalid job spec links when supplied', () => {
    expect(validateDraft({ ...valid, jobSpecUrl: 'javascript:alert(1)' }).jobSpecUrl).toBe(
      ERRORS.jobSpecUrlInvalid,
    );
    expect(validateDraft({ ...valid, jobSpecUrl: 'hogwarts.example/job' }).jobSpecUrl).toBe(
      ERRORS.jobSpecUrlInvalid,
    );
  });

  it('rejects malformed email addresses', () => {
    expect(validateDraft({ ...valid, email: 'not-an-email' }).email).toBe(ERRORS.emailMalformed);
  });

  it('counts the pitch overflow in characters', () => {
    expect(validateDraft({ ...valid, pitch: 'a'.repeat(402) }).pitch).toBe(ERRORS.pitchTooLong(2));
  });
});

describe('salaryError', () => {
  it.each(['95000', '£95,000', '95k', '95.5k', '95 000'])('accepts %s', raw => {
    expect(salaryError(raw)).toBeUndefined();
  });

  it('explains each kind of unreadable salary', () => {
    expect(salaryError('')).toBe(ERRORS.salaryEmpty);
    expect(salaryError('95000.50')).toBe(ERRORS.salaryDecimals);
    expect(salaryError('-5')).toBe(ERRORS.salaryNegative);
    expect(salaryError('-£5')).toBe(ERRORS.salaryNegative);
    expect(salaryError('competitive')).toBe(ERRORS.salaryNotNumber);
    expect(salaryError('80-90k')).toBe(ERRORS.salaryNotNumber);
    expect(salaryError('9999999999')).toMatch(/^Enter an amount of £[\d,]+ or less\.$/);
  });
});

describe('salaryError for zero', () => {
  it.each(['0', '0k', '£0', '0.0', '  0  '])('asks for at least £1 when given %s', raw => {
    expect(salaryError(raw)).toBe(ERRORS.salaryNegative);
    expect(ERRORS.salaryNegative).toBe('Enter £1 or more.');
  });
});

describe('formatSalaryInput', () => {
  it('groups whole pounds with commas on blur', () => {
    expect(formatSalaryInput('95000')).toBe('95,000');
    expect(formatSalaryInput('95.5k')).toBe('95,500');
    expect(formatSalaryInput('a lot')).toBe('a lot');
  });
});
