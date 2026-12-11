/**
 * ABA code tables: transaction codes and indicator values. Shared by the
 * validator, the generator, the converter and the reference pages.
 */

export type AbaDirection = 'credit' | 'debit';

export interface AbaTransactionCodeDef {
  readonly code: string;
  readonly direction: AbaDirection;
  /** Short name, as the code is usually listed in bank guides. */
  readonly name: string;
  /** When it is used, in plain words. */
  readonly use: string;
}

export const ABA_TRANSACTION_CODES: readonly AbaTransactionCodeDef[] = [
  { code: '13', direction: 'debit', name: 'Externally initiated debit', use: 'Any direct debit: collecting money from the account in the detail record.' },
  { code: '50', direction: 'credit', name: 'Externally initiated credit', use: 'The general-purpose credit, used when none of the specific codes below applies. Supplier and most other payments.' },
  { code: '51', direction: 'credit', name: 'Australian Government Security interest', use: 'Interest on Australian Government securities.' },
  { code: '52', direction: 'credit', name: 'Family payments', use: 'Basic and additional family payments (older guides call this code family allowance).' },
  { code: '53', direction: 'credit', name: 'Pay', use: 'Salary and wages.' },
  { code: '54', direction: 'credit', name: 'Pension', use: 'Pension payments.' },
  { code: '55', direction: 'credit', name: 'Allotment', use: 'Allotments: regular amounts split off a pay to another account.' },
  { code: '56', direction: 'credit', name: 'Dividend', use: 'Dividend payments to shareholders.' },
  { code: '57', direction: 'credit', name: 'Debenture or note interest', use: 'Interest on debentures and notes.' },
];

const TRANSACTION_CODE_MAP: ReadonlyMap<string, AbaTransactionCodeDef> = new Map(
  ABA_TRANSACTION_CODES.map((t) => [t.code, t]),
);

export function getAbaTransactionCode(code: string): AbaTransactionCodeDef | undefined {
  return TRANSACTION_CODE_MAP.get(code);
}

export interface AbaIndicatorDef {
  /** The character in position 18. */
  readonly value: string;
  readonly label: string;
  readonly meaning: string;
  /** True when a withholding tax amount is expected with this indicator. */
  readonly withholdingTax: boolean;
}

export const ABA_INDICATORS: readonly AbaIndicatorDef[] = [
  { value: ' ', label: 'Space', meaning: 'Nothing to flag. This is the normal value.', withholdingTax: false },
  { value: 'N', label: 'N', meaning: 'The BSB or account details in this record are new or have changed.', withholdingTax: false },
  { value: 'T', label: 'T', meaning: 'A drawing under a Transaction Negotiation Authority. Listed in the industry procedures; several bank guides leave it out.', withholdingTax: false },
  { value: 'W', label: 'W', meaning: 'Dividend paid to a resident of a country that has a double tax agreement with Australia.', withholdingTax: true },
  { value: 'X', label: 'X', meaning: 'Dividend paid to a resident of any other country.', withholdingTax: true },
  { value: 'Y', label: 'Y', meaning: 'Interest paid to a non-resident.', withholdingTax: true },
];

export function getAbaIndicator(value: string): AbaIndicatorDef | undefined {
  return ABA_INDICATORS.find((i) => i.value === value);
}
