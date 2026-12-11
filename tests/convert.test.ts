import { describe, expect, it } from 'vitest';
import {
  autoDetectMapping,
  convertCsvToNacha,
  defaultSettings,
  looksLikeHeaderRow,
  parseAccountType,
  transactionCodeFor,
  validateSettings,
  type ColumnMapping,
  type OriginatorSettings,
} from '../src/convert/csvToNacha.js';
import { parseDelimited } from '../src/csv/csv.js';
import { entriesToRows, parseNacha, rowToCsvCells, ENTRY_CSV_COLUMNS } from '../src/nacha/index.js';
import { toCsv } from '../src/csv/csv.js';
import { RTN, TODAY } from './helpers.js';

const NOW = { date: TODAY, time: '0930' };

function settings(overrides: Partial<OriginatorSettings> = {}): OriginatorSettings {
  return {
    ...defaultSettings(),
    companyName: 'EXAMPLE CO',
    companyIdentification: '1234567890',
    immediateDestination: RTN.a,
    immediateDestinationName: 'EXAMPLE BANK',
    immediateOrigin: '1234567890',
    immediateOriginName: 'EXAMPLE CO',
    odfiRouting: RTN.a,
    secCode: 'PPD',
    companyEntryDescription: 'PAYROLL',
    effectiveEntryDate: '2027-01-15',
    ...overrides,
  };
}

const CSV = [
  'Employee Name,Routing Number,Account Number,Account Type,Amount,Employee ID,Memo',
  'Alex Example,222222226,1001001,Checking,"1,500.00",E001,',
  'Blake Sample,123456780,2002002,Savings,2345.67,E002,JAN BONUS',
  'Casey Testcase,111111118,3003003,checking,0.99,E003,',
].join('\r\n');

function convert(csv: string, s: OriginatorSettings = settings(), mapping?: ColumnMapping) {
  const parsed = parseDelimited(csv);
  const [header, ...rows] = parsed.rows;
  return convertCsvToNacha({ rows, rowLines: parsed.rowLines.slice(1), mapping: mapping ?? autoDetectMapping(header!), settings: s, now: NOW });
}

describe('column detection', () => {
  it('maps common header names', () => {
    expect(autoDetectMapping(['Employee Name', 'Routing Number', 'Account Number', 'Account Type', 'Amount', 'Employee ID', 'Memo'])).toEqual({
      name: 0, routing: 1, account: 2, accountType: 3, amount: 4, id: 5, addenda: 6,
    });
    expect(autoDetectMapping(['ABA', 'Acct #', 'Payee', 'Net Pay'])).toEqual({ routing: 0, account: 1, name: 2, amount: 3 });
    expect(autoDetectMapping(['amount', 'name', 'account_number', 'routing_number'])).toEqual({ amount: 0, name: 1, account: 2, routing: 3 });
    expect(autoDetectMapping(['Bank Routing #', 'Bank Account #', 'Vendor Name', 'Payment Amount', 'Type'])).toEqual({
      routing: 0, account: 1, name: 2, amount: 3, accountType: 4,
    });
  });
  it('does not confuse account name, account type and account number', () => {
    expect(autoDetectMapping(['Account Name', 'Account Type', 'Account', 'Routing', 'Amt'])).toEqual({
      name: 0, accountType: 1, account: 2, routing: 3, amount: 4,
    });
  });
  it('leaves unknown headers unmapped', () => {
    expect(autoDetectMapping(['foo', 'bar'])).toEqual({});
  });
  it('recognises a header row', () => {
    expect(looksLikeHeaderRow(['Name', 'Routing', 'Amount'])).toBe(true);
    expect(looksLikeHeaderRow(['Alex Example', '222222226', '12.50'])).toBe(false);
    expect(looksLikeHeaderRow([])).toBe(false);
  });
});

describe('helpers', () => {
  it('parses account types', () => {
    for (const v of ['Checking', 'CHK', 'c', 'DDA', '22']) expect(parseAccountType(v)).toBe('checking');
    for (const v of ['Savings', 'sav', 'S', '32']) expect(parseAccountType(v)).toBe('savings');
    for (const v of ['', 'loan', 'x', 'money market']) expect(parseAccountType(v)).toBeNull();
  });
  it('chooses transaction codes', () => {
    expect(transactionCodeFor('checking', 'credit', false)).toBe('22');
    expect(transactionCodeFor('checking', 'debit', false)).toBe('27');
    expect(transactionCodeFor('savings', 'credit', false)).toBe('32');
    expect(transactionCodeFor('savings', 'debit', false)).toBe('37');
    expect(transactionCodeFor('checking', 'credit', true)).toBe('23');
    expect(transactionCodeFor('checking', 'debit', true)).toBe('28');
    expect(transactionCodeFor('savings', 'credit', true)).toBe('33');
    expect(transactionCodeFor('savings', 'debit', true)).toBe('38');
  });
});

