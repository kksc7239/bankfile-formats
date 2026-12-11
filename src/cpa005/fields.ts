/**
 * CPA 005 record layouts: the single source of truth for field positions.
 *
 * CPA 005 is the name Canadian banks and credit unions use for the file an
 * originator sends for Automated Funds Transfer (AFT, often called EFT):
 * direct deposits and pre-authorized debits. The layout is defined by
 * Payments Canada Standard 005. Every logical record is 1464 characters. A
 * transaction record is a 24-character common part followed by up to six
 * 240-character segments, one transaction per segment.
 *
 * The parser, validator, generator and the reference tables on the website
 * all read these definitions. Positions are 1-based and inclusive.
 * Sources and the points on which they differ: docs/cpa005-sources.md.
 */

export const CPA005_RECORD_LENGTH = 1464;
/** Record type, record count and origination control data: positions 1-24 of a transaction record. */
export const CPA005_COMMON_LENGTH = 24;
export const CPA005_SEGMENT_LENGTH = 240;
export const CPA005_SEGMENTS_PER_RECORD = 6;
/** Length of the notice-of-change records (S, U, V), which travel in a separate file. */
export const CPA005_NOTICE_OF_CHANGE_RECORD_LENGTH = 208;

/** Record types of a 1464-character AFT file. */
export type Cpa005RecordType = 'A' | 'C' | 'D' | 'E' | 'F' | 'I' | 'J' | 'Z';
/** Record types that carry transactions in segments. */
export type Cpa005TransactionRecordType = 'C' | 'D' | 'E' | 'F' | 'I' | 'J';

export const CPA005_TRANSACTION_RECORD_TYPES: readonly Cpa005TransactionRecordType[] = ['C', 'D', 'E', 'F', 'I', 'J'];

/** How a field's content is formatted. */
export type Cpa005FieldFormat =
  /** Digits only, right-justified, zero-filled. */
  | 'numeric'
  /** Text, space-filled. The standard does not require a justification. */
  | 'alphanumeric'
  /** Reserved for future use. */
  | 'filler'
  /** 0YYDDD: a zero, the last two digits of the year, the day number within the year. */
  | 'date'
  /** 0IIITTTTT: a zero, the three-digit institution number, the five-digit branch transit number. */
  | 'institution'
  /** Account number: up to twelve characters, space-filled. */
  | 'account';

/** M = mandatory, O = optional, B = content decided by the bank, N/A = filler. */
export type Cpa005Requirement = 'M' | 'O' | 'B' | 'N/A';

/**
 * How far the definition is agreed between the sources:
 * - confirmed: the national standard and the bank guides agree on position and content
 * - bank-specific: the position is agreed, but what goes in it depends on the bank
 */
export type Cpa005FieldStatus = 'confirmed' | 'bank-specific';

export interface Cpa005FieldDef {
  /** Data element number as used in the standard, e.g. "05". */
  readonly number: string;
  /** Stable machine key, used by the parser and generator. */
  readonly key: string;
  /** Field name. For segment fields this is the name used in a credit (C) record. */
  readonly name: string;
  /** Names that differ in other record types, e.g. "Due Date" in a debit (D) record. */
  readonly namesByRecordType?: Readonly<Partial<Record<Cpa005TransactionRecordType, string>>>;
  /** First character position, 1-based. For segment fields: the position in segment 1. */
  readonly start: number;
  /** Last character position, 1-based, inclusive. For segment fields: the position in segment 1. */
  readonly end: number;
  readonly length: number;
  readonly format: Cpa005FieldFormat;
  readonly requirement: Cpa005Requirement;
  /** Short description of the expected content, e.g. "0YYDDD". */
  readonly contents: string;
  /** If set, the field must contain exactly this value. */
  readonly literal?: string;
  /** Longer explanation shown in the reference table. */
  readonly notes: string;
  readonly status: Cpa005FieldStatus;
}

export type Cpa005LayoutId = 'header' | 'common' | 'segment' | 'trailer';

export interface Cpa005RecordLayout {
  readonly id: Cpa005LayoutId;
  /** Record types (position 1) this layout applies to. */
  readonly recordTypes: readonly Cpa005RecordType[];
  readonly name: string;
  readonly description: string;
  /** First and last position covered by the fields. */
  readonly start: number;
  readonly end: number;
  readonly fields: readonly Cpa005FieldDef[];
}

