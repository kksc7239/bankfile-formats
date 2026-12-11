/**
 * Synthetic sample data for the SEPA tools. Nothing here is real payment
 * data: the names are invented, the bank codes inside the IBANs are filler
 * values (99999999, TEST, 99999), the BICs start with EXMP, and the creditor
 * identifier is computed here from an invented national number. The IBAN and
 * creditor identifier check digits are calculated so that the samples pass
 * the same checks as a real file.
 *
 * This module is not re-exported from ./index because it uses the CSV
 * converters, which themselves import the library.
 */

import { convertCsvToPain001, defaultPain001Settings, type Pain001UserSettings } from '../convert/csvToPain001.js';
import { convertCsvToPain008, defaultPain008Settings, type Pain008UserSettings } from '../convert/csvToPain008.js';
import { parseDelimited, toCsv } from '../csv/csv.js';
import type { SepaNow } from './csvCommon.js';
import { buildCreditorId, computeIbanCheckDigits } from './format.js';

/** Monday 14 January 2030, 09:30. The samples are executed on Tuesday 15 January 2030. */
export const SAMPLE_SEPA_NOW: SepaNow = { date: { year: 2030, month: 1, day: 14 }, time: '09:30:00' };

function fakeIban(country: string, bban: string): string {
  return `${country}${computeIbanCheckDigits(country, bban)}${bban}`;
}

/** Invented IBANs with filler bank codes and correct check digits. */
export const SAMPLE_IBANS = {
  own: fakeIban('DE', '999999990000001234'),
  de1: fakeIban('DE', '999999990000005678'),
  de2: fakeIban('DE', '999999990000009012'),
  fr: fakeIban('FR', '99999999990000000000199'),
  nl: fakeIban('NL', 'TEST0000000123'),
  es: fakeIban('ES', '99999999990000000456'),
  it: fakeIban('IT', 'X9999999999000000000789'),
  be: fakeIban('BE', '999000000321'),
  at: fakeIban('AT', '9999900000000654'),
} as const;

export const SAMPLE_BICS = { own: 'EXMPDEM0XXX', de: 'EXMPDEM0', fr: 'EXMPFRP0', nl: 'EXMPNL20' } as const;

/** An invented German-style creditor identifier with check digits computed by the EPC method. */
export const SAMPLE_CREDITOR_ID = buildCreditorId('DE', '00000012345');

const SAMPLE_PAIN001_ROWS: readonly (readonly string[])[] = [
  ['Name', 'IBAN', 'BIC', 'Amount', 'Reference', 'End To End Id'],
  ['Alex Example', SAMPLE_IBANS.de1, SAMPLE_BICS.de, '1500.00', 'Salary January 2030', 'SAL-2030-01-0001'],
  ['Blake Sample', SAMPLE_IBANS.de2, '', '2345.67', 'Salary January 2030', 'SAL-2030-01-0002'],
  ['Casey Testcase', SAMPLE_IBANS.fr, SAMPLE_BICS.fr, '987.65', 'Salary January 2030', 'SAL-2030-01-0003'],
  ['Devon Placeholder', SAMPLE_IBANS.nl, SAMPLE_BICS.nl, '1820.40', 'Salary January 2030', 'SAL-2030-01-0004'],
  ['Emery Fictional', SAMPLE_IBANS.es, '', '2010.00', 'Salary January 2030', 'SAL-2030-01-0005'],
  ['Finley Madeup', SAMPLE_IBANS.it, '', '1432.10', 'Salary January 2030', 'SAL-2030-01-0006'],
  ['Gray Specimen', SAMPLE_IBANS.be, '', '1250.25', 'Salary January 2030 + expenses', 'SAL-2030-01-0007'],
  ['Harper Demo', SAMPLE_IBANS.at, '', '3075.00', 'Salary January 2030', 'SAL-2030-01-0008'],
];

/** Sample CSV input for the CSV to pain.001 converter. */
export function samplePain001Csv(): string {
  return toCsv(SAMPLE_PAIN001_ROWS, { neutraliseFormulas: false });
}

