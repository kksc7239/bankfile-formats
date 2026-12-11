/**
 * NACHA record layouts: the single source of truth for field positions.
 *
 * Everything else (parser, validator, generator, and the reference tables on
 * the website) reads these definitions, so a table on the site cannot drift
 * from what the code actually checks.
 *
 * Positions are 1-based and inclusive, as in every published NACHA guide.
 */

export const RECORD_LENGTH = 94;
export const BLOCKING_FACTOR = 10;

/** How a field's content is formatted. */
export type FieldFormat =
  /** Digits only, right-justified, zero-filled. */
  | 'numeric'
  /** Printable ASCII, left-justified, space-filled. */
  | 'alphanumeric'
  /** Reserved: must be left blank by the originator. */
  | 'blank';

/**
 * Field inclusion requirement, as used in NACHA guides:
 * M = Mandatory (operator rejects the entry/batch/file if invalid),
 * R = Required (RDFI may reject or return if missing),
 * O = Optional, N/A = reserved or inserted by the ACH Operator.
 */
export type Requirement = 'M' | 'R' | 'O' | 'N/A';

export interface FieldDef {
  /** Field number within the record, starting at 1. */
  readonly number: number;
  /** Stable machine key, used by the parser and generator. */
  readonly key: string;
  /** Human name as it appears in NACHA guides. */
  readonly name: string;
  /** First character position, 1-based. */
  readonly start: number;
  /** Last character position, 1-based, inclusive. */
  readonly end: number;
  readonly length: number;
  readonly format: FieldFormat;
  readonly requirement: Requirement;
  /** Short description of the expected content, e.g. "YYMMDD". */
  readonly contents: string;
  /** If set, the field must contain exactly this value. */
  readonly literal?: string;
  /** Longer explanation shown in the reference table. */
  readonly notes: string;
}

export type RecordLayoutId =
  | 'fileHeader'
  | 'batchHeader'
  | 'entryDetail'
  | 'addenda'
  | 'batchControl'
  | 'fileControl'
  // Layouts below are parsed for their structurally common fields only.
  | 'iatBatchHeader'
  | 'iatEntryDetail'
  | 'ctxEntryDetail'
  | 'otherAddenda';

export interface RecordLayout {
  readonly id: RecordLayoutId;
  /** The record type code in position 1. */
  readonly recordTypeCode: '1' | '5' | '6' | '7' | '8' | '9';
  readonly name: string;
  readonly description: string;
  readonly fields: readonly FieldDef[];
}

type Row = [
  key: string,
  name: string,
  start: number,
  end: number,
  format: FieldFormat,
  requirement: Requirement,
  contents: string,
  notes: string,
  literal?: string,
];

function layout(
  id: RecordLayoutId,
  recordTypeCode: RecordLayout['recordTypeCode'],
  name: string,
  description: string,
  rows: Row[],
): RecordLayout {
  const fields = rows.map((r, i): FieldDef => {
    const def: FieldDef = {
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
    };
    return def;
  });
  return { id, recordTypeCode, name, description, fields };
}

