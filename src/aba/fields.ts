/**
 * ABA record layouts: the single source of truth for field positions.
 *
 * The ABA file (also called a Cemtex or Direct Entry file) is the format
 * Australian banks accept for bulk payments through the Bulk Electronic
 * Clearing System (BECS). The parser, validator, generator and the reference
 * tables on the website all read these definitions.
 *
 * Positions are 1-based and inclusive, as in the bank guides.
 * Sources and the points on which they differ: docs/aba-sources.md.
 */

export const ABA_RECORD_LENGTH = 120;

/** How a field's content is formatted. */
export type AbaFieldFormat =
  /** Digits only, right-justified, zero-filled. */
  | 'numeric'
  /** BECS character set, left-justified, space-filled. */
  | 'alphanumeric'
  /** Must be left blank. */
  | 'blank'
  /** BSB number: three digits, a hyphen, three digits. */
  | 'bsb'
  /** Account number: digits, hyphens (and, in the industry procedures, letters), right-justified, space-filled. */
  | 'account';

/** M = mandatory, O = optional (may be blank or zero), N/A = filler. */
export type AbaRequirement = 'M' | 'O' | 'N/A';

export interface AbaFieldDef {
  /** Field number within the record, starting at 1. */
  readonly number: number;
  /** Stable machine key, used by the parser and generator. */
  readonly key: string;
  /** Human name, as commonly used in bank guides. */
  readonly name: string;
  /** First character position, 1-based. */
  readonly start: number;
  /** Last character position, 1-based, inclusive. */
  readonly end: number;
  readonly length: number;
  readonly format: AbaFieldFormat;
  readonly requirement: AbaRequirement;
  /** Short description of the expected content, e.g. "DDMMYY". */
  readonly contents: string;
  /** If set, the field must contain exactly this value. */
  readonly literal?: string;
  /** Longer explanation shown in the reference table. */
  readonly notes: string;
}

export type AbaLayoutId = 'descriptive' | 'detail' | 'fileTotal';

export interface AbaRecordLayout {
  readonly id: AbaLayoutId;
  /** The record type in position 1. */
  readonly recordTypeCode: '0' | '1' | '7';
  readonly name: string;
  readonly description: string;
  readonly fields: readonly AbaFieldDef[];
}

type Row = [
  key: string,
  name: string,
  start: number,
  end: number,
  format: AbaFieldFormat,
  requirement: AbaRequirement,
  contents: string,
  notes: string,
  literal?: string,
];

function layout(
  id: AbaLayoutId,
  recordTypeCode: AbaRecordLayout['recordTypeCode'],
  name: string,
  description: string,
  rows: Row[],
): AbaRecordLayout {
  const fields = rows.map(
    (r, i): AbaFieldDef => ({
      number: i + 1,
      key: r[0],
      name: r[1],
      start: r[2],
      end: r[3],
      length: r[3] - r[2] + 1,
      format: r[4],
      requirement: r[5],
      contents: r[6],
      notes: r[7],
      ...(r[8] !== undefined ? { literal: r[8] } : {}),
    }),
  );
  return { id, recordTypeCode, name, description, fields };
}

export const DESCRIPTIVE_RECORD = layout(
  'descriptive',
  '0',
  'Descriptive Record',
  'First record of the file (the header). Says who is sending the file, through which financial institution, what the payments are, and the date they are to be processed.',
  [
    ['recordType', 'Record Type', 1, 1, 'numeric', 'M', '"0"', 'Identifies the Descriptive Record.', '0'],
    ['blank1', 'Blank', 2, 18, 'blank', 'N/A', 'Spaces', 'Seventeen spaces in the standard layout. At least one bank’s own variant puts the funding BSB and account number here; follow your bank’s guide if it says so.'],
    ['reelSequenceNumber', 'Reel Sequence Number', 19, 20, 'numeric', 'M', '"01"', 'A leftover from magnetic tape: the number of the reel, starting at 01. Bank guides ask for 01.'],
    ['financialInstitution', 'User’s Financial Institution', 21, 23, 'alphanumeric', 'M', 'e.g. ANZ, CBA, NAB, WBC', 'The approved three-character abbreviation of the bank the file is lodged with.'],
    ['blank2', 'Blank', 24, 30, 'blank', 'N/A', 'Spaces', 'Seven spaces.'],
    ['userName', 'Name of User Supplying File', 31, 56, 'alphanumeric', 'M', 'Alphanumeric', 'Your organisation’s name as registered with the bank for Direct Entry. Left-justified, space-filled.'],
    ['userId', 'User Identification Number', 57, 62, 'numeric', 'M', '6 digits', 'The Direct Entry User ID (often called the APCA ID) allocated to you through your bank. Right-justified, zero-filled. Some online banking channels tell customers to enter 000000; others reject it.'],
    ['description', 'Description of Entries', 63, 74, 'alphanumeric', 'M', 'e.g. PAYROLL', 'What the payments are, in up to twelve characters. Left-justified, space-filled.'],
    ['processingDate', 'Date to be Processed', 75, 80, 'numeric', 'M', 'DDMMYY', 'The date on which the transactions are to be processed, day first: 15 January 2030 is 150130.'],
    ['blank3', 'Blank', 81, 120, 'blank', 'N/A', 'Spaces', 'Forty spaces in the standard layout. At least one bank’s own variant takes a processing time (HHMM) in positions 81–84.'],
  ],
);