type Row = [
  number: string,
  key: string,
  name: string,
  start: number,
  end: number,
  format: Cpa005FieldFormat,
  requirement: Cpa005Requirement,
  contents: string,
  notes: string,
  extra?: {
    literal?: string;
    status?: Cpa005FieldStatus;
    names?: Partial<Record<Cpa005TransactionRecordType, string>>;
  },
];

function layout(
  id: Cpa005LayoutId,
  recordTypes: readonly Cpa005RecordType[],
  name: string,
  description: string,
  rows: Row[],
): Cpa005RecordLayout {
  const fields = rows.map((r): Cpa005FieldDef => {
    const extra = r[9] ?? {};
    return {
      number: r[0],
      key: r[1],
      name: r[2],
      start: r[3],
      end: r[4],
      length: r[4] - r[3] + 1,
      format: r[5],
      requirement: r[6],
      contents: r[7],
      notes: r[8],
      status: extra.status ?? 'confirmed',
      ...(extra.literal !== undefined ? { literal: extra.literal } : {}),
      ...(extra.names !== undefined ? { namesByRecordType: extra.names } : {}),
    };
  });
  return { id, recordTypes, name, description, start: fields[0]!.start, end: fields[fields.length - 1]!.end, fields };
}

export const CPA005_HEADER_RECORD = layout(
  'header',
  ['A'],
  'Logical Record Type A (header)',
  'First record of the file, exactly once. Says who is sending the file, its sequence number and creation date, the bank data centre it is going to and the currency of every transaction in it.',
  [
    ['01', 'recordType', 'Logical Record Type ID', 1, 1, 'alphanumeric', 'M', '"A"', 'Identifies the header record.', { literal: 'A' }],
    ['02', 'recordCount', 'Logical Record Count', 2, 10, 'numeric', 'M', '"000000001"', 'Position of this record in the file. The header is always record 1; every following record is one higher than the record before it.'],
    ['03', 'originatorId', 'Originator’s ID', 11, 20, 'alphanumeric', 'M', '10 characters', 'The identifier your bank or credit union assigned to you as an originator. Its make-up differs by institution (for example a client number followed by a subsidiary number). In a customer file it must not start with more than four zeros.'],
    ['04', 'fileCreationNumber', 'File Creation No.', 21, 24, 'numeric', 'M', '0001-9999', 'A sequence number that goes up by one with every file you create and rolls over from 9999 to 0001, so that the bank can tell if a file is missing or was sent twice. At least one bank asks for the word TEST here in a test file.'],
    ['05', 'creationDate', 'Creation Date', 25, 30, 'date', 'M', '0YYDDD', 'The date the file was created: a zero, the two-digit year and the day number within the year. 15 January 2030 is 030015. A file whose creation date is more than seven days old may be rejected.'],
    ['06', 'destinationDataCentre', 'Destination Data Centre', 31, 35, 'numeric', 'M', '5 digits', 'The code of the data centre the file is delivered to. Your bank tells you which code to use.', { status: 'bank-specific' }],
    ['07', 'communicationArea', 'Reserved Customer-Direct Clearer Communication Area', 36, 55, 'alphanumeric', 'B', 'Spaces', 'Twenty positions kept for arrangements between a customer and its bank. Leave them blank unless your bank tells you to put something here.', { status: 'bank-specific' }],
    ['08', 'currency', 'Currency Code Identifier', 56, 58, 'alphanumeric', 'M', '"CAD" or "USD"', 'CAD for a Canadian-dollar file, USD for a U.S.-dollar file. One file carries one currency. At least one bank lets the field be blank and then applies the currency of the service.'],
    ['09', 'filler', 'Filler', 59, 1464, 'filler', 'N/A', 'Spaces', 'The rest of the 1464 characters, all spaces.'],
  ],
);

export const CPA005_TRANSACTION_COMMON = layout(
  'common',
  ['C', 'D', 'E', 'F', 'I', 'J'],
  'Transaction record: common part',
  'The first 24 characters of every transaction record. They are followed by up to six 240-character segments, each holding one transaction.',
  [
    ['01', 'recordType', 'Logical Record Type ID', 1, 1, 'alphanumeric', 'M', '"C" or "D"', 'C for credits (direct deposits), D for pre-authorized debits. E and F reverse earlier C and D records; I and J are returned items exchanged between institutions.'],
    ['02', 'recordCount', 'Logical Record Count', 2, 10, 'numeric', 'M', '9 digits', 'One higher than the Logical Record Count of the record before. It counts records, not transactions: a record with six segments still adds one.'],
    ['03', 'originationControlData', 'Origination Control Data', 11, 24, 'alphanumeric', 'M', 'Same as header 11-24', 'The Originator’s ID and File Creation No. exactly as they appear in positions 11-24 of the header record.'],
  ],
);

