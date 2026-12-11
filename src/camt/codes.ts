/**
 * Code values used by the CAMT checks and tables.
 * Sources: docs/camt-sources.md.
 */

export interface CamtBalanceTypeDef {
  readonly code: string;
  readonly name: string;
  /** What the balance is used for. */
  readonly meaning: string;
  /** Role in the opening + entries = closing check. */
  readonly role: 'opening' | 'closing' | 'interim' | 'other';
}

/**
 * The balance type codes of the version 02 schema (BalanceType12Code). In
 * versions 02 and 04 the schema accepts only these. From version 08 the code
 * comes from an external list, so the schema no longer restricts it.
 */
export const CAMT_BALANCE_TYPES: readonly CamtBalanceTypeDef[] = [
  { code: 'OPBD', name: 'Opening booked', meaning: 'Booked balance at the start of the period. The opening balance in Swiss files.', role: 'opening' },
  { code: 'PRCD', name: 'Previously closed booked', meaning: 'Closing booked balance of the previous statement. The opening balance in German files.', role: 'opening' },
  { code: 'CLBD', name: 'Closing booked', meaning: 'Booked balance at the end of the period.', role: 'closing' },
  { code: 'ITBD', name: 'Interim booked', meaning: 'Booked balance at a point during the period. Used in intraday reports and between the parts of a split statement.', role: 'interim' },
  { code: 'CLAV', name: 'Closing available', meaning: 'Funds available at the end of the period.', role: 'other' },
  { code: 'FWAV', name: 'Forward available', meaning: 'Funds available on a future value date.', role: 'other' },
  { code: 'OPAV', name: 'Opening available', meaning: 'Funds available at the start of the period.', role: 'other' },
  { code: 'ITAV', name: 'Interim available', meaning: 'Funds available at a point during the period.', role: 'other' },
  { code: 'XPCD', name: 'Expected', meaning: 'Expected balance, including items not yet booked.', role: 'other' },
  { code: 'INFO', name: 'Information', meaning: 'A balance given for information only.', role: 'other' },
];

const BALANCE_BY_CODE = new Map(CAMT_BALANCE_TYPES.map((b) => [b.code, b]));

export function getCamtBalanceType(code: string): CamtBalanceTypeDef | null {
  return BALANCE_BY_CODE.get(code) ?? null;
}

/** Codes that count as the opening balance. Which one a bank sends depends on the country. */
export const CAMT_OPENING_BALANCE_CODES: readonly string[] = ['OPBD', 'PRCD'];
export const CAMT_CLOSING_BALANCE_CODE = 'CLBD';
export const CAMT_INTERIM_BALANCE_CODE = 'ITBD';

export interface CamtCodeDef {
  readonly code: string;
  readonly name: string;
  readonly meaning: string;
}

/** Entry status values of the version 02 and 04 schemas (EntryStatus2Code). */
export const CAMT_ENTRY_STATUSES: readonly CamtCodeDef[] = [
  { code: 'BOOK', name: 'Booked', meaning: 'The entry is booked on the account.' },
  { code: 'PDNG', name: 'Pending', meaning: 'The entry is expected but not booked yet. Seen in intraday reports.' },
  { code: 'INFO', name: 'Information', meaning: 'The entry is given for information and is not a booking.' },
];

export function getCamtEntryStatus(code: string): CamtCodeDef | null {
  return CAMT_ENTRY_STATUSES.find((s) => s.code === code) ?? null;
}

export const CAMT_BOOKED_STATUS = 'BOOK';

export const CAMT_CREDIT_DEBIT_CODES: readonly CamtCodeDef[] = [
  { code: 'CRDT', name: 'Credit', meaning: 'Money in: the amount is added to the account.' },
  { code: 'DBIT', name: 'Debit', meaning: 'Money out: the amount is taken from the account.' },
];

export function isCamtCreditDebit(value: string): value is 'CRDT' | 'DBIT' {
  return value === 'CRDT' || value === 'DBIT';
}
