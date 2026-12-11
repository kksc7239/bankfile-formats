/**
 * Synthetic Standard 18 samples. Every name, sort code, account number and
 * Service User Number here is invented: the sort codes all start with 00,
 * the account numbers are repeating digits, and the SUN and serial number
 * are placeholders. None of this is real payment data, and none of it was
 * taken from a file produced by a bank.
 */

import { toCsv } from '../csv/csv.js';
import type { BacsUserSettings } from '../convert/csvToBacs.js';
import { generateBacs, type BacsFileSpec, type BacsGenerateOptions } from './generate.js';

/** Sort codes used in the samples. Invented; not checked against any sort code directory. */
export const SAMPLE_BACS_SORT_CODES = ['000001', '000002', '000003', '000099'] as const;

const SAMPLE_ROWS: readonly (readonly string[])[] = [
  ['Account Name', 'Sort Code', 'Account Number', 'Amount', 'Reference'],
  ['Alex Example', '00-00-01', '11112222', '1500.00', 'PAY 15JAN'],
  ['Blake Sample', '00-00-02', '22223333', '2345.67', 'PAY 15JAN'],
  ['Casey Testcase', '00-00-03', '33334444', '987.65', 'PAY 15JAN'],
  ['Devon Placeholder', '00-00-01', '44445555', '1820.40', 'PAY 15JAN'],
  ['Emery Fictional', '00-00-02', '55556666', '2010.00', 'PAY 15JAN'],
  ['Finley Madeup', '00-00-03', '66667777', '1432.10', 'PAY 15JAN'],
  ['Gray Specimen', '00-00-01', '77778888', '1250.25', 'PAY 15JAN/EXP'],
  ['Harper Demo', '00-00-02', '88889999', '3075.00', 'PAY 15JAN'],
];

/** Sample CSV input for the CSV to Standard 18 converter. */
export function sampleBacsCsv(): string {
  return toCsv(SAMPLE_ROWS, { neutraliseFormulas: false });
}

/** "Today" that goes with the samples: Monday 14 January 2030, the day before the processing date. */
export const SAMPLE_BACS_TODAY = { year: 2030, month: 1, day: 14 } as const;

/** User settings that go with the sample CSV. All values are placeholders. */
export function sampleBacsSettings(): BacsUserSettings {
  return {
    direction: 'credit',
    transactionCode: '99',
    serviceUserNumber: '123456',
    serialNumber: '000001',
    originatingSortCode: '00-00-99',
    originatingAccountNumber: '12345678',
    originatorName: 'EXAMPLE CO LTD',
    processingDate: '2030-01-15',
    defaultReference: '',
    restoreLeadingZeros: false,
    labels: true,
    recordLength: 100,
    contra: true,
    contraNarrative: '',
    lineEnding: 'CRLF',
    finalNewline: true,
  };
}

/** The specification behind the clean sample: eight credits from one account on 15 January 2030. */
export function sampleBacsSpec(): BacsFileSpec {
  return {
    serviceUserNumber: '123456',
    serialNumber: '000001',
    originatingSortCode: '000099',
    originatingAccountNumber: '12345678',
    originatorName: 'EXAMPLE CO LTD',
    processingDate: '2030-01-15',
    creationDate: '2030-01-14',
    transactions: SAMPLE_ROWS.slice(1).map((r) => ({
      sortCode: r[1]!.replace(/-/g, ''),
      accountNumber: r[2]!,
      transactionCode: '99',
      amountPence: Number(r[3]!.replace('.', '')),
      name: r[0]!.toUpperCase(),
      reference: r[4]!,
    })),
  };
}

function sample(options: BacsGenerateOptions): string {
  const result = generateBacs(sampleBacsSpec(), options);
  if (!result.ok) throw new Error('Sample Standard 18 file could not be generated');
  return result.text;
}

/**
 * A clean sample file with all labels: eight Direct Credits and the contra
 * record that balances them, 100-character records, CRLF after each record.
 */
export function sampleBacs(): string {
  return sample({});
}

/** The same payments as data records only (no labels), which some banks take. */
export function sampleBacsWithoutLabels(): string {
  return sample({ labels: false });
}

function setColumns(line: string, start: number, value: string): string {
  return line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
}

/**
 * The clean sample with four deliberate mistakes, for trying out the
 * validator:
 * - line 6: a sort code written with hyphens;
 * - line 8: an amount changed after the contra and the totals were written;
 * - line 10: a name in lower case with an apostrophe;
 * - line 16 (UTL1): a credit item count that is one too many.
 */
export function sampleBacsWithErrors(): string {
  const lines = sample({ finalNewline: false }).split('\r\n');
  // Lines 1-4 are VOL1, HDR1, HDR2 and UHL1; data records start on line 5.
  lines[5] = setColumns(lines[5]!, 1, '00-00-');
  lines[7] = setColumns(lines[7]!, 36, '00000192040');
  lines[9] = setColumns(lines[9]!, 83, "Finley O'Madeup   ");
  lines[15] = setColumns(lines[15]!, 38, '0000009');
  return lines.join('\r\n') + '\r\n';
}
