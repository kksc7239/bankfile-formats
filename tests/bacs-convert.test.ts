import { describe, expect, it } from 'vitest';
import { parseBacs, sampleBacs, sampleBacsCsv, sampleBacsSettings, SAMPLE_BACS_TODAY, BACS_GENERATED_FILE_CAUTION } from '../src/bacs/index.js';
import { parseDelimited } from '../src/csv/csv.js';
import {
  BACS_COLUMN_ROLES,
  autoDetectBacsMapping,
  bacsLooksLikeHeaderRow,
  buildBacsFromCsv,
  convertCsvToBacs,
  defaultBacsSettings,
  validateBacsSettings,
  type BacsBuildInput,
  type BacsColumnMapping,
  type BacsUserSettings,
} from '../src/convert/csvToBacs.js';
import { BACS_TODAY } from './bacs-helpers.js';

const MAPPING: BacsColumnMapping = { name: 0, sortCode: 1, account: 2, amount: 3, reference: 4 };

function settings(overrides: Partial<BacsUserSettings> = {}): BacsUserSettings {
  return {
    ...defaultBacsSettings(),
    serviceUserNumber: '123456',
    serialNumber: '7',
    originatingSortCode: '00-00-99',
    originatingAccountNumber: '12345678',
    originatorName: 'Example Co Ltd',
    processingDate: '2030-01-15',
    ...overrides,
  };
}

function input(rows: string[][], overrides: Partial<BacsBuildInput> = {}): BacsBuildInput {
  return { rows, mapping: MAPPING, settings: settings(), now: { date: BACS_TODAY }, ...overrides };
}

const GOOD = ['Alex Example', '00-00-01', '11112222', '1500.00', 'PAY 15JAN'];

const rowErrors = (rows: string[][], overrides: Partial<BacsBuildInput> = {}) =>
  buildBacsFromCsv(input(rows, overrides)).rowIssues.filter((i) => i.severity === 'error');
const rowWarnings = (rows: string[][], overrides: Partial<BacsBuildInput> = {}) =>
  buildBacsFromCsv(input(rows, overrides)).rowIssues.filter((i) => i.severity === 'warning');

describe('Standard 18 column mapping', () => {
  it('detects columns from common header names', () => {
    expect(autoDetectBacsMapping(['Account Name', 'Sort Code', 'Account Number', 'Amount', 'Reference'])).toEqual({ name: 0, sortCode: 1, account: 2, amount: 3, reference: 4 });
    expect(autoDetectBacsMapping(['Employee', 'Sort-Code', 'Acct No', 'Net Pay', 'Payment Ref', 'Transaction Code', 'Processing Date'])).toEqual({ name: 0, sortCode: 1, account: 2, amount: 3, reference: 4, code: 5, date: 6 });
    expect(autoDetectBacsMapping(['Payee Name', 'Bank Sort Code', 'Bank Account', 'Payment Amount (GBP)', 'Narration'])).toEqual({ name: 0, sortCode: 1, account: 2, amount: 3, reference: 4 });
    expect(autoDetectBacsMapping(['x', 'y'])).toEqual({});
  });

  it('never maps one column to two roles, and lists every role once', () => {
    const mapping = autoDetectBacsMapping(['Account Name', 'Account', 'Sort Code', 'Amount']);
    const used = Object.values(mapping);
    expect(new Set(used).size).toBe(used.length);
    expect(mapping).toMatchObject({ name: 0, account: 1, sortCode: 2, amount: 3 });
    expect(new Set(BACS_COLUMN_ROLES.map((r) => r.role)).size).toBe(BACS_COLUMN_ROLES.length);
    expect(BACS_COLUMN_ROLES.filter((r) => r.required).map((r) => r.role)).toEqual(['name', 'sortCode', 'account', 'amount']);
  });

  it('tells a header row from a data row', () => {
    expect(bacsLooksLikeHeaderRow(['Name', 'Sort Code', 'Account', 'Amount'])).toBe(true);
    expect(bacsLooksLikeHeaderRow(GOOD)).toBe(false);
    expect(bacsLooksLikeHeaderRow(['Alex', '000001', 'x', 'y'])).toBe(false);
    expect(bacsLooksLikeHeaderRow(['Alex', 'x', 'y', '£10.00'])).toBe(false);
    expect(bacsLooksLikeHeaderRow([])).toBe(false);
  });
});