/** User settings that go with the sample CSV. All values are placeholders. */
export function samplePain001Settings(version: Pain001UserSettings['version'] = 'pain.001.001.09'): Pain001UserSettings {
  return {
    ...defaultPain001Settings(),
    version,
    debtorName: 'Example Company GmbH',
    debtorIban: SAMPLE_IBANS.own,
    debtorBic: SAMPLE_BICS.own,
    requestedExecutionDate: '2030-01-15',
    batchBooking: 'true',
    messageId: 'SAMPLE-20300114-0001',
    categoryPurpose: 'SALA',
  };
}

function buildPain001(version: Pain001UserSettings['version']): string {
  const parsed = parseDelimited(samplePain001Csv());
  const result = convertCsvToPain001({
    rows: parsed.rows.slice(1),
    mapping: { name: 0, iban: 1, bic: 2, amount: 3, reference: 4, endToEndId: 5 },
    settings: samplePain001Settings(version),
    now: SAMPLE_SEPA_NOW,
  });
  if (result.text === null) throw new Error('Sample pain.001 file could not be generated');
  return result.text;
}

/** A clean sample credit transfer file (pain.001.001.09): eight salary payments, built by the converter itself. */
export function samplePain001(): string {
  return buildPain001('pain.001.001.09');
}

/** The same payments in the 2009 version (pain.001.001.03), for trying out the version converter. */
export function samplePain001V03(): string {
  return buildPain001('pain.001.001.03');
}

function replaceOnce(text: string, find: string, replacement: string): string {
  const at = text.indexOf(find);
  if (at < 0) throw new Error(`Sample text does not contain "${find}"`);
  return text.slice(0, at) + replacement + text.slice(at + find.length);
}

/**
 * The credit transfer sample with four deliberate mistakes, for trying out the validator:
 * an amount changed after the totals were written, an IBAN with two digits swapped,
 * a bank identifier written with the 2009 element name (BIC instead of BICFI),
 * and a Saturday execution date.
 */
export function samplePain001WithErrors(): string {
  let text = samplePain001();
  // Fourth payment: amount edited from 1820.40 to 1920.40 without updating the control sums.
  text = replaceOnce(text, '<InstdAmt Ccy="EUR">1820.40</InstdAmt>', '<InstdAmt Ccy="EUR">1920.40</InstdAmt>');
  // Second payment: two neighbouring digits of the IBAN swapped (5678 -> 5768 style typing error).
  const swapped = `${SAMPLE_IBANS.de2.slice(0, -4)}${SAMPLE_IBANS.de2.slice(-3, -2)}${SAMPLE_IBANS.de2.slice(-4, -3)}${SAMPLE_IBANS.de2.slice(-2)}`;
  text = replaceOnce(text, `<IBAN>${SAMPLE_IBANS.de2}</IBAN>`, `<IBAN>${swapped}</IBAN>`);
  // Third payment: the creditor agent uses the element name of the 2009 version.
  text = replaceOnce(text, `<BICFI>${SAMPLE_BICS.fr}</BICFI>`, `<BIC>${SAMPLE_BICS.fr}</BIC>`);
  // Requested execution date moved to Saturday 19 January 2030.
  text = replaceOnce(text, '<Dt>2030-01-15</Dt>', '<Dt>2030-01-19</Dt>');
  return text;
}