export const FILE_HEADER = layout(
  'fileHeader',
  '1',
  'File Header Record',
  'First record of the file. Identifies who is sending the file, who it is sent to, and when it was created.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"1"', 'Identifies the File Header Record.', '1'],
    ['priorityCode', 'Priority Code', 2, 3, 'numeric', 'R', '"01"', 'Only "01" is used.', '01'],
    ['immediateDestination', 'Immediate Destination', 4, 13, 'alphanumeric', 'M', 'bTTTTAAAAC', 'Routing number of the institution or ACH Operator receiving the file: a blank followed by the nine-digit routing number. Some banks ask for a leading zero instead of the blank.'],
    ['immediateOrigin', 'Immediate Origin', 14, 23, 'alphanumeric', 'M', 'bTTTTAAAAC or 10-character ID', 'Identifies the sender of the file. Either a blank followed by a nine-digit routing number, or a ten-character identifier assigned by the bank (often "1" followed by the company tax ID).'],
    ['fileCreationDate', 'File Creation Date', 24, 29, 'numeric', 'M', 'YYMMDD', 'Date the file was created.'],
    ['fileCreationTime', 'File Creation Time', 30, 33, 'alphanumeric', 'O', 'HHMM', 'Time the file was created, 24-hour clock. May be blank.'],
    ['fileIdModifier', 'File ID Modifier', 34, 34, 'alphanumeric', 'M', 'A-Z or 0-9', 'Distinguishes multiple files created on the same day for the same destination. The first file of the day is "A" (or "0").'],
    ['recordSize', 'Record Size', 35, 37, 'numeric', 'M', '"094"', 'Number of characters per record. Always 094.', '094'],
    ['blockingFactor', 'Blocking Factor', 38, 39, 'numeric', 'M', '"10"', 'Number of records per block. Always 10.', '10'],
    ['formatCode', 'Format Code', 40, 40, 'numeric', 'M', '"1"', 'Only "1" is used.', '1'],
    ['immediateDestinationName', 'Immediate Destination Name', 41, 63, 'alphanumeric', 'O', 'Alphanumeric', 'Name of the institution or ACH Operator receiving the file. Optional in the format, but most banks specify an exact value.'],
    ['immediateOriginName', 'Immediate Origin Name', 64, 86, 'alphanumeric', 'O', 'Alphanumeric', 'Name of the sender of the file. Optional in the format, but most banks expect the company name.'],
    ['referenceCode', 'Reference Code', 87, 94, 'alphanumeric', 'O', 'Alphanumeric', 'Free for the sender’s own use, or blank.'],
  ],
);

export const BATCH_HEADER = layout(
  'batchHeader',
  '5',
  'Company/Batch Header Record',
  'Starts a batch. Identifies the originating company, the kind of entries in the batch, and the date they should settle.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"5"', 'Identifies the Company/Batch Header Record.', '5'],
    ['serviceClassCode', 'Service Class Code', 2, 4, 'numeric', 'M', '200, 220 or 225', '200 = mixed debits and credits, 220 = credits only, 225 = debits only.'],
    ['companyName', 'Company Name', 5, 20, 'alphanumeric', 'M', 'Alphanumeric', 'Name of the originating company as the receiver will recognise it. Usually printed on the receiver’s statement.'],
    ['companyDiscretionaryData', 'Company Discretionary Data', 21, 40, 'alphanumeric', 'O', 'Alphanumeric', 'Use defined by the originator or its bank. May be blank.'],
    ['companyIdentification', 'Company Identification', 41, 50, 'alphanumeric', 'M', '10 characters', 'Ten-character identifier of the originator, assigned by or agreed with the bank. Commonly "1" followed by the nine-digit tax ID.'],
    ['standardEntryClassCode', 'Standard Entry Class Code', 51, 53, 'alphanumeric', 'M', 'e.g. PPD, CCD', 'Three-letter code describing the type of entries in the batch.'],
    ['companyEntryDescription', 'Company Entry Description', 54, 63, 'alphanumeric', 'M', 'Alphanumeric', 'Purpose of the entries, e.g. PAYROLL. Usually printed on the receiver’s statement. Some values are reserved (REVERSAL, RECLAIM, NONSETTLED, RETRY PYMT).'],
    ['companyDescriptiveDate', 'Company Descriptive Date', 64, 69, 'alphanumeric', 'O', 'Alphanumeric', 'A date or label chosen by the originator for the receiver’s information, e.g. JAN 15. Not used for processing.'],
    ['effectiveEntryDate', 'Effective Entry Date', 70, 75, 'numeric', 'R', 'YYMMDD', 'The banking day on which the originator intends the entries to settle.'],
    ['settlementDate', 'Settlement Date (Julian)', 76, 78, 'alphanumeric', 'N/A', 'Blank', 'Inserted by the ACH Operator. Leave blank when originating.'],
    ['originatorStatusCode', 'Originator Status Code', 79, 79, 'alphanumeric', 'M', '"1"', '"1" for a file prepared by an originator and sent through a bank that is subject to the Nacha rules.'],
    ['odfiIdentification', 'Originating DFI Identification', 80, 87, 'numeric', 'M', 'TTTTAAAA', 'First eight digits of the routing number of the originating bank (ODFI).'],
    ['batchNumber', 'Batch Number', 88, 94, 'numeric', 'M', 'Numeric', 'Batches are numbered in ascending order within the file, normally starting at 0000001.'],
  ],
);

