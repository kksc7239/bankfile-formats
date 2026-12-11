/**
 * BAI2 code lists: type code ranges, the few individual type codes this tool
 * names, funds types, group status and as-of-date modifier.
 *
 * Only codes whose meaning is confirmed in docs/bai2-sources.md carry a
 * description. Every other type code is shown by its number: a description is
 * never guessed. Descriptions follow the 2005 BAI code list, which is not the
 * current one.
 */

export type Bai2Direction = 'credit' | 'debit' | '';

export type Bai2TypeCategory =
  /** 001-099: account status (a balance). */
  | 'status'
  /** 100, and 101-399: credit summary and detail. */
  | 'credit'
  /** 400, and 401-699: debit summary and detail. */
  | 'debit'
  /** 700-799: loan summary and detail. The range does not say debit or credit. */
  | 'loan'
  /** 890: non-monetary information. */
  | 'nonMonetary'
  /** 900-919: custom account status. */
  | 'customStatus'
  /** 920-959: custom credit summary and detail. */
  | 'customCredit'
  /** 960-999: custom debit summary and detail. */
  | 'customDebit'
  /** Not three digits, or in no range the specification defines. */
  | 'unknown';

export interface Bai2TypeCodeRange {
  readonly from: number;
  readonly to: number;
  readonly category: Exclude<Bai2TypeCategory, 'unknown'>;
  readonly name: string;
  readonly direction: Bai2Direction;
  /** True if codes in this range are status codes: they belong in a 03 record only and may be signed. */
  readonly isStatus: boolean;
  /** Records in which codes of this range appear. */
  readonly usedIn: readonly ('03' | '16')[];
  /** True if the meaning of codes in this range is agreed between bank and customer. */
  readonly custom: boolean;
}

/** The type code ranges, in ascending order. Gaps (000, 800-889, 891-899) are not defined. */
export const BAI2_TYPE_CODE_RANGES: readonly Bai2TypeCodeRange[] = [
  { from: 1, to: 99, category: 'status', name: 'Account status', direction: '', isStatus: true, usedIn: ['03'], custom: false },
  { from: 100, to: 100, category: 'credit', name: 'Total credits (summary)', direction: 'credit', isStatus: false, usedIn: ['03'], custom: false },
  { from: 101, to: 399, category: 'credit', name: 'Credit summary and detail', direction: 'credit', isStatus: false, usedIn: ['03', '16'], custom: false },
  { from: 400, to: 400, category: 'debit', name: 'Total debits (summary)', direction: 'debit', isStatus: false, usedIn: ['03'], custom: false },
  { from: 401, to: 699, category: 'debit', name: 'Debit summary and detail', direction: 'debit', isStatus: false, usedIn: ['03', '16'], custom: false },
  { from: 700, to: 799, category: 'loan', name: 'Loan summary and detail', direction: '', isStatus: false, usedIn: ['03', '16'], custom: false },
  { from: 890, to: 890, category: 'nonMonetary', name: 'Non-monetary information', direction: '', isStatus: false, usedIn: ['16'], custom: false },
  { from: 900, to: 919, category: 'customStatus', name: 'Custom account status', direction: '', isStatus: true, usedIn: ['03'], custom: true },
  { from: 920, to: 959, category: 'customCredit', name: 'Custom credit summary and detail', direction: 'credit', isStatus: false, usedIn: ['03', '16'], custom: true },
  { from: 960, to: 999, category: 'customDebit', name: 'Custom debit summary and detail', direction: 'debit', isStatus: false, usedIn: ['03', '16'], custom: true },
];

export const BAI2_TYPE_CODE_FORMAT = /^\d{3}$/;

/** The range a type code falls in, or undefined if it is not three digits or is in a gap. */
export function getBai2TypeCodeRange(code: string): Bai2TypeCodeRange | undefined {
  if (!BAI2_TYPE_CODE_FORMAT.test(code)) return undefined;
  const n = Number(code);
  return BAI2_TYPE_CODE_RANGES.find((r) => n >= r.from && n <= r.to);
}

export interface Bai2TypeCode {
  readonly code: string;
  readonly description: string;
}

/**
 * Individual type codes this tool names. Deliberately short: only the codes
 * confirmed in the sources document. Per the 2005 BAI code list.
 */
export const BAI2_TYPE_CODES: readonly Bai2TypeCode[] = [
  { code: '010', description: 'Opening ledger balance' },
  { code: '015', description: 'Closing ledger balance' },
  { code: '040', description: 'Opening available balance' },
  { code: '045', description: 'Closing available balance' },
  { code: '060', description: 'Current available balance' },
  { code: '100', description: 'Total credits' },
  { code: '400', description: 'Total debits' },
  { code: '890', description: 'Non-monetary information' },
];

export const BAI2_TYPE_CODE_LIST_BASIS = 'per the 2005 BAI code list';

