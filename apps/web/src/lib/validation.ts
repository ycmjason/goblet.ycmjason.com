/**
 * Client-side mirror of `ApplyRequestSchema`, phrased in the application's own voice. Pure: the
 * form calls it on `Fold application` and as each flagged field is corrected.
 */
import {
  type Arrangement,
  formatGbp,
  isValidEmail,
  MAX_COMPANY_CHARS,
  MAX_EMAIL_CHARS,
  MAX_PITCH_CHARS,
  MAX_ROLE_CHARS,
  MAX_SALARY_GBP,
  parseSalaryInput,
} from '@goblet/api';
import { ERRORS } from '../copy';

export const MAX_TECH_STACK_INPUT_CHARS = 200;

export type Draft = {
  readonly email: string;
  readonly company: string;
  readonly role: string;
  readonly salaryRaw: string;
  readonly arrangement: Arrangement | '';
  readonly techStack: string;
  readonly pitch: string;
  readonly isRealJob: boolean;
  readonly submissionId: string;
};

export type FieldName =
  | 'email'
  | 'company'
  | 'role'
  | 'salary'
  | 'arrangement'
  | 'techStack'
  | 'pitch';

/** Strict visual order of the form, used to focus the first failing field. */
export const FIELD_ORDER: readonly FieldName[] = [
  'email',
  'company',
  'role',
  'salary',
  'arrangement',
  'techStack',
  'pitch',
];

export type FieldErrors = Partial<Record<FieldName, string>>;

/** Counts user-perceived characters (code points), as the server does after trimming. */
export const countChars = (value: string): number => [...value].length;

const textError = (
  value: string,
  max: number,
  empty: string,
  tooLong: string,
): string | undefined => {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return empty;
  }
  return countChars(trimmed) > max ? tooLong : undefined;
};

export const salaryError = (raw: string): string | undefined => {
  const cleaned = raw
    .trim()
    .replaceAll('£', '')
    .replaceAll(/[\s,_]/g, '');
  if (cleaned.length === 0) {
    return ERRORS.salaryEmpty;
  }
  if (parseSalaryInput(raw) !== null) {
    return undefined;
  }
  const numeric = /^(-?)(\d+(?:\.\d+)?)([kK]?)$/.exec(cleaned);
  if (numeric === null) {
    return ERRORS.salaryNotNumber;
  }
  const [, sign = '', digits = '', thousands = ''] = numeric;
  const value = Number(digits) * (thousands === '' ? 1 : 1_000) * (sign === '-' ? -1 : 1);
  if (value <= 0) {
    return ERRORS.salaryNegative;
  }
  if (thousands === '' && digits.includes('.')) {
    return ERRORS.salaryDecimals;
  }
  if (value > MAX_SALARY_GBP) {
    return ERRORS.salaryTooLarge(formatGbp(MAX_SALARY_GBP));
  }
  return ERRORS.salaryNotNumber;
};

export const fieldError = (draft: Draft, field: FieldName): string | undefined => {
  switch (field) {
    case 'email': {
      const trimmed = draft.email.trim();
      if (trimmed.length === 0) {
        return ERRORS.emailEmpty;
      }
      if (trimmed.length > MAX_EMAIL_CHARS) {
        return ERRORS.emailTooLong;
      }
      return isValidEmail(trimmed) ? undefined : ERRORS.emailMalformed;
    }
    case 'company':
      return textError(
        draft.company,
        MAX_COMPANY_CHARS,
        ERRORS.companyEmpty,
        ERRORS.companyTooLong,
      );
    case 'role':
      return textError(draft.role, MAX_ROLE_CHARS, ERRORS.roleEmpty, ERRORS.roleTooLong);
    case 'salary':
      return salaryError(draft.salaryRaw);
    case 'arrangement':
      return draft.arrangement === '' ? ERRORS.arrangementEmpty : undefined;
    case 'techStack':
      return countChars(draft.techStack.trim()) > MAX_TECH_STACK_INPUT_CHARS
        ? ERRORS.techStackTooLong
        : undefined;
    case 'pitch': {
      const trimmed = draft.pitch.trim();
      if (trimmed.length === 0) {
        return ERRORS.pitchEmpty;
      }
      const over = countChars(trimmed) - MAX_PITCH_CHARS;
      return over > 0 ? ERRORS.pitchTooLong(over) : undefined;
    }
  }
};

export const validateDraft = (draft: Draft): FieldErrors => {
  const errors: FieldErrors = {};
  for (const field of FIELD_ORDER) {
    const error = fieldError(draft, field);
    if (error !== undefined) {
      errors[field] = error;
    }
  }
  return errors;
};

/** Reformats a parseable salary to comma-grouped whole pounds (`95,000`); otherwise unchanged. */
export const formatSalaryInput = (raw: string): string => {
  const value = parseSalaryInput(raw);
  return value === null ? raw : value.toLocaleString('en-GB');
};
