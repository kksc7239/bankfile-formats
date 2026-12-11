/**
 * Bacs Standard 18 record layouts: the single source of truth for field
 * positions.
 *
 * A Standard 18 file is what UK payroll and accounting software writes for
 * bulk Direct Credits and Direct Debits. A full file has 80-character label
 * records (VOL1, HDR1, HDR2, UHL1 ... EOF1, EOF2, UTL1) around 100- or
 * 106-character data records; some banks take the data records on their own.
 *
 * The official specification is not public. Every position here was
 * reconstructed from bank implementation guides that agree with each other;
 * see docs/bacs-sources.md. Positions are 1-based and inclusive.
 */

/** Length of every label record. */
export const BACS_LABEL_LENGTH = 80;
/** Length of a data record in a single processing day file. */
export const BACS_DATA_LENGTH_SINGLE = 100;
/** Length of a data record in a multi processing day file (adds a date at 101-106). */
export const BACS_DATA_LENGTH_MULTI = 106;

export type BacsRecordLength = typeof BACS_DATA_LENGTH_SINGLE | typeof BACS_DATA_LENGTH_MULTI;

/** How a field's content is formatted. */
export type BacsFieldFormat =
  /** Digits only, right-justified, zero-filled. */
  | 'numeric'
  /** Text, left-justified, space-filled. */
  | 'alphanumeric'
  /** Blank in every guide. */
  | 'blank'
  /** A space followed by YYDDD (two-digit year, day of the year). */
  | 'date';

/**
 * How well the public sources support what the field must contain.
 * The position of every field is confirmed by at least three bank guides.
 * - confirmed:     two or more independent sources agree on the content.
 * - single-source: one source (or copies of it) states the content rule.
 * - varies:        the sources give different content; follow your bank.
 */
export type BacsContentStatus = 'confirmed' | 'single-source' | 'varies';

export interface BacsFieldDef {
  /** Field number within the record, starting at 1. */
  readonly number: number;
  /** Stable machine key, used by the parser and generator. */
  readonly key: string;
  /** Human name. */
  readonly name: string;
  /** First character position, 1-based. */
  readonly start: number;
  /** Last character position, 1-based, inclusive. */
  readonly end: number;
  readonly length: number;
  readonly format: BacsFieldFormat;
  /** Short description of the expected content. */
  readonly contents: string;
  /** If set, the guides give exactly this value. */
  readonly literal?: string;
  readonly contentStatus: BacsContentStatus;
  /** Longer explanation shown in the reference table. */
  readonly notes: string;
}

export type BacsLabelId = 'vol1' | 'hdr1' | 'hdr2' | 'uhl1' | 'eof1' | 'eof2' | 'utl1';
export type BacsLayoutId = BacsLabelId | 'data' | 'contra';

export interface BacsRecordLayout {
  readonly id: BacsLayoutId;
  /** The four characters that start a label record, or null for data records. */
  readonly labelCode: string | null;
  readonly name: string;
  readonly description: string;
  /** Record length. For data records this is the 106-character multi-day form; the last field is absent in 100-character records. */
  readonly length: number;
  readonly fields: readonly BacsFieldDef[];
}

type Row = [
  key: string,
  name: string,
  start: number,
  end: number,
  format: BacsFieldFormat,
  contents: string,
  status: BacsContentStatus,
  notes: string,
  literal?: string,
];

function layout(
  id: BacsLayoutId,
  labelCode: string | null,
  name: string,
  description: string,
  length: number,
  rows: Row[],
): BacsRecordLayout {
  const fields = rows.map(
    (r, i): BacsFieldDef => ({
      number: i + 1,
      key: r[0],
      name: r[1],
      start: r[2],
      end: r[3],
      length: r[3] - r[2] + 1,
      format: r[4],
      contents: r[5],
      contentStatus: r[6],
      notes: r[7],
      ...(r[8] !== undefined ? { literal: r[8] } : {}),
    }),
  );
  return { id, labelCode, name, description, length, fields };
}

