/**
 * NACHA code tables: transaction codes, service class codes, SEC codes and
 * addenda type codes. Shared by the validator, the generator and the
 * reference pages.
 */

export type AccountType = 'checking' | 'savings' | 'general-ledger' | 'loan';
export type Direction = 'credit' | 'debit';
export type TransactionKind = 'live' | 'prenote' | 'zero-dollar' | 'return-noc';

export interface TransactionCodeDef {
  readonly code: string;
  readonly accountType: AccountType;
  readonly direction: Direction;
  readonly kind: TransactionKind;
  readonly description: string;
}

function tc(
  code: string,
  accountType: AccountType,
  direction: Direction,
  kind: TransactionKind,
  description: string,
): TransactionCodeDef {
  return { code, accountType, direction, kind, description };
}

export const TRANSACTION_CODES: readonly TransactionCodeDef[] = [
  tc('21', 'checking', 'credit', 'return-noc', 'Checking: return or notification of change for a credit'),
  tc('22', 'checking', 'credit', 'live', 'Checking credit (deposit)'),
  tc('23', 'checking', 'credit', 'prenote', 'Checking credit prenotification (zero dollar)'),
  tc('24', 'checking', 'credit', 'zero-dollar', 'Checking: zero-dollar credit with remittance data (CCD, CTX)'),
  tc('26', 'checking', 'debit', 'return-noc', 'Checking: return or notification of change for a debit'),
  tc('27', 'checking', 'debit', 'live', 'Checking debit (payment)'),
  tc('28', 'checking', 'debit', 'prenote', 'Checking debit prenotification (zero dollar)'),
  tc('29', 'checking', 'debit', 'zero-dollar', 'Checking: zero-dollar debit with remittance data (CCD, CTX)'),
  tc('31', 'savings', 'credit', 'return-noc', 'Savings: return or notification of change for a credit'),
  tc('32', 'savings', 'credit', 'live', 'Savings credit (deposit)'),
  tc('33', 'savings', 'credit', 'prenote', 'Savings credit prenotification (zero dollar)'),
  tc('34', 'savings', 'credit', 'zero-dollar', 'Savings: zero-dollar credit with remittance data (CCD, CTX)'),
  tc('36', 'savings', 'debit', 'return-noc', 'Savings: return or notification of change for a debit'),
  tc('37', 'savings', 'debit', 'live', 'Savings debit (payment)'),
  tc('38', 'savings', 'debit', 'prenote', 'Savings debit prenotification (zero dollar)'),
  tc('39', 'savings', 'debit', 'zero-dollar', 'Savings: zero-dollar debit with remittance data (CCD, CTX)'),
  tc('41', 'general-ledger', 'credit', 'return-noc', 'General ledger: return or notification of change for a credit'),
  tc('42', 'general-ledger', 'credit', 'live', 'General ledger credit'),
  tc('43', 'general-ledger', 'credit', 'prenote', 'General ledger credit prenotification (zero dollar)'),
  tc('44', 'general-ledger', 'credit', 'zero-dollar', 'General ledger: zero-dollar credit with remittance data (CCD, CTX)'),
  tc('46', 'general-ledger', 'debit', 'return-noc', 'General ledger: return or notification of change for a debit'),
  tc('47', 'general-ledger', 'debit', 'live', 'General ledger debit'),
  tc('48', 'general-ledger', 'debit', 'prenote', 'General ledger debit prenotification (zero dollar)'),
  tc('49', 'general-ledger', 'debit', 'zero-dollar', 'General ledger: zero-dollar debit with remittance data (CCD, CTX)'),
  tc('51', 'loan', 'credit', 'return-noc', 'Loan account: return or notification of change for a credit'),
  tc('52', 'loan', 'credit', 'live', 'Loan account credit (loan payment)'),
  tc('53', 'loan', 'credit', 'prenote', 'Loan account credit prenotification (zero dollar)'),
  tc('54', 'loan', 'credit', 'zero-dollar', 'Loan account: zero-dollar credit with remittance data (CCD, CTX)'),
  tc('55', 'loan', 'debit', 'live', 'Loan account debit (reversals only)'),
  tc('56', 'loan', 'debit', 'return-noc', 'Loan account: return or notification of change for a debit'),
];

const TRANSACTION_CODE_MAP: ReadonlyMap<string, TransactionCodeDef> = new Map(
  TRANSACTION_CODES.map((t) => [t.code, t]),
);

