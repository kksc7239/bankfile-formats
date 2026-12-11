/**
 * Flatten a parsed MT940 / MT942 file into one row per :61: statement line,
 * for display and CSV export.
 */

import { toIsoDate } from '../nacha/format.js';
import { maskAccountNumber } from '../nacha/table.js';
import { neutraliseFormula, quoteCell } from '../csv/csv.js';
import { describeMt940TypeCode } from './codes.js';
import type { Mt940MessageType } from './fields.js';
import type { Mt940InfoLayout, Mt940InfoPart, ParsedMt940File } from './types.js';

export interface Mt940Row {
  /** Line number of the :61: in the file. */
  readonly line: number;
  /** 0-based index of the message the row belongs to. */
  readonly statementIndex: number;
  readonly messageType: Mt940MessageType;
  readonly account: string;
  readonly statementNumber: string;
  readonly sequenceNumber: string;
  /** Currency of the message's balances (or MT942 totals); "" if not known. */
  readonly currency: string;
  /** ISO date, or the raw digits if they are not a valid date. */
  readonly valueDate: string;
  /** ISO date with an inferred year; "" when the file has no entry date. */
  readonly entryDate: string;
  /** True whenever entryDate is set: the file carries month and day only. */
  readonly entryDateYearInferred: boolean;
  /** C, D, RC or RD as written; "" if unreadable. */
  readonly mark: string;
  /** Effect on the balance. RC is a debit, RD is a credit. */
  readonly direction: 'credit' | 'debit' | '';
  readonly reversal: boolean;
  readonly fundsCode: string;
  /** Plain decimal with a point, unsigned; "" if unreadable. */
  readonly amount: string;
  /** Plain decimal, negative when the entry reduces the balance; "" if unreadable. */
  readonly signedAmount: string;
  readonly typeCode: string;
  /** A short hint for well-known codes; "" otherwise. */
  readonly typeCodeMeaning: string;
  readonly customerReference: string;
  readonly bankReference: string;
  readonly supplementaryDetails: string;
  readonly supplementaryParts: readonly Mt940InfoPart[];
  /** The :86: text exactly as in the file, lines separated by "\n". "" when there is none. */
  readonly information: string;
  /** "" when there is no :86:. */
  readonly informationLayout: Mt940InfoLayout | '';
  /** Labelled parts of a structured :86:. Empty for free text. */
  readonly parts: readonly Mt940InfoPart[];
  /** The :61: and its :86: as they stand in the file, for showing next to the row. */
  readonly raw: string;
}

export function mt940ToRows(parsed: ParsedMt940File): Mt940Row[] {
  const rows: Mt940Row[] = [];
  for (const s of parsed.statements) {
    const currency =
      [s.opening?.currency, s.closing?.currency, s.debitTotal?.currency, s.creditTotal?.currency, s.floorLimits[0]?.currency].find(
        (c) => c !== undefined && /^[A-Z]{3}$/.test(c),
      ) ?? '';
    for (const e of s.entries) {
      const info = e.information;
      const rawLines = [`:61:${e.field.value}`];
      if (info) for (const f of info.fields) rawLines.push(`:86:${f.value}`);
      rows.push({
        line: e.line,
        statementIndex: s.index,
        messageType: s.messageType,
        account: s.account,
        statementNumber: s.statementNumber,
        sequenceNumber: s.sequenceNumber,
        currency,
        valueDate: e.valueDate ? toIsoDate(e.valueDate) : e.valueDateRaw,
        entryDate: e.entryDate ? toIsoDate(e.entryDate) : '',
        entryDateYearInferred: e.entryDate !== null,
        mark: e.mark,
        direction: e.direction,
        reversal: e.reversal,
        fundsCode: e.fundsCode,
        amount: e.amount ?? '',
        signedAmount: e.signedAmount ?? '',
        typeCode: e.typeCode,
        typeCodeMeaning: describeMt940TypeCode(e.typeCode),
        customerReference: e.customerReference.trim(),
        bankReference: e.bankReference.trim(),
        supplementaryDetails: e.supplementaryDetails,
        supplementaryParts: e.supplementaryParts,
        information: info?.raw ?? '',
        informationLayout: info?.layout ?? '',
        parts: info?.parts ?? [],
        raw: rawLines.join('\n'),
      });
    }
  }
  return rows;
}

