/**
 * Pure formatting helpers shared by email templates and SSR decision pages.
 */
import { formatGbp, sanitizeAsciiForSubject } from '@goblet/api';

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes `& < > " '` — apply to EVERY dynamic string placed in HTML. */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, ch => HTML_ESCAPES[ch] ?? ch);

/** Escapes and turns line breaks into `<br>` so multi-line notes keep their shape. */
export const escapeHtmlMultiline = (value: string): string =>
  escapeHtml(value.replaceAll('\r\n', '\n')).replaceAll('\n', '<br>');

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** `6 December 2026` in the Europe/London calendar. */
export const formatLondonDate = (epochMs: number): string => {
  const zoned = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO('Europe/London');
  return `${zoned.day} ${MONTHS[zoned.month - 1] ?? ''} ${zoned.year}`;
};

/** `180,000` — the `£` sign is part of each template, mirroring the copy spec. */
export const formatSalaryDigits = (amount: number): string => formatGbp(amount).replace(/^£/, '');

/** Leading owl emblem placed on every outbound email `Subject:` header (U+1F989 + space). */
export const OWL_PREFIX = '🦉 ';

/** Final guard for `Subject:` headers after `OWL_PREFIX`: 7-bit printable ASCII only. */
export const toAsciiSubject = (subject: string): string => sanitizeAsciiForSubject(subject, 200);

export const isAsciiSubject = (subject: string): boolean => /^[\x20-\x7e]*$/.test(subject);

export const withOwlPrefix = (subject: string): string => `${OWL_PREFIX}${toAsciiSubject(subject)}`;
