/**
 * BAI2 record grammar: the single source of truth for the fields of each record.
 *
 * BAI2 (the BAI Cash Management Balance Reporting Specification, Version 2) is
 * a delimited format, not a fixed-width one: fields are separated by commas
 * and a record that does not end in free text is closed by a slash. A field
 * is therefore identified by its ordinal position in the logical record, not
 * by character columns. The parser, validator and the reference tables on the
 * website all read these definitions.
 *
 * Sources and the points on which they differ: docs/bai2-sources.md.
 */

export const BAI2_FIELD_DELIMITER = ',';
export const BAI2_RECORD_TERMINATOR = '/';
export const BAI2_CONTINUATION_CODE = '88';

/** How a field's content is formatted. */
export type Bai2FieldFormat =
  /** The two-digit record code. */
  | 'recordCode'
  /** Letters and digits; no comma or slash. Leading zeros are significant. */
  | 'alphanumeric'
  /** Unsigned whole number. */
  | 'numeric'
  /** Date as YYMMDD. */
  | 'date'
  /** Time as HHMM on the 24-hour clock, 0000-2400. */
  | 'time'
  /** Three-letter currency code. */
  | 'currency'
  /** Three-digit type code. */
  | 'typeCode'
  /** Amount with no decimal point; the currency decides the implied decimals. */
  | 'amount'
  /** Funds type: one code, followed by zero or more fields that depend on the code. */
  | 'fundsType'
  /** Free text to the end of the logical record. May contain commas and slashes. */
  | 'text';

/** M = mandatory, O = optional (may be left empty between its delimiters). */
export type Bai2Requirement = 'M' | 'O';

export interface Bai2FieldDef {
  /** Field number within the record, starting at 1 (the record code). */
  readonly number: number;
  /** Stable machine key, used by the parser and validator. */
  readonly key: string;
  readonly name: string;
  readonly format: Bai2FieldFormat;
  readonly requirement: Bai2Requirement;
  /** Short description of the expected content, e.g. "YYMMDD". */
  readonly contents: string;
  /** If set, the field must contain exactly this value. */
  readonly literal?: string;
  /** True for the fields of a 03 record that repeat once per status or summary amount. */
  readonly repeating?: boolean;
  /** Longer explanation shown in the reference table. */
  readonly notes: string;
}

export type Bai2RecordCode = '01' | '02' | '03' | '16' | '49' | '88' | '98' | '99';

export interface Bai2RecordLayout {
  readonly code: Bai2RecordCode;
  readonly name: string;
  readonly description: string;
  /** How a logical record of this type ends. */
  readonly ending: string;
  readonly fields: readonly Bai2FieldDef[];
}

type Row = [
  key: string,
  name: string,
  format: Bai2FieldFormat,
  requirement: Bai2Requirement,
  contents: string,
  notes: string,
  extra?: { literal?: string; repeating?: boolean },
];

function layout(code: Bai2RecordCode, name: string, description: string, ending: string, rows: Row[]): Bai2RecordLayout {
  const fields = rows.map(
    (r, i): Bai2FieldDef => ({
      number: i + 1,
      key: r[0],
      name: r[1],
      format: r[2],
      requirement: r[3],
      contents: r[4],
      notes: r[5],
      ...(r[6]?.literal !== undefined ? { literal: r[6].literal } : {}),
      ...(r[6]?.repeating ? { repeating: true } : {}),
    }),
  );
  return { code, name, description, ending, fields };
}

const SLASH = 'Ends with a slash (/).';

export const BAI2_FILE_HEADER = layout(
  '01',
  'File Header',
  'First record of the file. Says who sent the file, who it is for, and when it was created.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"01"', 'Identifies the File Header.', { literal: '01' }],
    ['senderId', 'Sender Identification', 'alphanumeric', 'M', 'Alphanumeric', 'Identifies the sender of the file, usually the bank. What goes here is agreed between sender and receiver.'],
    ['receiverId', 'Receiver Identification', 'alphanumeric', 'M', 'Alphanumeric', 'Identifies the receiver of the file. What goes here is agreed between sender and receiver.'],
    ['creationDate', 'File Creation Date', 'date', 'M', 'YYMMDD', 'The date the sender created the file.'],
    ['creationTime', 'File Creation Time', 'time', 'M', 'HHMM', 'Time the file was created, 0000 to 2400 on the 24-hour clock. Some processors use 9999 to mean the end of the day.'],
    ['fileId', 'File Identification Number', 'alphanumeric', 'M', 'Assigned by the sender', 'Tells apart several files created on the same date; it must be unique within the creation date.'],
    ['physicalRecordLength', 'Physical Record Length', 'numeric', 'O', 'Number, or empty', 'Number of characters in a physical record when records are fixed length (padded with blanks). Empty means variable-length records.'],
    ['blockSize', 'Block Size', 'numeric', 'O', 'Number, or empty', 'Number of physical records in a block. Usually empty.'],
    ['versionNumber', 'Version Number', 'numeric', 'M', '"2"', 'The version of the specification: 2 for BAI2. Files written to the later BTRS standard carry 3.'],
  ],
);

