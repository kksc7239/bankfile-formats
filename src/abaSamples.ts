/**
 * Synthetic ABA (Australian Direct Entry) sample data. Every name is
 * invented. None of this is real payment data.
 *
 * The same functions feed the downloadable files under /samples/ and the
 * "Load sample" buttons, so the two cannot differ.
 */

import { convertCsvToAba, defaultAbaSettings, type AbaUserSettings } from './convert/csvToAba.js';
import { parseDelimited, toCsv } from './csv/csv.js';

function setColumns(line: string, start: number, value: string): string {
  return line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
}

/**
 * BSBs used in the ABA samples. They are invented: every one starts with
 * 000, which is not the prefix of any bank we know of, and the account
 * numbers are repeating digits. None of this is real payment data.
 */
export const SAMPLE_BSBS = ['000-001', '000-002', '000-003', '000-999'] as const;

const SAMPLE_ABA_ROWS: readonly (readonly string[])[] = [
  ['Account Name', 'BSB', 'Account Number', 'Amount', 'Reference'],
  ['Alex Example', '000-001', '11112222', '1500.00', 'PAY 15JAN'],
  ['Blake Sample', '000-002', '22223333', '2345.67', 'PAY 15JAN'],
  ['Casey Testcase', '000-003', '333344445', '987.65', 'PAY 15JAN'],
  ['Devon Placeholder', '000-001', '44445555', '1820.40', 'PAY 15JAN'],
  ['Emery Fictional', '000-002', '55556666', '2010.00', 'PAY 15JAN'],
  ['Finley Madeup', '000-003', '666677', '1432.10', 'PAY 15JAN'],
  ['Gray Specimen', '000-001', '77778888', '1250.25', 'PAY 15JAN + EXP'],
  ['Harper Demo', '000-002', '88889999', '3075.00', 'PAY 15JAN'],
];

/** Sample CSV input for the CSV to ABA converter. */
export function sampleAbaCsv(): string {
  return toCsv(SAMPLE_ABA_ROWS, { neutraliseFormulas: false });
}

/** User settings that go with the sample CSV. All values are placeholders. */
export function sampleAbaSettings(): AbaUserSettings {
  return {
    ...defaultAbaSettings(),
    financialInstitution: 'XXX',
    userName: 'EXAMPLE CO PTY LTD',
    userId: '123456',
    description: 'PAYROLL',
    processingDate: '2030-01-15',
    transactionCode: '53',
    traceBsb: '000-999',
    traceAccountNumber: '12345678',
    remitterName: 'EXAMPLE CO',
    lineEnding: 'CRLF',
  };
}

/** A clean sample ABA file: eight pay credits, unbalanced, built by the converter itself. */
export function sampleAba(): string {
  const parsed = parseDelimited(sampleAbaCsv());
  const result = convertCsvToAba({
    rows: parsed.rows.slice(1),
    mapping: { name: 0, bsb: 1, account: 2, amount: 3, reference: 4 },
    settings: sampleAbaSettings(),
    now: { date: { year: 2030, month: 1, day: 14 } },
  });
  if (result.text === null) throw new Error('Sample ABA file could not be generated');
  return result.text;
}

/**
 * The same file with four deliberate mistakes, for trying out the validator:
 * a BSB without its hyphen, an amount changed after the totals were written,
 * a wrong record count in the file total record, and a Saturday processing date.
 */
export function sampleAbaWithErrors(): string {
  const lines = sampleAba().split('\r\n');
  // Line 1, descriptive record: date to be processed moved to Saturday 19 January 2030.
  lines[0] = setColumns(lines[0]!, 75, '190130');
  // Line 2, first detail record: BSB written as six digits with no hyphen.
  lines[1] = setColumns(lines[1]!, 2, '000001 ');
  // Fourth detail record: amount edited from 1820.40 to 1920.40 without updating the totals.
  const fourth = lines.findIndex((l) => l.includes('Devon Placeholder'));
  lines[fourth] = setColumns(lines[fourth]!, 21, '0000192040');
  // File total record: count of detail records overwritten.
  const total = lines.findIndex((l) => l.startsWith('7'));
  lines[total] = setColumns(lines[total]!, 75, '000009');
  return lines.join('\r\n');
}
