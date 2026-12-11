/**
 * Synthetic BAI2 sample files, written by hand. Every name and identifier is
 * invented: the bank identifier is all zeros, the company is "EXAMPLECO" and
 * the account numbers are obvious patterns.
 *
 * The control totals and record counts in the clean sample were re-added by
 * an independent script outside this project.
 */

/**
 * A well-formed file: two groups, three accounts, six transactions and one
 * non-monetary record. It shows continuation (88) records after a 03 record
 * and after 16 records, text that contains commas and slashes, the funds
 * types 0, 1, Z, S, V and D, a negative opening balance, an account in a
 * second currency, and a 16 record with no text.
 */
const CLEAN_LINES: readonly string[] = [
  '01,000000000,EXAMPLECO,300115,0600,1,,,2/',
  '02,EXAMPLECO,000000000,1,300114,2359,USD,2/',
  '03,000111222333,,010,1250000,,,015,1432550,,/',
  '88,040,1200000,,,045,1382550,,/',
  '88,100,350000,3,Z,400,167450,2,Z/',
  '16,165,150000,0,BK0001,CUST0001,ACH CREDIT EXAMPLE CUSTOMER ONE',
  '16,115,120000,S,100000,15000,5000,BK0002,,LOCKBOX DEPOSIT',
  '88,REMITTANCE BATCH 0001, 3 ITEMS',
  '16,195,80000,V,300115,0900,BK0003,WIRE0001,INCOMING WIRE/REF 0001',
  '16,475,42450,0,BK0004,1001,/',
  '16,455,125000,1,BK0005,CUST0002,ACH DEBIT EXAMPLE SUPPLIER',
  '88,INVOICE 2030-001',
  '49,6300000,11/',
  '03,000444555666,,010,-25000,,,015,75000,,,100,100000,1,D,2,0,60000,1,40000,400,0,0,/',
  '16,301,100000,D,2,0,60000,1,40000/',
  '88,BK0006,,TRANSFER FROM 000111222333',
  '16,890,,,,,NOTICE: EXAMPLE DATA ONLY',
  '49,250000,5/',
  '98,6550000,2,18/',
  '02,EXAMPLECO,000000000,1,300115,1200,CAD,3/',
  '03,CA000777888,,010,500000,,,015,500000,,/',
  '49,1000000,2/',
  '98,1000000,1,4/',
  '99,7550000,2,24/',
];

/**
 * The clean sample with five things changed:
 *  - line 6:  the amount has a decimal point (150000 -> 1500.00)
 *  - line 9:  the value date after funds type V is not a date (301340)
 *  - line 11: the transaction amount is negative
 *  - line 18: the account trailer counts 6 records instead of 5
 *  - line 24: the file trailer counts 3 groups instead of 2
 */
const ERROR_LINES: readonly string[] = CLEAN_LINES.map((line, i) => {
  switch (i + 1) {
    case 6:
      return '16,165,1500.00,0,BK0001,CUST0001,ACH CREDIT EXAMPLE CUSTOMER ONE';
    case 9:
      return '16,195,80000,V,301340,0900,BK0003,WIRE0001,INCOMING WIRE/REF 0001';
    case 11:
      return '16,455,-125000,1,BK0005,CUST0002,ACH DEBIT EXAMPLE SUPPLIER';
    case 18:
      return '49,250000,6/';
    case 24:
      return '99,7550000,3,24/';
    default:
      return line;
  }
});

/** What the planted-error sample is expected to produce: finding code and line. */
export const BAI2_ERROR_SAMPLE_PLANTED: readonly { readonly code: string; readonly line: number }[] = [
  { code: 'AMOUNT_NOT_NUMERIC', line: 6 },
  { code: 'FUNDS_VALUE_DATE', line: 9 },
  { code: 'AMOUNT_SIGN', line: 11 },
  { code: 'ACCOUNT_RECORD_COUNT_MISMATCH', line: 18 },
  { code: 'FILE_GROUP_COUNT_MISMATCH', line: 24 },
];

export type Bai2SampleEol = '\r\n' | '\n';

/** A clean BAI2 file. */
export function bai2CleanSample(eol: Bai2SampleEol = '\r\n'): string {
  return CLEAN_LINES.join(eol) + eol;
}

/** The same file with a few planted errors (see BAI2_ERROR_SAMPLE_PLANTED). */
export function bai2ErrorSample(eol: Bai2SampleEol = '\r\n'): string {
  return ERROR_LINES.join(eol) + eol;
}
