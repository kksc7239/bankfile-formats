/**
 * BAI2 value formats: dates, times, amounts and implied decimals.
 * Pure functions, no DOM and no Node APIs.
 */

import { parseYYMMDD, toIsoDate, type CalendarDate } from '../nacha/format.js';

/** Parse a YYMMDD date. Years are read as 20YY. Returns null if it is not a real date. */
export function parseBai2Date(value: string): CalendarDate | null {
  return parseYYMMDD(value);
}

/** ISO date (YYYY-MM-DD) for a YYMMDD field, or the raw value if it is not a valid date. */
export function bai2DateToIso(value: string): string {
  const d = parseYYMMDD(value);
  return d ? toIsoDate(d) : value.trim();
}

/** The value some processors use in a time field to mean "end of day". */
export const BAI2_END_OF_DAY_TIME = '9999';

/** HHMM on the 24-hour clock, 0000 to 2400, or 9999 for end of day. */
export function isBai2Time(value: string): boolean {
  if (!/^\d{4}$/.test(value)) return false;
  if (value === BAI2_END_OF_DAY_TIME || value === '2400') return true;
  return Number(value.slice(0, 2)) <= 23 && Number(value.slice(2, 4)) <= 59;
}

/** "13:00" for 1300, "end of day" for 9999, otherwise the raw value. */
export function formatBai2Time(value: string): string {
  if (!isBai2Time(value)) return value.trim();
  if (value === BAI2_END_OF_DAY_TIME) return 'end of day';
  return `${value.slice(0, 2)}:${value.slice(2, 4)}`;
}

/** A three-letter currency code. */
export function isBai2CurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

export const BAI2_DEFAULT_CURRENCY = 'USD';
export const BAI2_DEFAULT_DECIMALS = 2;

/** Largest number of implied decimals an override may ask for. */
export const BAI2_MAX_DECIMALS = 6;

/**
 * ISO 4217 minor units for currencies that do not have two decimals.
 *
 * Used only as a hint. BAI2 says the currency code decides the implied
 * decimals, but its own table of exceptions could not be verified (see
 * docs/bai2-sources.md), so the validator warns whenever this table is used
 * and the caller can override the number of decimals per currency.
 */
export const ISO_4217_NON_TWO_DECIMALS: Readonly<Record<string, number>> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
};

export type Bai2DecimalsSource =
  /** The caller set the decimals for this currency. */
  | 'override'
  /** Taken from ISO 4217 minor units, as a hint. */
  | 'iso4217'
  /** The BAI2 default of two decimals. */
  | 'default';

export interface Bai2Decimals {
  readonly decimals: number;
  readonly source: Bai2DecimalsSource;
}

/** Implied decimals per currency code, set by the user. Keys are currency codes in upper case. */
export type Bai2DecimalOverrides = Readonly<Record<string, number>>;

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Number of implied decimals for amounts in a currency: override, else ISO 4217 hint, else 2. */
export function bai2ImpliedDecimals(currency: string, overrides: Bai2DecimalOverrides = {}): Bai2Decimals {
  const code = currency.trim().toUpperCase();
  if (hasOwn(overrides, code)) {
    const n = overrides[code];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= BAI2_MAX_DECIMALS) {
      return { decimals: n, source: 'override' };
    }
  }
  if (hasOwn(ISO_4217_NON_TWO_DECIMALS, code)) {
    return { decimals: ISO_4217_NON_TWO_DECIMALS[code]!, source: 'iso4217' };
  }
  return { decimals: BAI2_DEFAULT_DECIMALS, source: 'default' };
}

/** An amount field: digits with an optional leading sign, no decimal point. */
export const BAI2_SIGNED_AMOUNT = /^[+-]?\d+$/;

/** Parse an amount field into minor units. Returns null if it is empty or not a whole number. */
export function parseBai2Amount(value: string): bigint | null {
  if (!BAI2_SIGNED_AMOUNT.test(value)) return null;
  return BigInt(value.startsWith('+') ? value.slice(1) : value);
}

export interface Bai2AmountFormat {
  /** Character between whole and fractional part. Default ".". */
  readonly decimalSeparator?: '.' | ',';
  /** Group thousands with a comma (or a period when the decimal separator is a comma). Default false. */
  readonly grouped?: boolean;
}

/**
 * Format minor units as a decimal string, exactly: 15009736 with two
 * decimals is "150097.36". Works on strings of any length, so no precision
 * is lost on very large values.
 */
export function formatBai2Minor(minor: bigint | string, decimals: number, format: Bai2AmountFormat = {}): string {
  const value = typeof minor === 'bigint' ? minor : parseBai2Amount(minor);
  if (value === null) return '';
  const separator = format.decimalSeparator ?? '.';
  const negative = value < 0n;
  const d = Number.isInteger(decimals) && decimals > 0 ? Math.min(decimals, BAI2_MAX_DECIMALS) : 0;
  const digits = (negative ? -value : value).toString().padStart(d + 1, '0');
  let whole = d === 0 ? digits : digits.slice(0, -d);
  const fraction = d === 0 ? '' : digits.slice(-d);
  if (format.grouped) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, separator === ',' ? '.' : ',');
  return `${negative ? '-' : ''}${whole}${d === 0 ? '' : separator + fraction}`;
}

/** Format an amount field as found in the file, or "" if it is empty or not a number. */
export function formatBai2Amount(raw: string, decimals: number, format: Bai2AmountFormat = {}): string {
  return formatBai2Minor(raw, decimals, format);
}
