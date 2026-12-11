/**
 * Flatten a parsed pain.001 / pain.008 file into one row per transaction, for
 * display and CSV export.
 */

import { formatSepaAmount, maskIban } from './format.js';
import type { ParsedSepaFile } from './types.js';

export interface SepaRow {
  /** Line of the transaction element in the file. */
  readonly line: number;
  /** 1-based number of the payment information block. */
  readonly paymentIndex: number;
  readonly paymentInfoId: string;
  /** Requested execution date (credit transfer) or collection date (direct debit), as written. */
  readonly requestedDate: string;
  /** Your side: the debtor of a credit transfer, the creditor of a direct debit. */
  readonly ownName: string;
  readonly ownIban: string;
  /** The other side: the creditor of a credit transfer, the debtor of a direct debit. */
  readonly name: string;
  readonly iban: string;
  readonly bic: string;
  /** Whole cents, or null if the amount is missing, malformed or not in whole cents. */
  readonly amountCents: number | null;
  /** The amount exactly as written in the file. */
  readonly amountText: string;
  readonly currency: string;
  readonly direction: 'credit' | 'debit';
  readonly endToEndId: string;
  /** Unstructured remittance text, or the structured creditor reference. */
  readonly remittance: string;
  readonly purpose: string;
  /** Direct debit only; "" for a credit transfer. */
  readonly mandateId: string;
  readonly mandateDate: string;
  readonly sequenceType: string;
  readonly creditorId: string;
}

export function sepaToRows(parsed: ParsedSepaFile): SepaRow[] {
  const rows: SepaRow[] = [];
  const direction = parsed.message === 'pain.008' ? 'debit' : 'credit';
  for (const p of parsed.payments) {
    for (const t of p.transactions) {
      rows.push({
        line: t.line,
        paymentIndex: p.index,
        paymentInfoId: p.id ?? '',
        requestedDate: p.requestedDate ?? '',
        ownName: p.ownParty.name ?? '',
        ownIban: p.ownParty.iban ?? '',
        name: t.counterparty.name ?? '',
        iban: t.counterparty.iban ?? '',
        bic: t.counterparty.bic ?? '',
        amountCents: t.amountCents,
        amountText: t.amountText ?? '',
        currency: t.currency ?? '',
        direction,
        endToEndId: t.endToEndId ?? '',
        remittance: t.remittance ?? t.structuredReference ?? '',
        purpose: t.purpose ?? '',
        mandateId: t.mandate?.mandateId ?? '',
        mandateDate: t.mandate?.dateOfSignature ?? '',
        sequenceType: (t.paymentType ?? p.paymentType)?.sequenceType ?? '',
        creditorId: (t.creditorSchemeId ?? p.creditorSchemeId)?.id ?? '',
      });
    }
  }
  return rows;
}

export const SEPA_CSV_COLUMNS = [
  'Requested Date',
  'Payment Information Id',
  'Own Name',
  'Own IBAN',
  'Name',
  'IBAN',
  'BIC',
  'Amount',
  'Currency',
  'Direction',
  'End To End Id',
  'Remittance Information',
  'Purpose',
  'Mandate Id',
  'Mandate Date',
  'Sequence Type',
  'Creditor Identifier',
] as const;

/**
 * Cells for one CSV row, in SEPA_CSV_COLUMNS order. Values are not yet
 * escaped: pass the rows to toCsv (src/csv/csv.ts), which quotes cells and
 * prefixes anything a spreadsheet would read as a formula.
 * Masking covers both IBANs.
 */
export function sepaRowToCsvCells(row: SepaRow, maskAccounts: boolean): string[] {
  return [
    row.requestedDate,
    row.paymentInfoId,
    row.ownName,
    maskAccounts ? maskIban(row.ownIban) : row.ownIban,
    row.name,
    maskAccounts ? maskIban(row.iban) : row.iban,
    row.bic,
    row.amountCents === null ? row.amountText : formatSepaAmount(row.amountCents),
    row.currency,
    row.direction,
    row.endToEndId,
    row.remittance,
    row.purpose,
    row.mandateId,
    row.mandateDate,
    row.sequenceType,
    row.creditorId,
  ];
}