export const DETAIL_RECORD = layout(
  'detail',
  '1',
  'Detail Record',
  'One transaction: the account to credit or debit, the amount, the account name, the reference shown on the statement, and the account the transaction is traced back to.',
  [
    ['recordType', 'Record Type', 1, 1, 'numeric', 'M', '"1"', 'Identifies a Detail Record.', '1'],
    ['bsb', 'BSB Number', 2, 8, 'bsb', 'M', 'NNN-NNN', 'BSB of the account to be credited or debited: three digits, a hyphen in position 5, three digits.'],
    ['accountNumber', 'Account Number', 9, 17, 'account', 'M', 'Up to 9 characters', 'Account to be credited or debited. Right-justified and filled with spaces on the left; must not be all spaces or all zeros. Leading zeros that are part of the number are kept. The industry procedures allow letters, digits and hyphens; some banks accept digits and hyphens only.'],
    ['indicator', 'Indicator', 18, 18, 'alphanumeric', 'O', 'Space, N, T, W, X or Y', 'Normally a space. N = new or changed BSB, account or name details. T = drawing under a Transaction Negotiation Authority. W, X and Y mark dividend and interest payments from which withholding tax was deducted.'],
    ['transactionCode', 'Transaction Code', 19, 20, 'numeric', 'M', '13 or 50–57', '13 for a debit; 50 to 57 for a credit. See the transaction code table.'],
    ['amount', 'Amount', 21, 30, 'numeric', 'M', '$$$$$$$$¢¢', 'Amount in cents with no decimal point, right-justified and zero-filled. Must be greater than zero.'],
    ['accountTitle', 'Title of Account', 31, 62, 'alphanumeric', 'M', 'Alphanumeric', 'Name of the account to be credited or debited. Left-justified, space-filled; must not be blank.'],
    ['lodgementReference', 'Lodgement Reference', 63, 80, 'alphanumeric', 'M', 'Alphanumeric', 'The reference that appears on the account holder’s statement, such as a payroll or invoice number. Left-justified, space-filled.'],
    ['traceBsb', 'Trace Record BSB', 81, 87, 'bsb', 'M', 'NNN-NNN', 'BSB of the account of the user supplying the file (normally your own account), to which a returned transaction is sent back.'],
    ['traceAccountNumber', 'Trace Record Account Number', 88, 96, 'account', 'M', 'Up to 9 characters', 'Account number that goes with the trace BSB. Right-justified, space-filled.'],
    ['remitterName', 'Name of Remitter', 97, 112, 'alphanumeric', 'M', 'Alphanumeric', 'Name of the party the payment comes from (or, for a debit, who is collecting it), as it appears on the other side’s statement. Left-justified, space-filled.'],
    ['withholdingTax', 'Amount of Withholding Tax', 113, 120, 'numeric', 'O', '$$$$$$¢¢', 'Withholding tax in cents, right-justified and zero-filled. All zeros unless the indicator is W, X or Y.'],
  ],
);

export const FILE_TOTAL_RECORD = layout(
  'fileTotal',
  '7',
  'File Total Record',
  'Last record of the file (the trailer). Carries the totals of the detail records and how many there are.',
  [
    ['recordType', 'Record Type', 1, 1, 'numeric', 'M', '"7"', 'Identifies the File Total Record.', '7'],
    ['bsbFiller', 'BSB Format Filler', 2, 8, 'bsb', 'M', '"999-999"', 'Always 999-999.', '999-999'],
    ['blank1', 'Blank', 9, 20, 'blank', 'N/A', 'Spaces', 'Twelve spaces.'],
    ['netTotal', 'File (User) Net Total Amount', 21, 30, 'numeric', 'M', '$$$$$$$$¢¢', 'The difference between the credit total and the debit total, in cents, without a sign. Zero in a balanced file.'],
    ['creditTotal', 'File (User) Credit Total Amount', 31, 40, 'numeric', 'M', '$$$$$$$$¢¢', 'Sum of the amounts of all credit detail records (codes 50–57), in cents.'],
    ['debitTotal', 'File (User) Debit Total Amount', 41, 50, 'numeric', 'M', '$$$$$$$$¢¢', 'Sum of the amounts of all debit detail records (code 13), in cents.'],
    ['blank2', 'Blank', 51, 74, 'blank', 'N/A', 'Spaces', 'Twenty-four spaces.'],
    ['recordCount', 'File (User) Count of Records Type 1', 75, 80, 'numeric', 'M', '6 digits', 'Number of detail (type 1) records in the file, including a balancing entry if there is one. The header and trailer are not counted.'],
    ['blank3', 'Blank', 81, 120, 'blank', 'N/A', 'Spaces', 'Forty spaces.'],
  ],
);

/** The three layouts, in file order. */
export const ABA_LAYOUTS: readonly AbaRecordLayout[] = [DESCRIPTIVE_RECORD, DETAIL_RECORD, FILE_TOTAL_RECORD];

export const ABA_LAYOUTS_BY_ID: Readonly<Record<AbaLayoutId, AbaRecordLayout>> = {
  descriptive: DESCRIPTIVE_RECORD,
  detail: DETAIL_RECORD,
  fileTotal: FILE_TOTAL_RECORD,
};

export function getAbaField(layoutDef: AbaRecordLayout, key: string): AbaFieldDef {
  const def = layoutDef.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in layout "${layoutDef.id}"`);
  return def;
}

/** Slice every field of a layout out of a 120-character line. */
export function extractAbaFields(layoutDef: AbaRecordLayout, line: string): Record<string, string> {
  const padded = line.length >= ABA_RECORD_LENGTH ? line : line.padEnd(ABA_RECORD_LENGTH, ' ');
  const out: Record<string, string> = {};
  for (const def of layoutDef.fields) {
    out[def.key] = padded.slice(def.start - 1, def.end);
  }
  return out;
}
