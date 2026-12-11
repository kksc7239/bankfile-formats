/**
 * Value formats of the CAMT messages: exact decimals, ISO dates, currency
 * codes, booleans and IBAN check digits. Pure functions, no floating point
 * for money.
 */

/** Amounts are held as whole numbers of 1/100000 of a unit (the schema allows five decimals). */
export const CAMT_AMOUNT_SCALE = 5;
export const CAMT_AMOUNT_MAX_TOTAL_DIGITS = 18;

const SCALE_FACTOR = 100000n;

export type DecimalProblem =
  /** Nothing there. */
  | 'empty'
  /** A comma is used (as decimal or thousands separator). */
  | 'comma'
  /** Scientific notation. */
  | 'exponent'
  /** Not a decimal number at all. */
  | 'not-a-number';

export type DecimalResult =
  | {
      readonly ok: true;
      /** Value in 1/100000 units, with its sign. Null when there are more than five significant decimals. */
      readonly units: bigint | null;
      readonly negative: boolean;
      /** Digits after the point, not counting trailing zeros. */
      readonly fractionDigits: number;
      /** Significant digits in total, not counting leading and trailing zeros. */
      readonly totalDigits: number;
      /** True if a sign was written (+ or -). */
      readonly signed: boolean;
    }
  | { readonly ok: false; readonly problem: DecimalProblem };

/**
 * Read an XML Schema decimal: optional sign, digits, optional point and
 * digits. No exponent, no thousands separators, never a decimal comma.
 */
export function parseCamtDecimal(input: string): DecimalResult {
  const s = input.trim();
  if (s === '') return { ok: false, problem: 'empty' };
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(s);
  if (!m) {
    if (s.includes(',') && /^[+-]?[\d.,]+$/.test(s)) return { ok: false, problem: 'comma' };
    if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(s)) return { ok: false, problem: 'exponent' };
    return { ok: false, problem: 'not-a-number' };
  }
  const whole = (m[2] ?? '').replace(/^0+/, '');
  const fraction = (m[3] ?? m[4] ?? '').replace(/0+$/, '');
  const isZero = whole === '' && fraction === '';
  const negative = m[1] === '-' && !isZero;
  let units: bigint | null = null;
  if (fraction.length <= CAMT_AMOUNT_SCALE && whole.length <= 40) {
    units = BigInt(whole === '' ? '0' : whole) * SCALE_FACTOR + BigInt(fraction.padEnd(CAMT_AMOUNT_SCALE, '0'));
    if (negative) units = -units;
  }
  return {
    ok: true,
    units,
    negative,
    fractionDigits: fraction.length,
    totalDigits: whole.length + fraction.length,
    signed: m[1] !== '',
  };
}

/** Why a value is not a valid CAMT amount, or null if it is one. */
export type AmountProblem = DecimalProblem | 'negative' | 'too-many-decimals' | 'too-many-digits';

export type AmountResult = { readonly ok: true; readonly units: bigint } | { readonly ok: false; readonly problem: AmountProblem };

/** An amount as the schema defines it: decimal, not negative, at most 18 digits, at most 5 decimals. */
export function parseCamtAmount(input: string): AmountResult {
  const d = parseCamtDecimal(input);
  if (!d.ok) return d;
  if (d.negative) return { ok: false, problem: 'negative' };
  if (d.fractionDigits > CAMT_AMOUNT_SCALE || d.units === null) return { ok: false, problem: 'too-many-decimals' };
  if (d.totalDigits > CAMT_AMOUNT_MAX_TOTAL_DIGITS) return { ok: false, problem: 'too-many-digits' };
  return { ok: true, units: d.units };
}

/**
 * Units back to text: at least `minDecimals` decimals, more only when the
 * value needs them (never rounded). 123456000n -> "1234.56".
 */
