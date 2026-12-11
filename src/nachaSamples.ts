/**
 * Synthetic NACHA sample data. Every name is invented, and the routing numbers
 * are published test values or plain example sequences that pass the check
 * digit test: 110000000, 222222226, 123456780 and 111111118. None of this is
 * real payment data.
 *
 * The same functions feed the downloadable files under /samples/ and the
 * "Load sample" buttons, so the two cannot differ.
 */

import { convertCsvToNacha, defaultSettings, type OriginatorSettings } from './convert/csvToNacha.js';
import { parseDelimited, toCsv } from './csv/csv.js';

export const SAMPLE_ROUTING_NUMBERS = ['222222226', '123456780', '111111118', '110000000'] as const;

const SAMPLE_ROWS: readonly (readonly string[])[] = [
  ['Name', 'Routing Number', 'Account Number', 'Account Type', 'Amount', 'Employee ID', 'Memo'],
  ['Alex Example', '222222226', '1001001001', 'Checking', '1500.00', 'E0001', ''],
  ['Blake Sample', '123456780', '2002002002', 'Savings', '2345.67', 'E0002', 'INCLUDES JAN BONUS'],
  ['Casey Testcase', '111111118', '3003003003', 'Checking', '987.65', 'E0003', ''],
  ['Devon Placeholder', '222222226', '4004004004', 'Checking', '1820.40', 'E0004', ''],
  ['Emery Fictional', '123456780', '5005005005', 'Checking', '2010.00', 'E0005', ''],
  ['Finley Madeup', '111111118', '6006006006', 'Savings', '1432.10', 'E0006', ''],
  ['Gray Specimen', '222222226', '7007007007', 'Checking', '1250.25', 'E0007', 'EXPENSE REIMB 0042'],
  ['Harper Demo', '123456780', '8008008008', 'Checking', '3075.00', 'E0008', ''],
];

/** Sample CSV input for the CSV to NACHA converter. */
export function sampleCsv(): string {
  return toCsv(SAMPLE_ROWS, { neutraliseFormulas: false });
}

/** Originator settings that go with the sample CSV. All values are placeholders. */
export function sampleSettings(): OriginatorSettings {
  return {
    ...defaultSettings(),
    companyName: 'EXAMPLE CO',
    companyIdentification: '1234567890',
    immediateDestination: '110000000',
    immediateDestinationName: 'EXAMPLE BANK',
    immediateOrigin: '1234567890',
    immediateOriginName: 'EXAMPLE CO',
    odfiRouting: '110000000',
    secCode: 'PPD',
    companyEntryDescription: 'PAYROLL',
    effectiveEntryDate: '2030-01-15',
    lineEnding: 'CRLF',
  };
}

/** A clean sample NACHA file: eight PPD payroll credits, built by the converter itself. */
export function sampleNacha(): string {
  const parsed = parseDelimited(sampleCsv());
  const result = convertCsvToNacha({
    rows: parsed.rows.slice(1),
    mapping: { name: 0, routing: 1, account: 2, accountType: 3, amount: 4, id: 5, addenda: 6 },
    settings: sampleSettings(),
    now: { date: { year: 2030, month: 1, day: 14 }, time: '0930' },
  });
  if (result.text === null) throw new Error('Sample NACHA file could not be generated');
  return result.text;
}

function setColumns(line: string, start: number, value: string): string {
  return line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
}

/**
 * The same file with four deliberate mistakes, for trying out the validator:
 * a mistyped routing number, an amount changed after the totals were written,
 * a wrong entry hash in the file control, and a Saturday effective date.
 */
export function sampleNachaWithErrors(): string {
  const lines = sampleNacha().split('\r\n');
  // Line 2, batch header: effective entry date moved to Saturday 19 January 2030.
  lines[1] = setColumns(lines[1]!, 70, '300119');
  // Line 3, first entry: last digit of the routing number mistyped (222222226 -> 222222229).
  lines[2] = setColumns(lines[2]!, 12, '9');
  // Line 7, fourth entry: amount edited from 1820.40 to 1920.40 without updating the totals.
  const fourth = lines.findIndex((l) => l.includes('Devon Placeholder'));
  lines[fourth] = setColumns(lines[fourth]!, 30, '0000192040');
  // File control: entry hash overwritten.
  const fc = lines.findIndex((l) => l.startsWith('9') && !/^9+$/.test(l));
  lines[fc] = setColumns(lines[fc]!, 22, '0000000000');
  return lines.join('\r\n');
}
