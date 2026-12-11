/**
 * Flatten a parsed CPA 005 file into one row per transaction (one used
 * segment), for display and CSV export.
 */

import { toCsv, type ToCsvOptions } from '../csv/csv.js';
import { formatCents, toIsoDate } from '../nacha/format.js';
import { maskAccountNumber } from '../nacha/table.js';
import { cpa005TransactionTypeLabel, getCpa005RecordType } from './codes.js';
import type { Cpa005TransactionRecordType } from './fields.js';
import { parseCpa005Date } from './format.js';
import type { ParsedCpa005File } from './types.js';

export interface Cpa005Row {
  /** Line number of the record in the file. */
  readonly line: number;
  /** Segment within the record, 1 to 6. */
  readonly segment: number;
  /** First position of the segment in the record. */
  readonly segmentStart: number;
  readonly recordType: Cpa005TransactionRecordType;
  readonly direction: 'credit' | 'debit';
  /** False for E, F, I and J records, which are recognised but not fully validated. */
  readonly fullyValidated: boolean;
  readonly transactionType: string;
  /** e.g. "Payroll Deposit". */
  readonly transactionMeaning: string;
  /** Integer cents, or null if the amount field is not numeric. */
  readonly amountCents: number | null;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly date: string;
  /** Three-digit institution number, or "" if the field is not nine digits. */
  readonly institution: string;
  /** Five-digit branch transit number, or "" if the field is not nine digits. */
  readonly transit: string;
  /** The nine-character field as found. */
  readonly institutionId: string;
  readonly accountNumber: string;
  /** Payee (credit) or payor (debit) name. */
  readonly name: string;
  readonly originatorShortName: string;
  readonly originatorLongName: string;
  readonly crossReference: string;
  readonly sundryInformation: string;
  readonly returnInstitutionId: string;
  readonly returnAccountNumber: string;
}

export function cpa005ToRows(parsed: ParsedCpa005File): Cpa005Row[] {
  const rows: Cpa005Row[] = [];
  for (const record of parsed.transactions) {
    const typeDef = getCpa005RecordType(record.type)!;
    for (const seg of record.segments) {
      if (seg.blank || seg.zeroFilled) continue;
      const f = seg.fields;
      const amount = f.amount!;
      const rawDate = f.date!;
      const date = parseCpa005Date(rawDate);
      const id = f.institutionId!;
      const idOk = /^\d{9}$/.test(id);
      const returnId = f.returnInstitutionId!.trim();
      rows.push({
        line: record.line,
        segment: seg.index,
        segmentStart: seg.start,
        recordType: record.type,
        direction: typeDef.direction!,
        fullyValidated: typeDef.fullyValidated,
        transactionType: f.transactionType!.trim(),
        transactionMeaning: cpa005TransactionTypeLabel(f.transactionType!.trim()),
        amountCents: /^\d+$/.test(amount) ? Number(amount) : null,
        date: date ? toIsoDate(date) : rawDate.trim(),
        institution: idOk ? id.slice(1, 4) : '',
        transit: idOk ? id.slice(4, 9) : '',
        institutionId: id.trim(),
        accountNumber: f.accountNumber!.trim(),
        name: f.payeeName!.trim(),
        originatorShortName: f.originatorShortName!.trim(),
        originatorLongName: f.originatorLongName!.trim(),
        crossReference: f.crossReference!.trim(),
        sundryInformation: f.sundryInformation!.trim(),
        returnInstitutionId: /^0*$/.test(returnId) ? '' : returnId,
        returnAccountNumber: f.returnAccountNumber!.trim(),
      });
    }
  }
  return rows;
}

export const CPA005_CSV_COLUMNS = [
  'Line',
  'Segment',
  'Record Type',
  'Direction',
  'Name',
  'Institution',
  'Transit',
  'Account Number',
  'Amount',
  'Date',
  'Transaction Type',
  'Transaction Type Name',
  'Cross Reference',
  'Sundry Information',
  'Originator Short Name',
  'Originator Long Name',
  'Return Institution ID',
  'Return Account Number',
] as const;

const mask = (account: string): string => maskAccountNumber(account).replace(/•/g, '*');

/**
 * Cells for one CSV row, in CPA005_CSV_COLUMNS order. Values are not yet
 * escaped: pass the rows through toCsv (or use cpa005ToCsv), which also
 * neutralises cells a spreadsheet would read as a formula.
 * Masking covers both the payee/payor account and the return account.
 */
export function cpa005RowToCsvCells(row: Cpa005Row, maskAccounts: boolean): string[] {
  return [
    String(row.line),
    String(row.segment),
    row.recordType,
    row.direction,
    row.name,
    row.institution,
    row.transit,
    maskAccounts ? mask(row.accountNumber) : row.accountNumber,
    row.amountCents === null ? '' : formatCents(row.amountCents),
    row.date,
    row.transactionType,
    row.transactionMeaning,
    row.crossReference,
    row.sundryInformation,
    row.originatorShortName,
    row.originatorLongName,
    row.returnInstitutionId,
    maskAccounts ? mask(row.returnAccountNumber) : row.returnAccountNumber,
  ];
}

export interface Cpa005CsvOptions extends ToCsvOptions {
  /** Show only the last four characters of account numbers. Default false. */
  maskAccounts?: boolean;
}

/** The whole transactions table as CSV text, header row included, with formula cells neutralised by default. */
export function cpa005ToCsv(parsed: ParsedCpa005File, options: Cpa005CsvOptions = {}): string {
  const { maskAccounts = false, ...csvOptions } = options;
  const rows: string[][] = [[...CPA005_CSV_COLUMNS]];
  for (const row of cpa005ToRows(parsed)) rows.push(cpa005RowToCsvCells(row, maskAccounts));
  return toCsv(rows, csvOptions);
}