export const BAI2_CODE_OPENING_LEDGER = '010';
export const BAI2_CODE_CLOSING_LEDGER = '015';
export const BAI2_CODE_TOTAL_CREDITS = '100';
export const BAI2_CODE_TOTAL_DEBITS = '400';
export const BAI2_CODE_NON_MONETARY = '890';

const TYPE_CODES_BY_CODE: ReadonlyMap<string, Bai2TypeCode> = new Map(BAI2_TYPE_CODES.map((c) => [c.code, c]));

export function getBai2TypeCode(code: string): Bai2TypeCode | undefined {
  return TYPE_CODES_BY_CODE.get(code);
}

export interface Bai2TypeCodeInfo {
  readonly code: string;
  readonly category: Bai2TypeCategory;
  /** Name of the range, or "" when the code is in no defined range. */
  readonly rangeName: string;
  /** From the range. "" for status, loan, non-monetary and unknown codes. */
  readonly direction: Bai2Direction;
  readonly isStatus: boolean;
  readonly custom: boolean;
  /** Description of the individual code, or null when this tool does not name it. */
  readonly description: string | null;
  /** What to show for the code: its description, or "Type code NNN" when it is not named. */
  readonly label: string;
}

/** Everything this tool knows about a type code. Never guesses a description. */
export function describeBai2TypeCode(code: string): Bai2TypeCodeInfo {
  const range = getBai2TypeCodeRange(code);
  const known = getBai2TypeCode(code);
  return {
    code,
    category: range ? range.category : 'unknown',
    rangeName: range ? range.name : '',
    direction: range ? range.direction : '',
    isStatus: range ? range.isStatus : false,
    custom: range ? range.custom : false,
    description: known ? known.description : null,
    label: known ? known.description : code === '' ? '' : `Type code ${code}`,
  };
}

/* ---------------------------------- funds type --------------------------------- */

export type Bai2FundsTypeCode = 'Z' | '0' | '1' | '2' | 'V' | 'S' | 'D';

export interface Bai2FundsTypeDef {
  readonly code: Bai2FundsTypeCode;
  readonly name: string;
  /** The fields that follow the code, in words. */
  readonly extraFields: string;
  /** Number of fields that follow the code; null when it depends on the content (D). */
  readonly extraFieldCount: number | null;
}

export const BAI2_FUNDS_TYPES: readonly Bai2FundsTypeDef[] = [
  { code: 'Z', name: 'Unknown (the default)', extraFields: 'None', extraFieldCount: 0 },
  { code: '0', name: 'Immediate availability', extraFields: 'None', extraFieldCount: 0 },
  { code: '1', name: 'One-day availability', extraFields: 'None', extraFieldCount: 0 },
  { code: '2', name: 'Two-or-more-days availability', extraFields: 'None', extraFieldCount: 0 },
  { code: 'V', name: 'Value dated', extraFields: 'Value date (YYMMDD), then value time (HHMM, may be empty)', extraFieldCount: 2 },
  { code: 'S', name: 'Distributed availability', extraFields: 'Three amounts: immediate, one-day, two-or-more-day', extraFieldCount: 3 },
  { code: 'D', name: 'Distributed availability', extraFields: 'The number of distributions, then that many pairs of days and amount', extraFieldCount: null },
];

export function getBai2FundsType(code: string): Bai2FundsTypeDef | undefined {
  return BAI2_FUNDS_TYPES.find((f) => f.code === code);
}

/* ------------------------------ header code values ----------------------------- */

export interface Bai2CodeValue {
  readonly value: string;
  readonly name: string;
}

export const BAI2_GROUP_STATUSES: readonly Bai2CodeValue[] = [
  { value: '1', name: 'Update' },
  { value: '2', name: 'Deletion' },
  { value: '3', name: 'Correction' },
  { value: '4', name: 'Test only' },
];

export const BAI2_AS_OF_DATE_MODIFIERS: readonly Bai2CodeValue[] = [
  { value: '1', name: 'Interim previous-day data' },
  { value: '2', name: 'Final previous-day data' },
  { value: '3', name: 'Interim same-day data' },
  { value: '4', name: 'Final same-day data' },
];

export function getBai2GroupStatus(value: string): Bai2CodeValue | undefined {
  return BAI2_GROUP_STATUSES.find((s) => s.value === value);
}

export function getBai2AsOfDateModifier(value: string): Bai2CodeValue | undefined {
  return BAI2_AS_OF_DATE_MODIFIERS.find((s) => s.value === value);
}

export interface Bai2Version {
  readonly value: string;
  readonly name: string;
}

/** Values of the version number in the 01 record. This tool reads 2, and reads the BAI2 records of 3. */
export const BAI2_VERSIONS: readonly Bai2Version[] = [
  { value: '2', name: 'BAI2' },
  { value: '3', name: 'BTRS (the successor standard)' },
];

/** Record codes that BTRS adds to BAI2. Shown raw, not interpreted. */
export const BTRS_ONLY_RECORD_CODES: readonly string[] = ['89', '90'];
