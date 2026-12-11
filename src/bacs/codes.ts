/**
 * Bacs Standard 18 code tables: transaction codes and UHL1 work codes.
 * Shared by the validator, the generator, the converter and reference pages.
 * Sources: docs/bacs-sources.md.
 */

import type { BacsRecordLength } from './fields.js';

/** "auddis" records set up, cancel or convert a Direct Debit Instruction and move no money. */
export type BacsDirection = 'credit' | 'debit' | 'auddis';

export interface BacsTransactionCodeDef {
  readonly code: string;
  readonly direction: BacsDirection;
  /** Short name. */
  readonly name: string;
  /** When it is used, in plain words. */
  readonly use: string;
}

export const BACS_TRANSACTION_CODES: readonly BacsTransactionCodeDef[] = [
  { code: '99', direction: 'credit', name: 'Direct Credit', use: 'The ordinary credit: wages, supplier payments and most other payments. Also the code of the contra record in a file of debits.' },
  { code: 'Z4', direction: 'credit', name: 'Interest payment', use: 'A credit that pays interest.' },
  { code: 'Z5', direction: 'credit', name: 'Dividend payment', use: 'A credit that pays a dividend.' },
  { code: '01', direction: 'debit', name: 'Direct Debit, first collection', use: 'The first collection under a Direct Debit Instruction.' },
  { code: '17', direction: 'debit', name: 'Direct Debit, regular collection', use: 'A regular collection under a Direct Debit Instruction. Also the code of the contra record in a file of credits.' },
  { code: '18', direction: 'debit', name: 'Direct Debit, re-presented', use: 'A collection presented again after it was returned unpaid.' },
  { code: '19', direction: 'debit', name: 'Direct Debit, final collection', use: 'The last collection under a Direct Debit Instruction.' },
  { code: '0N', direction: 'auddis', name: 'AUDDIS new instruction', use: 'Sets up a new Direct Debit Instruction. The amount is zero.' },
  { code: '0C', direction: 'auddis', name: 'AUDDIS cancel instruction', use: 'Cancels a Direct Debit Instruction.' },
  { code: '0S', direction: 'auddis', name: 'AUDDIS convert instruction', use: 'Converts an existing Direct Debit Instruction to AUDDIS.' },
];

const TRANSACTION_CODE_MAP: ReadonlyMap<string, BacsTransactionCodeDef> = new Map(
  BACS_TRANSACTION_CODES.map((t) => [t.code, t]),
);

export function getBacsTransactionCode(code: string): BacsTransactionCodeDef | undefined {
  return TRANSACTION_CODE_MAP.get(code);
}

/**
 * Codes that one public Bacs document lists as used between banks or in
 * output only. A file made by a business should not contain them.
 */
export const BACS_BANK_ONLY_CODES: readonly string[] = ['86', 'RA', 'U1', 'U7', 'U8', 'U9', '07'];

/** The reference that marks a contra record (positions 65-70, then twelve spaces). */
export const BACS_CONTRA_REFERENCE = 'CONTRA';

/**
 * The transaction code of the contra record that balances payments of the
 * given direction: 17 (a debit to your account) balances credits, and 99
 * (a credit to your account) balances debits.
 */
export function bacsContraCodeFor(direction: 'credit' | 'debit'): '17' | '99' {
  return direction === 'credit' ? '17' : '99';
}

export interface BacsWorkCodeDef {
  /** The nine characters of UHL1 positions 29-37. */
  readonly value: string;
  /** The data record length that goes with it, or null where the sources do not say. */
  readonly recordLength: BacsRecordLength | null;
  /** True for the two values every guide gives; false for one bank's own value. */
  readonly standard: boolean;
  readonly meaning: string;
}

export const BACS_WORK_CODES: readonly BacsWorkCodeDef[] = [
  { value: '1 DAILY  ', recordLength: 100, standard: true, meaning: 'Single processing day file: 100-character data records.' },
  { value: '4 MULTI  ', recordLength: 106, standard: true, meaning: 'Multi processing day file: 106-character data records, each with its own date.' },
  { value: '1UDAILY  ', recordLength: 100, standard: false, meaning: 'One bank’s own value for an urgent single-day file.' },
  { value: '4UMULTI  ', recordLength: 106, standard: false, meaning: 'One bank’s own value for an urgent multi-day file.' },
  { value: '2 FPS    ', recordLength: null, standard: false, meaning: 'One bank’s own value for Faster Payments sent in this layout.' },
  { value: '5 RECALLS', recordLength: null, standard: false, meaning: 'Recalls between banks. Not for a business file.' },
];

export function getBacsWorkCode(value: string): BacsWorkCodeDef | undefined {
  return BACS_WORK_CODES.find((w) => w.value === value);
}

/** The standard work code for a record length. */
export function bacsWorkCodeFor(recordLength: BacsRecordLength): string {
  return recordLength === 106 ? '4 MULTI  ' : '1 DAILY  ';
}
