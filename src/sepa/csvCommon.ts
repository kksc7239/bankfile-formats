/**
 * Helpers shared by the CSV -> pain.001 and CSV -> pain.008 converters.
 * Framework-free; no DOM.
 */

import { daysInMonth, parseIsoDate, toIsoDate, type CalendarDate } from '../nacha/format.js';
import { SEPA_MAX_AMOUNT_CENTS } from './codes.js';
import { checkIban, firstNonSepaCharacter, isBicFormat, normaliseIban, nonSepaCharacters, sepaIdentifierProblems, toSepaText } from './format.js';
import { isSepaIbanCountry } from './codes.js';

export type SepaDecimalSeparator = '.' | ',';

export type EuroAmountResult = { readonly ok: true; readonly cents: number } | { readonly ok: false; readonly error: string };

/**
 * Exact euro amount parsing: text -> integer cents, with the decimal
 * separator stated by the user (European spreadsheets export "1.234,56",
 * others "1,234.56"). No floating point is used. Input that does not fit the
 * chosen separator is rejected with an explanation instead of guessed.
 */
export function parseEuroAmountToCents(input: string, decimalSeparator: SepaDecimalSeparator): EuroAmountResult {
  const fail = (error: string): EuroAmountResult => ({ ok: false, error });
  let s = input.trim();
  if (s === '') return fail('Amount is empty.');
  if (/^\(.*\)$/.test(s) || s.startsWith('-') || s.endsWith('-') || s.startsWith('−')) {
    return fail('Negative amounts are not allowed. Whether money is paid or collected is decided by the file type, not by a sign.');
  }
  if (s.startsWith('+')) return fail('Remove the plus sign from the amount.');
  s = s.replace(/^(EUR|€)\s*/i, '').replace(/\s*(EUR|€)$/i, '');
  if (s === '') return fail('Amount is empty.');
  if (/^\d+([.,]\d+)?[eE][+-]?\d+$/.test(s)) {
    return fail('Amount is in scientific notation (for example 1.2E+05). Format the spreadsheet column as Number with two decimals and export again.');
  }
  // Spaces (including no-break and thin spaces) and apostrophes are only ever grouping characters.
  s = s.replace(/[    ']/g, '');
  if (!/^[\d.,]+$/.test(s)) return fail(`"${input.trim()}" is not a number.`);

  const dec = decimalSeparator;
  const grp = dec === '.' ? ',' : '.';
  const decName = dec === '.' ? 'point' : 'comma';
  const parts = s.split(dec);
  if (parts.length > 2) return fail(`Amount has more than one decimal ${decName}. If "${dec}" is your thousands separator, change the decimal separator setting.`);
  let whole = parts[0] ?? '';
  const fraction = parts[1] ?? '';
  if (parts.length === 2 && fraction === '') return fail(`Amount ends with a decimal ${decName}.`);
  if (fraction.includes(grp)) return fail(`Amount has a "${grp}" after the decimal ${decName}. Check the decimal separator setting.`);
  if (fraction.length > 2) {
    return fail(
      fraction.length === 3 && !whole.includes(grp)
        ? `"${input.trim()}" has three digits after the "${dec}", so it looks like "${dec}" is used as a thousands separator here. Check the decimal separator setting, or write amounts with two decimals.`
        : 'Amount has more than two decimal places. Euro amounts are whole cents.',
    );
  }
  if (whole.includes(grp)) {
    const pattern = grp === ',' ? /^\d{1,3}(,\d{3})+$/ : /^\d{1,3}(\.\d{3})+$/;
    if (!pattern.test(whole)) {
      return fail(
        parts.length === 1 && new RegExp(`^\\d+\\${grp}\\d{1,2}$`).test(whole)
          ? `"${input.trim()}" looks like it uses "${grp}" as the decimal separator, but the setting says "${dec}". Change the decimal separator setting.`
          : `The "${grp}" characters in the amount are not valid thousands separators (expected groups of three digits).`,
      );
    }
    whole = whole.split(grp).join('');
  }
  if (whole === '') whole = '0';
  if (!/^\d+$/.test(whole)) return fail(`"${input.trim()}" is not a number.`);
  const trimmed = whole.replace(/^0+(?=\d)/, '');
  if (trimmed.length > 9) return fail('Amount exceeds 999,999,999.99, the largest amount one SEPA transaction can carry.');
  const cents = Number(trimmed) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents > SEPA_MAX_AMOUNT_CENTS) return fail('Amount exceeds 999,999,999.99, the largest amount one SEPA transaction can carry.');
  return { ok: true, cents };
}

/**
 * Guess the decimal separator of an amount column: a comma, if some value
 * ends in a comma followed by one or two digits and none ends in a point
 * followed by one or two digits; otherwise a point.
 */
export function detectDecimalSeparator(values: Iterable<string>): SepaDecimalSeparator {
  let comma = 0;
  let point = 0;
  for (const v of values) {
    const s = v.trim().replace(/\s*(EUR|€)$/i, '');
    if (/,\d{1,2}$/.test(s)) comma++;
    else if (/\.\d{1,2}$/.test(s)) point++;
  }
  return comma > 0 && point === 0 ? ',' : '.';
}

/** Accepts YYYY-MM-DD and DD.MM.YYYY. Returns an ISO date or null. */
export function parseCsvDate(value: string): string | null {
  const v = value.trim();
  const iso = parseIsoDate(v);
  if (iso) return toIsoDate(iso);
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);
  if (!m) return null;
  const date: CalendarDate = { year: Number(m[3]), month: Number(m[2]), day: Number(m[1]) };
  if (date.month < 1 || date.month > 12 || date.day < 1 || date.day > daysInMonth(date.year, date.month)) return null;
  return toIsoDate(date);
}