export const MT940_CSV_COLUMNS = [
  'Account',
  'Statement Number',
  'Value Date',
  'Entry Date (year inferred)',
  'Credit/Debit',
  'Reversal',
  'Amount',
  'Signed Amount',
  'Currency',
  'Type Code',
  'Customer Reference',
  'Bank Reference',
  'Supplementary Details',
  'Information (:86:)',
  'Information Layout',
  'Booking Text',
  'Remittance Information',
  'End-to-End Reference',
  'Mandate Reference',
  'Creditor Identifier',
  'Counterparty Name',
  'Counterparty Account',
  'Counterparty Bank',
  'Other Information Parts',
  'Line',
] as const;

/** Indexes of the columns that hold plain numbers (a leading minus there is a sign, not a formula). */
export const MT940_CSV_NUMERIC_COLUMNS: readonly number[] = [
  MT940_CSV_COLUMNS.indexOf('Amount'),
  MT940_CSV_COLUMNS.indexOf('Signed Amount'),
  MT940_CSV_COLUMNS.indexOf('Line'),
];

export interface Mt940CsvCellOptions {
  /** Show only the last four characters of account numbers. */
  readonly maskAccounts: boolean;
  /**
   * What to put between the lines of :86: and of the supplementary details:
   * "\n" keeps the file's line breaks (default), " " puts everything on one
   * line with spaces, "" joins the lines directly.
   */
  readonly lineJoin?: '\n' | ' ' | '';
  /** Decimal separator of the amount columns. Default ".". */
  readonly decimalSeparator?: '.' | ',';
}

const mask = (account: string): string => maskAccountNumber(account).replace(/•/g, '*');

/** IBAN-shaped runs: two letters, two digits, then 11 to 30 letters or digits. */
const IBAN_LIKE = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g;

/**
 * Mask IBAN-shaped strings inside free text. Best effort only: an account
 * number that is not shaped like an IBAN, or one that the bank wrapped across
 * two lines, is not recognised.
 */
export function maskIbansInText(text: string): string {
  return text.replace(IBAN_LIKE, (m) => mask(m));
}

const part = (parts: readonly Mt940InfoPart[], ...keys: string[]): string => {
  for (const key of keys) {
    const found = parts.find((p) => p.key === key);
    if (found) return found.value;
  }
  return '';
};

/** Keys that have their own CSV column, per layout. Everything else goes to "Other Information Parts". */
const GERMAN_COLUMN_KEYS = ['bookingText', 'remittance', 'SVWZ', 'EREF', 'MREF', 'CRED', 'name', 'account', 'bankCode'];
const CODE_WORD_COLUMN_KEYS = ['REMI', 'EREF', 'MARF', 'CSID'];

/**
 * Cells for one CSV row, in MT940_CSV_COLUMNS order. Values are not yet
 * escaped. The counterparty name, account and bank columns are filled only
 * from the German structured layout, where those sub-fields are defined;
 * they are never guessed from free text or from bank-specific code words.
 */
