/**
 * Field-level helpers for MT940 / MT942: dates, amounts with a decimal
 * comma, exact decimal arithmetic, the SWIFT character set and byte decoding.
 * Pure functions; no Node or DOM APIs (TextDecoder exists in browsers,
 * workers and Node).
 */

import { daysInMonth, type CalendarDate } from '../nacha/format.js';

/**
 * Parse a YYMMDD date. Two-digit years above 79 are read as 19YY, others as
 * 20YY (the pivot the German rulebook gives, see docs/mt940-sources.md).
 * Returns null if it is not a real date.
 */
export function parseMt940Date(value: string): CalendarDate | null {
  if (!/^\d{6}$/.test(value)) return null;
  const yy = Number(value.slice(0, 2));
  const year = yy > 79 ? 1900 + yy : 2000 + yy;
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  if (month < 1 || month > 12 || day < 1) return null;
  if (day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function dayNumber(date: CalendarDate): number {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / 86_400_000);
}

/**
 * Give an MMDD entry date a year. The file does not carry one, so this is a
 * guess: of the same day in the value date's year, the year before and the
 * year after, the one closest to the value date is chosen. Returns null if
 * MMDD is not a month and day.
 */
export function inferEntryDate(valueDate: CalendarDate, mmdd: string): CalendarDate | null {
  if (!/^\d{4}$/.test(mmdd)) return null;
  const month = Number(mmdd.slice(0, 2));
  const day = Number(mmdd.slice(2, 4));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const target = dayNumber(valueDate);
  let best: CalendarDate | null = null;
  let bestDistance = Infinity;
  // The value date's own year is tried first, so it wins a tie.
  for (const year of [valueDate.year, valueDate.year - 1, valueDate.year + 1]) {
    if (day > daysInMonth(year, month)) continue;
    const candidate = { year, month, day };
    const distance = Math.abs(dayNumber(candidate) - target);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export interface Mt940AmountParse {
  /**
   * The amount as a plain decimal number with a point ("1234.56", "17900"),
   * or null if no number could be read. Never signed.
   */
  readonly value: string | null;
  /**
   * What is wrong with the way the amount is written, or null:
   * - empty: nothing there
   * - not-numeric: characters other than digits and one separator
   * - no-comma: digits only, the mandatory decimal comma is missing
   * - point: a decimal point was used instead of a comma
   * - no-integer-digit: nothing before the comma
   */
  readonly problem: 'empty' | 'not-numeric' | 'no-comma' | 'point' | 'no-integer-digit' | null;
}

/**
 * Read an MT amount ("155,34", "17900,", "0,5"). Tolerant: a decimal point or
 * a missing comma still gives a value, with `problem` set.
 */
export function parseMt940Amount(raw: string): Mt940AmountParse {
  if (raw === '') return { value: null, problem: 'empty' };
  const m = /^(\d*)([.,]?)(\d*)$/.exec(raw);
  if (!m || (m[1] === '' && m[3] === '')) return { value: null, problem: 'not-numeric' };
  const whole = m[1]!.replace(/^0+(?=\d)/, '') || '0';
  const frac = m[3]!;
  const value = frac === '' ? whole : `${whole}.${frac}`;
  let problem: Mt940AmountParse['problem'] = null;
  if (m[2] === '') problem = 'no-comma';
  else if (m[2] === '.') problem = 'point';
  else if (m[1] === '') problem = 'no-integer-digit';
  return { value, problem };
}

/** Number of decimal places in a plain decimal string. */
export function decimalScale(value: string): number {
  const i = value.indexOf('.');
  return i < 0 ? 0 : value.length - i - 1;
}

/** A plain decimal string ("-12.5") as an integer count of 10^-scale units. */
export function decimalToUnits(value: string, scale: number): bigint {
  const negative = value.startsWith('-');
  const body = negative ? value.slice(1) : value;
  const i = body.indexOf('.');
  const whole = i < 0 ? body : body.slice(0, i);
  const frac = i < 0 ? '' : body.slice(i + 1);
  if (frac.length > scale) throw new RangeError(`"${value}" has more than ${scale} decimal places`);
  const units = BigInt((whole || '0') + frac.padEnd(scale, '0'));
  return negative ? -units : units;
}

/** The inverse of decimalToUnits. A scale of 0 gives no decimal point. */
export function unitsToDecimal(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, '0');
  const body = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return (negative ? '-' : '') + body;
}

/** Exact sum of plain decimal strings (signed or not). The result keeps the largest number of decimals seen. */
export function sumDecimals(values: Iterable<string>, minScale: number = 0): string {
  const list = [...values];
  let scale = minScale;
  for (const v of list) scale = Math.max(scale, decimalScale(v));
  let total = 0n;
  for (const v of list) total += decimalToUnits(v, scale);
  return unitsToDecimal(total, scale);
}

/** Negate a plain decimal string. Zero stays unsigned. */
export function negateDecimal(value: string): string {
  if (/^-?0*(\.0*)?$/.test(value)) return value.replace(/^-/, '');
  return value.startsWith('-') ? value.slice(1) : `-${value}`;
}

/** Compare two plain decimal strings exactly: negative, zero or positive like a sort comparator. */
export function compareDecimals(a: string, b: string): number {
  const scale = Math.max(decimalScale(a), decimalScale(b));
  const d = decimalToUnits(a, scale) - decimalToUnits(b, scale);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}

/** a - b, exactly. */
export function subtractDecimals(a: string, b: string): string {
  return sumDecimals([a, negateDecimal(b)]);
}

/**
 * The SWIFT "x" character set: letters, digits, space and / - ? : ( ) . , ' +
 * Braces delimit the envelope blocks and are not part of it.
 */
const SWIFT_X = /^[A-Za-z0-9/\-?:().,'+ ]*$/;

export function isSwiftText(value: string): boolean {
  return SWIFT_X.test(value);
}

/** The first character outside the SWIFT "x" set, with its 0-based index. */
export function firstNonSwiftCharacter(value: string): { index: number; char: string } | null {
  if (SWIFT_X.test(value)) return null;
  for (let i = 0; i < value.length; i++) {
    if (!SWIFT_X.test(value[i]!)) return { index: i, char: value[i]! };
  }
  return null;
}

export type Mt940Encoding = 'auto' | 'utf-8' | 'windows-1252' | 'iso-8859-1';

export interface Mt940DecodedText {
  readonly text: string;
  /** The encoding that was actually used. */
  readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | 'iso-8859-1';
  /** Set when the user should know something about the encoding. */
  readonly note: string | null;
}

/**
 * Bytes -> text for a statement file. The file does not declare an encoding.
 * In "auto" mode a byte order mark decides; otherwise the bytes are read as
 * UTF-8 if they are valid UTF-8 and as Windows-1252 if not. Pass an explicit
 * encoding to override (for an encoding selector in the page).
 */
export function decodeMt940Bytes(bytes: Uint8Array, encoding: Mt940Encoding = 'auto'): Mt940DecodedText {
  if (encoding === 'iso-8859-1') {
    // One byte, one character. (TextDecoder maps this label to Windows-1252.)
    let text = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      text += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
    }
    return { text, encoding, note: null };
  }
  if (encoding === 'windows-1252') {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding, note: null };
  }
  if (encoding === 'utf-8') {
    const text = new TextDecoder('utf-8').decode(bytes);
    return {
      text,
      encoding,
      note: text.includes('�')
        ? 'Some bytes are not valid UTF-8 and are shown as �. Try Windows-1252 or ISO-8859-1.'
        : null,
    };
  }
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    const utf16 = bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
    return {
      text: new TextDecoder(utf16).decode(bytes),
      encoding: utf16,
      note: 'This file is saved as UTF-16. It was converted for display.',
    };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8', note: null };
  } catch {
    return {
      text: new TextDecoder('windows-1252').decode(bytes),
      encoding: 'windows-1252',
      note: 'This file is not valid UTF-8, so it was read as Windows-1252. If accented letters look wrong, choose another encoding.',
    };
  }
}
