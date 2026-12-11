/**
 * Flatten a parsed NACHA file into one row per entry, for display and CSV export.
 */

import { getTransactionCode } from './codes.js';
import { formatCents, parseYYMMDD, toIsoDate } from './format.js';
import type { ParsedFile } from './types.js';

export interface EntryRow {
  /** Line number of the entry in the file. */
  readonly line: number;
  readonly batchNumber: string;
  readonly secCode: string;
  readonly companyName: string;
  readonly companyEntryDescription: string;
  readonly effectiveEntryDate: string;
  readonly transactionCode: string;
  /** e.g. "Checking credit (deposit)". */
  readonly transactionMeaning: string;
  readonly direction: 'credit' | 'debit' | '';
  readonly name: string;
  readonly routingNumber: string;
  readonly accountNumber: string;
  /** Integer cents, or null if the amount field is not numeric. */
  readonly amountCents: number | null;
  readonly identificationNumber: string;
  readonly traceNumber: string;
  /** Payment-related information of type 05 addenda, joined with " | ". */
  readonly addenda: string;
  /** Number of addenda records of any type. */
  readonly addendaCount: number;
}

export function entriesToRows(parsed: ParsedFile): EntryRow[] {
  const rows: EntryRow[] = [];
  for (const batch of parsed.batches) {
    if (batch.secCode === 'ADV') continue;
    const h = batch.header;
    const date = parseYYMMDD(h.fields.effectiveEntryDate!);
    const effectiveEntryDate = date ? toIsoDate(date) : h.fields.effectiveEntryDate!.trim();
    const batchNumber = h.fields.batchNumber!.replace(/^0+(?=\d)/, '');
    const companyName = (h.fields.companyName ?? '').trim();
    const companyEntryDescription = h.fields.companyEntryDescription!.trim();
    for (const e of batch.entries) {
      const tx = getTransactionCode(e.fields.transactionCode!);
      const amount = e.fields.amount!;
      rows.push({
        line: e.line,
        batchNumber,
        secCode: batch.secCode.trim(),
        companyName,
        companyEntryDescription,
        effectiveEntryDate,
        transactionCode: e.fields.transactionCode!,
        transactionMeaning: tx ? tx.description : 'Unknown transaction code',
        direction: tx ? tx.direction : '',
        name: (e.fields.individualName ?? '').trim(),
        routingNumber: e.fields.rdfiIdentification! + e.fields.checkDigit!,
        accountNumber: e.fields.dfiAccountNumber!.trim(),
        amountCents: /^\d+$/.test(amount) ? Number(amount) : null,
        identificationNumber: (e.fields.identificationNumber ?? '').trim(),
        traceNumber: e.fields.traceNumber!,
        addenda: e.addenda
          .filter((a) => a.layout === 'addenda')
          .map((a) => a.fields.paymentRelatedInformation!.trim())
          .join(' | '),
        addendaCount: e.addenda.length,
      });
    }
  }
  return rows;
}

/** Show only the last four characters of an account number. */
export function maskAccountNumber(account: string): string {
  if (account.length <= 4) return '•'.repeat(account.length);
  return '•'.repeat(account.length - 4) + account.slice(-4);
}

export const ENTRY_CSV_COLUMNS = [
  'Batch',
  'SEC',
  'Company',
  'Description',
  'Effective Date',
  'Name',
  'Routing Number',
  'Account Number',
  'Amount',
  'Direction',
  'Transaction Code',
  'Transaction Type',
  'ID Number',
  'Trace Number',
  'Addenda',
] as const;

/** Cells for one CSV row, in ENTRY_CSV_COLUMNS order. Values are not yet escaped. */
export function rowToCsvCells(row: EntryRow, maskAccounts: boolean): string[] {
  return [
    row.batchNumber,
    row.secCode,
    row.companyName,
    row.companyEntryDescription,
    row.effectiveEntryDate,
    row.name,
    row.routingNumber,
    maskAccounts ? maskAccountNumber(row.accountNumber).replace(/•/g, '*') : row.accountNumber,
    row.amountCents === null ? '' : formatCents(row.amountCents),
    row.direction,
    row.transactionCode,
    row.transactionMeaning,
    row.identificationNumber,
    row.traceNumber,
    row.addenda,
  ];
}