export const ENTRY_DETAIL = layout(
  'entryDetail',
  '6',
  'Entry Detail Record (PPD, CCD, WEB, TEL)',
  'One payment: the receiving bank, the account, the amount, and the receiver’s name.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"6"', 'Identifies the Entry Detail Record.', '6'],
    ['transactionCode', 'Transaction Code', 2, 3, 'numeric', 'M', 'e.g. 22, 27', 'Account type and direction of the entry. See the transaction code table.'],
    ['rdfiIdentification', 'Receiving DFI Identification', 4, 11, 'numeric', 'M', 'TTTTAAAA', 'First eight digits of the receiving bank’s routing number.'],
    ['checkDigit', 'Check Digit', 12, 12, 'numeric', 'M', 'Numeric', 'Ninth digit of the receiving bank’s routing number.'],
    ['dfiAccountNumber', 'DFI Account Number', 13, 29, 'alphanumeric', 'R', 'Alphanumeric', 'Receiver’s account number, left-justified and space-filled. Do not zero-fill.'],
    ['amount', 'Amount', 30, 39, 'numeric', 'M', '$$$$$$$$¢¢', 'Amount in cents with no decimal point, right-justified and zero-filled. Zero for prenotes.'],
    ['identificationNumber', 'Individual Identification Number', 40, 54, 'alphanumeric', 'O', 'Alphanumeric', 'The originator’s reference for the receiver, such as an employee or customer number. Called Identification Number in CCD.'],
    ['individualName', 'Individual Name', 55, 76, 'alphanumeric', 'R', 'Alphanumeric', 'Name of the receiver. Called Receiving Company Name in CCD.'],
    ['discretionaryData', 'Discretionary Data', 77, 78, 'alphanumeric', 'O', 'Alphanumeric', 'Use defined by the originator or its bank. In WEB and TEL this field is the Payment Type Code (R = recurring, S = single entry).'],
    ['addendaRecordIndicator', 'Addenda Record Indicator', 79, 79, 'numeric', 'M', '0 or 1', '0 = no addenda record follows, 1 = an addenda record follows.'],
    ['traceNumber', 'Trace Number', 80, 94, 'numeric', 'M', 'Numeric', 'Positions 80-87 are the ODFI identification from the batch header; positions 88-94 are a sequence number that ascends within the batch.'],
  ],
);

export const ADDENDA = layout(
  'addenda',
  '7',
  'Addenda Record (type 05)',
  'Optional remittance information attached to the entry that precedes it.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"7"', 'Identifies the Addenda Record.', '7'],
    ['addendaTypeCode', 'Addenda Type Code', 2, 3, 'numeric', 'M', '"05"', '05 for payment-related addenda in PPD, CCD, WEB and CTX.', '05'],
    ['paymentRelatedInformation', 'Payment Related Information', 4, 83, 'alphanumeric', 'O', 'Alphanumeric', 'Free-form remittance text, up to 80 characters. Whether the receiver sees it depends on the receiving bank.'],
    ['addendaSequenceNumber', 'Addenda Sequence Number', 84, 87, 'numeric', 'M', 'Numeric', 'Position of this addenda record under its entry, starting at 0001. PPD, CCD and WEB allow only one.'],
    ['entryDetailSequenceNumber', 'Entry Detail Sequence Number', 88, 94, 'numeric', 'M', 'Numeric', 'Last seven digits of the trace number of the entry this addenda belongs to.'],
  ],
);