export function formatCamtUnits(units: bigint, minDecimals = 2): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / SCALE_FACTOR;
  let fraction = (abs % SCALE_FACTOR).toString().padStart(CAMT_AMOUNT_SCALE, '0').replace(/0+$/, '');
  if (fraction.length < minDecimals) fraction = fraction.padEnd(minDecimals, '0');
  return `${negative ? '-' : ''}${whole.toString()}${fraction === '' ? '' : `.${fraction}`}`;
}

/** Same, with thousands separators, for messages: 123456000n -> "1,234.56". */
export function formatCamtUnitsGrouped(units: bigint, minDecimals = 2): string {
  const plain = formatCamtUnits(units, minDecimals);
  const negative = plain.startsWith('-');
  const [whole = '', fraction] = (negative ? plain.slice(1) : plain).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

/** Three capital letters, the pattern of the schema's currency code. */
export function isCamtCurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

/** XML Schema boolean: true, false, 1 or 0. Null for anything else. */
export function parseCamtBoolean(value: string): boolean | null {
  const v = value.trim();
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return null;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

const OFFSET = '(Z|[+-](?:(?:0\\d|1[0-3]):[0-5]\\d|14:00))?';
const DATE_RE = new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})${OFFSET}$`);
const DATE_TIME_RE = new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(\\.\\d+)?${OFFSET}$`);

function validYmd(y: string, mo: string, d: string): boolean {
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export interface CamtDate {
  /** The calendar date as written, YYYY-MM-DD. No time-zone conversion is applied. */
  readonly date: string;
  /** hh:mm:ss as written, or null for a plain date. */
  readonly time: string | null;
  /** "Z" or "+01:00" as written, or null. */
  readonly offset: string | null;
}

/** An ISO date (xs:date): YYYY-MM-DD with an optional offset. Null if it is not one or is not a real day. */
export function parseCamtDate(value: string): CamtDate | null {
  const m = DATE_RE.exec(value.trim());
  if (!m || !validYmd(m[1]!, m[2]!, m[3]!)) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, offset: m[4] ?? null };
}

/** An ISO date and time (xs:dateTime): YYYY-MM-DDThh:mm:ss[.fff][offset]. */
export function parseCamtDateTime(value: string): CamtDate | null {
  const m = DATE_TIME_RE.exec(value.trim());
  if (!m || !validYmd(m[1]!, m[2]!, m[3]!)) return null;
  const hh = Number(m[4]);
  const mi = Number(m[5]);
  const ss = Number(m[6]);
  const endOfDay = hh === 24 && mi === 0 && ss === 0 && (m[7] === undefined || /^\.0+$/.test(m[7]));
  if (!endOfDay && (hh > 23 || mi > 59 || ss > 59)) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}:${m[6]}`, offset: m[8] ?? null };
}

/** The date part of a date or date-time value for a table, or the trimmed raw text if it is neither. */
export function camtDatePart(value: string): string {
  const d = parseCamtDate(value) ?? parseCamtDateTime(value);
  return d ? d.date : value.trim();
}

/** The shape the schema requires of an IBAN: two letters, two digits, 1 to 30 letters or digits. */
export function isCamtIbanShape(value: string): boolean {
  return /^[A-Z]{2}[0-9]{2}[a-zA-Z0-9]{1,30}$/.test(value);
}

/** ISO 13616 check: move the first four characters to the end, letters become 10-35, remainder modulo 97 must be 1. */
export function isIbanChecksumValid(value: string): boolean {
  const iban = value.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{1,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const c = rearranged.charCodeAt(i);
    if (c >= 48 && c <= 57) remainder = (remainder * 10 + (c - 48)) % 97;
    else remainder = (remainder * 100 + (c - 55)) % 97;
  }
  return remainder === 1;
}

/** Hide all but the last four characters of an account identifier. */
export function maskCamtAccount(account: string): string {
  if (account.length <= 4) return '*'.repeat(account.length);
  return '*'.repeat(account.length - 4) + account.slice(-4);
}
