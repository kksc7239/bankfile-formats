/**
 * Flatten a parsed ABA file into one row per detail record, for display and CSV export.
 */

import { formatCents, toIsoDate } from '../nacha/format.js';
import { maskAccountNumber } from '../nacha/table.js';
import { getAbaIndicator, getAbaTransactionCode } from './codes.js';
import { parseDDMMYY } from './format.js';
import type { ParsedAbaFile } from './types.js';

export interface AbaRow {
  /** Line number of the detail record in the file. */
  readonly line: number;
  /** ISO date from the descriptive record, or the raw field if it is not a valid date. */
  readonly processingDate: string;
  /** Description of entries from the descriptive record. */
  readonly description: string;
  readonly userName: string;
  readonly bsb: string;
  readonly accountNumber: string;
  readonly accountTitle: string;
  /** Integer cents, or null if the amount field is not numeric. */
  readonly amountCents: number | null;
  readonly direction: 'credit' | 'debit' | '';
  readonly transactionCode: string;
  /** e.g. "Pay". */
  readonly transactionMeaning: string;
  readonly lodgementReference: string;
  /** The indicator character, or "" for a space. */
  readonly indicator: string;
  readonly traceBsb: string;
  readonly traceAccountNumber: string;
  readonly remitterName: string;
  /** Integer cents, or null if the field is not numeric. */
  readonly withholdingTaxCents: number | null;
}

export function abaToRows(parsed: ParsedAbaFile): AbaRow[] {
  const rows: AbaRow[] = [];
  for (const batch of parsed.batches) {
    const h = batch.header;
    const rawDate = h?.fields.processingDate ?? '';
    const date = parseDDMMYY(rawDate);
    const processingDate = date ? toIsoDate(date) : rawDate.trim();
    const description = (h?.fields.description ?? '').trim();
    const userName = (h?.fields.userName ?? '').trim();
    for (const d of batch.details) {
      const f = d.fields;
      const tx = getAbaTransactionCode(f.transactionCode!);
      const amount = f.amount!;
      const tax = f.withholdingTax!;
      rows.push({
        line: d.line,
        processingDate,
        description,
        userName,
        bsb: f.bsb!.trim(),
        accountNumber: f.accountNumber!.trim(),
        accountTitle: f.accountTitle!.trim(),
        amountCents: /^\d+$/.test(amount) ? Number(amount) : null,
        direction: tx ? tx.direction : '',
        transactionCode: f.transactionCode!,
        transactionMeaning: tx ? tx.name : 'Unknown transaction code',
        lodgementReference: f.lodgementReference!.trim(),
        indicator: getAbaIndicator(f.indicator!) ? f.indicator!.trim() : f.indicator!,
        traceBsb: f.traceBsb!.trim(),
        traceAccountNumber: f.traceAccountNumber!.trim(),
        remitterName: f.remitterName!.trim(),
        withholdingTaxCents: /^\d+$/.test(tax) ? Number(tax) : null,
      });
    }
  }
  return rows;
}

export const ABA_CSV_COLUMNS = [
  'Processing Date',
  'Description',
  'Account Title',
  'BSB',
  'Account Number',
  'Amount',
  'Direction',
  'Transaction Code',
  'Transaction Type',
  'Lodgement Reference',
  'Indicator',
  'Withholding Tax',
  'Trace BSB',
  'Trace Account Number',
  'Remitter',
] as const;

const mask = (account: string): string => maskAccountNumber(account).replace(/•/g, '*');

/**
 * Cells for one CSV row, in ABA_CSV_COLUMNS order. Values are not yet escaped.
 * Masking covers both the payee account and the trace account.
 */
export function abaRowToCsvCells(row: AbaRow, maskAccounts: boolean): string[] {
  return [
    row.processingDate,
    row.description,
    row.accountTitle,
    row.bsb,
    maskAccounts ? mask(row.accountNumber) : row.accountNumber,
    row.amountCents === null ? '' : formatCents(row.amountCents),
    row.direction,
    row.transactionCode,
    row.transactionMeaning,
    row.lodgementReference,
    row.indicator,
    row.withholdingTaxCents === null ? '' : formatCents(row.withholdingTaxCents),
    row.traceBsb,
    maskAccounts ? mask(row.traceAccountNumber) : row.traceAccountNumber,
    row.remitterName,
  ];
}
