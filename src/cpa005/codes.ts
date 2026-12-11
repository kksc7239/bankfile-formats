/**
 * CPA 005 code tables: record types, transaction codes (Payments Canada
 * Standard 007), the data centre codes published by two institutions, and
 * the bank presets the converter offers. Shared by the validator, the
 * generator, the converter and the reference pages.
 */

import type { Cpa005RecordType } from './fields.js';

/* -------------------------------- Record types ------------------------------- */

export type Cpa005Direction = 'credit' | 'debit';

export interface Cpa005RecordTypeDef {
  readonly type: Cpa005RecordType;
  readonly name: string;
  readonly use: string;
  /** Whether the transactions in the record add to the credit or the debit side. Null for A and Z. */
  readonly direction: Cpa005Direction | null;
  /** Which trailer totals the transactions are counted in. Null for A and Z. */
  readonly totals: 'debit' | 'credit' | 'errorCorrectionE' | 'errorCorrectionF' | null;
  /** True for the record types this tool checks field by field. */
  readonly fullyValidated: boolean;
}

export const CPA005_RECORD_TYPES: readonly Cpa005RecordTypeDef[] = [
  { type: 'A', name: 'Header', use: 'File identification: originator, file creation number and date, destination data centre, currency. First record, once.', direction: null, totals: null, fullyValidated: true },
  { type: 'C', name: 'Credit', use: 'Direct deposits: money paid into the payee’s account.', direction: 'credit', totals: 'credit', fullyValidated: true },
  { type: 'D', name: 'Debit', use: 'Pre-authorized debits: money collected from the payor’s account.', direction: 'debit', totals: 'debit', fullyValidated: true },
  { type: 'E', name: 'Error correction of a credit', use: 'Reverses an earlier C record. The reversal itself is a debit.', direction: 'debit', totals: 'errorCorrectionE', fullyValidated: false },
  { type: 'F', name: 'Error correction of a debit', use: 'Reverses an earlier D record. The reversal itself is a credit.', direction: 'credit', totals: 'errorCorrectionF', fullyValidated: false },
  { type: 'I', name: 'Returned credit', use: 'A C or F item sent back by the receiving institution. Seen in files exchanged between institutions.', direction: 'credit', totals: 'credit', fullyValidated: false },
  { type: 'J', name: 'Returned debit', use: 'A D or E item sent back by the receiving institution. Seen in files exchanged between institutions.', direction: 'debit', totals: 'debit', fullyValidated: false },
  { type: 'Z', name: 'Trailer', use: 'Control totals: number and value of the debits, credits and error corrections. Last record, once.', direction: null, totals: null, fullyValidated: true },
];

const RECORD_TYPE_MAP: ReadonlyMap<string, Cpa005RecordTypeDef> = new Map(CPA005_RECORD_TYPES.map((r) => [r.type, r]));

export function getCpa005RecordType(type: string): Cpa005RecordTypeDef | undefined {
  return RECORD_TYPE_MAP.get(type);
}

/** Record types of the 208-character notice-of-change file, which is a separate file. */
export const CPA005_NOTICE_OF_CHANGE_TYPES: readonly string[] = ['S', 'U', 'V'];

/* ----------------------------- Transaction codes ----------------------------- */

export type Cpa005CodeCategory =
  | 'pre-authorized'
  | 'federal-government'
  | 'provincial-government'
  | 'inter-institution'
  | 'commercial-pad';

export interface Cpa005TransactionCodeDef {
  readonly code: string;
  readonly name: string;
  readonly category: Cpa005CodeCategory;
  /** True for the codes marked "for debit transactions only". */
  readonly debitOnly: boolean;
}

type CodeRow = readonly [code: number, name: string];

