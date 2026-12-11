/**
 * Field-level helpers for CPA 005 files: 0YYDDD dates, institution and
 * transit numbers, text. Pure functions, integer arithmetic only.
 */

import { daysInMonth, isPrintableAscii, toPrintableAscii, type CalendarDate } from '../nacha/format.js';

/** Largest amount one transaction can carry (ten digits of cents). */
export const CPA005_MAX_AMOUNT_CENTS = 9_999_999_999;
/** Largest value a trailer total can carry (fourteen digits of cents). */
export const CPA005_MAX_TOTAL_CENTS = 99_999_999_999_999;
/** Largest number of transactions a trailer count can carry (eight digits). */
export const CPA005_MAX_TRANSACTIONS = 99_999_999;
/** Largest Logical Record Count (nine digits). */
export const CPA005_MAX_RECORDS = 999_999_999;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const CUMULATIVE_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334] as const;

/** Day number within the year: 1 for 1 January, 365 or 366 for 31 December. */
export function dayOfYear(date: CalendarDate): number {
  return CUMULATIVE_DAYS[date.month - 1]! + date.day + (date.month > 2 && isLeapYear(date.year) ? 1 : 0);
}

/**
 * Parse a 0YYDDD date field: a zero, the last two digits of the year (read
 * as 20YY) and the day number within the year, 001 to 365 (366 in a leap
 * year). Returns null if it is not such a date.
 */
export function parseCpa005Date(value: string): CalendarDate | null {
  if (!/^0\d{5}$/.test(value)) return null;
  const year = 2000 + Number(value.slice(1, 3));
  const ddd = Number(value.slice(3, 6));
  if (ddd < 1 || ddd > (isLeapYear(year) ? 366 : 365)) return null;
  let month = 1;
  let day = ddd;
  while (day > daysInMonth(year, month)) {
    day -= daysInMonth(year, month);
    month++;
  }
  return { year, month, day };
}

/** Format a date as 0YYDDD. Only the years 2000 to 2099 can be written. */
export function formatCpa005Date(date: CalendarDate): string {
  if (date.year < 2000 || date.year > 2099) throw new RangeError(`A 0YYDDD date needs a year from 2000 to 2099, got ${date.year}`);
  return `0${String(date.year % 100).padStart(2, '0')}${String(dayOfYear(date)).padStart(3, '0')}`;
}

/** Whole days from a to b (positive when b is later), independent of the time zone. */
export function daysBetween(a: CalendarDate, b: CalendarDate): number {
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** True for 0IIITTTTT with an institution number from 001 to 999. */
export function isCpa005InstitutionId(value: string): boolean {
  return /^0\d{8}$/.test(value) && value.slice(1, 4) !== '000';
}

/** Build 0IIITTTTT from a three-digit institution and a five-digit transit. Null if they are not that. */
export function formatCpa005InstitutionId(institution: string, transit: string): string | null {
  if (!/^\d{3}$/.test(institution) || !/^\d{5}$/.test(transit) || institution === '000') return null;
  return `0${institution}${transit}`;
}

export function splitCpa005InstitutionId(value: string): { institution: string; transit: string } | null {
  if (!/^\d{9}$/.test(value)) return null;
  return { institution: value.slice(1, 4), transit: value.slice(4, 9) };
}

/**
 * Fold text into plain ASCII where that can be done without guessing
 * (accents removed, typographic quotes and dashes replaced) and collapse
 * runs of whitespace. Returns null if something else is left.
 *
 * A CPA 005 record is measured in bytes. An accented letter saved as UTF-8
 * takes two bytes, which makes the record 1465 bytes long and gets the file
 * rejected, so everything written to a file goes through this first.
 */
export function toCpa005Text(value: string): string | null {
  const ascii = toPrintableAscii(value.replace(/[\t\r\n]+/g, ' '));
  if (ascii === null) return null;
  return ascii.replace(/\s+/g, ' ').trim();
}

export function isCpa005Text(value: string): boolean {
  return isPrintableAscii(value);
}

/** Number of bytes the text takes when saved as UTF-8. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < value.length) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}