// The mandate signature dates are real past dates on purpose: the tools compare them with today's date,
// and a date in the future is an error in the converter and a warning in the validator.
const SAMPLE_PAIN008_ROWS: readonly (readonly string[])[] = [
  ['Name', 'IBAN', 'Amount', 'Mandate Id', 'Mandate Date', 'Sequence Type', 'Reference', 'End To End Id'],
  ['Alex Example', SAMPLE_IBANS.de1, '49.90', 'MANDATE-0001', '2025-03-01', 'RCUR', 'Membership fee January 2030', 'FEE-2030-01-0001'],
  ['Blake Sample', SAMPLE_IBANS.de2, '49.90', 'MANDATE-0002', '2025-05-17', 'RCUR', 'Membership fee January 2030', 'FEE-2030-01-0002'],
  ['Casey Testcase', SAMPLE_IBANS.fr, '29.50', 'MANDATE-0003', '2026-10-20', 'FRST', 'Membership fee January 2030', 'FEE-2030-01-0003'],
  ['Devon Placeholder', SAMPLE_IBANS.nl, '49.90', 'MANDATE-0004', '2024-11-02', 'RCUR', 'Membership fee January 2030', 'FEE-2030-01-0004'],
  ['Emery Fictional', SAMPLE_IBANS.es, '120.00', 'MANDATE-0005', '2026-10-28', 'FRST', 'Annual fee 2030', 'FEE-2030-01-0005'],
  ['Finley Madeup', SAMPLE_IBANS.at, '49.90', 'MANDATE-0006', '2025-07-09', 'RCUR', 'Membership fee January 2030', 'FEE-2030-01-0006'],
];

/** Sample CSV input for the CSV to pain.008 converter. */
export function samplePain008Csv(): string {
  return toCsv(SAMPLE_PAIN008_ROWS, { neutraliseFormulas: false });
}

/** User settings that go with the direct debit sample CSV. All values are placeholders. */
export function samplePain008Settings(version: Pain008UserSettings['version'] = 'pain.008.001.08'): Pain008UserSettings {
  return {
    ...defaultPain008Settings(),
    version,
    creditorName: 'Example Sports Club',
    creditorIban: SAMPLE_IBANS.own,
    creditorBic: SAMPLE_BICS.own,
    creditorId: SAMPLE_CREDITOR_ID,
    scheme: 'CORE',
    sequenceType: 'RCUR',
    collectionDate: '2030-01-22',
    batchBooking: 'true',
    messageId: 'SAMPLE-DD-20300114-0001',
  };
}

/** A clean sample direct debit file (pain.008.001.08 by default): six collections in two blocks (first and recurring), built by the converter itself. */
export function samplePain008(version: Pain008UserSettings['version'] = 'pain.008.001.08'): string {
  const parsed = parseDelimited(samplePain008Csv());
  const result = convertCsvToPain008({
    rows: parsed.rows.slice(1),
    mapping: { name: 0, iban: 1, amount: 2, mandateId: 3, mandateDate: 4, sequenceType: 5, reference: 6, endToEndId: 7 },
    settings: samplePain008Settings(version),
    now: SAMPLE_SEPA_NOW,
  });
  if (result.text === null) throw new Error('Sample pain.008 file could not be generated');
  return result.text;
}

/**
 * The direct debit sample with four deliberate mistakes, for trying out the validator:
 * a creditor identifier with wrong check digits, a collection without a mandate
 * signature date, a sequence type that is not a code, and a transaction count
 * in the group header that no longer matches.
 */
export function samplePain008WithErrors(): string {
  let text = samplePain008();
  // First block: creditor identifier with its check digits changed.
  const wrongDigits = SAMPLE_CREDITOR_ID.slice(2, 4) === '11' ? '12' : '11';
  text = replaceOnce(text, `<Id>${SAMPLE_CREDITOR_ID}</Id>`, `<Id>${SAMPLE_CREDITOR_ID.slice(0, 2)}${wrongDigits}${SAMPLE_CREDITOR_ID.slice(4)}</Id>`);
  // One collection loses its mandate signature date (together with the line it is on).
  text = text.replace(/[ \t]*<DtOfSgntr>2025-05-17<\/DtOfSgntr>\r?\n/, '');
  if (text.includes('2025-05-17')) throw new Error('Sample text does not contain the mandate date to remove');
  // Sequence type spelled out instead of the four-letter code.
  text = replaceOnce(text, '<SeqTp>RCUR</SeqTp>', '<SeqTp>RECURRING</SeqTp>');
  // Group header: number of transactions left at 5 although the file has 6.
  text = replaceOnce(text, '<NbOfTxs>6</NbOfTxs>', '<NbOfTxs>5</NbOfTxs>');
  return text;
}