export function normaliseCsvHeader(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export interface SepaCsvIssueSink<Role extends string> {
  (column: Role | null, severity: 'error' | 'warning', value: string, message: string): void;
}

/**
 * Prepare free text (a name, remittance text) for the file. With
 * `transliterate`, characters outside the basic SEPA set are replaced and a
 * warning shows the result; without it they are kept and a warning says the
 * bank must support them.
 */
export function prepareSepaText<Role extends string>(raw: string, what: string, column: Role, transliterate: boolean, issue: SepaCsvIssueSink<Role>): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (firstNonSepaCharacter(collapsed) === null) return collapsed;
  if (transliterate) {
    const folded = toSepaText(collapsed);
    issue(
      column,
      'warning',
      raw,
      `${what} contains characters outside the basic SEPA character set and will be written as "${folded.text}".${folded.unmapped.length > 0 ? ` ${folded.unmapped.map((c) => `"${c}"`).join(' ')} had no equivalent and became a full stop.` : ''}`,
    );
    return folded.text;
  }
  // Control characters can never be written.
  const cleaned = collapsed.replace(/[\u0000-\u001F￾￿]/g, '');
  issue(column, 'warning', raw, `${what} contains ${nonSepaCharacters(cleaned, 5).map((c) => `"${c}"`).join(' ')}, outside the basic SEPA character set. It is kept as it is; your bank must support these characters, otherwise turn on "Replace special characters".`);
  return cleaned;
}

/** Prepare a reference or identifier. Returns null (after reporting an error) when it cannot be used. */
export function prepareSepaIdentifier<Role extends string>(raw: string, what: string, column: Role, transliterate: boolean, issue: SepaCsvIssueSink<Role>): string | null {
  let value = raw.replace(/\s+/g, ' ').trim();
  if (firstNonSepaCharacter(value) !== null) {
    if (!transliterate) {
      issue(column, 'error', raw, `${what} may contain only letters a-z and A-Z, digits, spaces and / - ? : ( ) . , ' +. Turn on "Replace special characters" or correct it.`);
      return null;
    }
    const folded = toSepaText(value).text;
    issue(column, 'warning', raw, `${what} contains characters that are not allowed in a reference and will be written as "${folded}".`);
    value = folded;
  }
  if ([...value].length > 35) {
    issue(column, 'error', raw, `${what} is ${[...value].length} characters long; the maximum is 35. It is not shortened automatically because it is used to match the payment.`);
    return null;
  }
  if (sepaIdentifierProblems(value).some((p) => p !== 'characters')) {
    issue(column, 'error', raw, `${what} must not start or end with "/" or contain "//".`);
    return null;
  }
  return value;
}

/** Normalise and check an IBAN cell. Returns "" after reporting an error. */
export function prepareIban<Role extends string>(raw: string, what: string, column: Role, issue: SepaCsvIssueSink<Role>): string {
  if (raw.trim() === '') {
    issue(column, 'error', raw, `${what} is missing.`);
    return '';
  }
  if (/^\d+([.,]\d+)?[eE]\+?\d+$/.test(raw.trim())) {
    issue(column, 'error', raw, `${what} is in scientific notation, so digits have been lost. Format the spreadsheet column as Text and export again.`);
    return '';
  }
  const iban = normaliseIban(raw);
  const check = checkIban(iban);
  if (check.problem === 'format') {
    issue(column, 'error', raw, `${what} is not an IBAN: it must start with a two-letter country code and two check digits, followed by letters and digits only.`);
    return '';
  }
  if (check.problem === 'length') {
    issue(column, 'error', raw, `${what} has ${iban.length} characters; an IBAN of country ${check.country} has ${check.expectedLength}. A character is missing or extra.`);
    return '';
  }
  if (check.problem === 'checksum') {
    issue(column, 'error', raw, `${what} has check digits that do not match, so it contains a typing error.`);
    return '';
  }
  if (check.problem === 'unknown-country') {
    issue(column, 'error', raw, `${what} starts with "${check.country}", which is not an IBAN country code.`);
    return '';
  }
  if (!isSepaIbanCountry(check.country)) issue(column, 'warning', raw, `${what} belongs to country ${check.country}, which is not in the EPC list of SEPA countries. A SEPA payment may not reach this account.`);
  return iban;
}

/** Normalise and check an optional BIC cell. Returns "" when empty or (after an error) unusable. */
export function prepareBic<Role extends string>(raw: string, what: string, column: Role, strict2009: boolean, issue: SepaCsvIssueSink<Role>): string {
  const bic = raw.replace(/\s+/g, '').toUpperCase();
  if (bic === '') return '';
  if (!isBicFormat(bic) || (strict2009 && !/^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/.test(bic))) {
    issue(column, 'error', raw, `${what} is not a BIC: 8 or 11 letters and digits, with the country code in positions 5 and 6. Leave the cell empty if you do not have it.`);
    return '';
  }
  return bic;
}

export interface SepaNow {
  readonly date: CalendarDate;
  /** Local time as hh:mm:ss. Defaults to 00:00:00. */
  readonly time?: string;
}

export function sepaCreationDateTime(now: SepaNow): string {
  const time = now.time !== undefined && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(now.time) ? now.time : '00:00:00';
  return `${toIsoDate(now.date)}T${time}`;
}

/** A message id built from the date and time, e.g. "MSG-20300114-093000". Unique only if no two files are made in the same second. */
export function sepaAutoMessageId(now: SepaNow): string {
  return `MSG-${sepaCreationDateTime(now).replace(/[-:]/g, '').replace('T', '-')}`;
}
