/**
 * Value formats used in SEPA payment initiation files: the basic Latin
 * character set, IBAN, BIC, creditor identifier, RF creditor reference,
 * decimal amounts and ISO dates. Pure functions; no DOM, no Node APIs.
 */

import { parseIsoDate, type CalendarDate } from '../nacha/format.js';
import { IBAN_LENGTHS } from './codes.js';

/* ------------------------------ Character set ------------------------------ */

/**
 * The Latin character set every SEPA participant must support:
 * a-z A-Z 0-9 / - ? : ( ) . , ' + and space.
 */
const SEPA_BASIC = /^[A-Za-z0-9/\-?:().,'+ ]*$/;
const NOT_SEPA_BASIC = /[^A-Za-z0-9/\-?:().,'+ ]/u;

export function isSepaBasicText(value: string): boolean {
  return SEPA_BASIC.test(value);
}

/** The first character outside the basic set, or null. */
export function firstNonSepaCharacter(value: string): string | null {
  const m = NOT_SEPA_BASIC.exec(value);
  return m ? m[0] : null;
}

/** Distinct characters outside the basic set, in order of first appearance (at most `limit`). */
export function nonSepaCharacters(value: string, limit = 10): string[] {
  const out: string[] = [];
  for (const ch of value) {
    if (!SEPA_BASIC.test(ch) && !out.includes(ch)) {
      out.push(ch);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export type SepaIdentifierProblem = 'characters' | 'leading-slash' | 'trailing-slash' | 'double-slash';

/** Rules for references and identifiers: basic set only, no leading or trailing "/", no "//". */
export function sepaIdentifierProblems(value: string): SepaIdentifierProblem[] {
  const out: SepaIdentifierProblem[] = [];
  if (!isSepaBasicText(value)) out.push('characters');
  if (value.startsWith('/')) out.push('leading-slash');
  if (value.endsWith('/') && value.length > 0) out.push('trailing-slash');
  if (value.includes('//')) out.push('double-slash');
  return out;
}

/**
 * Replacements for characters that senders often need and that are not in the
 * basic set. The first four are the sender-side best practice of EPC217-08
 * section 6.2. The rest are this tool's own choices (the per-character EPC
 * conversion spreadsheet was not available): letters that Unicode
 * decomposition cannot reduce to a base letter.
 */
const DIRECT_REPLACEMENTS: Readonly<Record<string, string>> = {
  '€': 'E',
  '@': '(at)',
  '&': '+',
  _: '-',
  ß: 'ss',
  ẞ: 'SS',
  Æ: 'AE',
  æ: 'ae',
  Œ: 'OE',
  œ: 'oe',
  Ø: 'O',
  ø: 'o',
  Đ: 'D',
  đ: 'd',
  Ð: 'D',
  ð: 'd',
  Þ: 'TH',
  þ: 'th',
  Ł: 'L',
  ł: 'l',
  Ħ: 'H',
  ħ: 'h',
  ı: 'i',
  '’': "'",
  '‘': "'",
  '`': "'",
  '´': "'",
  '“': "'",
  '”': "'",
  '"': "'",
  '–': '-',
  '—': '-',
  '‐': '-',
  '‑': '-',
  '[': '(',
  ']': ')',
  '{': '(',
  '}': ')',
  '\\': '/',
  ';': ',',
  '!': '.',
  ' ': ' ',
  '\t': ' ',
  '\n': ' ',
  '\r': ' ',
};

export interface SepaTextResult {
  /** The value using only the basic character set. */
  readonly text: string;
  /** True when anything was changed. */
  readonly changed: boolean;
  /** Characters that had no sensible equivalent and became a full stop. */
  readonly unmapped: readonly string[];
}

/**
 * Fold text into the basic SEPA character set.
 *
 * Accented Latin letters lose their accent (é -> e, ü -> u, ñ -> n). A
 * character with no equivalent becomes a full stop, which is what EPC217-08
 * section 6.1 describes for characters without a counterpart. Runs of spaces
 * are collapsed and the result is trimmed.
 */
export function toSepaText(value: string): SepaTextResult {
  let out = '';
  const unmapped: string[] = [];
  for (const ch of value) {
    if (SEPA_BASIC.test(ch)) {
      out += ch;
      continue;
    }
    const direct = Object.prototype.hasOwnProperty.call(DIRECT_REPLACEMENTS, ch) ? DIRECT_REPLACEMENTS[ch] : undefined;
    if (direct !== undefined) {
      out += direct;
      continue;
    }
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base !== '' && base !== ch && SEPA_BASIC.test(base)) {
      out += base;
      continue;
    }
    if (/\s/u.test(ch)) {
      out += ' ';
      continue;
    }
    if (!unmapped.includes(ch)) unmapped.push(ch);
    out += '.';
  }
  const text = out.replace(/ {2,}/g, ' ').trim();
  return { text, changed: text !== value, unmapped };
}

/* ----------------------------------- IBAN ---------------------------------- */

/** Remainder modulo 97 of a string of letters and digits, with A=10 ... Z=35 (ISO 7064 MOD 97-10). */
export function mod97(alnum: string): number {
  let rem = 0;
  for (let i = 0; i < alnum.length; i++) {
    const c = alnum.charCodeAt(i);
    if (c >= 48 && c <= 57) rem = (rem * 10 + (c - 48)) % 97;
    else if (c >= 65 && c <= 90) rem = (rem * 100 + (c - 55)) % 97;
    else if (c >= 97 && c <= 122) rem = (rem * 100 + (c - 87)) % 97;
    else return -1;
  }
  return rem;
}

/** Remove spaces and upper-case, as people write IBANs in groups of four. */
export function normaliseIban(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** Print format: groups of four. */
export function formatIbanGroups(iban: string): string {
  return normaliseIban(iban).replace(/(.{4})(?=.)/g, '$1 ');
}

export type IbanProblem = 'format' | 'unknown-country' | 'length' | 'checksum';

export interface IbanCheck {
  readonly ok: boolean;
  readonly problem: IbanProblem | null;
  readonly country: string;
  /** Expected total length for the country, or null if the country is not in the table. */
  readonly expectedLength: number | null;
}

/**
 * Check an IBAN exactly as written (no spaces or lower-case letters are
 * tolerated here; use normaliseIban first for user input).
 */
export function checkIban(iban: string): IbanCheck {
  const country = iban.slice(0, 2);
  const expectedLength = Object.prototype.hasOwnProperty.call(IBAN_LENGTHS, country) ? IBAN_LENGTHS[country]! : null;
  if (!/^[A-Z]{2}[0-9]{2}[A-Za-z0-9]{1,30}$/.test(iban)) return { ok: false, problem: 'format', country, expectedLength };
  if (expectedLength !== null && iban.length !== expectedLength) return { ok: false, problem: 'length', country, expectedLength };
  if (mod97(iban.slice(4) + iban.slice(0, 4)) !== 1) return { ok: false, problem: 'checksum', country, expectedLength };
  if (expectedLength === null) return { ok: false, problem: 'unknown-country', country, expectedLength };
  return { ok: true, problem: null, country, expectedLength };
}

export function isValidIban(iban: string): boolean {
  return checkIban(iban).ok;
}

/** The two check digits for a country code and BBAN. */
export function computeIbanCheckDigits(country: string, bban: string): string {
  const rem = mod97(`${bban}${country}00`);
  return String(98 - rem).padStart(2, '0');
}

/** Show the country, check digits and last four characters only. */
export function maskIban(iban: string): string {
  const s = iban.trim();
  if (s.length <= 8) return '*'.repeat(s.length);
  return s.slice(0, 4) + '*'.repeat(s.length - 8) + s.slice(-4);
}

/* ----------------------------------- BIC ----------------------------------- */

/** BIC of 8 or 11 characters (the pattern of the 2019 ISO schemas). */
export function isBicFormat(bic: string): boolean {
  return /^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic);
}

/* --------------------------- Creditor identifier --------------------------- */

export type CreditorIdProblem = 'format' | 'checksum';

export interface CreditorIdCheck {
  readonly ok: boolean;
  readonly problem: CreditorIdProblem | null;
  /** The identifier with spaces removed and in upper case. */
  readonly normalised: string;
  /** The check digits the EPC method gives for this identifier, when they can be computed. */
  readonly expectedCheckDigits: string | null;
}

function creditorIdNumber(country: string, national: string, checkDigits: string): string {
  return `${national.replace(/[^A-Za-z0-9]/g, '')}${country}${checkDigits}`;
}

/** Check digits of a SEPA creditor identifier. The business code (positions 5 to 7) is not part of the calculation. */
export function computeCreditorIdCheckDigits(country: string, nationalIdentifier: string): string {
  const rem = mod97(creditorIdNumber(country.toUpperCase(), nationalIdentifier.toUpperCase(), '00'));
  return String(98 - rem).padStart(2, '0');
}

/** Build a creditor identifier with correct check digits. */
export function buildCreditorId(country: string, nationalIdentifier: string, businessCode = 'ZZZ'): string {
  return `${country.toUpperCase()}${computeCreditorIdCheckDigits(country, nationalIdentifier)}${businessCode}${nationalIdentifier}`;
}

/**
 * SEPA creditor identifier: country code, two check digits, three-character
 * business code, then a national identifier (up to 35 characters in total).
 * The value is case and space insensitive.
 */
export function checkCreditorId(raw: string): CreditorIdCheck {
  const normalised = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{3}.{1,28}$/.test(normalised) || !/[A-Z0-9]/.test(normalised.slice(7))) {
    return { ok: false, problem: 'format', normalised, expectedCheckDigits: null };
  }
  const country = normalised.slice(0, 2);
  const national = normalised.slice(7);
  const expected = computeCreditorIdCheckDigits(country, national);
  if (mod97(creditorIdNumber(country, national, normalised.slice(2, 4))) !== 1) {
    return { ok: false, problem: 'checksum', normalised, expectedCheckDigits: expected };
  }
  return { ok: true, problem: null, normalised, expectedCheckDigits: expected };
}

/* -------------------------- RF creditor reference -------------------------- */

/** True if the value looks like an ISO 11649 reference (starts with RF and two digits). */
export function looksLikeRfReference(value: string): boolean {
  return /^RF[0-9]{2}/i.test(value.replace(/\s+/g, ''));
}

/** RF + 2 check digits + up to 21 letters or digits; checked like an IBAN. */
export function isValidRfReference(value: string): boolean {
  const v = value.replace(/\s+/g, '').toUpperCase();
  if (!/^RF[0-9]{2}[A-Z0-9]{1,21}$/.test(v)) return false;
  return mod97(v.slice(4) + v.slice(0, 4)) === 1;
}

export function buildRfReference(reference: string): string {
  const body = reference.replace(/\s+/g, '').toUpperCase();
  const rem = mod97(`${body}RF00`);
  return `RF${String(98 - rem).padStart(2, '0')}${body}`;
}

/* --------------------------------- Amounts --------------------------------- */

/** Amounts are held as integers scaled by 10^5, the most fraction digits the ISO schema allows. */
export const AMOUNT_SCALE_DIGITS = 5;
const SCALE = 100_000n;

export interface DecimalValue {
  /** value x 100000 as an exact integer. */
  readonly scaled: bigint;
  readonly fractionDigits: number;
  /** Digits excluding leading zeros of the integer part. */
  readonly totalDigits: number;
  /** False when the value has more than five significant decimals, so `scaled` is cut off. */
  readonly exact: boolean;
}

/** Parse an XSD decimal ("123", "123.45", "+1.5", "-0.10"). No exponent, no grouping. Null if not a decimal. */
export function parseDecimal(text: string): DecimalValue | null {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!m) return null;
  const whole = m[2] ?? '';
  const frac = m[3] ?? '';
  if (whole === '' && frac === '') return null;
  if (frac.length > 30 || whole.length > 30) return null;
  const fracTrimmed = frac.replace(/0+$/, '');
  if (fracTrimmed.length > AMOUNT_SCALE_DIGITS) {
    // More precision than can be held exactly: keep the count so the caller can report it.
    const scaledTrunc = BigInt(`${whole === '' ? '0' : whole}${fracTrimmed.slice(0, AMOUNT_SCALE_DIGITS)}`);
    return { scaled: m[1] === '-' ? -scaledTrunc : scaledTrunc, fractionDigits: frac.length, totalDigits: whole.replace(/^0+/, '').length + frac.length, exact: false };
  }
  const scaled = BigInt(`${whole === '' ? '0' : whole}${fracTrimmed.padEnd(AMOUNT_SCALE_DIGITS, '0')}`);
  return { scaled: m[1] === '-' ? -scaled : scaled, fractionDigits: frac.length, totalDigits: whole.replace(/^0+/, '').length + frac.length, exact: true };
}

/** Whole cents of a scaled value, or null if it has more than two decimals or is not a safe number. */
export function scaledToCents(scaled: bigint): number | null {
  if (scaled % 1000n !== 0n) return null;
  const cents = scaled / 1000n;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < -BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(cents);
}

export function centsToScaled(cents: number): bigint {
  return BigInt(cents) * 1000n;
}

/** Format a scaled value as a decimal with at least two fraction digits: 150000000n -> "1500.00". */
export function formatScaled(scaled: bigint): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const whole = abs / SCALE;
  let frac = (abs % SCALE).toString().padStart(AMOUNT_SCALE_DIGITS, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

/** Format integer cents as "1234.56". Works for totals beyond Number.MAX_SAFE_INTEGER when given a bigint. */
export function formatSepaAmount(cents: number | bigint): string {
  const v = typeof cents === 'bigint' ? cents : BigInt(Math.trunc(cents));
  const neg = v < 0n;
  const abs = neg ? -v : v;
  return `${neg ? '-' : ''}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/* ---------------------------------- Dates ---------------------------------- */

const TZ = '(Z|[+-](?:0\\d|1[0-4]):[0-5]\\d)?';
const DATE_RE = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})${TZ}$`);
const DATETIME_RE = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(\\.\\d+)?${TZ}$`);

/** Parse an XSD date: YYYY-MM-DD with an optional time zone. Null if it is not a real calendar date. */
export function parseXsdDate(text: string): CalendarDate | null {
  const m = DATE_RE.exec(text);
  return m ? parseIsoDate(m[1]!) : null;
}

/** Parse the date part of an XSD dateTime: YYYY-MM-DDThh:mm:ss, optional fraction and time zone. */
export function parseXsdDateTime(text: string): CalendarDate | null {
  const m = DATETIME_RE.exec(text);
  if (!m) return null;
  const date = parseIsoDate(m[1]!);
  if (!date) return null;
  const h = Number(m[2]);
  const min = Number(m[3]);
  const s = Number(m[4]);
  if (h === 24) return min === 0 && s === 0 && !m[5]?.replace(/[.0]/g, '') ? date : null;
  if (h > 23 || min > 59 || s > 59) return null;
  return date;
}
