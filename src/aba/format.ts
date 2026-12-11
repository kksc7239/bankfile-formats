/**
 * Field-level helpers for ABA files: BSB numbers, DDMMYY dates and the
 * character set. Pure functions, integer arithmetic only.
 */

import { daysInMonth, type CalendarDate } from '../nacha/format.js';

/** Largest amount a detail record can carry (ten digits of cents). */
export const ABA_MAX_AMOUNT_CENTS = 9_999_999_999;

/** Largest total the file total record can carry (ten digits of cents). */
export const ABA_MAX_TOTAL_CENTS = 9_999_999_999;

/** Largest withholding tax amount (eight digits of cents). */
export const ABA_MAX_TAX_CENTS = 99_999_999;

/** Largest number of detail records the six-digit count can express. */
export const ABA_MAX_RECORDS = 999_999;

/** True for "NNN-NNN". */
export function isBsbFormat(value: string): boolean {
  return /^\d{3}-\d{3}$/.test(value);
}

/**
 * Normalise a BSB as people write it ("123456", "123-456", "123 456") to
 * "NNN-NNN". Returns null if it is not six digits.
 */
export function normaliseBsb(value: string): string | null {
  const digits = value.trim().replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

/** Parse a DDMMYY field. Years are read as 20YY. Returns null if not a real date. */
export function parseDDMMYY(value: string): CalendarDate | null {
  if (!/^\d{6}$/.test(value)) return null;
  const day = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const year = 2000 + Number(value.slice(4, 6));
  if (month < 1 || month > 12 || day < 1) return null;
  if (day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function formatDDMMYY(date: CalendarDate): string {
  return (
    String(date.day).padStart(2, '0') +
    String(date.month).padStart(2, '0') +
    String(date.year % 100).padStart(2, '0')
  );
}

/**
 * Characters that may appear in the text fields of a Direct Entry file:
 * letters, digits, space and the punctuation listed in the bank guides
 * (see docs/aba-sources.md). Anything else in printable ASCII, such as
 * double quotes, backslash, braces, tilde or angle brackets, is outside it.
 */
const BECS_TEXT = /^[A-Za-z0-9 +\-@$!%&()*./#=:;?,'[\]_^]*$/;

export function isBecsText(value: string): boolean {
  return BECS_TEXT.test(value);
}

/** The first character of the value that is outside the BECS character set, with its index. */
export function firstNonBecsCharacter(value: string): { index: number; char: string } | null {
  for (let i = 0; i < value.length; i++) {
    if (!BECS_TEXT.test(value[i]!)) return { index: i, char: value[i]! };
  }
  return null;
}

/**
 * True for an account number as the industry procedures define it: letters,
 * digits and hyphens, and not all zeros.
 */
export function isAccountNumber(value: string): boolean {
  return /^[A-Za-z0-9-]+$/.test(value) && /[A-Za-z1-9]/.test(value);
}