describe('Standard 18 converter settings', () => {
  const fields = (s: BacsUserSettings, severity: 'error' | 'warning' = 'error') =>
    validateBacsSettings(s, BACS_TODAY).filter((i) => i.severity === severity).map((i) => i.field);

  it('accepts complete settings', () => {
    expect(validateBacsSettings(settings(), BACS_TODAY)).toEqual([]);
  });

  it('defaults to the most widely supported choices', () => {
    expect(defaultBacsSettings()).toMatchObject({ direction: 'credit', transactionCode: '99', labels: true, recordLength: 100, contra: true, lineEnding: 'CRLF', finalNewline: true });
  });

  it('reports each missing or malformed setting', () => {
    expect(fields(defaultBacsSettings())).toEqual(['serviceUserNumber', 'serialNumber', 'originatingSortCode', 'originatingAccountNumber', 'originatorName', 'processingDate']);
    expect(fields(settings({ serviceUserNumber: '12345' }))).toEqual(['serviceUserNumber']);
    expect(fields(settings({ serialNumber: '000000' }))).toEqual(['serialNumber']);
    expect(fields(settings({ serialNumber: '1234567' }))).toEqual(['serialNumber']);
    expect(fields(settings({ originatingSortCode: '00-00-9' }))).toEqual(['originatingSortCode']);
    expect(fields(settings({ originatingAccountNumber: '1234567' }))).toEqual(['originatingAccountNumber']);
    expect(fields(settings({ originatorName: 'An Originator Name Too Long' }))).toEqual(['originatorName']);
    expect(fields(settings({ originatorName: 'Smith (UK)' }))).toEqual(['originatorName']);
    expect(fields(settings({ defaultReference: 'CONTRA' }))).toEqual(['defaultReference']);
    expect(fields(settings({ contraNarrative: 'X'.repeat(19) }))).toEqual(['contraNarrative']);
    expect(fields(settings({ processingDate: '1999-01-04' }))).toEqual(['processingDate']);
    expect(fields(settings({ recordLength: 120 as never }))).toEqual(['recordLength']);
    expect(fields(settings({ transactionCode: '17' }))).toEqual(['transactionCode']);
    expect(fields(settings({ transactionCode: '0N' }))).toEqual(['transactionCode']);
    expect(fields(settings({ direction: 'debit', transactionCode: '99' }))).toEqual(['transactionCode']);
    expect(fields(settings({ direction: 'debit', transactionCode: '17' }))).toEqual([]);
  });

  it('does not need label settings or a date for a file of 100-character records without labels', () => {
    expect(fields(settings({ labels: false, serviceUserNumber: '', serialNumber: '', processingDate: '' }))).toEqual([]);
    expect(fields(settings({ labels: false, recordLength: 106, serviceUserNumber: '', serialNumber: '', processingDate: '' }))).toEqual(['processingDate']);
    expect(fields(settings({ labels: false }), 'warning')).toEqual(['processingDate']);
  });

  it('warns about weekend and past dates and about labels without a contra', () => {
    expect(fields(settings({ processingDate: '2030-01-19' }), 'warning')).toEqual(['processingDate']);
    expect(fields(settings({ processingDate: '2030-01-11' }), 'warning')).toEqual(['processingDate']);
    expect(fields(settings({ contra: false }), 'warning')).toEqual(['contra']);
  });
});