describe('validateSettings', () => {
  const fields = (s: OriginatorSettings, severity: 'error' | 'warning' = 'error'): string[] =>
    validateSettings(s, TODAY).filter((i) => i.severity === severity).map((i) => i.field);

  it('accepts complete settings', () => {
    expect(validateSettings(settings(), TODAY)).toEqual([]);
  });
  it('requires and bounds each field', () => {
    expect(fields(settings({ companyName: '' }))).toEqual(['companyName']);
    expect(fields(settings({ companyName: 'A NAME LONGER THAN 16' }))).toEqual(['companyName']);
    expect(fields(settings({ companyIdentification: '123456789' }))).toEqual(['companyIdentification']);
    expect(fields(settings({ immediateDestination: '123456789' }))).toEqual(['immediateDestination']);
    expect(fields(settings({ immediateDestination: '11000000' }))).toEqual(['immediateDestination']);
    expect(fields(settings({ immediateOrigin: '12345' }))).toEqual(['immediateOrigin']);
    expect(fields(settings({ odfiRouting: '110000001' }))).toEqual(['odfiRouting']);
    expect(fields(settings({ odfiRouting: '11000000' }))).toEqual([]);
    expect(fields(settings({ secCode: 'IAT' }))).toEqual(['secCode']);
    expect(fields(settings({ companyEntryDescription: '' }))).toEqual(['companyEntryDescription']);
    expect(fields(settings({ companyEntryDescription: 'ELEVEN CHARS' }))).toEqual(['companyEntryDescription']);
    expect(fields(settings({ effectiveEntryDate: '' }))).toEqual(['effectiveEntryDate']);
    expect(fields(settings({ fileIdModifier: 'a' }))).toEqual(['fileIdModifier']);
    expect(fields(settings({ secCode: 'TEL', direction: 'credit' }))).toEqual(['direction']);
    expect(fields(settings({ serviceClassCode: '225' }))).toEqual(['serviceClassCode']);
  });
  it('warns about weekend and past dates without blocking', () => {
    expect(fields(settings({ effectiveEntryDate: '2027-01-16' }), 'warning')).toEqual(['effectiveEntryDate']);
    expect(fields(settings({ effectiveEntryDate: '2027-01-12' }), 'warning')).toEqual(['effectiveEntryDate']);
    expect(fields(settings({ effectiveEntryDate: '2027-01-16' }))).toEqual([]);
  });
  it('validates the offset account only when the offset is enabled', () => {
    const off = { enabled: true, routingNumber: '', accountNumber: '', accountType: 'checking' as const };
    expect(fields(settings({ offset: off }))).toEqual(['offset.routingNumber', 'offset.accountNumber']);
    expect(fields(settings({ offset: { ...off, enabled: false } }))).toEqual([]);
    expect(fields(settings({ offset: { ...off, routingNumber: RTN.a, accountNumber: '900900' }, serviceClassCode: '220' }))).toEqual(['serviceClassCode']);
  });
});