const PAYOR_NAMES = { D: 'Payor Account No.', F: 'Payor Account No.', J: 'Payor Account No.' } as const;

/**
 * One 240-character segment. Positions are those of segment 1 (25-264);
 * use cpa005SegmentPosition() for segments 2 to 6, which have the same format.
 */
export const CPA005_TRANSACTION_SEGMENT = layout(
  'segment',
  ['C', 'D', 'E', 'F', 'I', 'J'],
  'Transaction record: segment',
  'One transaction. A record holds up to six segments of 240 characters; segment n starts at position 25 + 240 x (n - 1). Unused segments are all spaces, and once a segment is blank every later segment in that record is blank too.',
  [
    ['04', 'transactionType', 'Transaction Type', 25, 27, 'numeric', 'M', '3 digits', 'The three-digit code that says what kind of payment this is, for example 200 for payroll or 430 for a bill payment. See the transaction code table. At least one bank lets it be blank and applies a default.'],
    ['05', 'amount', 'Amount', 28, 37, 'numeric', 'M', '$$$$$$$$¢¢', 'Amount in cents with no decimal point, right-justified and zero-filled. Must be greater than zero. The largest amount is 99,999,999.99.'],
    ['06', 'date', 'Date Funds to be Available', 38, 43, 'date', 'M', '0YYDDD', 'For a credit, the date the money is to be available to the payee; for a debit, the date the payor’s account is to be charged. A zero, the two-digit year and the day number within the year.', { names: { D: 'Due Date', F: 'Due Date', J: 'Due Date' } }],
    ['07', 'institutionId', 'Institutional Identification No.', 44, 52, 'institution', 'M', '0IIITTTTT', 'Where the other party’s account is held: a zero, the three-digit institution number and the five-digit branch transit number. On a cheque the same numbers are printed the other way round, transit first.'],
    ['08', 'accountNumber', 'Payee Account No.', 53, 64, 'account', 'M', 'Up to 12 characters', 'The account to be credited or debited. Must not be blank. The standard allows embedded blanks and dashes and does not require a justification; bank guides ask for digits only, left-justified and space-filled.', { names: PAYOR_NAMES }],
    ['09', 'itemTraceNumber', 'Item Trace No.', 65, 86, 'numeric', 'B', 'Zeros', 'A unique number the bank assigns to each transaction for tracing. In a file sent by a customer the bank guides ask for zeros (one also accepts spaces).', { status: 'bank-specific' }],
    ['10', 'storedTransactionType', 'Stored Transaction Type', 87, 89, 'numeric', 'M', '"000"', 'Zeros when a transaction is first presented. On a returned item it holds the transaction type of the original.'],
    ['11', 'originatorShortName', 'Originator’s Short Name', 90, 104, 'alphanumeric', 'M', 'Up to 15 characters', 'Your organisation’s name shortened to 15 characters. The receiving institution may print it on the other party’s statement. At least one bank lets it be blank and takes the name from your profile.'],
    ['12', 'payeeName', 'Payee Name', 105, 134, 'alphanumeric', 'M', 'Up to 30 characters', 'Name of the account holder being paid or debited. Must not be blank.', { names: { D: 'Payor Name', F: 'Payor Name', J: 'Payor Name' } }],
    ['13', 'originatorLongName', 'Originator’s Long Name', 135, 164, 'alphanumeric', 'M', 'Up to 30 characters', 'Your organisation’s name in up to 30 characters.'],
    ['14', 'userId', 'Originating Direct Clearer’s User’s ID', 165, 174, 'alphanumeric', 'O', '10 characters', 'The identifier your bank gave you. In a customer file the bank guides ask for the same value as the Originator’s ID in the header.'],
    ['15', 'crossReference', 'Originator’s Cross Reference No.', 175, 193, 'alphanumeric', 'O', 'Up to 19 characters', 'Your own reference for the transaction, such as an employee, invoice or policy number. Optional.'],
    ['16', 'returnInstitutionId', 'Institutional ID Number for Returns', 194, 202, 'institution', 'B', '0IIITTTTT or zeros', 'Institution and transit of the account that returned items go back to, in the same 0IIITTTTT form. Some institutions require your own branch here; others reserve the field and ask for zeros.', { status: 'bank-specific', names: { I: 'Stored Institutional Identification Number', J: 'Stored Institutional Identification Number' } }],
    ['17', 'returnAccountNumber', 'Account No. for Returns', 203, 214, 'account', 'B', 'Up to 12 characters or spaces', 'The account that returned items go back to, normally your own. Required by some institutions and reserved (blank) by others.', { status: 'bank-specific', names: { I: 'Original Account Number', J: 'Original Account Number' } }],
    ['18', 'sundryInformation', 'Originator’s Sundry Information', 215, 229, 'alphanumeric', 'O', 'Up to 15 characters', 'Extra information for the other party, such as a pay period or billing period. Optional.'],
    ['19', 'filler', 'Filler', 230, 251, 'filler', 'N/A', 'Spaces', 'Twenty-two spaces in C and D records. In E, F, I and J records these positions hold the item trace number of the original transaction.', { names: { E: 'Stored Item Trace No.', F: 'Stored Item Trace No.', I: 'Stored Item Trace No.', J: 'Stored Item Trace No.' } }],
    ['20', 'settlementCode', 'Originator-Direct Clearer Settlement Code', 252, 253, 'alphanumeric', 'B', 'Spaces', 'Two positions a bank may use to identify how the originator settles. Leave them blank unless your bank tells you otherwise.', { status: 'bank-specific' }],
    ['21', 'invalidDataElementId', 'Invalid Data Element I.D.', 254, 264, 'numeric', 'M', 'Zeros', 'Zeros when a transaction is first presented; used only on rejected items to say which fields were wrong. At least one bank marks the field as reserved and blank, so zeros or spaces are both seen.'],
  ],
);

