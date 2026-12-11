/**
 * Flatten a parsed BAI2 file into rows for display and CSV export:
 * one row per status or summary amount (the account summary), and one row per
 * 16 record (the transactions table).
 */

import { neutraliseFormula, quoteCell } from '../csv/csv.js';
import { maskAccountNumber } from '../nacha/table.js';
import { describeBai2TypeCode, getBai2FundsType } from './codes.js';
import {
  BAI2_DEFAULT_CURRENCY,
  bai2DateToIso,
  bai2ImpliedDecimals,
  formatBai2Minor,
  formatBai2Time,
  parseBai2Amount,
  type Bai2Decimals,
  type Bai2DecimalOverrides,
} from './format.js';
import { bai2Value } from './parse.js';
import type {
  Bai2Account,
  Bai2FundsType,
  Bai2Group,
  Bai2SummaryRow,
  Bai2TransactionRow,
  ParsedBai2File,
} from './types.js';

export interface Bai2TableOptions {
  /** Implied decimals per currency code, overriding the default of two. */
  readonly decimalOverrides?: Bai2DecimalOverrides;
}

export interface Bai2AccountContext {
  readonly accountNumber: string;
  readonly currency: string;
  readonly currencySource: 'account' | 'group' | 'default';
  readonly decimals: Bai2Decimals;
  /** ISO as-of date of the group, or the raw field. */
  readonly asOfDate: string;
}

/** Currency resolution order: the 03 record, else the 02 record, else USD. */
export function bai2AccountContext(group: Bai2Group, account: Bai2Account, options: Bai2TableOptions = {}): Bai2AccountContext {
  const own = bai2Value(account.header, 'currencyCode').trim().toUpperCase();
  const inherited = bai2Value(group.header, 'currencyCode').trim().toUpperCase();
  const currency = own !== '' ? own : inherited !== '' ? inherited : BAI2_DEFAULT_CURRENCY;
  return {
    accountNumber: bai2Value(account.header, 'accountNumber'),
    currency,
    currencySource: own !== '' ? 'account' : inherited !== '' ? 'group' : 'default',
    decimals: bai2ImpliedDecimals(currency, options.decimalOverrides),
    asOfDate: bai2DateToIso(bai2Value(group.header, 'asOfDate')),
  };
}

/** A funds type in words, with its date or amounts. "" when there is none. */
export function describeBai2Funds(funds: Bai2FundsType | null, decimals: number): string {
  if (!funds || funds.code.value === '') return '';
  const def = getBai2FundsType(funds.code.value);
  if (!def) return `Funds type ${funds.code.value} (not a BAI2 funds type)`;
  const money = (raw: string | undefined): string => {
    const formatted = formatBai2Minor(raw ?? '', decimals);
    return formatted === '' ? (raw ?? '') || '?' : formatted;
  };
  switch (def.code) {
    case 'V': {
      const date = funds.valueDate ? bai2DateToIso(funds.valueDate.value) : '';
      const time = funds.valueTime && funds.valueTime.value !== '' ? ` ${formatBai2Time(funds.valueTime.value)}` : '';
      return `Value dated${date !== '' ? ` ${date}` : ''}${time}`;
    }
    case 'S': {
      const [a, b, c] = funds.amounts;
      return `Distributed availability: immediate ${money(a?.value)}, one-day ${money(b?.value)}, two-or-more-day ${money(c?.value)}`;
    }
    case 'D': {
      const parts = funds.distributions.map((d) => `${d.days.value || '?'} day${d.days.value === '1' ? '' : 's'} ${money(d.amount?.value)}`);
      return `Distributed availability${parts.length > 0 ? `: ${parts.join(', ')}` : ''}`;
    }
    default:
      return def.name;
  }
}

function forEachAccount(
  parsed: ParsedBai2File,
  options: Bai2TableOptions,
  visit: (account: Bai2Account, context: Bai2AccountContext, groupIndex: number, accountIndex: number) => void,
): void {
  parsed.groups.forEach((group, groupIndex) => {
    group.accounts.forEach((account, accountIndex) => {
      visit(account, bai2AccountContext(group, account, options), groupIndex, accountIndex);
    });
  });
}

