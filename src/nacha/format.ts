/**
 * Field-level formatting and the arithmetic used in control records.
 * Pure functions, integer arithmetic only.
 */

import { BLOCKING_FACTOR } from './fields.js';

/** Entry hash and its field are ten digits: sums are truncated mod 10^10. */
export const ENTRY_HASH_MODULUS = 10_000_000_000;

/** Largest amount an entry detail record can carry (ten digits of cents). */
export const MAX_ENTRY_AMOUNT_CENTS = 9_999_999_999;

/** Largest total a control record can carry (twelve digits of cents). */
export const MAX_TOTAL_AMOUNT_CENTS = 999_999_999_999;

/**
 * Right-justify and zero-fill a non-negative integer.
 * Throws rather than truncating: silently dropping digits of an amount or a
 * count would produce a file that says something different from the input.
 */
export function formatNumeric(value: number | string, length: number): string {
  let digits: string;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`Numeric field value must be a non-negative safe integer, got ${value}`);
    }
    digits = String(value);
  } else {
    if (!/^\d*$/.test(value)) {
      throw new RangeError(`Numeric field value must contain digits only, got "${value}"`);
    }
    digits = value;
  }
  if (digits.length > length) {
    throw new RangeError(`Value "${digits}" does not fit in a ${length}-digit numeric field`);
  }
  return digits.padStart(length, '0');
}

/**
 * Left-justify and space-fill text. Throws if the value is too long or
 * contains characters outside printable ASCII; callers decide beforehand
 * whether to shorten or reject.
 */
export function formatAlphanumeric(value: string, length: number): string {
  if (!isPrintableAscii(value)) {
    throw new RangeError(`Alphanumeric field value contains characters outside printable ASCII: "${value}"`);
  }
  if (value.length > length) {
    throw new RangeError(`Value "${value}" does not fit in a ${length}-character field`);
  }
  return value.padEnd(length, ' ');
}

/** True if every character is in the range space (0x20) to tilde (0x7E). */
export function isPrintableAscii(value: string): boolean {
  return /^[\x20-\x7E]*$/.test(value);
}

/**
 * Convert text to printable ASCII where that can be done without guessing:
 * accents are removed (José -> Jose) and typographic quotes and dashes are
 * replaced by their plain equivalents. Returns null if anything else is left.
 */
export function toPrintableAscii(value: string): string | null {
  const replaced = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ');
  return isPrintableAscii(replaced) ? replaced : null;
}

/** Entry hash for a list of eight-digit Receiving DFI Identification values. */
export function computeEntryHash(rdfiIdentifications: Iterable<string>): number {
  let sum = 0;
  for (const rdfi of rdfiIdentifications) {
    if (!/^\d{8}$/.test(rdfi)) {
      throw new RangeError(`Receiving DFI Identification must be eight digits, got "${rdfi}"`);
    }
    // Reduce as we go so the running sum stays far below 2^53.
    sum = (sum + Number(rdfi)) % ENTRY_HASH_MODULUS;
  }
  return sum;
}

/** Combine batch hashes into the file hash (same truncation). */
export function sumEntryHashes(hashes: Iterable<number>): number {
  let sum = 0;
  for (const h of hashes) sum = (sum + h) % ENTRY_HASH_MODULUS;
  return sum;
}

/** Number of ten-record blocks needed for a given number of records. */
export function computeBlockCount(recordCount: number): number {
  return Math.ceil(recordCount / BLOCKING_FACTOR);
}

/** Number of all-9 padding records needed to complete the last block. */
export function computePaddingCount(recordCount: number): number {
  return (BLOCKING_FACTOR - (recordCount % BLOCKING_FACTOR)) % BLOCKING_FACTOR;
}

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** Parse a YYMMDD field. Years are read as 20YY. Returns null if not a real date. */
export function parseYYMMDD(value: string): CalendarDate | null {
  if (!/^\d{6}$/.test(value)) return null;
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  if (month < 1 || month > 12 || day < 1) return null;
  if (day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function formatYYMMDD(date: CalendarDate): string {
  return (
    String(date.year % 100).padStart(2, '0') +
    String(date.month).padStart(2, '0') +
    String(date.day).padStart(2, '0')
  );
}

/** Parse an ISO date (YYYY-MM-DD), as produced by <input type="date">. */
export function parseIsoDate(value: string): CalendarDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function toIsoDate(date: CalendarDate): string {
  return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

/** 0 = Sunday ... 6 = Saturday, independent of the local time zone. */
export function dayOfWeek(date: CalendarDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/** Parse HHMM (24-hour clock). */
export function isValidHHMM(value: string): boolean {
  if (!/^\d{4}$/.test(value)) return false;
  return Number(value.slice(0, 2)) <= 23 && Number(value.slice(2, 4)) <= 59;
}

/** Format integer cents as a plain decimal string, e.g. 123456 -> "1234.56". */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`Cents must be a non-negative safe integer, got ${cents}`);
  }
  const s = String(cents).padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

/** Format integer cents for display, e.g. 123456 -> "1,234.56". */
export function formatCentsGrouped(cents: number): string {
  const plain = formatCents(cents);
  const [whole, frac] = plain.split('.') as [string, string];
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}