export const BATCH_CONTROL = layout(
  'batchControl',
  '8',
  'Company/Batch Control Record',
  'Closes a batch with counts and totals for the entries it contains.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"8"', 'Identifies the Company/Batch Control Record.', '8'],
    ['serviceClassCode', 'Service Class Code', 2, 4, 'numeric', 'M', '200, 220 or 225', 'Must match the batch header.'],
    ['entryAddendaCount', 'Entry/Addenda Count', 5, 10, 'numeric', 'M', 'Numeric', 'Number of entry detail (6) and addenda (7) records in the batch.'],
    ['entryHash', 'Entry Hash', 11, 20, 'numeric', 'M', 'Numeric', 'Sum of the Receiving DFI Identification (positions 4-11) of every entry in the batch. If the sum has more than ten digits, keep the rightmost ten.'],
    ['totalDebitAmount', 'Total Debit Entry Dollar Amount', 21, 32, 'numeric', 'M', '$$$$$$$$$$¢¢', 'Sum of all debit entry amounts in the batch, in cents.'],
    ['totalCreditAmount', 'Total Credit Entry Dollar Amount', 33, 44, 'numeric', 'M', '$$$$$$$$$$¢¢', 'Sum of all credit entry amounts in the batch, in cents.'],
    ['companyIdentification', 'Company Identification', 45, 54, 'alphanumeric', 'R', '10 characters', 'Must match the batch header.'],
    ['messageAuthenticationCode', 'Message Authentication Code', 55, 73, 'alphanumeric', 'O', 'Blank', 'Rarely used. Leave blank unless the bank instructs otherwise.'],
    ['reserved', 'Reserved', 74, 79, 'blank', 'N/A', 'Blank', 'Leave blank.'],
    ['odfiIdentification', 'Originating DFI Identification', 80, 87, 'numeric', 'M', 'TTTTAAAA', 'Must match the batch header.'],
    ['batchNumber', 'Batch Number', 88, 94, 'numeric', 'M', 'Numeric', 'Must match the batch header.'],
  ],
);

export const FILE_CONTROL = layout(
  'fileControl',
  '9',
  'File Control Record',
  'Last record of the file (before any padding). Totals for the whole file.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"9"', 'Identifies the File Control Record.', '9'],
    ['batchCount', 'Batch Count', 2, 7, 'numeric', 'M', 'Numeric', 'Number of batch header (5) records in the file.'],
    ['blockCount', 'Block Count', 8, 13, 'numeric', 'M', 'Numeric', 'Number of ten-record blocks in the file, counting every record including padding.'],
    ['entryAddendaCount', 'Entry/Addenda Count', 14, 21, 'numeric', 'M', 'Numeric', 'Number of entry detail (6) and addenda (7) records in the file.'],
    ['entryHash', 'Entry Hash', 22, 31, 'numeric', 'M', 'Numeric', 'Sum of the Entry Hash fields of all batch control records. If the sum has more than ten digits, keep the rightmost ten.'],
    ['totalDebitAmount', 'Total Debit Entry Dollar Amount in File', 32, 43, 'numeric', 'M', '$$$$$$$$$$¢¢', 'Sum of all debit entry amounts in the file, in cents.'],
    ['totalCreditAmount', 'Total Credit Entry Dollar Amount in File', 44, 55, 'numeric', 'M', '$$$$$$$$$$¢¢', 'Sum of all credit entry amounts in the file, in cents.'],
    ['reserved', 'Reserved', 56, 94, 'blank', 'N/A', 'Blank', 'Leave blank.'],
  ],
);

/* ------------------------------------------------------------------ */
/* Layouts that are recognised but only checked for the fields they    */
/* share with the layouts above. They are not shown as reference       */
/* tables because this project does not fully validate them.           */
/* ------------------------------------------------------------------ */