/** One row per status or summary amount of every account. */
export function bai2ToSummaryRows(parsed: ParsedBai2File, options: Bai2TableOptions = {}): Bai2SummaryRow[] {
  const rows: Bai2SummaryRow[] = [];
  forEachAccount(parsed, options, (account, ctx, groupIndex, accountIndex) => {
    const decimals = ctx.decimals.decimals;
    for (const item of account.items) {
      const info = describeBai2TypeCode(item.typeCode.value);
      const raw = item.amount?.value ?? '';
      const minor = parseBai2Amount(raw);
      rows.push({
        line: item.typeCode.line,
        groupIndex,
        accountIndex,
        accountNumber: ctx.accountNumber,
        currency: ctx.currency,
        asOfDate: ctx.asOfDate,
        typeCode: item.typeCode.value,
        typeDescription: info.description,
        typeLabel: info.label,
        category: info.category,
        kind: info.category === 'unknown' ? '' : info.isStatus ? 'status' : 'summary',
        direction: info.direction,
        amountMinor: minor === null ? null : minor.toString(),
        amount: minor === null ? '' : formatBai2Minor(minor, decimals),
        amountRaw: raw,
        decimals,
        itemCount: item.itemCount?.value ?? '',
        fundsType: item.funds?.code.value ?? '',
        fundsDetail: describeBai2Funds(item.funds, decimals),
      });
    }
  });
  return rows;
}

/** One row per transaction (16 record). */
export function bai2ToRows(parsed: ParsedBai2File, options: Bai2TableOptions = {}): Bai2TransactionRow[] {
  const rows: Bai2TransactionRow[] = [];
  forEachAccount(parsed, options, (account, ctx, groupIndex, accountIndex) => {
    const decimals = ctx.decimals.decimals;
    for (const t of account.transactions) {
      const code = t.typeCode?.value ?? '';
      const info = describeBai2TypeCode(code);
      const raw = t.amount?.value ?? '';
      const minor = parseBai2Amount(raw);
      const textLines = t.textLines.map((l) => l.trim());
      rows.push({
        line: t.record.line,
        groupIndex,
        accountIndex,
        accountNumber: ctx.accountNumber,
        currency: ctx.currency,
        date: ctx.asOfDate,
        typeCode: code,
        typeDescription: info.description,
        typeLabel: info.label,
        category: info.category,
        direction: info.direction,
        amountMinor: minor === null ? null : minor.toString(),
        amount: minor === null ? '' : formatBai2Minor(minor, decimals),
        amountRaw: raw,
        decimals,
        fundsType: t.funds?.code.value ?? '',
        fundsDetail: describeBai2Funds(t.funds, decimals),
        valueDate: t.funds?.code.value === 'V' && t.funds.valueDate ? bai2DateToIso(t.funds.valueDate.value) : '',
        bankReference: t.bankReference?.value.trim() ?? '',
        customerReference: t.customerReference?.value.trim() ?? '',
        text: textLines.join('\n'),
        textLines,
        raw: t.record.raw,
      });
    }
  });
  return rows;
}

/* ------------------------------------- CSV ------------------------------------- */

export const BAI2_TRANSACTION_CSV_COLUMNS = [
  'Account',
  'Currency',
  'Date',
  'Type Code',
  'Type',
  'Direction',
  'Amount',
  'Funds Type',
  'Funds Detail',
  'Value Date',
  'Bank Reference',
  'Customer Reference',
  'Text',
] as const;

export const BAI2_SUMMARY_CSV_COLUMNS = [
  'Account',
  'Currency',
  'As-of Date',
  'Type Code',
  'Type',
  'Kind',
  'Amount',
  'Item Count',
  'Funds Type',
  'Funds Detail',
] as const;

/** Index of the Amount column, the only one written as a plain number. */
export const BAI2_TRANSACTION_CSV_AMOUNT_COLUMN = BAI2_TRANSACTION_CSV_COLUMNS.indexOf('Amount');
export const BAI2_SUMMARY_CSV_AMOUNT_COLUMN = BAI2_SUMMARY_CSV_COLUMNS.indexOf('Amount');

export interface Bai2CsvCellOptions {
  /** Show only the last four characters of account numbers. Default false. */
  readonly maskAccounts?: boolean;
  /**
   * What to put between pieces of text that came from separate continuation
   * records. BAI2 does not say how they join. Default: a line break.
   */
  readonly textJoin?: '\n' | ' ' | '';
  /** Decimal separator of the Amount column. Default ".". */
  readonly decimalSeparator?: '.' | ',';
}