export const VOL1_LABEL = layout(
  'vol1',
  'VOL1',
  'Volume Header Label (VOL1)',
  'First record of a full file. Identifies the submission and who is sending it.',
  BACS_LABEL_LENGTH,
  [
    ['labelIdentifier', 'Label Identifier', 1, 3, 'alphanumeric', '"VOL"', 'confirmed', 'Identifies the volume header label.', 'VOL'],
    ['labelNumber', 'Label Number', 4, 4, 'numeric', '"1"', 'confirmed', 'Always 1.', '1'],
    ['serialNumber', 'Submission Serial Number', 5, 10, 'alphanumeric', '6 characters', 'single-source', 'A serial number for this submission, repeated in HDR1. One bank guide asks for it to be right-justified, unique for each submission, and not all spaces or zeros.'],
    ['accessibility', 'Accessibility Indicator', 11, 11, 'alphanumeric', 'Space or "0"', 'confirmed', 'A space or a zero.'],
    ['reserved1', 'Reserved', 12, 31, 'blank', 'Spaces', 'confirmed', 'Twenty spaces.'],
    ['reserved2', 'Reserved', 32, 37, 'blank', 'Spaces', 'varies', 'Six spaces. One bank uses these positions for its own marker when no service user number is quoted.'],
    ['ownerBlank1', 'Owner Identification (first part)', 38, 41, 'blank', 'Spaces', 'confirmed', 'Four spaces.'],
    ['serviceUserNumber', 'Owner Identification: Service User Number', 42, 47, 'alphanumeric', '6 digits', 'confirmed', 'The Service User Number (SUN) of whoever submits the file: your own, or your bureau’s.'],
    ['ownerBlank2', 'Owner Identification (last part)', 48, 51, 'blank', 'Spaces', 'confirmed', 'Four spaces.'],
    ['reserved3', 'Reserved', 52, 79, 'blank', 'Spaces', 'confirmed', 'Twenty-eight spaces.'],
    ['labelStandardLevel', 'Label Standard Level', 80, 80, 'numeric', '"1"', 'confirmed', 'Always 1.', '1'],
  ],
);

function headerOneRows(identifier: 'HDR' | 'EOF'): Row[] {
  const eof = identifier === 'EOF';
  return [
    ['labelIdentifier', 'Label Identifier', 1, 3, 'alphanumeric', `"${identifier}"`, 'confirmed', eof ? 'Identifies the end of file label.' : 'Identifies the file header label.', identifier],
    ['labelNumber', 'Label Number', 4, 4, 'numeric', '"1"', 'confirmed', 'Always 1.', '1'],
    ['fileIdPrefix', 'File Identifier: prefix', 5, 5, 'alphanumeric', '"A"', 'confirmed', 'The letter A.', 'A'],
    ['serviceUserNumber', 'File Identifier: Service User Number', 6, 11, 'alphanumeric', '6 digits', 'confirmed', 'The Service User Number (SUN) of the originator of the payments. One bank guide also allows spaces.'],
    ['fileIdType', 'File Identifier: type', 12, 12, 'alphanumeric', '"S"', 'confirmed', 'The letter S.', 'S'],
    ['fileIdBlank', 'File Identifier: blank', 13, 14, 'blank', 'Spaces', 'confirmed', 'Two spaces.'],
    ['fileIdNumber', 'File Identifier: number', 15, 15, 'alphanumeric', 'Space or a digit', 'varies', 'A space or 1 in one guide; a batch number from 1 to 9 in another.'],
    ['fileIdSuffix', 'File Identifier: suffix', 16, 21, 'alphanumeric', 'Spaces or the SUN', 'confirmed', 'Six spaces, or the Service User Number again.'],
    ['setIdentification', 'Set Identification', 22, 27, 'alphanumeric', 'Same as VOL1 5-10', 'confirmed', 'The submission serial number from the VOL1 label.'],
    ['fileSectionNumber', 'File Section Number', 28, 31, 'numeric', '"0001"', 'confirmed', 'Always 0001.', '0001'],
    ['fileSequenceNumber', 'File Sequence Number', 32, 35, 'numeric', '"0001"', 'varies', '0001 where a submission holds one file. One guide counts up for each further file in the same submission.'],
    ['generationNumber', 'Generation Number', 36, 39, 'alphanumeric', '4 digits or spaces', 'varies', 'Four digits or four spaces. The guides do not say more.'],
    ['generationVersion', 'Generation Version Number', 40, 41, 'alphanumeric', '2 digits or spaces', 'varies', 'Two digits or two spaces.'],
    ['creationDate', 'Creation Date', 42, 47, 'date', 'bYYDDD', 'confirmed', 'The date the file was made: a space, the two-digit year and the day of the year. One guide says it must not be later than the processing day.'],
    ['expirationDate', 'Expiration Date', 48, 53, 'date', 'bYYDDD', 'confirmed', 'A date later than every processing date in the file, in the same form.'],
    ['accessibility', 'Accessibility Indicator', 54, 54, 'alphanumeric', 'Space or "0"', 'confirmed', 'A space or a zero.'],
    [
      'blockCount',
      'Block Count',
      55,
      60,
      'alphanumeric',
      eof ? 'Varies' : '"000000"',
      eof ? 'varies' : 'confirmed',
      eof
        ? 'The guides disagree: spaces in one, a count of blocks in another, and a third says it is not checked. This tool does not check it.'
        : 'Six zeros.',
    ],
    ['systemCode', 'System Code', 61, 73, 'blank', 'Spaces', 'confirmed', 'Thirteen spaces.'],
    ['reserved', 'Reserved', 74, 80, 'blank', 'Spaces', 'confirmed', 'Seven spaces.'],
  ];
}