export function mt940RowToCsvCells(row: Mt940Row, options: Mt940CsvCellOptions | boolean): string[] {
  const opts: Mt940CsvCellOptions = typeof options === 'boolean' ? { maskAccounts: options } : options;
  const join = opts.lineJoin ?? '\n';
  const decimal = opts.decimalSeparator ?? '.';
  const german = row.informationLayout === 'german';
  const codewords = row.informationLayout === 'codewords';
  const counterpartyAccount = german ? part(row.parts, 'account') : '';
  // In the German layout the counterparty account is known exactly, so it is
  // masked in the raw text too, even where the bank wrapped it across lines.
  const knownAccount =
    opts.maskAccounts && counterpartyAccount.length > 4
      ? new RegExp([...counterpartyAccount].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\n?'), 'g')
      : null;
  const text = (value: string): string => {
    let v = value;
    if (opts.maskAccounts) {
      if (knownAccount) v = v.replace(knownAccount, () => mask(counterpartyAccount));
      v = maskIbansInText(v);
    }
    return join === '\n' ? v : v.split('\n').join(join);
  };
  const number = (value: string): string => (decimal === ',' ? value.replace('.', ',') : value);
  const own = german ? GERMAN_COLUMN_KEYS : codewords ? CODE_WORD_COLUMN_KEYS : [];
  const other = row.parts
    .filter((p) => !own.includes(p.key))
    .map((p) => `${p.key}=${p.value}`)
    .join('; ');
  return [
    opts.maskAccounts ? mask(row.account) : row.account,
    row.sequenceNumber === '' ? row.statementNumber : `${row.statementNumber}/${row.sequenceNumber}`,
    row.valueDate,
    row.entryDate,
    row.direction,
    row.reversal ? 'yes' : '',
    number(row.amount),
    number(row.signedAmount),
    row.currency,
    row.typeCode,
    text(row.customerReference),
    text(row.bankReference),
    text(row.supplementaryDetails),
    text(row.information),
    row.informationLayout === 'german'
      ? 'German structured (?NN)'
      : row.informationLayout === 'codewords'
        ? 'Code words (/CODE/)'
        : row.informationLayout === 'free'
          ? 'Free text'
          : '',
    german ? part(row.parts, 'bookingText') : '',
    text(german ? part(row.parts, 'SVWZ', 'remittance') : codewords ? part(row.parts, 'REMI') : ''),
    text(part(row.parts, 'EREF')),
    text(german ? part(row.parts, 'MREF') : codewords ? part(row.parts, 'MARF') : ''),
    text(german ? part(row.parts, 'CRED') : codewords ? part(row.parts, 'CSID') : ''),
    german ? part(row.parts, 'name') : '',
    opts.maskAccounts ? mask(counterpartyAccount) : counterpartyAccount,
    german ? part(row.parts, 'bankCode') : '',
    text(other),
    String(row.line),
  ];
}

export interface Mt940CsvOptions extends Partial<Mt940CsvCellOptions> {
  readonly delimiter?: ',' | ';' | '\t';
  /** Line ending between rows. Default CRLF. */
  readonly eol?: '\r\n' | '\n';
  /** Include the header row. Default true. */
  readonly header?: boolean;
  /** Prefix text cells that a spreadsheet would read as a formula. Default true. */
  readonly neutraliseFormulas?: boolean;
}

/**
 * The whole transactions table as CSV text. Text cells that a spreadsheet
 * would run as a formula (starting with = + - @) are prefixed with an
 * apostrophe; the numeric columns are exempt, so a negative signed amount
 * stays a number.
 */
export function mt940ToCsv(input: ParsedMt940File | readonly Mt940Row[], options: Mt940CsvOptions = {}): string {
  const rows: readonly Mt940Row[] = Array.isArray(input) ? (input as readonly Mt940Row[]) : mt940ToRows(input as ParsedMt940File);
  const delimiter = options.delimiter ?? ',';
  const eol = options.eol ?? '\r\n';
  const neutralise = options.neutraliseFormulas ?? true;
  const cellOptions: Mt940CsvCellOptions = {
    maskAccounts: options.maskAccounts ?? false,
    lineJoin: options.lineJoin ?? '\n',
    // A decimal comma inside a comma-separated file is quoted by quoteCell.
    decimalSeparator: options.decimalSeparator ?? '.',
  };
  const numeric = /^-?\d+([.,]\d+)?$/;
  const encode = (cells: readonly string[], isHeader: boolean): string =>
    cells
      .map((cell, i) => {
        const isNumber = !isHeader && MT940_CSV_NUMERIC_COLUMNS.includes(i) && numeric.test(cell);
        const safe = neutralise && !isNumber ? neutraliseFormula(cell) : cell;
        return delimiter === '\t' ? safe.replace(/[\t\r\n]+/g, ' ') : quoteCell(safe, delimiter);
      })
      .join(delimiter);
  const out: string[] = [];
  if (options.header ?? true) out.push(encode(MT940_CSV_COLUMNS, true));
  for (const row of rows) out.push(encode(mt940RowToCsvCells(row, cellOptions), false));
  return out.join(eol) + eol;
}