export const IAT_BATCH_HEADER = layout(
  'iatBatchHeader',
  '5',
  'IAT Company/Batch Header Record',
  'Batch header for International ACH Transactions. Only the fields shared with domestic batches are checked.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"5"', '', '5'],
    ['serviceClassCode', 'Service Class Code', 2, 4, 'numeric', 'M', '200, 220 or 225', ''],
    ['iatIndicator', 'IAT Indicator', 5, 20, 'alphanumeric', 'O', 'Alphanumeric', ''],
    ['foreignExchangeIndicator', 'Foreign Exchange Indicator', 21, 22, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['foreignExchangeReferenceIndicator', 'Foreign Exchange Reference Indicator', 23, 23, 'alphanumeric', 'R', 'Numeric', ''],
    ['foreignExchangeReference', 'Foreign Exchange Reference', 24, 38, 'alphanumeric', 'R', 'Alphanumeric', ''],
    ['isoDestinationCountryCode', 'ISO Destination Country Code', 39, 40, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['companyIdentification', 'Originator Identification', 41, 50, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['standardEntryClassCode', 'Standard Entry Class Code', 51, 53, 'alphanumeric', 'M', '"IAT"', ''],
    ['companyEntryDescription', 'Company Entry Description', 54, 63, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['isoOriginatingCurrencyCode', 'ISO Originating Currency Code', 64, 66, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['isoDestinationCurrencyCode', 'ISO Destination Currency Code', 67, 69, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['effectiveEntryDate', 'Effective Entry Date', 70, 75, 'numeric', 'R', 'YYMMDD', ''],
    ['settlementDate', 'Settlement Date (Julian)', 76, 78, 'alphanumeric', 'N/A', 'Blank', ''],
    ['originatorStatusCode', 'Originator Status Code', 79, 79, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['odfiIdentification', 'GO Identification / Originating DFI Identification', 80, 87, 'numeric', 'M', 'TTTTAAAA', ''],
    ['batchNumber', 'Batch Number', 88, 94, 'numeric', 'M', 'Numeric', ''],
  ],
);

export const IAT_ENTRY_DETAIL = layout(
  'iatEntryDetail',
  '6',
  'IAT Entry Detail Record',
  'Entry detail for International ACH Transactions. Only the fields shared with domestic entries are checked.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"6"', '', '6'],
    ['transactionCode', 'Transaction Code', 2, 3, 'numeric', 'M', 'Numeric', ''],
    ['rdfiIdentification', 'GO Identification / Receiving DFI Identification', 4, 11, 'numeric', 'M', 'TTTTAAAA', ''],
    ['checkDigit', 'Check Digit', 12, 12, 'numeric', 'M', 'Numeric', ''],
    ['numberOfAddendaRecords', 'Number of Addenda Records', 13, 16, 'numeric', 'M', 'Numeric', ''],
    ['reserved1', 'Reserved', 17, 29, 'alphanumeric', 'N/A', 'Blank', ''],
    ['amount', 'Amount', 30, 39, 'numeric', 'M', '$$$$$$$$¢¢', ''],
    ['dfiAccountNumber', 'Foreign Receiver’s Account Number / DFI Account Number', 40, 74, 'alphanumeric', 'M', 'Alphanumeric', ''],
    ['reserved2', 'Reserved', 75, 76, 'alphanumeric', 'N/A', 'Blank', ''],
    ['gatewayOfacScreeningIndicator', 'Gateway Operator OFAC Screening Indicator', 77, 77, 'alphanumeric', 'O', 'Alphanumeric', ''],
    ['secondaryOfacScreeningIndicator', 'Secondary OFAC Screening Indicator', 78, 78, 'alphanumeric', 'O', 'Alphanumeric', ''],
    ['addendaRecordIndicator', 'Addenda Record Indicator', 79, 79, 'numeric', 'M', '"1"', ''],
    ['traceNumber', 'Trace Number', 80, 94, 'numeric', 'M', 'Numeric', ''],
  ],
);

export const CTX_ENTRY_DETAIL = layout(
  'ctxEntryDetail',
  '6',
  'CTX Entry Detail Record',
  'Entry detail for Corporate Trade Exchange entries, which may carry up to 9,999 addenda records.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"6"', '', '6'],
    ['transactionCode', 'Transaction Code', 2, 3, 'numeric', 'M', 'Numeric', ''],
    ['rdfiIdentification', 'Receiving DFI Identification', 4, 11, 'numeric', 'M', 'TTTTAAAA', ''],
    ['checkDigit', 'Check Digit', 12, 12, 'numeric', 'M', 'Numeric', ''],
    ['dfiAccountNumber', 'DFI Account Number', 13, 29, 'alphanumeric', 'R', 'Alphanumeric', ''],
    ['amount', 'Total Amount', 30, 39, 'numeric', 'M', '$$$$$$$$¢¢', ''],
    ['identificationNumber', 'Identification Number', 40, 54, 'alphanumeric', 'O', 'Alphanumeric', ''],
    ['numberOfAddendaRecords', 'Number of Addenda Records', 55, 58, 'numeric', 'M', 'Numeric', ''],
    ['individualName', 'Receiving Company Name/ID Number', 59, 74, 'alphanumeric', 'R', 'Alphanumeric', ''],
    ['reserved', 'Reserved', 75, 76, 'alphanumeric', 'N/A', 'Blank', ''],
    ['discretionaryData', 'Discretionary Data', 77, 78, 'alphanumeric', 'O', 'Alphanumeric', ''],
    ['addendaRecordIndicator', 'Addenda Record Indicator', 79, 79, 'numeric', 'M', '0 or 1', ''],
    ['traceNumber', 'Trace Number', 80, 94, 'numeric', 'M', 'Numeric', ''],
  ],
);

/** Any addenda record whose type code is not 05 (returns, NOCs, IAT, terminal data). */
export const OTHER_ADDENDA = layout(
  'otherAddenda',
  '7',
  'Addenda Record (other types)',
  'Addenda types 02, 10-18, 98 and 99 are recognised by type code only.',
  [
    ['recordTypeCode', 'Record Type Code', 1, 1, 'numeric', 'M', '"7"', '', '7'],
    ['addendaTypeCode', 'Addenda Type Code', 2, 3, 'numeric', 'M', 'Numeric', ''],
    ['body', 'Type-specific content', 4, 94, 'alphanumeric', 'O', 'Varies', ''],
  ],
);

/** The six layouts this project fully supports, in file order. */
export const SUPPORTED_LAYOUTS: readonly RecordLayout[] = [
  FILE_HEADER,
  BATCH_HEADER,
  ENTRY_DETAIL,
  ADDENDA,
  BATCH_CONTROL,
  FILE_CONTROL,
];

export const ALL_LAYOUTS: Readonly<Record<RecordLayoutId, RecordLayout>> = {
  fileHeader: FILE_HEADER,
  batchHeader: BATCH_HEADER,
  entryDetail: ENTRY_DETAIL,
  addenda: ADDENDA,
  batchControl: BATCH_CONTROL,
  fileControl: FILE_CONTROL,
  iatBatchHeader: IAT_BATCH_HEADER,
  iatEntryDetail: IAT_ENTRY_DETAIL,
  ctxEntryDetail: CTX_ENTRY_DETAIL,
  otherAddenda: OTHER_ADDENDA,
};

export function getField(layoutDef: RecordLayout, key: string): FieldDef {
  const def = layoutDef.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in layout "${layoutDef.id}"`);
  return def;
}

/** Slice every field of a layout out of a 94-character line. */
export function extractFields(layoutDef: RecordLayout, line: string): Record<string, string> {
  const padded = line.length >= RECORD_LENGTH ? line : line.padEnd(RECORD_LENGTH, ' ');
  const out: Record<string, string> = {};
  for (const def of layoutDef.fields) {
    out[def.key] = padded.slice(def.start - 1, def.end);
  }
  return out;
}