function headerTwoRows(identifier: 'HDR' | 'EOF'): Row[] {
  return [
    ['labelIdentifier', 'Label Identifier', 1, 3, 'alphanumeric', `"${identifier}"`, 'confirmed', identifier === 'EOF' ? 'Identifies the second end of file label.' : 'Identifies the second file header label.', identifier],
    ['labelNumber', 'Label Number', 4, 4, 'numeric', '"2"', 'confirmed', 'Always 2.', '2'],
    ['recordFormat', 'Record Format', 5, 5, 'alphanumeric', '"F"', 'confirmed', 'F, for fixed-length records.', 'F'],
    ['blockLength', 'Block Length', 6, 10, 'numeric', '5 digits', 'varies', 'Five digits. One guide requires 02000, another accepts any number and a third shows 01060.'],
    ['recordLength', 'Record Length', 11, 15, 'numeric', '"00100" or "00106"', 'confirmed', '00100 when the data records are 100 characters (single processing day), 00106 when they are 106 (multi processing day).'],
    ['reservedOs', 'Reserved for Operating Systems', 16, 50, 'blank', 'Spaces', 'confirmed', 'Thirty-five spaces.'],
    ['bufferOffset', 'Buffer Offset', 51, 52, 'numeric', '"00"', 'confirmed', 'Always 00.', '00'],
    ['reserved', 'Reserved', 53, 80, 'blank', 'Spaces', 'confirmed', 'Twenty-eight spaces.'],
  ];
}

export const HDR1_LABEL = layout(
  'hdr1',
  'HDR1',
  'First File Header Label (HDR1)',
  'Names the file inside the submission: whose payments they are, when the file was created and when it expires.',
  BACS_LABEL_LENGTH,
  headerOneRows('HDR'),
);

export const HDR2_LABEL = layout(
  'hdr2',
  'HDR2',
  'Second File Header Label (HDR2)',
  'Says how long the data records are.',
  BACS_LABEL_LENGTH,
  headerTwoRows('HDR'),
);

export const UHL1_LABEL = layout(
  'uhl1',
  'UHL1',
  'User Header Label (UHL1)',
  'Carries the processing date and says whether the file is for one processing day or several.',
  BACS_LABEL_LENGTH,
  [
    ['labelIdentifier', 'Label Identifier', 1, 3, 'alphanumeric', '"UHL"', 'confirmed', 'Identifies the user header label.', 'UHL'],
    ['labelNumber', 'Label Number', 4, 4, 'numeric', '"1"', 'confirmed', 'Always 1.', '1'],
    ['processingDate', 'Processing Date', 5, 10, 'date', 'bYYDDD', 'confirmed', 'The Bacs processing day: a space, the two-digit year and the day of the year (15 January 2030 is " 30015"). Payments reach the accounts on the next working day. In a multi-day file one guide wants a date here and another wants six spaces.'],
    ['receivingParty', 'Identifying Number of Receiving Party', 11, 20, 'alphanumeric', '"999999" and 4 spaces', 'varies', 'The guides show 999999 followed by four spaces. One also allows the Service User Number.'],
    ['currencyCode', 'Currency Code', 21, 22, 'numeric', '"00"', 'confirmed', 'Always 00.', '00'],
    ['countryCode', 'Country Code', 23, 28, 'numeric', '"000000"', 'confirmed', 'Always 000000.', '000000'],
    ['workCode', 'Work Code', 29, 37, 'alphanumeric', '"1 DAILY  " or "4 MULTI  "', 'confirmed', '"1 DAILY" followed by two spaces for a single processing day file; "4 MULTI" followed by two spaces for a multi processing day file. Some banks define further values for their own services.'],
    ['fileNumber', 'File Number', 38, 40, 'numeric', '3 digits', 'single-source', 'Three digits. One guide wants a value that differs for each file submitted.'],
    ['reserved', 'Reserved', 41, 47, 'blank', 'Spaces', 'confirmed', 'Seven spaces.'],
    ['auditPrint', 'Audit Print Identifier', 48, 54, 'alphanumeric', 'Spaces, or "AUD" and 4 digits', 'single-source', 'Normally spaces. Optionally AUD and a four-digit sampling frequency, to ask for an audit report.'],
    ['userArea', 'For Use by User or Bureau', 55, 80, 'alphanumeric', 'Spaces', 'confirmed', 'Twenty-six characters, normally spaces.'],
  ],
);