export const CPA005_TRAILER_RECORD = layout(
  'trailer',
  ['Z'],
  'Logical Record Type Z (trailer)',
  'Last record of the file, exactly once. Carries the number and total value of the debit and credit transactions, which the bank compares with what it counted itself.',
  [
    ['01', 'recordType', 'Logical Record Type ID', 1, 1, 'alphanumeric', 'M', '"Z"', 'Identifies the trailer record.', { literal: 'Z' }],
    ['02', 'recordCount', 'Logical Record Count', 2, 10, 'numeric', 'M', '9 digits', 'One higher than the record before, which makes it the number of records in the file including the header and this trailer.'],
    ['03', 'originationControlData', 'Origination Control Data', 11, 24, 'alphanumeric', 'M', 'Same as header 11-24', 'The Originator’s ID and File Creation No. exactly as in positions 11-24 of the header record.'],
    ['04', 'debitTotalValue', 'Total Value of Debit Transactions "D" and "J"', 25, 38, 'numeric', 'M', '$$$$$$$$$$$$¢¢', 'Sum of the Amount fields of every used segment in D (and J) records, in cents. Zeros when the file has no debits.'],
    ['05', 'debitTotalCount', 'Total Number of Debit Transactions "D" and "J"', 39, 46, 'numeric', 'M', '8 digits', 'Number of used segments in D (and J) records. It counts transactions, not records.'],
    ['06', 'creditTotalValue', 'Total Value of Credit Transactions "C" and "I"', 47, 60, 'numeric', 'M', '$$$$$$$$$$$$¢¢', 'Sum of the Amount fields of every used segment in C (and I) records, in cents. Zeros when the file has no credits.'],
    ['07', 'creditTotalCount', 'Total Number of Credit Transactions "C" and "I"', 61, 68, 'numeric', 'M', '8 digits', 'Number of used segments in C (and I) records.'],
    ['08', 'errorCorrectionETotalValue', 'Total Value of Error Corrections "E"', 69, 82, 'numeric', 'M', 'Zeros', 'Sum of the amounts in E records (reversals of credits). Zeros in a file of ordinary credits and debits.'],
    ['09', 'errorCorrectionETotalCount', 'Total Number of Error Corrections "E"', 83, 90, 'numeric', 'M', 'Zeros', 'Number of transactions in E records. Zeros in a file of ordinary credits and debits.'],
    ['10', 'errorCorrectionFTotalValue', 'Total Value of Error Corrections "F"', 91, 104, 'numeric', 'M', 'Zeros', 'Sum of the amounts in F records (reversals of debits). Zeros in a file of ordinary credits and debits.'],
    ['11', 'errorCorrectionFTotalCount', 'Total Number of Error Corrections "F"', 105, 112, 'numeric', 'M', 'Zeros', 'Number of transactions in F records. Zeros in a file of ordinary credits and debits.'],
    ['12', 'filler', 'Filler', 113, 1464, 'filler', 'N/A', 'Spaces (one bank: zeros)', 'The rest of the 1464 characters. The standard and one credit-union guide fill it with spaces; one bank guide fills it with zeros.', { status: 'bank-specific' }],
  ],
);

