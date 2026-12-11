import { describe, expect, it } from 'vitest';
import { parseAmountToCents } from '../src/csv/amount.js';
import { parseDelimited } from '../src/csv/csv.js';
import {
  ABA_COLUMN_ROLES,
  abaLooksLikeHeaderRow,
  autoDetectAbaMapping,
  buildAbaFromCsv,
  convertCsvToAba,
  defaultAbaSettings,
  validateAbaSettings,
  type AbaBuildInput,
  type AbaColumnMapping,
  type AbaUserSettings,
} from '../src/convert/csvToAba.js';
import { ABA_TODAY } from './aba-helpers.js';

const MAPPING: AbaColumnMapping = { name: 0, bsb: 1, account: 2, amount: 3, reference: 4 };

function settings(overrides: Partial<AbaUserSettings> = {}): AbaUserSettings {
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
    ...overrides,
  };
}

function input(rows: string[][], overrides: Partial<AbaBuildInput> = {}): AbaBuildInput {
  return { rows, mapping: MAPPING, settings: settings(), now: { date: ABA_TODAY }, ...overrides };
}

const GOOD = ['Alex Example', '000-001', '11112222', '1500.00', 'PAY 15JAN'];

describe('ABA column mapping', () => {
  it('detects columns from common header names', () => {
    expect(autoDetectAbaMapping(['Account Name', 'BSB', 'Account Number', 'Amount', 'Reference'])).toEqual({ name: 0, bsb: 1, account: 2, amount: 3, reference: 4 });
    expect(autoDetectAbaMapping(['Employee', 'BSB No.', 'Acct No', 'Net Pay', 'Lodgement Ref', 'Transaction Code'])).toEqual({ name: 0, bsb: 1, account: 2, amount: 3, reference: 4, code: 5 });
    expect(autoDetectAbaMapping(['Payee Title', 'Bank BSB', 'Bank Account', 'Payment Amount (AUD)', 'Narration'])).toEqual({ name: 0, bsb: 1, account: 2, amount: 3, reference: 4 });
    expect(autoDetectAbaMapping(['x', 'y'])).toEqual({});
  });

  it('never maps one column to two roles, and lists every role once', () => {
    const mapping = autoDetectAbaMapping(['Account Name', 'Account', 'BSB', 'Amount']);
    const used = Object.values(mapping);
    expect(new Set(used).size).toBe(used.length);
    expect(mapping).toMatchObject({ name: 0, account: 1, bsb: 2, amount: 3 });
    expect(new Set(ABA_COLUMN_ROLES.map((r) => r.role)).size).toBe(ABA_COLUMN_ROLES.length);
  });

  it('tells a header row from a data row', () => {
    expect(abaLooksLikeHeaderRow(['Name', 'BSB', 'Account', 'Amount'])).toBe(true);
    expect(abaLooksLikeHeaderRow(GOOD)).toBe(false);
    expect(abaLooksLikeHeaderRow(['Alex', '000001', '1234', '15'])).toBe(false);
    expect(abaLooksLikeHeaderRow([])).toBe(false);
  });
});

describe('ABA settings', () => {
  const issues = (overrides: Partial<AbaUserSettings>): string[] => validateAbaSettings(settings(overrides), ABA_TODAY).map((i) => `${i.severity}:${i.field}`);

  it('accepts the base settings', () => {
    expect(validateAbaSettings(settings(), ABA_TODAY)).toEqual([]);
  });

  it('reports each bad setting against its field', () => {
    expect(issues({ financialInstitution: 'AB' })).toEqual(['error:financialInstitution']);
    expect(issues({ financialInstitution: 'A1C' })).toEqual(['error:financialInstitution']);
    expect(issues({ userName: '' })).toEqual(['error:userName']);
    expect(issues({ userName: 'X'.repeat(27) })).toEqual(['error:userName']);
    expect(issues({ userName: 'Café' })).toEqual(['error:userName']);
    expect(issues({ userId: '' })).toEqual(['error:userId']);
    expect(issues({ userId: '12345A' })).toEqual(['error:userId']);
    expect(issues({ userId: '000000' })).toEqual(['warning:userId']);
    expect(issues({ description: '' })).toEqual(['error:description']);
    expect(issues({ processingDate: '' })).toEqual(['error:processingDate']);
    expect(issues({ processingDate: '2030-01-19' })).toEqual(['warning:processingDate']);
    expect(issues({ processingDate: '2030-01-10' })).toEqual(['warning:processingDate']);
    expect(issues({ transactionCode: '22' })).toEqual(['error:transactionCode']);
    expect(issues({ traceBsb: '12345' })).toEqual(['error:traceBsb']);
    expect(issues({ traceAccountNumber: '' })).toEqual(['error:traceAccountNumber']);
    expect(issues({ traceAccountNumber: '1234567890' })).toEqual(['error:traceAccountNumber']);
    expect(issues({ remitterName: 'SEVENTEEN CHARS!!' })).toEqual(['error:remitterName']);
    expect(issues({ defaultReference: 'X'.repeat(19) })).toEqual(['error:defaultReference']);
    expect(issues({ balancing: { enabled: true, accountTitle: '', lodgementReference: '' } })).toEqual(['error:balancing.accountTitle']);
  });
});