export const EOF1_LABEL = layout(
  'eof1',
  'EOF1',
  'First End of File Label (EOF1)',
  'Repeats the HDR1 label after the last data record.',
  BACS_LABEL_LENGTH,
  headerOneRows('EOF'),
);

export const EOF2_LABEL = layout(
  'eof2',
  'EOF2',
  'Second End of File Label (EOF2)',
  'Repeats the HDR2 label.',
  BACS_LABEL_LENGTH,
  headerTwoRows('EOF'),
);

export const UTL1_LABEL = layout(
  'utl1',
  'UTL1',
  'User Trailer Label (UTL1)',
  'Last record of a file. Carries the totals and counts of the data records, contra records included.',
  BACS_LABEL_LENGTH,
  [
    ['labelIdentifier', 'Label Identifier', 1, 3, 'alphanumeric', '"UTL"', 'confirmed', 'Identifies the user trailer label.', 'UTL'],
    ['labelNumber', 'Label Number', 4, 4, 'numeric', '"1"', 'confirmed', 'Always 1.', '1'],
    ['debitTotal', 'Debit Value Total', 5, 17, 'numeric', 'Pence, 13 digits', 'confirmed', 'Sum of the amounts of every debit record (codes 01, 17, 18 and 19), in pence. A code 17 contra record is included.'],
    ['creditTotal', 'Credit Value Total', 18, 30, 'numeric', 'Pence, 13 digits', 'confirmed', 'Sum of the amounts of every credit record (codes 99, Z4 and Z5), in pence. A code 99 contra record is included.'],
    ['debitCount', 'Debit Item Count', 31, 37, 'numeric', '7 digits', 'confirmed', 'Number of debit records, contra records included.'],
    ['creditCount', 'Credit Item Count', 38, 44, 'numeric', '7 digits', 'confirmed', 'Number of credit records, contra records included.'],
    ['reserved', 'Reserved', 45, 52, 'blank', 'Spaces', 'confirmed', 'Eight spaces.'],
    ['ddiCount', 'DDI Count', 53, 59, 'alphanumeric', '7 digits, or spaces', 'single-source', 'Number of Direct Debit Instruction records (codes 0N, 0C and 0S) in an AUDDIS file. Zeros or spaces in a payment file.'],
    ['userArea', 'For Use by User or Bureau', 60, 80, 'alphanumeric', 'Spaces', 'confirmed', 'Twenty-one characters, normally spaces.'],
  ],
);