const PRE_AUTHORIZED: readonly CodeRow[] = [
  [200, 'Payroll Deposit'], [201, 'Special Payroll'], [202, 'Vacation Payroll'], [203, 'Overtime Payroll'],
  [204, 'Advance Payroll'], [205, 'Commission Payroll'], [206, 'Bonus Payroll'], [207, 'Adjustment Payroll'],
  [230, 'Pension'], [231, 'Federal Pension'], [232, 'Provincial Pension'], [233, 'Private Pension'],
  [240, 'Annuity'],
  [250, 'Dividend'], [251, 'Common Dividend'], [252, 'Preferred Dividend'],
  [260, 'Investment'], [261, 'Mutual Funds'], [265, 'Spousal RSP Contribution'], [266, 'RESP Contribution'],
  [271, 'RSP Contribution'], [272, 'Retirement Income Fund'], [273, 'Tax Free Savings Account'], [274, 'RDSP Contribution'],
  [280, 'Interest'], [281, 'Lottery Prize Payment'],
  [330, 'Insurance'], [331, 'Life Insurance'], [332, 'Auto Insurance'], [333, 'Property Insurance'],
  [334, 'Casualty Insurance'], [335, 'Mortgage Insurance'], [336, 'Health/Dental Claim Insurance'],
  [350, 'Loans'], [351, 'Personal Loans'], [352, 'Dealer Plan Loans'], [353, 'Farm Improvement Loans'],
  [354, 'Home Improvement Loans'], [355, 'Term Loans'], [356, 'Insurance Loans'],
  [370, 'Mortgage'], [371, 'Residential Mortgage'], [372, 'Commercial Mortgage'], [373, 'Farm Mortgage'],
  [380, 'Taxes'], [381, 'Income Taxes'], [382, 'Sales Taxes'], [383, 'Corporate Taxes'],
  [384, 'School Taxes'], [385, 'Property Taxes'], [386, 'Water Taxes'],
  [400, 'Rent/Leases'], [401, 'Residential Rent/Leases'], [402, 'Commercial Rent/Leases'],
  [403, 'Equipment Rent/Leases'], [404, 'Automobile Rent/Leases'], [405, 'Appliance Rent/Leases'],
  [420, 'Cash Management'],
  [430, 'Bill Payment'], [431, 'Telephone Bill Payment'], [432, 'Gasoline Bill Payment'], [433, 'Hydro Bill Payment'],
  [434, 'Cable Bill Payment'], [435, 'Fuel Bill Payment'], [436, 'Utility Bill Payment'],
  [437, 'Internet Access Payment'], [438, 'Water Bill Payment'], [439, 'Auto Payment'],
  [450, 'Miscellaneous Payments'], [451, 'Customer Cheques'], [452, 'Expense Payment'],
  [453, 'Bill Payment Error Correction'], [460, 'Accounts Payable'], [470, 'Fees/Dues'], [480, 'Donations'],
];

const FEDERAL: readonly CodeRow[] = [
  [300, 'Federal Payment'], [301, 'Agri Stabilization'], [302, 'AgriInvest'], [303, 'HRDC Training'],
  [308, 'Canada Child Benefit'], [309, 'Canada Essentials Benefit'], [310, 'Canada Pension Plan'],
  [311, 'Old Age Security'], [312, 'War Veterans’ Allowance'], [313, 'Veterans Affairs'],
  [315, 'Public Service Superannuation'], [316, 'Canadian Forces Superannuation'], [317, 'Tax Refund'],
  [318, 'Employment Insurance'], [319, 'Pre-authorized debit to the federal tax authority'], [320, 'Student Loan'],
  [321, 'Canada Savings Bond Interest'], [322, 'External Affairs'], [323, 'Savings Plan'], [324, 'Access Grants'],
  [325, 'Canada Carbon Rebate'], [326, 'Canada Dental Benefit'], [327, 'Canada Workers Benefit'],
  [328, 'Canada Disability Benefit'],
];

const PROVINCIAL: readonly CodeRow[] = [
  [600, 'Provincial/Local Government Payment'], [601, 'Family Support Plan'], [602, 'Housing Allowance'],
  [603, 'Income Security Benefits'], [604, 'Family Benefits'], [605, 'Provincial/Territorial'],
  [606, 'Workers’ Compensation Board'], [607, 'Employment Assistance Allowance'],
  [608, 'Automobile Insurance Plan'], [609, 'Health Care Premium'], [610, 'Offences and Fines'],
  [611, 'Disability Payment'], [612, 'Parental Insurance'], [613, 'Student Loan'], [614, 'Grant/Bursary'],
  [615, 'Solidarity Tax Credit'], [616, 'Children Assistance'], [617, 'Tax Refund'],
];

const COMMERCIAL_PAD: readonly CodeRow[] = [
  [700, 'Business PAD'], [701, 'Commercial Investments'], [702, 'Commercial Insurance'],
  [703, 'Commercial Auto Insurance'], [704, 'Commercial Property Insurance'], [705, 'Commercial Casualty Insurance'],
  [706, 'Commercial Mortgage Insurance'], [707, 'Commercial Loans'], [708, 'Commercial Mortgage'],
  [709, 'Commercial Taxes'], [710, 'Commercial Income Taxes'], [711, 'Commercial Sales Taxes'],
  [712, 'Commercial GST'], [713, 'Commercial Property Taxes'], [714, 'Commercial Rent/Lease'],
  [715, 'Commercial Equipment Rent/Lease'], [716, 'Commercial Automobile Rent/Lease'],
  [717, 'Commercial Cash Management'], [718, 'Commercial Bill Payment'], [719, 'Commercial Telephone Bill Payment'],
  [720, 'Commercial Gasoline Bill Payment'], [721, 'Commercial Hydro Bill Payment'],
  [722, 'Commercial Cable Bill Payment'], [723, 'Commercial Fuel Bill Payment'],
  [724, 'Commercial Utility Bill Payment'], [725, 'Commercial Internet Bill Payment'],
  [726, 'Commercial Water Bill Payment'], [727, 'Commercial Auto Payment'], [728, 'Commercial Expense Payment'],
  [729, 'Commercial Accounts Payable'], [730, 'Commercial Fees/Dues'], [731, 'Commercial Creditor Insurance'],
];