export function getTransactionCode(code: string): TransactionCodeDef | undefined {
  return TRANSACTION_CODE_MAP.get(code);
}

export interface ServiceClassCodeDef {
  readonly code: string;
  readonly description: string;
  /** Which entry directions a batch with this code may contain. */
  readonly allows: readonly Direction[];
  /** False for codes this project recognises but does not generate or fully validate. */
  readonly supported: boolean;
}

export const SERVICE_CLASS_CODES: readonly ServiceClassCodeDef[] = [
  { code: '200', description: 'Mixed debits and credits', allows: ['credit', 'debit'], supported: true },
  { code: '220', description: 'Credits only', allows: ['credit'], supported: true },
  { code: '225', description: 'Debits only', allows: ['debit'], supported: true },
  { code: '280', description: 'Automated accounting advices (ADV)', allows: ['credit', 'debit'], supported: false },
];

export function getServiceClassCode(code: string): ServiceClassCodeDef | undefined {
  return SERVICE_CLASS_CODES.find((s) => s.code === code);
}

/**
 * How far this project goes for an SEC code:
 * - generate: can be generated and is fully validated (PPD, CCD, WEB, TEL)
 * - structure: record order, counts, hash, totals and shared fields are
 *   validated; SEC-specific field rules are not
 * - recognised: the code is known, but its layout differs enough that only
 *   the batch envelope is checked
 */
export type SecSupport = 'generate' | 'structure' | 'recognised';

export interface SecCodeDef {
  readonly code: string;
  readonly name: string;
  readonly usedFor: string;
  readonly receiver: 'consumer' | 'corporate' | 'either';
  readonly direction: 'credit or debit' | 'debit only' | 'credit only' | 'non-monetary';
  readonly support: SecSupport;
}

