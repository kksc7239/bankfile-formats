/**
 * Synthetic CPA 005 sample data. Every name is invented. The originator ID,
 * the data centre code 99999, institution number 999 and the account numbers
 * are placeholders, not real identifiers. None of this is real payment data.
 *
 * The clean sample is built by the generator and is exactly what the CSV
 * converter produces from cpa005SampleCsv() with the matching settings
 * (sampleCpa005Settings() in src/convert/csvToCpa005.ts).
 */

import { toCsv } from '../csv/csv.js';
import { CPA005_SEGMENT_LENGTH, cpa005SegmentStart } from './fields.js';
import { generateCpa005, type Cpa005FileSpec, type Cpa005TransactionSpec } from './generate.js';

/** The sample file is created on Monday 14 January 2030 for payment on Tuesday 15 January 2030. */
export const CPA005_SAMPLE_CREATION_DATE = '2030-01-14';
export const CPA005_SAMPLE_PAYMENT_DATE = '2030-01-15';

/** Header row and eight payroll rows: name, institution, transit, account, amount, employee number. */
export const CPA005_SAMPLE_ROWS: readonly (readonly string[])[] = [
  ['Name', 'Institution', 'Transit', 'Account Number', 'Amount', 'Employee Number'],
  ['Alex Example', '999', '00011', '1001001', '1500.00', 'E0001'],
  ['Blake Sample', '999', '00022', '20020022', '2345.67', 'E0002'],
  ['Casey Testcase', '999', '00033', '300300300', '987.65', 'E0003'],
  ['Devon Placeholder', '999', '00011', '4004004', '1820.40', 'E0004'],
  ['Emery Fictional', '999', '00022', '50050055', '2010.00', 'E0005'],
  ['Finley Madeup', '999', '00033', '600600600', '1432.10', 'E0006'],
  ['Gray Specimen', '999', '00011', '7007007', '1250.25', 'E0007'],
  ['Harper Demo', '999', '00022', '80080088', '3075.00', 'E0008'],
];

/** Sample CSV input for the CSV to CPA 005 converter. */
export function cpa005SampleCsv(): string {
  return toCsv(CPA005_SAMPLE_ROWS, { neutraliseFormulas: false });
}

function cents(amount: string): number {
  const [whole, fraction] = amount.split('.') as [string, string];
  return Number(whole) * 100 + Number(fraction);
}

/** The specification behind the clean sample: eight payroll credits, so two C records (six segments and two). */
export function cpa005SampleSpec(): Cpa005FileSpec {
  const transactions: Cpa005TransactionSpec[] = CPA005_SAMPLE_ROWS.slice(1).map((row) => ({
    recordType: 'C',
    transactionType: '200',
    amountCents: cents(row[4]!),
    date: '030015',
    institutionId: `0${row[1]!}${row[2]!}`,
    accountNumber: row[3]!,
    payeeName: row[0]!,
    crossReference: row[5]!,
  }));
  return {
    originatorId: 'EXAMPLE001',
    fileCreationNumber: '0001',
    creationDate: '030014',
    destinationDataCentre: '99999',
    currency: 'CAD',
    originatorShortName: 'EXAMPLE CO',
    originatorLongName: 'EXAMPLE COMPANY LTD',
    returnInstitutionId: '099900099',
    returnAccountNumber: '9009009',
    transactions,
  };
}

function build(spec: Cpa005FileSpec): string[] {
  const result = generateCpa005(spec, { lineEnding: 'CRLF', finalNewline: false });
  if (!result.ok) throw new Error(`Sample could not be generated: ${result.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
  return result.records;
}

/** A clean sample CPA 005 file: header, two credit records (eight payroll deposits) and trailer. */
export function cpa005SampleFile(): string {
  return build(cpa005SampleSpec()).join('\r\n') + '\r\n';
}

/**
 * The planted problems in cpa005SampleFileWithErrors(), for the page that
 * explains them. Line numbers refer to that file.
 */
export const CPA005_SAMPLE_PLANTED_ERRORS: readonly { readonly code: string; readonly line: number; readonly what: string }[] = [
  { code: 'INSTITUTION_ID_FORMAT', line: 2, what: 'Segment 2: the institution and transit are written cheque-style (transit, a dash, institution) instead of 0IIITTTTT.' },
  { code: 'INVALID_DATE', line: 2, what: 'Segment 3: the payment date is written YYMMDD (300115) instead of 0YYDDD.' },
  { code: 'ZERO_AMOUNT', line: 2, what: 'Segment 4: the amount is zero.' },
  { code: 'RECORD_COUNT_SEQUENCE', line: 3, what: 'The second credit record repeats record count 2 instead of 3.' },
  { code: 'CREDIT_TOTAL_VALUE', line: 4, what: 'The trailer total was not updated after an amount was changed.' },
];

/** The clean sample with a handful of typical mistakes planted in it. */
export function cpa005SampleFileWithErrors(): string {
  const records = build(cpa005SampleSpec());
  const put = (line: number, start: number, value: string): void => {
    const r = records[line - 1]!;
    records[line - 1] = r.slice(0, start - 1) + value + r.slice(start - 1 + value.length);
  };
  const seg = (n: number, offset: number): number => cpa005SegmentStart(n) + offset - 1;
  // Segment offsets: amount 4-13, date 14-19, institution ID 20-28.
  put(2, seg(2, 20), '00022-999'); // cheque style: transit, a dash, institution
  put(2, seg(3, 14), '300115'); // YYMMDD
  put(2, seg(4, 4), '0000000000'); // zero amount; the trailer still carries the old total
  put(3, 2, '000000002'); // record count repeated
  if (records[1]!.length !== 24 + 6 * CPA005_SEGMENT_LENGTH) throw new Error('Sample record has the wrong length');
  return records.join('\r\n') + '\r\n';
}