export const BAI2_GROUP_HEADER = layout(
  '02',
  'Group Header',
  'Starts a group of accounts from one bank with one as-of date. A file holds one or more groups.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"02"', 'Identifies the Group Header.', { literal: '02' }],
    ['ultimateReceiverId', 'Ultimate Receiver Identification', 'alphanumeric', 'O', 'Alphanumeric, or empty', 'The final receiver of this group of data, when that is not the receiver of the file.'],
    ['originatorId', 'Originator Identification', 'alphanumeric', 'M', 'Alphanumeric', 'The bank that holds the accounts in this group.'],
    ['groupStatus', 'Group Status', 'numeric', 'M', '1, 2, 3 or 4', '1 = update, 2 = deletion, 3 = correction, 4 = test only.'],
    ['asOfDate', 'As-of Date', 'date', 'M', 'YYMMDD', 'The date the balances and transactions in the group refer to.'],
    ['asOfTime', 'As-of Time', 'time', 'O', 'HHMM, or empty', 'Time the data refers to, on the 24-hour clock. For reference only.'],
    ['currencyCode', 'Currency Code', 'currency', 'O', 'Three letters, or empty', 'Currency of the amounts in the group. Empty means US dollars (USD). An account can override it.'],
    ['asOfDateModifier', 'As-of-Date Modifier', 'numeric', 'O', '1, 2, 3, 4 or empty', '1 = interim previous-day data, 2 = final previous-day data, 3 = interim same-day data, 4 = final same-day data.'],
  ],
);

export const BAI2_ACCOUNT_IDENTIFIER = layout(
  '03',
  'Account Identifier and Summary/Status',
  'Starts one account and carries its balances (status) and totals (summary). The last four fields repeat once for each status or summary amount, and usually run on into continuation (88) records.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"03"', 'Identifies the Account Identifier.', { literal: '03' }],
    ['accountNumber', 'Customer Account Number', 'alphanumeric', 'M', 'Alphanumeric', 'The account number at the originator bank. Leading zeros are part of the number.'],
    ['currencyCode', 'Currency Code', 'currency', 'O', 'Three letters, or empty', 'Currency of this account. Empty means the currency of the group.'],
    ['typeCode', 'Type Code', 'typeCode', 'O', 'Three digits, or empty', 'Says what the amount is: a status code (a balance, 001-099) or a summary code (a total of credits or debits).', { repeating: true }],
    ['amount', 'Amount', 'amount', 'O', 'Digits; a status amount may start with + or -', 'The balance or total, with no decimal point. Summary amounts are unsigned or positive.', { repeating: true }],
    ['itemCount', 'Item Count', 'numeric', 'O', 'Number, or empty', 'Number of items included in a summary amount. Left empty for status codes.', { repeating: true }],
    ['fundsType', 'Funds Type', 'fundsType', 'O', '0, 1, 2, S, V, D, Z or empty', 'Availability of a summary amount. Depending on the code, more fields follow. Left empty for status codes.', { repeating: true }],
  ],
);

export const BAI2_TRANSACTION_DETAIL = layout(
  '16',
  'Transaction Detail',
  'One transaction on the account named by the 03 record before it.',
  'If the record carries text, it has no closing slash and runs until the next record that is not a continuation (88). With no text it ends ",/" after the customer reference number.',
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"16"', 'Identifies a Transaction Detail record.', { literal: '16' }],
    ['typeCode', 'Type Code', 'typeCode', 'M', 'Three digits', 'A detail type code. The range of the code says whether the transaction is a credit or a debit.'],
    ['amount', 'Amount', 'amount', 'O', 'Digits, or empty', 'Always positive, with no decimal point. The type code, not a sign, gives the direction.'],
    ['fundsType', 'Funds Type', 'fundsType', 'O', '0, 1, 2, S, V, D, Z or empty', 'Availability of the amount. Depending on the code, more fields follow, so the fields after it do not sit at fixed positions.'],
    ['bankReference', 'Bank Reference Number', 'alphanumeric', 'O', 'Alphanumeric, or empty', 'The bank’s reference for the transaction. Cannot contain a comma or a slash.'],
    ['customerReference', 'Customer Reference Number', 'alphanumeric', 'O', 'Alphanumeric, or empty', 'The customer’s reference. For check-related type codes this is the check number.'],
    ['text', 'Text', 'text', 'O', 'Free text, or empty', 'Description of the transaction. May contain commas and slashes but may not begin with one.'],
  ],
);

