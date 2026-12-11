/**
 * Field-level helpers for Bacs Standard 18 files: sort codes, the "bYYDDD"
 * date, the character set and amounts in pence. Pure functions, integer
 * arithmetic only.
 */

import { daysInMonth, toPrintableAscii, type CalendarDate } from '../nacha/format.js';

/** Largest amount a data record can carry (eleven digits of pence). */
export const BACS_MAX_AMOUNT_PENCE = 99_999_999_999;

/** Largest total the UTL1 label can carry (thirteen digits of pence). */
export const BACS_MAX_TOTAL_PENCE = 9_999_999_999_999;

/** Largest item count the UTL1 label can carry (seven digits). */
export const BACS_MAX_COUNT = 9_999_999;

/**
 * A per-payment limit that one bank guide states for its own customers
 * (20,000,000.00 pounds). Not a rule of the format.
 */
export const BACS_COMMON_PAYMENT_LIMIT_PENCE = 2_000_000_000;

/** One guide: a record's date must not be more than this many days after the UHL1 date. */
export const BACS_MAX_DAYS_AHEAD = 39;

/* -------------------------------- Sort codes ------------------------------- */

/**
 * Normalise a sort code as people write it ("12-34-56", "12 34 56",
 * "123456") to six digits. Returns null if it is not six digits.
 * This checks the form only: whether the sort code exists is not checked.
 */
export function normaliseSortCode(value: string): string | null {
  const digits = value.trim().replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** Six digits as "NN-NN-NN", for display. Anything else is returned unchanged. */
export function formatSortCode(value: string): string {
  return /^\d{6}$/.test(value) ? `${value.slice(0, 2)}-${value.slice(2, 4)}-${value.slice(4)}` : value;
}

/* ---------------------------------- Dates ---------------------------------- */

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 1 for 1 January ... 365 (or 366) for 31 December. */
export function dayOfYear(date: CalendarDate): number {
  let n = date.day;
  for (let m = 1; m < date.month; m++) n += daysInMonth(date.year, m);
  return n;
}

/** The date of the given day of the year, or null if the year has no such day. */
export function dateFromDayOfYear(year: number, day: number): CalendarDate | null {
  if (!Number.isInteger(day) || day < 1 || day > (isLeapYear(year) ? 366 : 365)) return null;
  let month = 1;
  let rest = day;
  while (rest > daysInMonth(year, month)) {
    rest -= daysInMonth(year, month);
    month++;
  }
  return { year, month, day: rest };
}

export type BacsDateResult =
  | { readonly ok: true; readonly date: CalendarDate }
  /** format: not a space and five digits. day: the day of the year does not exist. */
  | { readonly ok: false; readonly reason: 'format' | 'day' };

/**
 * Read a six-character "bYYDDD" date: a space, the two-digit year and the
 * day of the year. Years are read as 20YY (no source says how the century
 * is chosen).
 */
export function readBacsDate(value: string): BacsDateResult {
  if (!/^ \d{5}$/.test(value)) return { ok: false, reason: 'format' };
  const date = dateFromDayOfYear(2000 + Number(value.slice(1, 3)), Number(value.slice(3, 6)));
  return date ? { ok: true, date } : { ok: false, reason: 'day' };
}

/** Parse a "bYYDDD" date. Returns null if it is not a real date in that form. */
export function parseBacsDate(value: string): CalendarDate | null {
  const r = readBacsDate(value);
  return r.ok ? r.date : null;
}

/** Format a date as "bYYDDD": 15 January 2030 is " 30015". */
export function formatBacsDate(date: CalendarDate): string {
  return ` ${String(date.year % 100).padStart(2, '0')}${String(dayOfYear(date)).padStart(3, '0')}`;
}

const DAY_MS = 86_400_000;

function toDayNumber(date: CalendarDate): number {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / DAY_MS);
}

/** The date n days after (or, for a negative n, before) the given date. */
export function addDays(date: CalendarDate, n: number): CalendarDate {
  const d = new Date((toDayNumber(date) + n) * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Whole days from a to b (positive when b is later). */
export function daysBetween(a: CalendarDate, b: CalendarDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/* ------------------------------ Character set ------------------------------ */

/**
 * The characters allowed in the text fields of a data record: upper-case
 * letters, digits, full stop, ampersand, slash, hyphen and space.
 */
const BACS_TEXT = /^[A-Z0-9.&/ -]*$/;
const BACS_CHAR = /[A-Z0-9.&/ -]/;

export const BACS_ALLOWED_CHARACTERS = 'A-Z 0-9 . & / - and space';

export function isBacsText(value: string): boolean {
  return BACS_TEXT.test(value);
}

/**
 * The first character of the value that is outside the allowed set, with
 * its index. With `allowLowerCase`, lower-case letters are passed over (the
 * validator reports them separately, as a warning).
 */
export function firstNonBacsCharacter(value: string, allowLowerCase = false): { index: number; char: string } | null {
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (BACS_CHAR.test(ch)) continue;
    if (allowLowerCase && ch >= 'a' && ch <= 'z') continue;
    return { index: i, char: ch };
  }
  return null;
}

export interface BacsTextResult {
  /** The text in the allowed character set. */
  readonly text: string;
  /** True if anything other than letter case and runs of spaces was changed. */
  readonly changed: boolean;
  /** The characters that had no equivalent and were replaced by a space. */
  readonly replaced: readonly string[];
}

/**
 * Bring text into the allowed character set: accents are removed, letters
 * are upper-cased, and any character that is still not allowed is replaced
 * by a space. The caller decides whether a replacement is acceptable.
 */
export function toBacsText(value: string): BacsTextResult {
  const ascii = toPrintableAscii(value) ?? value.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const replaced: string[] = [];
  let out = '';
  for (const ch of ascii.toUpperCase()) {
    if (BACS_CHAR.test(ch)) out += ch;
    else {
      out += ' ';
      if (!/\s/.test(ch)) replaced.push(ch);
    }
  }
  const text = out.replace(/ +/g, ' ').trim();
  const plain = value.replace(/\s+/g, ' ').trim().toUpperCase();
  return { text, changed: text !== plain, replaced };
}

/* --------------------------------- Amounts --------------------------------- */

/** Format integer pence as a plain decimal string: 123456 -> "1234.56". */
export function formatPence(pence: number): string {
  if (!Number.isSafeInteger(pence) || pence < 0) {
    throw new RangeError(`Pence must be a non-negative safe integer, got ${pence}`);
  }
  const s = String(pence).padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

/** Format integer pence for display: 123456 -> "1,234.56". */
export function formatPenceGrouped(pence: number): string {
  const [whole, frac] = formatPence(pence).split('.') as [string, string];
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}
