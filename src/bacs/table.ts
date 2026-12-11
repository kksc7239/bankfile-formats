/**
 * Flatten a parsed Standard 18 file into one row per data record, for
 * display and CSV export.
 */

import { toIsoDate } from '../nacha/format.js';
import { maskAccountNumber } from '../nacha/table.js';
import { getBacsTransactionCode } from './codes.js';
import { formatPence, parseBacsDate } from './format.js';
import type { ParsedBacsFile } from './types.js';

export interface BacsRow {
  /** Line number of the data record in the file. */
  readonly line: number;
  /** True for a contra record. */
  readonly isContra: boolean;
  /**
   * ISO processing date: the record's own date in a 106-character file,
   * otherwise the UHL1 date; the raw field if it is not a valid date; ""
   * in a file with neither.
   */
  readonly processingDate: string;
  readonly destinationSortCode: string;
  readonly destinationAccountNumber: string;
  readonly destinationName: string;
  /** Integer pence, or null if the amount field is not numeric. */
  readonly amountPence: number | null;
  /** "" when the transaction code is not recognised. */
  readonly direction: 'credit' | 'debit' | 'auddis' | '';
  readonly transactionCode: string;
  /** e.g. "Direct Credit". */
  readonly transactionMeaning: string;
  readonly reference: string;
  readonly originatorName: string;
  readonly originatingSortCode: string;
  readonly originatingAccountNumber: string;
  /** Positions 32-35, trimmed. */
  readonly freeFormat: string;
}

export interface BacsRowOptions {
  /** Include contra records as rows. Default true. */
  readonly includeContras?: boolean;
}

function dateText(raw: string | undefined): string {
  if (raw === undefined) return '';
  const d = parseBacsDate(raw);
  return d ? toIsoDate(d) : raw.trim();
}

export function bacsToRows(parsed: ParsedBacsFile, options: BacsRowOptions = {}): BacsRow[] {
  const includeContras = options.includeContras ?? true;
  const rows: BacsRow[] = [];
  for (const group of parsed.groups) {
    const fileDate = dateText(group.uhl1?.fields.processingDate);
    for (const d of group.records) {
      const isContra = d.layout === 'contra';
      if (isContra && !includeContras) continue;
      const f = d.fields;
      const tx = getBacsTransactionCode(f.transactionCode!);
      const amount = f.amount!;
      const ownDate = d.text.length >= 106 ? dateText(f.processingDate) : '';
      rows.push({
        line: d.line,
        isContra,
        processingDate: ownDate !== '' ? ownDate : fileDate,
        destinationSortCode: f.destinationSortCode!.trim(),
        destinationAccountNumber: f.destinationAccountNumber!.trim(),
        destinationName: f.destinationName!.trim(),
        amountPence: /^\d+$/.test(amount) ? Number(amount) : null,
        direction: tx ? tx.direction : '',
        transactionCode: f.transactionCode!.trim(),
        transactionMeaning: isContra ? 'Contra' : tx ? tx.name : 'Unknown transaction code',
        reference: f.reference!.trim(),
        originatorName: f.originatorName!.trim(),
        originatingSortCode: f.originatingSortCode!.trim(),
        originatingAccountNumber: f.originatingAccountNumber!.trim(),
        freeFormat: f.freeFormat!.trim(),
      });
    }
  }
  return rows;
}

export const BACS_CSV_COLUMNS = [
  'Processing Date',
  'Destination Name',
  'Sort Code',
  'Account Number',
  'Amount',
  'Direction',
  'Transaction Code',
  'Transaction Type',
  'Reference',
  'Originator Name',
  'Originating Sort Code',
  'Originating Account Number',
  'Free Format',
  'Contra',
] as const;

const mask = (account: string): string => maskAccountNumber(account).replace(/•/g, '*');

/**
 * Cells for one CSV row, in BACS_CSV_COLUMNS order. Values are not yet
 * escaped: pass them through toCsv (src/csv/csv.ts), which quotes them
 * and neutralises cells a spreadsheet would read as a formula.
 * Masking covers both the destination account and the originating account.
 */
export function bacsRowToCsvCells(row: BacsRow, maskAccounts: boolean): string[] {
  return [
    row.processingDate,
    row.destinationName,
    row.destinationSortCode,
    maskAccounts ? mask(row.destinationAccountNumber) : row.destinationAccountNumber,
    row.amountPence === null ? '' : formatPence(row.amountPence),
    row.direction,
    row.transactionCode,
    row.transactionMeaning,
    row.reference,
    row.originatorName,
    row.originatingSortCode,
    maskAccounts ? mask(row.originatingAccountNumber) : row.originatingAccountNumber,
    row.freeFormat,
    row.isContra ? 'yes' : '',
  ];
}

export interface BacsCsvOptions extends BacsRowOptions {
  /** Show only the last four digits of account numbers. Default false. */
  readonly maskAccounts?: boolean;
}

/** Header row plus one row of cells per data record, ready for toCsv. */
export function bacsToCsvRows(parsed: ParsedBacsFile, options: BacsCsvOptions = {}): string[][] {
  const out: string[][] = [[...BACS_CSV_COLUMNS]];
  for (const row of bacsToRows(parsed, options)) out.push(bacsRowToCsvCells(row, options.maskAccounts ?? false));
  return out;
}