export const SEC_CODES: readonly SecCodeDef[] = [
  { code: 'PPD', name: 'Prearranged Payment and Deposit', usedFor: 'Payroll direct deposit and recurring consumer bills authorised in writing.', receiver: 'consumer', direction: 'credit or debit', support: 'generate' },
  { code: 'CCD', name: 'Corporate Credit or Debit', usedFor: 'Payments between businesses: vendor payments, cash concentration, tax payments.', receiver: 'corporate', direction: 'credit or debit', support: 'generate' },
  { code: 'WEB', name: 'Internet-Initiated/Mobile Entry', usedFor: 'Consumer debits authorised online or on a mobile device, and person-to-person credits.', receiver: 'consumer', direction: 'credit or debit', support: 'generate' },
  { code: 'TEL', name: 'Telephone-Initiated Entry', usedFor: 'Consumer debits authorised by telephone.', receiver: 'consumer', direction: 'debit only', support: 'generate' },
  { code: 'CTX', name: 'Corporate Trade Exchange', usedFor: 'Business payments carrying full remittance data in up to 9,999 addenda records.', receiver: 'corporate', direction: 'credit or debit', support: 'structure' },
  { code: 'ARC', name: 'Accounts Receivable Entry', usedFor: 'A check received by mail or drop box, converted to a one-time ACH debit.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'BOC', name: 'Back Office Conversion', usedFor: 'A check received in person, converted to an ACH debit later in the back office.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'POP', name: 'Point-of-Purchase Entry', usedFor: 'A check converted to an ACH debit at the checkout counter.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'RCK', name: 'Re-presented Check Entry', usedFor: 'A bounced paper check re-presented electronically.', receiver: 'consumer', direction: 'debit only', support: 'structure' },
  { code: 'CIE', name: 'Customer-Initiated Entry', usedFor: 'A credit pushed by a consumer, typically from online bill pay.', receiver: 'either', direction: 'credit only', support: 'structure' },
  { code: 'POS', name: 'Point-of-Sale Entry', usedFor: 'Debit card style transaction at a merchant terminal.', receiver: 'consumer', direction: 'credit or debit', support: 'structure' },
  { code: 'SHR', name: 'Shared Network Transaction', usedFor: 'Point-of-sale transaction through a shared network.', receiver: 'consumer', direction: 'credit or debit', support: 'structure' },
  { code: 'MTE', name: 'Machine Transfer Entry', usedFor: 'ATM deposit or withdrawal cleared through ACH.', receiver: 'consumer', direction: 'credit or debit', support: 'structure' },
  { code: 'TRC', name: 'Check Truncation Entry', usedFor: 'A single truncated check exchanged between banks.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'TRX', name: 'Check Truncation Entries Exchange', usedFor: 'Multiple truncated checks exchanged between banks.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'XCK', name: 'Destroyed Check Entry', usedFor: 'Replacement for a check that was lost or destroyed in processing.', receiver: 'either', direction: 'debit only', support: 'structure' },
  { code: 'DNE', name: 'Death Notification Entry', usedFor: 'A federal agency notifying a bank of a benefit recipient’s death.', receiver: 'consumer', direction: 'non-monetary', support: 'structure' },
  { code: 'ENR', name: 'Automated Enrollment Entry', usedFor: 'A bank enrolling a customer for federal benefit direct deposit.', receiver: 'consumer', direction: 'non-monetary', support: 'structure' },
  { code: 'COR', name: 'Notification of Change', usedFor: 'A receiving bank reporting corrected account details back to the originator.', receiver: 'either', direction: 'non-monetary', support: 'structure' },
  { code: 'ACK', name: 'Acknowledgment Entry (CCD)', usedFor: 'A receiving bank acknowledging receipt of a corporate CCD credit.', receiver: 'corporate', direction: 'non-monetary', support: 'structure' },
  { code: 'ATX', name: 'Acknowledgment Entry (CTX)', usedFor: 'A receiving bank acknowledging receipt of a corporate CTX credit.', receiver: 'corporate', direction: 'non-monetary', support: 'structure' },
  { code: 'IAT', name: 'International ACH Transaction', usedFor: 'A payment that involves a financial agency outside the United States.', receiver: 'either', direction: 'credit or debit', support: 'recognised' },
  { code: 'ADV', name: 'Automated Accounting Advice', usedFor: 'Accounting information sent by an ACH Operator to a bank.', receiver: 'either', direction: 'non-monetary', support: 'recognised' },
];

const SEC_CODE_MAP: ReadonlyMap<string, SecCodeDef> = new Map(SEC_CODES.map((s) => [s.code, s]));

export function getSecCode(code: string): SecCodeDef | undefined {
  return SEC_CODE_MAP.get(code);
}

/** SEC codes the generator can produce. */
export const GENERATABLE_SEC_CODES = ['PPD', 'CCD', 'WEB', 'TEL'] as const;
export type GeneratableSecCode = (typeof GENERATABLE_SEC_CODES)[number];

export function isGeneratableSecCode(code: string): code is GeneratableSecCode {
  return (GENERATABLE_SEC_CODES as readonly string[]).includes(code);
}

export interface AddendaTypeCodeDef {
  readonly code: string;
  readonly description: string;
}

export const ADDENDA_TYPE_CODES: readonly AddendaTypeCodeDef[] = [
  { code: '02', description: 'Terminal information (POS, SHR, MTE)' },
  { code: '05', description: 'Payment-related information (PPD, CCD, WEB, CTX and others)' },
  { code: '10', description: 'IAT: transaction type, foreign amount, receiver name' },
  { code: '11', description: 'IAT: originator name and street address' },
  { code: '12', description: 'IAT: originator city, state, country, postal code' },
  { code: '13', description: 'IAT: originating bank' },
  { code: '14', description: 'IAT: receiving bank' },
  { code: '15', description: 'IAT: receiver identification and street address' },
  { code: '16', description: 'IAT: receiver city, state, country, postal code' },
  { code: '17', description: 'IAT: remittance information' },
  { code: '18', description: 'IAT: foreign correspondent bank' },
  { code: '98', description: 'Notification of change' },
  { code: '99', description: 'Return' },
];

export function getAddendaTypeCode(code: string): AddendaTypeCodeDef | undefined {
  return ADDENDA_TYPE_CODES.find((a) => a.code === code);
}

/** Company Entry Descriptions with a meaning defined by the Nacha rules. */
export const RESERVED_ENTRY_DESCRIPTIONS: readonly { value: string; meaning: string }[] = [
  { value: 'REVERSAL', meaning: 'The batch reverses entries sent in error.' },
  { value: 'RECLAIM', meaning: 'The batch reclaims benefit payments made after the receiver’s death.' },
  { value: 'NONSETTLED', meaning: 'The batch could not be settled (used by ACH Operators).' },
  { value: 'RETRY PYMT', meaning: 'The batch re-presents entries that were returned for insufficient or uncollected funds.' },
  { value: 'PAYROLL', meaning: 'PPD credits paying wages, salaries or similar compensation.' },
  { value: 'PURCHASE', meaning: 'WEB debits for online purchases by consumers.' },
];