export interface Bai2CsvOptions extends Bai2CsvCellOptions {
  /** Default ",". */
  readonly delimiter?: ',' | ';' | '\t';
  /** Line ending between rows. Default CRLF, as in RFC 4180. */
  readonly eol?: '\r\n' | '\n';
  /** Write the column names as the first row. Default true. */
  readonly header?: boolean;
}

const mask = (account: string): string => maskAccountNumber(account).replace(/•/g, '*');

function amountCell(minor: string | null, decimals: number, separator: '.' | ',' | undefined): string {
  return minor === null ? '' : formatBai2Minor(minor, decimals, { decimalSeparator: separator ?? '.' });
}

/**
 * Cells for one CSV row, in BAI2_TRANSACTION_CSV_COLUMNS order. Values are not yet escaped.
 * The type column is empty for a type code this tool does not name; the code itself is always there.
 */
export function bai2TransactionRowToCsvCells(row: Bai2TransactionRow, options: Bai2CsvCellOptions = {}): string[] {
  return [
    options.maskAccounts ? mask(row.accountNumber) : row.accountNumber,
    row.currency,
    row.date,
    row.typeCode,
    row.typeDescription ?? '',
    row.direction,
    amountCell(row.amountMinor, row.decimals, options.decimalSeparator),
    row.fundsType,
    row.fundsDetail,
    row.valueDate,
    row.bankReference,
    row.customerReference,
    row.textLines.join(options.textJoin ?? '\n'),
  ];
}

/** Cells for one CSV row, in BAI2_SUMMARY_CSV_COLUMNS order. Values are not yet escaped. */
export function bai2SummaryRowToCsvCells(row: Bai2SummaryRow, options: Bai2CsvCellOptions = {}): string[] {
  return [
    options.maskAccounts ? mask(row.accountNumber) : row.accountNumber,
    row.currency,
    row.asOfDate,
    row.typeCode,
    row.typeDescription ?? '',
    row.kind,
    amountCell(row.amountMinor, row.decimals, options.decimalSeparator),
    row.itemCount,
    row.fundsType,
    row.fundsDetail,
  ];
}

/**
 * Join rows into CSV text. Every cell is protected against spreadsheet
 * formula injection except the Amount column, which this library produced
 * itself and which holds only digits, a decimal separator and possibly a
 * minus sign. A negative balance therefore stays a number.
 */
function writeCsv(header: readonly string[], rows: Iterable<string[]>, amountColumn: number, options: Bai2CsvOptions): string {
  const delimiter = options.delimiter ?? ',';
  const eol = options.eol ?? '\r\n';
  const out: string[] = [];
  const encode = (cells: readonly string[], isHeader: boolean): string =>
    cells
      .map((cell, i) => {
        const safe = !isHeader && i === amountColumn && /^-?\d+([.,]\d+)?$/.test(cell) ? cell : neutraliseFormula(cell);
        // Tabs and line breaks cannot be represented in tab-separated text.
        return delimiter === '\t' ? safe.replace(/[\t\r\n]+/g, ' ') : quoteCell(safe, delimiter);
      })
      .join(delimiter);
  if (options.header ?? true) out.push(encode(header, true));
  for (const cells of rows) out.push(encode(cells, false));
  return out.length === 0 ? '' : out.join(eol) + eol;
}

function* mapRows<T>(rows: Iterable<T>, fn: (row: T) => string[]): Generator<string[]> {
  for (const row of rows) yield fn(row);
}

/** The transactions table as CSV text. */
export function bai2TransactionsToCsv(rows: Iterable<Bai2TransactionRow>, options: Bai2CsvOptions = {}): string {
  return writeCsv(
    BAI2_TRANSACTION_CSV_COLUMNS,
    mapRows(rows, (r) => bai2TransactionRowToCsvCells(r, options)),
    BAI2_TRANSACTION_CSV_AMOUNT_COLUMN,
    options,
  );
}

/** The account summary (status and summary amounts) as CSV text. */
export function bai2SummaryToCsv(rows: Iterable<Bai2SummaryRow>, options: Bai2CsvOptions = {}): string {
  return writeCsv(
    BAI2_SUMMARY_CSV_COLUMNS,
    mapRows(rows, (r) => bai2SummaryRowToCsvCells(r, options)),
    BAI2_SUMMARY_CSV_AMOUNT_COLUMN,
    options,
  );
}