/** The two codes the standard marks as for debit transactions only. */
const DEBIT_ONLY = new Set(['319', '650']);

function defs(rows: readonly CodeRow[], category: Cpa005CodeCategory): Cpa005TransactionCodeDef[] {
  return rows.map(([code, name]) => ({ code: String(code), name, category, debitOnly: DEBIT_ONLY.has(String(code)) }));
}

/** Every transaction code listed in Standard 007 (as amended to July 2026), in ascending order. */
export const CPA005_TRANSACTION_CODES: readonly Cpa005TransactionCodeDef[] = [
  ...defs(PRE_AUTHORIZED, 'pre-authorized'),
  ...defs(FEDERAL, 'federal-government'),
  ...defs(PROVINCIAL, 'provincial-government'),
  ...defs([[650, 'Inter-FI Funds Transfer Debit']], 'inter-institution'),
  ...defs(COMMERCIAL_PAD, 'commercial-pad'),
].sort((a, b) => Number(a.code) - Number(b.code));

const TRANSACTION_CODE_MAP: ReadonlyMap<string, Cpa005TransactionCodeDef> = new Map(
  CPA005_TRANSACTION_CODES.map((t) => [t.code, t]),
);

export function getCpa005TransactionCode(code: string): Cpa005TransactionCodeDef | undefined {
  return TRANSACTION_CODE_MAP.get(code);
}

export interface Cpa005CodeRangeDef {
  readonly from: number;
  readonly to: number;
  readonly label: string;
  /** True when an ordinary business originator is not expected to use codes in this range. */
  readonly restricted: boolean;
}

/** The ranges the standard divides the three-digit codes into. */
export const CPA005_CODE_RANGES: readonly Cpa005CodeRangeDef[] = [
  { from: 0, to: 149, label: 'Unassigned', restricted: true },
  { from: 150, to: 199, label: 'Reserved for paper (MICR) items', restricted: true },
  { from: 200, to: 299, label: 'Pre-authorized transactions', restricted: false },
  { from: 300, to: 329, label: 'Federal government use only', restricted: true },
  { from: 330, to: 599, label: 'Pre-authorized transactions', restricted: false },
  { from: 600, to: 620, label: 'Provincial and local government use only', restricted: true },
  { from: 621, to: 649, label: 'Unassigned', restricted: true },
  { from: 650, to: 650, label: 'Transfers between financial institutions (debit only)', restricted: true },
  { from: 651, to: 699, label: 'Unassigned', restricted: true },
  { from: 700, to: 749, label: 'Commercial pre-authorized debits', restricted: false },
  { from: 750, to: 899, label: 'Internal use by the clearing institutions', restricted: true },
  { from: 900, to: 999, label: 'Return reasons (never on an originated transaction)', restricted: true },
];

export function getCpa005CodeRange(code: string): Cpa005CodeRangeDef | undefined {
  if (!/^\d{3}$/.test(code)) return undefined;
  const n = Number(code);
  return CPA005_CODE_RANGES.find((r) => n >= r.from && n <= r.to);
}

/** Return reason codes (the 900 series), for display of I and J records. */
export const CPA005_RETURN_REASON_CODES: readonly { readonly code: string; readonly name: string }[] = [
  { code: '900', name: 'Edit Reject' },
  { code: '901', name: 'Not sufficient funds (debit only)' },
  { code: '902', name: 'Account not found' },
  { code: '903', name: 'Payment stopped or recalled' },
  { code: '905', name: 'Account closed' },
  { code: '907', name: 'No debit allowed' },
  { code: '908', name: 'Funds not cleared (debit only)' },
  { code: '909', name: 'Currency/account mismatch' },
  { code: '910', name: 'Payor/payee deceased' },
  { code: '911', name: 'Account frozen' },
  { code: '912', name: 'Invalid or incorrect account number' },
  { code: '914', name: 'Incorrect payor/payee name' },
  { code: '915', name: 'No agreement existed' },
  { code: '916', name: 'Not according to agreement (personal)' },
  { code: '917', name: 'Agreement revoked (personal)' },
  { code: '918', name: 'No confirmation or pre-notification (personal)' },
  { code: '919', name: 'Not according to agreement (business)' },
  { code: '920', name: 'Agreement revoked (business)' },
  { code: '921', name: 'No confirmation or pre-notification (business)' },
  { code: '922', name: 'Customer initiated return (credit only)' },
  { code: '990', name: 'Institution in default' },
];