/** The four layouts, in file order. A transaction record is the common part plus six segments. */
export const CPA005_LAYOUTS: readonly Cpa005RecordLayout[] = [
  CPA005_HEADER_RECORD,
  CPA005_TRANSACTION_COMMON,
  CPA005_TRANSACTION_SEGMENT,
  CPA005_TRAILER_RECORD,
];

export const CPA005_LAYOUTS_BY_ID: Readonly<Record<Cpa005LayoutId, Cpa005RecordLayout>> = {
  header: CPA005_HEADER_RECORD,
  common: CPA005_TRANSACTION_COMMON,
  segment: CPA005_TRANSACTION_SEGMENT,
  trailer: CPA005_TRAILER_RECORD,
};

export function getCpa005Field(layoutDef: Cpa005RecordLayout, key: string): Cpa005FieldDef {
  const def = layoutDef.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in layout "${layoutDef.id}"`);
  return def;
}

/** The name of a field as it is called in a given record type ("Due Date" in a D record). */
export function cpa005FieldName(def: Cpa005FieldDef, recordType?: string | null): string {
  if (recordType && def.namesByRecordType) {
    const name = def.namesByRecordType[recordType as Cpa005TransactionRecordType];
    if (name !== undefined) return name;
  }
  return def.name;
}

/** First position of segment n (1 to 6) in the 1464-character record. */
export function cpa005SegmentStart(segment: number): number {
  return CPA005_COMMON_LENGTH + 1 + CPA005_SEGMENT_LENGTH * (segment - 1);
}

/** Absolute positions of a segment field in segment n (1 to 6). */
export function cpa005SegmentPosition(def: Cpa005FieldDef, segment: number): { start: number; end: number } {
  const shift = CPA005_SEGMENT_LENGTH * (segment - 1);
  return { start: def.start + shift, end: def.end + shift };
}

/** Position of a segment field counted from the start of its own segment (1 to 240). */
export function cpa005SegmentOffset(def: Cpa005FieldDef): { start: number; end: number } {
  return { start: def.start - CPA005_COMMON_LENGTH, end: def.end - CPA005_COMMON_LENGTH };
}

/**
 * The fields of a whole transaction record as one list, for a reference
 * table: the common part followed by segment 1, with the field names of the
 * given record type.
 */
export function cpa005TransactionFields(recordType: Cpa005TransactionRecordType): Cpa005FieldDef[] {
  return [...CPA005_TRANSACTION_COMMON.fields, ...CPA005_TRANSACTION_SEGMENT.fields].map((def) => ({
    ...def,
    name: cpa005FieldName(def, recordType),
  }));
}

function pad(line: string): string {
  return line.length >= CPA005_RECORD_LENGTH ? line : line.padEnd(CPA005_RECORD_LENGTH, ' ');
}

/** Slice every field of the header, common or trailer layout out of a record. */
export function extractCpa005Fields(layoutDef: Cpa005RecordLayout, line: string): Record<string, string> {
  const padded = pad(line);
  const out: Record<string, string> = {};
  for (const def of layoutDef.fields) out[def.key] = padded.slice(def.start - 1, def.end);
  return out;
}

/** Slice the fields of segment n (1 to 6) out of a transaction record. */
export function extractCpa005SegmentFields(line: string, segment: number): Record<string, string> {
  const padded = pad(line);
  const shift = CPA005_SEGMENT_LENGTH * (segment - 1);
  const out: Record<string, string> = {};
  for (const def of CPA005_TRANSACTION_SEGMENT.fields) out[def.key] = padded.slice(def.start - 1 + shift, def.end + shift);
  return out;
}