export const BAI2_CONTINUATION = layout(
  '88',
  'Continuation',
  'Continues the record before it, which can be any record including another continuation. After the code, the content carries on exactly as it would have in the record being continued.',
  'Ends the same way as the record it continues.',
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"88"', 'Identifies a Continuation record.', { literal: '88' }],
    ['continuation', 'Continuation of the preceding record', 'text', 'M', 'Fields or text', 'If the record before ended with a slash, more fields follow here. If it ended inside the text of a transaction, more text follows. Only text may be split across records; other fields may not.'],
  ],
);

export const BAI2_ACCOUNT_TRAILER = layout(
  '49',
  'Account Trailer',
  'Closes an account with a control total and a record count.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"49"', 'Identifies the Account Trailer.', { literal: '49' }],
    ['controlTotal', 'Account Control Total', 'amount', 'M', 'Whole number, may be signed', 'The sum of every Amount field in the 03 record and in all 16 and 88 records of the account. Funds-type amounts and item counts are left out. It is a checking total, not a balance.'],
    ['recordCount', 'Number of Records', 'numeric', 'M', 'Number', 'Number of physical records in the account: the 03, every 16 and 88, and this 49.'],
  ],
);

export const BAI2_GROUP_TRAILER = layout(
  '98',
  'Group Trailer',
  'Closes a group with a control total, the number of accounts and a record count.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"98"', 'Identifies the Group Trailer.', { literal: '98' }],
    ['controlTotal', 'Group Control Total', 'amount', 'M', 'Whole number, may be signed', 'The sum of the account control totals in the group.'],
    ['accountCount', 'Number of Accounts', 'numeric', 'M', 'Number', 'Number of 03 records in the group.'],
    ['recordCount', 'Number of Records', 'numeric', 'M', 'Number', 'Number of physical records in the group: the 02, every 03, 16, 88 and 49, and this 98.'],
  ],
);

export const BAI2_FILE_TRAILER = layout(
  '99',
  'File Trailer',
  'Last record of the file, with a control total, the number of groups and a record count.',
  SLASH,
  [
    ['recordCode', 'Record Code', 'recordCode', 'M', '"99"', 'Identifies the File Trailer.', { literal: '99' }],
    ['controlTotal', 'File Control Total', 'amount', 'M', 'Whole number, may be signed', 'The sum of the group control totals in the file.'],
    ['groupCount', 'Number of Groups', 'numeric', 'M', 'Number', 'Number of 02 records in the file.'],
    ['recordCount', 'Number of Records', 'numeric', 'M', 'Number', 'Number of physical records in the file, including the 01 and this 99.'],
  ],
);

/** The eight record layouts, in the order they appear in a file. */
export const BAI2_LAYOUTS: readonly Bai2RecordLayout[] = [
  BAI2_FILE_HEADER,
  BAI2_GROUP_HEADER,
  BAI2_ACCOUNT_IDENTIFIER,
  BAI2_TRANSACTION_DETAIL,
  BAI2_CONTINUATION,
  BAI2_ACCOUNT_TRAILER,
  BAI2_GROUP_TRAILER,
  BAI2_FILE_TRAILER,
];

export const BAI2_LAYOUTS_BY_CODE: Readonly<Record<Bai2RecordCode, Bai2RecordLayout>> = {
  '01': BAI2_FILE_HEADER,
  '02': BAI2_GROUP_HEADER,
  '03': BAI2_ACCOUNT_IDENTIFIER,
  '16': BAI2_TRANSACTION_DETAIL,
  '88': BAI2_CONTINUATION,
  '49': BAI2_ACCOUNT_TRAILER,
  '98': BAI2_GROUP_TRAILER,
  '99': BAI2_FILE_TRAILER,
};

export function isBai2RecordCode(code: string): code is Bai2RecordCode {
  return Object.prototype.hasOwnProperty.call(BAI2_LAYOUTS_BY_CODE, code);
}

export function getBai2FieldDef(layoutDef: Bai2RecordLayout, key: string): Bai2FieldDef {
  const def = layoutDef.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in record ${layoutDef.code}`);
  return def;
}

/** Number of leading fields of a 03 record that do not repeat (code, account, currency). */
export const BAI2_ACCOUNT_FIXED_FIELDS = BAI2_ACCOUNT_IDENTIFIER.fields.filter((f) => !f.repeating).length;

/**
 * The record structure of a file, for the reference page.
 * min/max are occurrences inside the parent.
 */
export interface Bai2StructureNode {
  readonly code: Bai2RecordCode;
  readonly depth: number;
  readonly occurs: string;
}

export const BAI2_STRUCTURE: readonly Bai2StructureNode[] = [
  { code: '01', depth: 0, occurs: 'once, first' },
  { code: '02', depth: 1, occurs: 'one or more per file' },
  { code: '03', depth: 2, occurs: 'one or more per group' },
  { code: '16', depth: 3, occurs: 'none or more per account' },
  { code: '88', depth: 3, occurs: 'after any record, as often as needed' },
  { code: '49', depth: 2, occurs: 'once per account' },
  { code: '98', depth: 1, occurs: 'once per group' },
  { code: '99', depth: 0, occurs: 'once, last' },
];