describe('CSV to ABA conversion', () => {
  it('converts rows and the result validates clean', () => {
    const result = convertCsvToAba(input([GOOD, ['Blake Sample', '000002', '222333', '2,345.67', 'INV 42']]));
    expect(result.rowIssues).toEqual([]);
    expect(result.mappingErrors).toEqual([]);
    expect(result).toMatchObject({ entryCount: 2, totalCents: 384567 });
    const lines = result.text!.split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe('1' + '000-001' + ' 11112222' + ' ' + '53' + '0000150000' + 'Alex Example'.padEnd(32) + 'PAY 15JAN'.padEnd(18) + '000-999' + ' 12345678' + 'EXAMPLE CO'.padEnd(16) + '00000000');
    expect(lines[2]!.slice(0, 30)).toBe('1000-002   222333 530000234567');
    expect(lines[3]!.slice(20, 50)).toBe('0000384567' + '0000384567' + '0000000000');
    expect(result.validation!.findings.map((f) => f.code)).toEqual(['FILE_UNBALANCED']);
  });

  it('amounts are exact: no floating point, no rounding, no guessing', () => {
    const amounts = (values: string[]) => buildAbaFromCsv(input(values.map((v) => [GOOD[0]!, GOOD[1]!, GOOD[2]!, v, GOOD[4]!])));
    const ok = amounts(['0.10', '0.20', '19.99', '1,234.56', '$5', 'A$7.50', 'AUD 3']);
    expect(ok.spec!.transactions.map((t) => t.amountCents)).toEqual([10, 20, 1999, 123456, 500, 750, 300]);
    const bad = amounts(['1.005', '-5.00', '0', '', 'abc', '1,234', '99999999999.00', 'US$5']);
    expect(bad.spec).toBeNull();
    expect(bad.rowIssues.filter((i) => i.severity === 'error').map((i) => i.row)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(bad.rowIssues.every((i) => i.column === 'amount')).toBe(true);
    expect(bad.rowIssues[5]!.message).toMatch(/ambiguous/);
    // The AUD markers are only accepted when asked for.
    expect(parseAmountToCents('A$7.50').ok).toBe(false);
    expect(parseAmountToCents('A$7.50', { columnHasDecimals: true, currency: 'AUD' })).toEqual({ ok: true, cents: 750 });
    expect(parseAmountToCents('US$7.50', { columnHasDecimals: true, currency: 'AUD' }).ok).toBe(false);
  });

  it('BSBs: accepts hyphen, space or bare digits; rejects the rest; restores leading zeros only on request', () => {
    const bsbs = (values: string[], overrides: Partial<AbaUserSettings> = {}) =>
      buildAbaFromCsv(input(values.map((v) => [GOOD[0]!, v, GOOD[2]!, GOOD[3]!, GOOD[4]!]), { settings: settings(overrides) }));
    expect(bsbs(['012-345', '012345', '012 345']).spec!.transactions.map((t) => t.bsb)).toEqual(['012-345', '012-345', '012-345']);
    const bad = bsbs(['', '12345', '1234567', '12A456']);
    expect(bad.rowIssues.map((i) => `${i.row}:${i.column}:${i.severity}`)).toEqual(['1:bsb:error', '2:bsb:error', '3:bsb:error', '4:bsb:error']);
    expect(bad.rowIssues[1]!.message).toMatch(/Restore leading zeros/);
    expect(bsbs(['12345'], { restoreLeadingZeros: true }).spec!.transactions[0]!.bsb).toBe('012-345');
  });

  it('account numbers: spreadsheet damage and impossible values are errors', () => {
    const accounts = (values: string[]) => buildAbaFromCsv(input(values.map((v) => [GOOD[0]!, GOOD[1]!, v, GOOD[3]!, GOOD[4]!])));
    const bad = accounts(['', '1.23E+11', '12/34', '1234567890', '000000']);
    expect(bad.rowIssues.map((i) => `${i.row}:${i.severity}`)).toEqual(['1:error', '2:error', '3:error', '4:error', '5:error']);
    expect(bad.rowIssues[1]!.message).toMatch(/scientific notation/);
    const ok = accounts(['1234 5678', '00-1234', '12-345-6789', 'A123']);
    expect(ok.spec!.transactions.map((t) => t.accountNumber)).toEqual(['12345678', '00-1234', '123456789', 'A123']);
    expect(ok.rowIssues.map((i) => `${i.row}:${i.severity}`)).toEqual(['1:warning', '3:warning', '4:warning']);
  });

  it('names: folded to plain characters and shortened with a warning; impossible ones rejected', () => {
    const names = (values: string[]) => buildAbaFromCsv(input(values.map((v) => [v, GOOD[1]!, GOOD[2]!, GOOD[3]!, GOOD[4]!])));
    const ok = names(['José Ñandú', 'O’Brien “Bob”', 'A'.repeat(40)]);
    expect(ok.spec!.transactions.map((t) => t.accountTitle)).toEqual(['Jose Nandu', "O'Brien 'Bob'", 'A'.repeat(32)]);
    expect(ok.rowIssues.every((i) => i.severity === 'warning')).toBe(true);
    expect(ok.rowIssues).toHaveLength(3);
    const bad = names(['', '山田', 'A <B>']);
    expect(bad.spec).toBeNull();
    expect(bad.rowIssues.map((i) => `${i.row}:${i.column}:${i.severity}`)).toEqual(['1:name:error', '2:name:error', '3:name:error']);
  });

  it('lodgement reference: per row, or the default; never shortened', () => {
    const noColumn = buildAbaFromCsv(input([GOOD.slice(0, 4)], { mapping: { name: 0, bsb: 1, account: 2, amount: 3 }, settings: settings({ defaultReference: 'WAGES' }) }));
    expect(noColumn.spec!.transactions[0]!.lodgementReference).toBe('WAGES');
    const missing = buildAbaFromCsv(input([GOOD.slice(0, 4)], { mapping: { name: 0, bsb: 1, account: 2, amount: 3 } }));
    expect(missing.spec).toBeNull();
    expect(missing.mappingErrors.join(' ')).toMatch(/lodgement reference/);
    const emptyCell = buildAbaFromCsv(input([[...GOOD.slice(0, 4), '']]));
    expect(emptyCell.rowIssues.map((i) => `${i.column}:${i.severity}`)).toEqual(['reference:error']);
    const fallback = buildAbaFromCsv(input([[...GOOD.slice(0, 4), '']], { settings: settings({ defaultReference: 'WAGES' }) }));
    expect(fallback.spec!.transactions[0]!.lodgementReference).toBe('WAGES');
    const long = buildAbaFromCsv(input([[...GOOD.slice(0, 4), 'X'.repeat(19)]]));
    expect(long.rowIssues[0]).toMatchObject({ column: 'reference', severity: 'error' });
  });

  it('transaction code: from the settings, or per row', () => {
    const rows = [[...GOOD, '50'], [...GOOD, ''], [...GOOD, '13']];
    const result = buildAbaFromCsv(input(rows, { mapping: { ...MAPPING, code: 5 } }));
    expect(result.spec!.transactions.map((t) => t.transactionCode)).toEqual(['50', '53', '13']);
    const bad = buildAbaFromCsv(input([[...GOOD, '22']], { mapping: { ...MAPPING, code: 5 } }));
    expect(bad.rowIssues[0]).toMatchObject({ column: 'code', severity: 'error' });
  });

  it('adds a balancing debit to the trace account as the last record', () => {
    const result = convertCsvToAba(
      input([GOOD, ['Blake Sample', '000-002', '222333', '500.00', 'PAY']], { settings: settings({ balancing: { enabled: true, accountTitle: 'EXAMPLE CO PTY LTD', lodgementReference: '' } }) }),
    );
    expect(result.entryCount).toBe(3);
    expect(result.totalCents).toBe(200000);
    const lines = result.text!.split('\r\n');
    expect(lines[3]).toBe('1' + '000-999' + ' 12345678' + ' ' + '13' + '0000200000' + 'EXAMPLE CO PTY LTD'.padEnd(32) + 'PAYROLL'.padEnd(18) + '000-999' + ' 12345678' + 'EXAMPLE CO'.padEnd(16) + '00000000');
    expect(lines[4]!.slice(20, 50)).toBe('0000000000' + '0000200000' + '0000200000');
    expect(lines[4]!.slice(74, 80)).toBe('000003');
    expect(result.validation!.findings.map((f) => f.code)).toEqual(['FILE_BALANCED']);
    expect(result.validation!.summary.balanced).toBe(true);
  });

  it('balances a file of debits with a credit, and refuses when there is nothing to balance', () => {
    const debits = convertCsvToAba(input([GOOD], { settings: settings({ transactionCode: '13', balancing: { enabled: true, accountTitle: 'EXAMPLE CO', lodgementReference: 'COLLECTIONS' } }) }));
    const last = debits.spec!.transactions[1]!;
    expect(last).toMatchObject({ transactionCode: '50', amountCents: 150000, lodgementReference: 'COLLECTIONS', bsb: '000-999' });
    expect(debits.validation!.summary.balanced).toBe(true);
    const already = buildAbaFromCsv(
      input([[...GOOD, '50'], [...GOOD, '13']], { mapping: { ...MAPPING, code: 5 }, settings: settings({ balancing: { enabled: true, accountTitle: 'EXAMPLE CO', lodgementReference: '' } }) }),
    );
    expect(already.spec).toBeNull();
    expect(already.mappingErrors.join(' ')).toMatch(/already balance/);
  });

  it('refuses a total the file total record cannot carry', () => {
    const rows = Array.from({ length: 2 }, () => [GOOD[0]!, GOOD[1]!, GOOD[2]!, '60000000.00', GOOD[4]!]);
    const result = buildAbaFromCsv(input(rows));
    expect(result.spec).toBeNull();
    expect(result.mappingErrors.join(' ')).toMatch(/99,999,999\.99/);
  });

  it('reports mapping problems and blocks generation on any error', () => {
    expect(buildAbaFromCsv(input([GOOD], { mapping: { name: 0 } })).mappingErrors).toHaveLength(4);
    expect(buildAbaFromCsv(input([GOOD], { mapping: { ...MAPPING, bsb: 0 } })).mappingErrors.join(' ')).toMatch(/same column/);
    expect(buildAbaFromCsv(input([])).mappingErrors.join(' ')).toMatch(/no data rows/);
    const oneBad = convertCsvToAba(input([GOOD, ['Bad', '000-001', '1', 'x', 'r']]));
    expect(oneBad).toMatchObject({ text: null, validation: null, spec: null });
    expect(oneBad.rowIssues[0]).toMatchObject({ row: 2, column: 'amount', severity: 'error' });
    const badSettings = convertCsvToAba(input([GOOD], { settings: settings({ userId: '' }) }));
    expect(badSettings.text).toBeNull();
  });

  it('keeps source line numbers, honours line ending options, and upper-cases the bank abbreviation', () => {
    const parsed = parseDelimited('name,bsb,account,amount,ref\n\nA,000-001,1,x,r\n');
    const result = buildAbaFromCsv(input(parsed.rows.slice(1), { rowLines: parsed.rowLines.slice(1) }));
    expect(result.rowIssues[0]).toMatchObject({ row: 1, sourceLine: 3 });
    const lf = convertCsvToAba(input([GOOD], { settings: settings({ lineEnding: 'LF', finalNewline: false, financialInstitution: 'xxx' }) }));
    expect(lf.text).not.toContain('\r');
    expect(lf.text!.endsWith('\n')).toBe(false);
    expect(lf.text!.slice(20, 23)).toBe('XXX');
    expect(lf.validation!.counts.error).toBe(0);
  });

  it('handles 50,000 rows', () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => [`Payee ${i}`, '000-001', String(100000 + i), '1.00', 'PAY']);
    const result = convertCsvToAba(input(rows));
    expect(result.validation!.summary).toMatchObject({ transactionCount: 50_000, totalCreditCents: 5_000_000 });
    expect(result.validation!.counts.error).toBe(0);
  });
});