function dataRows(contra: boolean): Row[] {
  return [
    ['destinationSortCode', 'Destination Sort Code', 1, 6, 'numeric', '6 digits', 'confirmed', contra ? 'Your own sort code: the same as positions 18-23.' : 'Sort code of the account to be paid or collected from. Six digits, no hyphens.'],
    ['destinationAccountNumber', 'Destination Account Number', 7, 14, 'numeric', '8 digits', 'confirmed', contra ? 'Your own account number: the same as positions 24-31.' : 'Account number to be paid or collected from. Eight digits.'],
    ['accountType', 'Destination Account Type', 15, 15, 'numeric', '"0"', 'confirmed', 'A zero in the bank guides.', '0'],
    ['transactionCode', 'Transaction Code', 16, 17, 'alphanumeric', contra ? '17 or 99' : 'e.g. 99, 17', 'confirmed', contra ? '17 when the record balances credits (it debits your account); 99 when it balances debits.' : 'What kind of payment this is. See the transaction code table.'],
    ['originatingSortCode', 'Originating Sort Code', 18, 23, 'numeric', '6 digits', 'confirmed', 'Sort code of your own account.'],
    ['originatingAccountNumber', 'Originating Account Number', 24, 31, 'numeric', '8 digits', 'confirmed', 'Your own account number.'],
    ['freeFormat', 'Free Format', 32, 35, 'alphanumeric', contra ? 'Spaces' : 'Bank-specific', contra ? 'single-source' : 'varies', contra ? 'Four spaces in the one guide that covers it.' : 'Four characters whose use differs between banks: spaces, zeros, a payroll cross-reference or a bank’s own flag.'],
    ['amount', 'Amount', 36, 46, 'numeric', 'Pence, 11 digits', 'confirmed', contra ? 'Total of the records this contra balances, in pence.' : 'Amount in pence with no decimal point, right-justified and zero-filled.'],
    ['originatorName', contra ? 'Narrative' : 'Service User’s Name', 47, 64, 'alphanumeric', 'Up to 18 characters', 'confirmed', contra ? 'A narrative of your choice.' : 'Your name as the other party sees it. Left-justified, space-filled.'],
    ['reference', 'Service User’s Reference', 65, 82, 'alphanumeric', contra ? '"CONTRA" and 12 spaces' : 'Up to 18 characters', 'confirmed', contra ? 'The word CONTRA followed by twelve spaces. This is what marks the record as a contra.' : 'The reference shown on the other party’s statement. Left-justified, space-filled.'],
    ['destinationName', contra ? 'Originating Account Name' : 'Destination Account Name', 83, 100, 'alphanumeric', 'Up to 18 characters', contra ? 'varies' : 'confirmed', contra ? 'Your account name in one guide; spaces in another.' : 'Name of the account to be paid or collected from. Left-justified, space-filled.'],
    ['processingDate', 'Processing Date', 101, 106, 'date', 'bYYDDD', 'confirmed', 'Only in the 106-character records of a multi processing day file: the processing day of this record.'],
  ];
}

export const DATA_RECORD = layout(
  'data',
  null,
  'Data Record',
  'One payment or collection: the account on the other side, your own account, the amount, both names and the reference. 100 characters, or 106 in a multi processing day file.',
  BACS_DATA_LENGTH_MULTI,
  dataRows(false),
);

export const CONTRA_RECORD = layout(
  'contra',
  null,
  'Contra Record',
  'A data record that balances the others against your own account. It has the same layout as a data record, with your own account on both sides and the reference CONTRA.',
  BACS_DATA_LENGTH_MULTI,
  dataRows(true),
);

/** All layouts, in file order (the contra layout follows the data layout it is a variant of). */
export const BACS_LAYOUTS: readonly BacsRecordLayout[] = [
  VOL1_LABEL,
  HDR1_LABEL,
  HDR2_LABEL,
  UHL1_LABEL,
  DATA_RECORD,
  CONTRA_RECORD,
  EOF1_LABEL,
  EOF2_LABEL,
  UTL1_LABEL,
];

export const BACS_LAYOUTS_BY_ID: Readonly<Record<BacsLayoutId, BacsRecordLayout>> = {
  vol1: VOL1_LABEL,
  hdr1: HDR1_LABEL,
  hdr2: HDR2_LABEL,
  uhl1: UHL1_LABEL,
  data: DATA_RECORD,
  contra: CONTRA_RECORD,
  eof1: EOF1_LABEL,
  eof2: EOF2_LABEL,
  utl1: UTL1_LABEL,
};

/** The label records in the order a full file must have them (data records go between UHL1 and EOF1). */
export const BACS_LABEL_ORDER: readonly BacsLabelId[] = ['vol1', 'hdr1', 'hdr2', 'uhl1', 'eof1', 'eof2', 'utl1'];

const LABEL_IDS: Readonly<Record<string, BacsLabelId>> = {
  VOL1: 'vol1',
  HDR1: 'hdr1',
  HDR2: 'hdr2',
  UHL1: 'uhl1',
  EOF1: 'eof1',
  EOF2: 'eof2',
  UTL1: 'utl1',
};

/** The label a record is, judged by its first four characters, or null if it is not a known label. */
export function bacsLabelIdOf(text: string): BacsLabelId | null {
  return LABEL_IDS[text.slice(0, 4)] ?? null;
}

export function getBacsField(layoutDef: BacsRecordLayout, key: string): BacsFieldDef {
  const def = layoutDef.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in layout "${layoutDef.id}"`);
  return def;
}

/** Slice every field of a layout out of a record. Positions past the end of the record read as spaces. */
export function extractBacsFields(layoutDef: BacsRecordLayout, line: string): Record<string, string> {
  const padded = line.length >= layoutDef.length ? line : line.padEnd(layoutDef.length, ' ');
  const out: Record<string, string> = {};
  for (const def of layoutDef.fields) {
    out[def.key] = padded.slice(def.start - 1, def.end);
  }
  return out;
}