describe('CSV to Standard 18', () => {
  it('converts a clean row into a file that passes the validator, with the caution attached', () => {
    const result = convertCsvToBacs(input([GOOD]));
    expect(result.settingIssues).toEqual([]);
    expect(result.rowIssues).toEqual([]);
    expect(result.mappingErrors).toEqual([]);
    expect(result.generatorErrors).toEqual([]);
    expect(result.entryCount).toBe(1);
    expect(result.totalPence).toBe(150000);
    expect(result.caution).toBe(BACS_GENERATED_FILE_CAUTION);
    expect(result.caution).toMatch(/Test this file with your bank or bureau before you use it/);
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
    const lines = result.text!.split('\r\n');
    expect(lines[0]!.slice(0, 10)).toBe('VOL1000007');
    expect(lines[1]!.slice(41, 53)).toBe(' 30014 30016');
    expect(lines[4]).toBe('0000011111222209900009912345678    00000150000EXAMPLE CO LTD    PAY 15JAN         ALEX EXAMPLE      ');
    expect(lines[5]!.slice(0, 46)).toBe('0000991234567801700009912345678    00000150000');
    expect(lines[5]!.slice(64, 82)).toBe('CONTRA            ');
  });

  it('carries the caution even when nothing could be generated', () => {
    const result = convertCsvToBacs(input([]));
    expect(result.text).toBeNull();
    expect(result.validation).toBeNull();
    expect(result.caution).toBe(BACS_GENERATED_FILE_CAUTION);
    expect(result.mappingErrors).toContain('There are no data rows.');
  });

  it('reproduces the clean sample from the sample CSV and settings', () => {
    const parsed = parseDelimited(sampleBacsCsv());
    expect(bacsLooksLikeHeaderRow(parsed.rows[0]!)).toBe(true);
    const mapping = autoDetectBacsMapping(parsed.rows[0]!);
    expect(mapping).toEqual(MAPPING);
    const result = convertCsvToBacs({ rows: parsed.rows.slice(1), rowLines: parsed.rowLines.slice(1), mapping, settings: sampleBacsSettings(), now: { date: SAMPLE_BACS_TODAY } });
    expect(result.rowIssues).toEqual([]);
    expect(result.settingIssues).toEqual([]);
    expect(result.text).toBe(sampleBacs());
    expect(result.entryCount).toBe(8);
    expect(result.totalPence).toBe(1442107);
  });

  it('produces every combination of labels, record length and line ending with no validator errors', () => {
    for (const labels of [true, false]) {
      for (const recordLength of [100, 106] as const) {
        for (const lineEnding of ['CRLF', 'LF', 'none'] as const) {
          for (const contra of [true, false]) {
            const result = convertCsvToBacs(input([GOOD, ['Blake Sample', '000002', '22223333', '10', '']], { settings: settings({ labels, recordLength, lineEnding, contra, defaultReference: 'Wages' }) }));
            const where = JSON.stringify({ labels, recordLength, lineEnding, contra });
            expect(result.text, where).not.toBeNull();
            const parsed = parseBacs(result.text!);
            expect(parsed.hasLabels, where).toBe(labels);
            expect(parsed.recordLength, where).toBe(recordLength);
            expect(parsed.lineEnding, where).toBe(lineEnding);
            // Without a contra a full file cannot balance: that one error is expected and warned about in the settings.
            expect(result.validation!.findings.filter((f) => f.severity === 'error').map((f) => f.code), where).toEqual(labels && !contra ? ['TOTALS_NOT_BALANCED'] : []);
            expect(result.settingIssues.filter((i) => i.field === 'contra').length, where).toBe(labels && !contra ? 1 : 0);
          }
        }
      }
    }
  });

  it('builds a Direct Debit file with a code 99 contra', () => {
    const result = convertCsvToBacs(input([['Alex Example', '00-00-01', '11112222', '29.99', 'MEMBER-0001']], { settings: settings({ direction: 'debit', transactionCode: '17' }) }));
    const lines = result.text!.split('\r\n');
    expect(lines[4]!.slice(15, 17)).toBe('17');
    expect(lines[5]!.slice(15, 17)).toBe('99');
    expect(result.validation!.summary).toMatchObject({ kind: 'debit', debitCount: 1, creditCount: 1 });
    expect(result.validation!.counts.error).toBe(0);
  });

  it('upper-cases text, removes accents, and replaces characters that cannot be written, with a warning', () => {
    const build = (name: string) => buildBacsFromCsv(input([[name, '000001', '11112222', '1.00', 'REF 1']]));
    expect(build('alex example').spec!.transactions[0]!.name).toBe('ALEX EXAMPLE');
    expect(build('alex example').rowIssues).toEqual([]);
    const accent = build('José Núñez');
    expect(accent.spec!.transactions[0]!.name).toBe('JOSE NUNEZ');
    expect(accent.rowIssues).toMatchObject([{ severity: 'warning', column: 'name', row: 1 }]);
    const apostrophe = build("Pat O'Brien");
    expect(apostrophe.spec!.transactions[0]!.name).toBe('PAT O BRIEN');
    expect(apostrophe.rowIssues[0]!.message).toContain("'");
    expect(apostrophe.rowIssues[0]!.message).toContain('"PAT O BRIEN"');
    const long = build('A Very Long Account Holder Name');
    expect(long.spec!.transactions[0]!.name).toBe('A VERY LONG ACCOUN');
    expect(long.rowIssues[0]!.message).toContain('shortened to 18');
    expect(rowErrors([['', '000001', '11112222', '1.00', 'R']])[0]).toMatchObject({ column: 'name' });
    expect(rowErrors([['日本', '000001', '11112222', '1.00', 'R']])[0]).toMatchObject({ column: 'name' });
  });

  it('accepts sort codes with or without separators and can restore leading zeros', () => {
    const sort = (v: string, restore = false) => buildBacsFromCsv(input([['A', v, '11112222', '1.00', 'R']], { settings: settings({ restoreLeadingZeros: restore }) }));
    for (const v of ['000001', '00-00-01', '00 00 01']) expect(sort(v).spec!.transactions[0]!.sortCode).toBe('000001');
    expect(sort('1').spec).toBeNull();
    expect(sort('1').rowIssues[0]!.message).toContain('Restore leading zeros');
    expect(sort('1', true).spec!.transactions[0]!.sortCode).toBe('000001');
    expect(sort('1234567').rowIssues[0]).toMatchObject({ severity: 'error', column: 'sortCode' });
    expect(sort('12-34-5X').rowIssues[0]).toMatchObject({ severity: 'error', column: 'sortCode' });
    expect(sort('').rowIssues[0]!.message).toBe('Sort code is missing.');
  });

  it('requires an eight-digit account number', () => {
    const acct = (v: string, restore = false) => buildBacsFromCsv(input([['A', '000001', v, '1.00', 'R']], { settings: settings({ restoreLeadingZeros: restore }) }));
    expect(acct('1111 2222').spec!.transactions[0]!.accountNumber).toBe('11112222');
    expect(acct('1234567').rowIssues[0]).toMatchObject({ severity: 'error', column: 'account' });
    expect(acct('1234567', true).spec!.transactions[0]!.accountNumber).toBe('01234567');
    expect(acct('123456789').rowIssues[0]!.message).toContain('exactly 8');
    expect(acct('1.11E+07').rowIssues[0]!.message).toContain('scientific notation');
    expect(acct('1111222A').rowIssues[0]!.message).toContain('digits only');
    expect(acct('').rowIssues[0]!.message).toBe('Account number is missing.');
  });

  it('parses amounts in pounds exactly and rejects what it cannot read safely', () => {
    const amount = (v: string) => buildBacsFromCsv(input([['A', '000001', '11112222', v, 'R']]));
    expect(amount('1234.56').totalPence).toBe(123456);
    expect(amount('£1,234.56').totalPence).toBe(123456);
    expect(amount('GBP 10').totalPence).toBe(1000);
    expect(amount('10 GBP').totalPence).toBe(1000);
    expect(amount('0.1').totalPence).toBe(10);
    expect(amount('0.07').totalPence + amount('0.01').totalPence).toBe(8);
    for (const bad of ['', '0', '0.00', '-5.00', '(5.00)', '1.234', '1,23', 'ten', '1e3', '$5.00', '100000000.00']) {
      const r = amount(bad);
      expect(r.spec, bad).toBeNull();
      expect(r.rowIssues[0], bad).toMatchObject({ severity: 'error', column: 'amount' });
    }
    expect(amount('$5.00').rowIssues[0]!.message).toContain('pounds sterling');
    expect(amount('100000000.00').rowIssues[0]!.message).toContain('does not write');
    // 1,234 is ambiguous when other amounts in the column have decimals.
    const mixed = buildBacsFromCsv(input([['A', '000001', '11112222', '1,234', 'R'], ['B', '000001', '11112222', '5.50', 'R']]));
    expect(mixed.rowIssues[0]!.message).toContain('ambiguous');
  });

  it('never alters a reference: it reports what cannot be written', () => {
    expect(rowErrors([['A', '000001', '11112222', '1.00', 'INV#123']])[0]).toMatchObject({ column: 'reference' });
    expect(rowErrors([['A', '000001', '11112222', '1.00', 'A REFERENCE THAT IS TOO LONG']])[0]!.message).toContain('maximum is 18');
    expect(rowErrors([['A', '000001', '11112222', '1.00', 'contra']])[0]!.message).toContain('reserved');
    expect(buildBacsFromCsv(input([['A', '000001', '11112222', '1.00', 'inv-123/a']])).spec!.transactions[0]!.reference).toBe('INV-123/A');
  });

  it('uses the default reference for a blank cell, and warns when there is none', () => {
    const withDefault = buildBacsFromCsv(input([['A', '000001', '11112222', '1.00', '']], { settings: settings({ defaultReference: 'Wages Jan' }) }));
    expect(withDefault.spec!.transactions[0]!.reference).toBe('WAGES JAN');
    expect(withDefault.rowIssues).toEqual([]);
    const without = buildBacsFromCsv(input([['A', '000001', '11112222', '1.00', '']]));
    expect(without.spec!.transactions[0]!.reference).toBe('');
    expect(without.rowIssues).toMatchObject([{ severity: 'warning', column: 'reference' }]);
    const unmapped = buildBacsFromCsv(input([GOOD], { mapping: { name: 0, sortCode: 1, account: 2, amount: 3 }, settings: settings({ defaultReference: 'Wages' }) }));
    expect(unmapped.spec!.transactions[0]!.reference).toBe('WAGES');
  });

  it('warns about a short Direct Debit reference', () => {
    const debit = settings({ direction: 'debit', transactionCode: '17' });
    expect(rowWarnings([['A', '000001', '11112222', '1.00', 'AB-12']], { settings: debit })[0]!.message).toContain('at least six');
    expect(rowWarnings([['A', '000001', '11112222', '1.00', 'AB-12']])).toEqual([]);
  });

  it('takes a transaction code column, within the direction of the file', () => {
    const mapping = { ...MAPPING, code: 5 };
    const code = (v: string, s = settings()) => buildBacsFromCsv(input([[...GOOD, v]], { mapping, settings: s }));
    expect(code('z5').spec!.transactions[0]!.transactionCode).toBe('Z5');
    expect(code('').spec!.transactions[0]!.transactionCode).toBe('99');
    expect(code('17').rowIssues[0]!.message).toContain('separate files');
    expect(code('0N').rowIssues[0]).toMatchObject({ severity: 'error', column: 'code' });
    expect(code('55').rowIssues[0]).toMatchObject({ severity: 'error', column: 'code' });
    expect(code('01', settings({ direction: 'debit', transactionCode: '17' })).spec!.transactions[0]!.transactionCode).toBe('01');
  });

  it('takes a processing date column for 106-character records only', () => {
    const mapping = { ...MAPPING, date: 5 };
    const multi = settings({ recordLength: 106 });
    const result = convertCsvToBacs(input([[...GOOD, '16/01/2030'], [...GOOD, '2030-01-15'], [...GOOD, '']], { mapping, settings: multi }));
    expect(result.spec!.transactions.map((t) => t.processingDate)).toEqual(['2030-01-16', '2030-01-15', undefined]);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary.recordDates).toEqual(['2030-01-15', '2030-01-16']);
    expect(result.validation!.summary.contraCount).toBe(2);
    expect(rowErrors([[...GOOD, '01/16/2030']], { mapping, settings: multi })[0]).toMatchObject({ column: 'date' });
    expect(rowErrors([[...GOOD, '16/01/30']], { mapping, settings: multi })[0]).toMatchObject({ column: 'date' });
    expect(rowWarnings([[...GOOD, '2030-01-19']], { mapping, settings: multi })[0]!.message).toContain('weekend');
    expect(rowWarnings([[...GOOD, '2030-01-14']], { mapping, settings: multi })[0]!.message).toContain('earlier');
    expect(buildBacsFromCsv(input([[...GOOD, '2030-01-16']], { mapping })).mappingErrors[0]).toContain('106-character');
  });

  it('reports mapping problems', () => {
    expect(buildBacsFromCsv(input([GOOD], { mapping: {} })).mappingErrors).toEqual([
      'Choose which column contains the account name.',
      'Choose which column contains the sort code.',
      'Choose which column contains the account number.',
      'Choose which column contains the amount.',
    ]);
    expect(buildBacsFromCsv(input([GOOD], { mapping: { name: 0, sortCode: 1, account: 1, amount: 3 } })).mappingErrors).toEqual(['The same column is selected for more than one field.']);
  });

  it('keeps row numbers and source lines, and builds nothing if any row is wrong', () => {
    const result = buildBacsFromCsv(input([GOOD, ['B', '000001', 'x', '1.00', 'R'], GOOD], { rowLines: [2, 3, 5] }));
    expect(result.spec).toBeNull();
    expect(result.rowIssues).toMatchObject([{ row: 2, sourceLine: 3, column: 'account', severity: 'error' }]);
    expect(result.entryCount).toBe(2);
    expect(convertCsvToBacs(input([GOOD, ['B', '000001', 'x', '1.00', 'R']])).text).toBeNull();
  });

  it('refuses a total that one contra record cannot carry', () => {
    const rows = Array.from({ length: 11 }, () => ['A', '000001', '11112222', '99,999,999.99', 'R']);
    const result = buildBacsFromCsv(input(rows));
    expect(result.spec).toBeNull();
    expect(result.mappingErrors[0]).toContain('single contra record');
    expect(buildBacsFromCsv(input(rows, { settings: settings({ contra: false }) })).spec).not.toBeNull();
  });

  it('does not throw on short rows, hostile cells or a huge paste', () => {
    const hostile = [[], ['only one'], ['=HYPERLINK("x")', '@SUM(1)', '+1', '-1', '\t'], ['a'.repeat(10_000), '0'.repeat(500), '9'.repeat(500), '1e309', '\u0000']];
    expect(() => convertCsvToBacs(input(hostile))).not.toThrow();
    expect(convertCsvToBacs(input(hostile)).text).toBeNull();
    const many = Array.from({ length: 20_000 }, (_, i) => [`Payee ${i}`, '000001', String(10_000_000 + i), '12.34', `REF ${i}`]);
    const started = Date.now();
    const result = convertCsvToBacs(input(many));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary).toMatchObject({ paymentCount: 20_000, paymentTotalPence: 24_680_000 });
  });
});