describe('convertCsvToNacha', () => {
  it('converts the sample and the result passes the validator with zero errors and warnings', () => {
    const r = convert(CSV);
    expect(r.settingIssues).toEqual([]);
    expect(r.mappingErrors).toEqual([]);
    expect(r.rowIssues).toEqual([]);
    expect(r.entryCount).toBe(3);
    expect(r.totalCents).toBe(384666);
    expect(r.text).not.toBeNull();
    expect(r.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    const records = r.text!.trimEnd().split('\r\n');
    expect(records).toHaveLength(10);
    expect(records[2]).toBe('622' + '222222226' + '1001001'.padEnd(17) + '0000150000' + 'E001'.padEnd(15) + 'Alex Example'.padEnd(22) + '  ' + '0' + '110000000000001');
    expect(records[3]!.slice(0, 3)).toBe('632');
    expect(records[4]!.slice(0, 12)).toBe('705JAN BONUS');
    expect(records[6]!.slice(0, 44)).toBe('8220' + '000004' + '0045679011' + '000000000000' + '000000384666');
  });

  it('works for a tab-separated paste from a spreadsheet', () => {
    const r = convert(CSV.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, '\t'));
    expect(r.rowIssues).toEqual([]);
    expect(r.totalCents).toBe(384666);
    expect(r.validation!.noErrors).toBe(true);
  });

  it('generates debits, LF line endings and WEB payment type codes', () => {
    const r = convert(CSV.replace(',JAN BONUS', ','), settings({ direction: 'debit', secCode: 'WEB', lineEnding: 'LF', paymentTypeCode: 'R', companyEntryDescription: 'PURCHASE' }));
    expect(r.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    const records = r.text!.trimEnd().split('\n');
    expect(records[1]!.slice(0, 4)).toBe('5225');
    expect(records[2]!.slice(0, 3)).toBe('627');
    expect(records[2]!.slice(76, 78)).toBe('R ');
    expect(r.text).not.toContain('\r');
  });

  it('adds a balancing offset entry when asked', () => {
    const r = convert(CSV, settings({ offset: { enabled: true, routingNumber: RTN.a, accountNumber: '900900900', accountType: 'checking' } }));
    expect(r.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    expect(r.validation!.summary).toMatchObject({ totalDebitCents: 384666, totalCreditCents: 384666, balanced: true, entryCount: 4 });
    const records = r.text!.trimEnd().split('\r\n');
    expect(records[1]!.slice(0, 4)).toBe('5200');
    const offset = records[6]!;
    expect(offset.slice(0, 12)).toBe('627110000000');
    expect(offset.slice(29, 39)).toBe('0000384666');
    expect(r.validation!.findings.map((f) => f.code)).toContain('FILE_BALANCED');
  });

  it('generates prenotes with zero amounts', () => {
    const r = convert(CSV, settings({ prenote: true }));
    expect(r.validation!.noErrors).toBe(true);
    const entries = r.text!.split('\r\n').filter((l) => l.startsWith('6'));
    expect(entries.map((l) => l.slice(1, 3))).toEqual(['23', '33', '23']);
    expect(entries.every((l) => l.slice(29, 39) === '0000000000')).toBe(true);
  });

  it('reports row errors inline and generates nothing', () => {
    const csv = [
      'name,routing,account,type,amount,id,memo',
      ',222222226,1001001,checking,10.00,,',
      'Bad Routing,222222222,1001001,checking,10.00,,',
      'Short Routing,21000021,1001001,checking,10.00,,',
      'Bad Account,222222226,12#45,checking,10.00,,',
      'Sci Account,222222226,1.23457E+11,checking,10.00,,',
      'Long Account,222222226,123456789012345678,checking,10.00,,',
      'Bad Type,222222226,1001001,loan,10.00,,',
      'Bad Amount,222222226,1001001,checking,ten,,',
      'Zero Amount,222222226,1001001,checking,0.00,,',
      'Neg Amount,222222226,1001001,checking,-10.00,,',
      'Ambiguous,222222226,1001001,checking,"1,234",,',
      'Long Id,222222226,1001001,checking,10.00,1234567890123456,',
      `Long Memo,222222226,1001001,checking,10.00,,${'x'.repeat(81)}`,
      'Good Row,222222226,1001001,checking,10.00,,',
    ].join('\n');
    const r = convert(csv);
    expect(r.text).toBeNull();
    expect(r.spec).toBeNull();
    expect(r.validation).toBeNull();
    const errs = r.rowIssues.filter((i) => i.severity === 'error');
    expect(errs.map((i) => `${i.row}:${i.column}`)).toEqual([
      '1:name', '2:routing', '3:routing', '4:account', '5:account', '6:account', '7:accountType',
      '8:amount', '9:amount', '10:amount', '11:amount', '12:id', '13:addenda',
    ]);
    expect(errs[0]!.sourceLine).toBe(2);
    expect(errs[2]!.message).toMatch(/8 digits instead of 9/);
    expect(errs[4]!.message).toMatch(/scientific notation/);
    expect(errs[10]!.message).toMatch(/ambiguous/);
    expect(r.entryCount).toBe(1);
  });

  it('restores leading zeros on routing numbers only when asked, and still checks the check digit', () => {
    const csv = 'name,routing,account,amount\nZero Lead,11111111,1001001,10.00\n';
    expect(convert(csv).rowIssues.map((i) => i.column)).toEqual(['routing']);
    const r = convert(csv, settings({ restoreLeadingZeros: true }));
    expect(r.rowIssues).toEqual([]);
    expect(r.text!.split('\r\n')[2]!.slice(3, 12)).toBe('011111111');
    const bad = convert('name,routing,account,amount\nZero Lead,11111112,1001001,10.00\n', settings({ restoreLeadingZeros: true }));
    expect(bad.rowIssues[0]!.message).toMatch(/check digit/);
  });

  it('warns, without blocking, about long names, accents and separators in account numbers', () => {
    const csv = 'name,routing,account,amount\nJosé Alexander Montgomery-Smythe III,222222226,10-01 001,10.00\n';
    const r = convert(csv);
    expect(r.rowIssues.every((i) => i.severity === 'warning')).toBe(true);
    expect(r.rowIssues.map((i) => i.column)).toEqual(['name', 'name', 'account']);
    const entry = r.text!.split('\r\n')[2]!;
    expect(entry.slice(54, 76)).toBe('Jose Alexander Montgom');
    expect(entry.slice(12, 29)).toBe('1001001'.padEnd(17));
    expect(r.validation!.noErrors).toBe(true);
  });

  it('refuses addenda for TEL and requires the mandatory columns', () => {
    const tel = convert(CSV, settings({ secCode: 'TEL', direction: 'debit' }));
    expect(tel.rowIssues.map((i) => `${i.row}:${i.column}`)).toEqual(['2:addenda']);
    const r = convert(CSV, settings(), { name: 0, routing: 1 });
    expect(r.mappingErrors).toEqual(['Choose which column contains the account number.', 'Choose which column contains the amount.']);
    expect(convert(CSV, settings(), { name: 0, routing: 1, account: 2, amount: 2 }).mappingErrors).toContain('The same column is selected for more than one field.');
  });

  it('uses the default account type when no column is mapped', () => {
    const r = convert('name,routing,account,amount\nA,222222226,1,5.00\n', settings({ defaultAccountType: 'savings' }));
    expect(r.text!.split('\r\n')[2]!.slice(0, 3)).toBe('632');
  });

  it('does not generate when settings are invalid', () => {
    const r = convert(CSV, settings({ companyIdentification: '' }));
    expect(r.text).toBeNull();
    expect(r.settingIssues.map((i) => i.field)).toEqual(['companyIdentification']);
  });

  it('handles 50,000 rows and the result validates clean', () => {
    const rows: string[][] = [];
    for (let i = 0; i < 50_000; i++) {
      rows.push([`RECEIVER ${i}`, [RTN.b, RTN.c, RTN.d][i % 3]!, String(100000 + i), `${1 + (i % 900)}.${String(i % 100).padStart(2, '0')}`]);
    }
    const started = Date.now();
    const r = convertCsvToNacha({ rows, mapping: { name: 0, routing: 1, account: 2, amount: 3 }, settings: settings(), now: NOW });
    expect(r.rowIssues).toEqual([]);
    expect(r.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    expect(r.validation!.summary.entryCount).toBe(50_000);
    expect(r.text!.split('\r\n').length - 1).toBe(50_010);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('NACHA -> CSV', () => {
  it('exports entries with masked or full account numbers, safely escaped', () => {
    const csvIn = 'name,routing,account,amount,memo\n=HYPERLINK("x"),222222226,998877665544,10.00,+SUM(1)\n';
    const r = convert(csvIn);
    expect(r.validation!.noErrors).toBe(true);
    const rows = entriesToRows(parseNacha(r.text!));
    const masked = toCsv([[...ENTRY_CSV_COLUMNS], ...rows.map((row) => rowToCsvCells(row, true))]);
    const full = toCsv([[...ENTRY_CSV_COLUMNS], ...rows.map((row) => rowToCsvCells(row, false))]);
    expect(masked.split('\r\n')[0]).toBe('Batch,SEC,Company,Description,Effective Date,Name,Routing Number,Account Number,Amount,Direction,Transaction Code,Transaction Type,ID Number,Trace Number,Addenda');
    expect(masked).toContain('********5544');
    expect(masked).not.toContain('998877665544');
    expect(full).toContain('998877665544');
    expect(full).toContain('"\'=HYPERLINK(""x"")"');
    expect(full).toContain("'+SUM(1)");
    expect(full).toContain(',10.00,credit,22,Checking credit (deposit),');
    const lines = full.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
  });
});