/** Plain-language label for a transaction type, for tables. */
export function cpa005TransactionTypeLabel(code: string): string {
  const known = getCpa005TransactionCode(code);
  if (known) return known.name;
  const ret = CPA005_RETURN_REASON_CODES.find((r) => r.code === code);
  if (ret) return `Return: ${ret.name}`;
  if (code.trim() === '') return 'Blank (bank default)';
  return 'Unknown transaction code';
}

/* -------------------------------- Data centres ------------------------------- */

export interface Cpa005DataCentreDef {
  readonly code: string;
  readonly institution: string;
  readonly location: string;
}

/**
 * Destination data centre codes as published in two public customer guides.
 * Other institutions' codes were not collected: an unlisted code is not an
 * error. Always use the code your own institution gives you.
 */
export const CPA005_DATA_CENTRES: readonly Cpa005DataCentreDef[] = [
  { code: '00330', institution: 'RBC', location: 'Halifax' },
  { code: '00310', institution: 'RBC', location: 'Montreal' },
  { code: '00320', institution: 'RBC', location: 'Toronto' },
  { code: '00278', institution: 'RBC', location: 'Regina' },
  { code: '00370', institution: 'RBC', location: 'Winnipeg' },
  { code: '00390', institution: 'RBC', location: 'Calgary' },
  { code: '00300', institution: 'RBC', location: 'Vancouver' },
  { code: '86900', institution: 'Central 1', location: 'Central 1 (British Columbia)' },
  { code: '86920', institution: 'Central 1', location: 'Central 1 (Ontario originators)' },
];

export function getCpa005DataCentre(code: string): Cpa005DataCentreDef | undefined {
  return CPA005_DATA_CENTRES.find((d) => d.code === code);
}

/* ---------------------------------- Presets ---------------------------------- */

export type Cpa005BankPresetId = 'standard' | 'rbc' | 'central1';

export interface Cpa005BankPreset {
  readonly id: Cpa005BankPresetId;
  readonly label: string;
  /** What fills positions 113-1464 of the trailer. */
  readonly trailerFiller: 'spaces' | 'zeros';
  /** What fills the Invalid Data Element I.D. (field 21) of each transaction. */
  readonly invalidDataElement: 'zeros' | 'spaces';
  /** What fills the Item Trace No. (field 09) of each transaction. */
  readonly itemTrace: 'zeros' | 'spaces';
  readonly lineEnding: 'CRLF' | 'LF' | 'none';
  /** True when the institution's guide requires the return institution, transit and account. */
  readonly returnAccountRequired: boolean;
  /** True when the institution's guide describes a routing line before the header for some channels. */
  readonly routingLineMayBeNeeded: boolean;
  readonly notes: string;
}

/**
 * Only the two institutions whose public guides were read have a preset.
 * "standard" follows Payments Canada Standard 005 where it is specific and
 * the more common choice where it is not.
 */
export const CPA005_BANK_PRESETS: readonly Cpa005BankPreset[] = [
  {
    id: 'standard',
    label: 'Standard 005 (generic)',
    trailerFiller: 'spaces',
    invalidDataElement: 'zeros',
    itemTrace: 'zeros',
    lineEnding: 'CRLF',
    returnAccountRequired: false,
    routingLineMayBeNeeded: false,
    notes: 'Follows the national standard. Check your own institution’s guide for the line ending, the return account fields and the data centre code.',
  },
  {
    id: 'rbc',
    label: 'RBC (credit file guide, 2021)',
    trailerFiller: 'zeros',
    invalidDataElement: 'spaces',
    itemTrace: 'zeros',
    lineEnding: 'CRLF',
    returnAccountRequired: false,
    routingLineMayBeNeeded: true,
    notes: 'Zero-filled trailer, blank field 21, return fields reserved. The guide covers credit files only, wants a file creation number different from the previous nine, and for some delivery channels needs a routing line before the header: copy that line from the bank’s own instructions.',
  },
  {
    id: 'central1',
    label: 'Central 1 credit unions (2022 guide)',
    trailerFiller: 'spaces',
    invalidDataElement: 'zeros',
    itemTrace: 'zeros',
    lineEnding: 'CRLF',
    returnAccountRequired: true,
    routingLineMayBeNeeded: false,
    notes: 'Carriage return and line feed after every record; your own branch and account are required in the return fields; payment dates no more than 45 days ahead.',
  },
];

export function getCpa005BankPreset(id: string): Cpa005BankPreset | undefined {
  return CPA005_BANK_PRESETS.find((p) => p.id === id);
}
