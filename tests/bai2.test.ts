import { describe, expect, it } from 'vitest';
import {
  BAI2_ACCOUNT_FIXED_FIELDS,
  BAI2_AS_OF_DATE_MODIFIERS,
  BAI2_FUNDS_TYPES,
  BAI2_GROUP_STATUSES,
  BAI2_LAYOUTS,
  BAI2_LAYOUTS_BY_CODE,
  BAI2_STRUCTURE,
  BAI2_TYPE_CODE_RANGES,
  BAI2_TYPE_CODES,
  bai2DateToIso,
  bai2Field,
  bai2ImpliedDecimals,
  bai2RecordLabel,
  bai2Value,
  describeBai2TypeCode,
  formatBai2Amount,
  formatBai2Minor,
  formatBai2Time,
  getBai2FieldDef,
  getBai2FundsType,
  getBai2TypeCodeRange,
  isBai2CurrencyCode,
  isBai2RecordCode,
  isBai2Time,
  parse,
  parseBai2,
  parseBai2Amount,
  parseBai2Date,
  splitBai2Lines,
} from '../src/bai2/index.js';
import { cleanLines, oneAccount } from './bai2-helpers.js';

const text = (lines: string[]): string => lines.join('\n') + '\n';

describe('BAI2 record layouts', () => {
  it('defines the eight records, each starting with its record code', () => {
    expect(BAI2_LAYOUTS.map((l) => l.code)).toEqual(['01', '02', '03', '16', '88', '49', '98', '99']);
    for (const layout of BAI2_LAYOUTS) {
      expect(layout.fields[0]!.key).toBe('recordCode');
      expect(layout.fields[0]!.literal).toBe(layout.code);
      expect(layout.fields.map((f) => f.number)).toEqual(layout.fields.map((_, i) => i + 1));
      const keys = layout.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const f of layout.fields) {
        expect(f.name.length).toBeGreaterThan(2);
        expect(f.notes.length).toBeGreaterThan(10);
        expect(f.contents.length).toBeGreaterThan(0);
      }
      expect(BAI2_LAYOUTS_BY_CODE[layout.code]).toBe(layout);
      expect(layout.ending.length).toBeGreaterThan(10);
    }
  });

  it('has the field counts of the specification', () => {
    const count = (code: keyof typeof BAI2_LAYOUTS_BY_CODE): number => BAI2_LAYOUTS_BY_CODE[code].fields.length;
    expect(count('01')).toBe(9);
    expect(count('02')).toBe(8);
    expect(count('03')).toBe(7);
    expect(count('16')).toBe(7);
    expect(count('49')).toBe(3);
    expect(count('98')).toBe(4);
    expect(count('99')).toBe(4);
    expect(BAI2_ACCOUNT_FIXED_FIELDS).toBe(3);
    expect(BAI2_LAYOUTS_BY_CODE['03'].fields.filter((f) => f.repeating).map((f) => f.key)).toEqual(['typeCode', 'amount', 'itemCount', 'fundsType']);
  });

  it('marks the optional fields the specification marks', () => {
    const optional = (code: keyof typeof BAI2_LAYOUTS_BY_CODE): string[] =>
      BAI2_LAYOUTS_BY_CODE[code].fields.filter((f) => f.requirement === 'O').map((f) => f.key);
    expect(optional('01')).toEqual(['physicalRecordLength', 'blockSize']);
    expect(optional('02')).toEqual(['ultimateReceiverId', 'asOfTime', 'currencyCode', 'asOfDateModifier']);
    expect(optional('49')).toEqual([]);
  });

  it('looks up fields and record codes', () => {
    expect(getBai2FieldDef(BAI2_LAYOUTS_BY_CODE['02'], 'asOfDate').number).toBe(5);
    expect(() => getBai2FieldDef(BAI2_LAYOUTS_BY_CODE['02'], 'nope')).toThrow();
    expect(isBai2RecordCode('16')).toBe(true);
    expect(isBai2RecordCode('89')).toBe(false);
    expect(isBai2RecordCode('toString')).toBe(false);
    expect(bai2RecordLabel('49')).toBe('Account Trailer (49)');
    expect(bai2RecordLabel('77')).toBeNull();
    expect(BAI2_STRUCTURE.map((n) => n.code)).toEqual(['01', '02', '03', '16', '88', '49', '98', '99']);
  });
});

describe('BAI2 codes', () => {
  it('classifies type codes by range', () => {
    const cat = (c: string): string => describeBai2TypeCode(c).category;
    expect(cat('001')).toBe('status');
    expect(cat('099')).toBe('status');
    expect(cat('100')).toBe('credit');
    expect(cat('101')).toBe('credit');
    expect(cat('399')).toBe('credit');
    expect(cat('400')).toBe('debit');
    expect(cat('699')).toBe('debit');
    expect(cat('700')).toBe('loan');
    expect(cat('799')).toBe('loan');
    expect(cat('890')).toBe('nonMonetary');
    expect(cat('900')).toBe('customStatus');
    expect(cat('919')).toBe('customStatus');
    expect(cat('920')).toBe('customCredit');
    expect(cat('959')).toBe('customCredit');
    expect(cat('960')).toBe('customDebit');
    expect(cat('999')).toBe('customDebit');
    for (const gap of ['000', '800', '889', '891', '899', '', '10', '1000', 'ABC', ' 10']) expect(cat(gap), gap).toBe('unknown');
  });

  it('takes direction from the range and gives none where the range does not say', () => {
    expect(describeBai2TypeCode('165').direction).toBe('credit');
    expect(describeBai2TypeCode('475').direction).toBe('debit');
    expect(describeBai2TypeCode('930').direction).toBe('credit');
    expect(describeBai2TypeCode('970').direction).toBe('debit');
    for (const c of ['015', '720', '890', '905', '850']) expect(describeBai2TypeCode(c).direction, c).toBe('');
    expect(describeBai2TypeCode('015').isStatus).toBe(true);
    expect(describeBai2TypeCode('905').isStatus).toBe(true);
    expect(describeBai2TypeCode('100').isStatus).toBe(false);
  });

  it('describes only the confirmed codes and never guesses another', () => {
    expect(BAI2_TYPE_CODES.map((c) => c.code)).toEqual(['010', '015', '040', '045', '060', '100', '400', '890']);
    expect(describeBai2TypeCode('010')).toMatchObject({ description: 'Opening ledger balance', label: 'Opening ledger balance' });
    for (const c of ['165', '475', '395', '474', '720', '905', '850']) {
      const info = describeBai2TypeCode(c);
      expect(info.description, c).toBeNull();
      expect(info.label).toBe(`Type code ${c}`);
    }
    expect(describeBai2TypeCode('').label).toBe('');
  });

  it('has ranges in ascending order without overlap', () => {
    let last = 0;
    for (const r of BAI2_TYPE_CODE_RANGES) {
      expect(r.from).toBeGreaterThan(last);
      expect(r.to).toBeGreaterThanOrEqual(r.from);
      last = r.to;
    }
    expect(getBai2TypeCodeRange('100')!.usedIn).toEqual(['03']);
    expect(getBai2TypeCodeRange('890')!.usedIn).toEqual(['16']);
  });

  it('lists funds types, group statuses and modifiers', () => {
    expect(BAI2_FUNDS_TYPES.map((f) => f.code).sort()).toEqual(['0', '1', '2', 'D', 'S', 'V', 'Z']);
    expect(getBai2FundsType('V')!.extraFieldCount).toBe(2);
    expect(getBai2FundsType('S')!.extraFieldCount).toBe(3);
    expect(getBai2FundsType('D')!.extraFieldCount).toBeNull();
    expect(getBai2FundsType('v')).toBeUndefined();
    expect(BAI2_GROUP_STATUSES.map((s) => s.value)).toEqual(['1', '2', '3', '4']);
    expect(BAI2_AS_OF_DATE_MODIFIERS.map((s) => s.value)).toEqual(['1', '2', '3', '4']);
  });
});

describe('BAI2 formats', () => {
  it('reads dates as YYMMDD', () => {
    expect(parseBai2Date('040621')).toEqual({ year: 2004, month: 6, day: 21 });
    expect(parseBai2Date('300229')).toBeNull();
    expect(parseBai2Date('280229')).not.toBeNull();
    expect(parseBai2Date('20300115')).toBeNull();
    expect(bai2DateToIso('300115')).toBe('2030-01-15');
    expect(bai2DateToIso('3001xx')).toBe('3001xx');
  });

  it('accepts times 0000-2400 and 9999', () => {
    for (const t of ['0000', '0200', '2359', '2400', '9999']) expect(isBai2Time(t), t).toBe(true);
    for (const t of ['2401', '2460', '1260', '930', '12:30', '', '99999']) expect(isBai2Time(t), t).toBe(false);
    expect(formatBai2Time('1300')).toBe('13:00');
    expect(formatBai2Time('9999')).toBe('end of day');
    expect(formatBai2Time('abc')).toBe('abc');
  });

  it('parses amounts as whole minor units, with an optional sign', () => {
    expect(parseBai2Amount('15009736')).toBe(15009736n);
    expect(parseBai2Amount('+500')).toBe(500n);
    expect(parseBai2Amount('-500')).toBe(-500n);
    expect(parseBai2Amount('000')).toBe(0n);
    for (const bad of ['', '15.00', '1,500', '1e5', ' 15', '--5', '+', 'abc']) expect(parseBai2Amount(bad), bad).toBeNull();
  });

  it('formats with implied decimals exactly, at any size', () => {
    expect(formatBai2Amount('15009736', 2)).toBe('150097.36');
    expect(formatBai2Amount('5', 2)).toBe('0.05');
    expect(formatBai2Amount('-5', 2)).toBe('-0.05');
    expect(formatBai2Amount('0', 2)).toBe('0.00');
    expect(formatBai2Amount('1500', 0)).toBe('1500');
    expect(formatBai2Amount('1500', 3)).toBe('1.500');
    expect(formatBai2Amount('abc', 2)).toBe('');
    expect(formatBai2Minor(123456789n, 2, { grouped: true })).toBe('1,234,567.89');
    expect(formatBai2Minor(123456789n, 2, { grouped: true, decimalSeparator: ',' })).toBe('1.234.567,89');
    expect(formatBai2Minor('123456789012345678901234567890', 2)).toBe('1234567890123456789012345678.90');
  });

  it('takes implied decimals from an override, else an ISO 4217 hint, else two', () => {
    expect(bai2ImpliedDecimals('USD')).toEqual({ decimals: 2, source: 'default' });
    expect(bai2ImpliedDecimals('')).toEqual({ decimals: 2, source: 'default' });
    expect(bai2ImpliedDecimals('EUR')).toEqual({ decimals: 2, source: 'default' });
    expect(bai2ImpliedDecimals('JPY')).toEqual({ decimals: 0, source: 'iso4217' });
    expect(bai2ImpliedDecimals('kwd')).toEqual({ decimals: 3, source: 'iso4217' });
    expect(bai2ImpliedDecimals('JPY', { JPY: 2 })).toEqual({ decimals: 2, source: 'override' });
    expect(bai2ImpliedDecimals('USD', { USD: 4 })).toEqual({ decimals: 4, source: 'override' });
    // An unusable override is ignored.
    expect(bai2ImpliedDecimals('USD', { USD: -1 })).toEqual({ decimals: 2, source: 'default' });
    expect(bai2ImpliedDecimals('USD', { USD: 2.5 })).toEqual({ decimals: 2, source: 'default' });
    expect(bai2ImpliedDecimals('constructor')).toEqual({ decimals: 2, source: 'default' });
    expect(isBai2CurrencyCode('USD')).toBe(true);
    expect(isBai2CurrencyCode('US')).toBe(false);
  });
});

describe('BAI2 parse: clean input', () => {
  const parsed = parseBai2(text(cleanLines()));

  it('nests file, groups, accounts and transactions', () => {
    expect(parse).toBe(parseBai2);
    expect(parsed.findings).toEqual([]);
    expect(parsed.lineCount).toBe(24);
    expect(parsed.recordCount).toBe(24);
    expect(parsed.lineEnding).toBe('LF');
    expect(parsed.header!.line).toBe(1);
    expect(parsed.trailer!.line).toBe(24);
    expect(parsed.groups.map((g) => g.accounts.length)).toEqual([2, 1]);
    expect(parsed.groups.map((g) => g.physicalRecordCount)).toEqual([18, 4]);
    expect(parsed.groups[0]!.accounts.map((a) => a.physicalRecordCount)).toEqual([11, 5]);
    expect(parsed.groups[0]!.accounts.map((a) => a.transactions.length)).toEqual([5, 2]);
    expect(parsed.lineKinds.slice(0, 6)).toEqual(['01', '02', '03', '88', '88', '16']);
  });

  it('reads header fields by key with their positions', () => {
    expect(bai2Value(parsed.header, 'senderId')).toBe('000000000');
    expect(bai2Value(parsed.header, 'physicalRecordLength')).toBe('');
    expect(bai2Value(parsed.header, 'versionNumber')).toBe('2');
    expect(bai2Field(parsed.header, 'creationDate')).toEqual({ value: '300115', line: 1, start: 24, end: 29 });
    // An empty field points at where it would begin.
    expect(bai2Field(parsed.header, 'physicalRecordLength')).toEqual({ value: '', line: 1, start: 38, end: 38 });
    expect(bai2Value(parsed.groups[1]!.header, 'currencyCode')).toBe('CAD');
    expect(bai2Field(parsed.header, 'nope')).toBeNull();
    expect(bai2Value(null, 'senderId')).toBe('');
  });

  it('joins a 03 record with its continuations before splitting fields', () => {
    const account = parsed.groups[0]!.accounts[0]!;
    expect(account.header!.lines).toEqual([3, 4, 5]);
    expect(account.header!.fields.map((f) => f.value)).toEqual(['03', '000111222333', '']);
    expect(account.items.map((i) => i.typeCode.value)).toEqual(['010', '015', '040', '045', '100', '400']);
    expect(account.items.map((i) => i.amount!.value)).toEqual(['1250000', '1432550', '1200000', '1382550', '350000', '167450']);
    expect(account.items[4]).toMatchObject({ itemCount: { value: '3', line: 5 }, funds: { code: { value: 'Z' }, known: true, complete: true } });
    expect(account.items[2]!.typeCode).toEqual({ value: '040', line: 4, start: 4, end: 6 });
    expect(account.header!.terminated).toBe(true);
  });

  it('reads funds types and the fields each consumes', () => {
    const [a1, a2] = parsed.groups[0]!.accounts;
    const t = a1!.transactions;
    expect(t[0]).toMatchObject({ funds: { code: { value: '0' } }, bankReference: { value: 'BK0001' }, customerReference: { value: 'CUST0001' } });
    expect(t[1]!.funds!.amounts.map((f) => f.value)).toEqual(['100000', '15000', '5000']);
    expect(t[1]).toMatchObject({ bankReference: { value: 'BK0002' }, customerReference: { value: '' } });
    expect(t[2]!.funds).toMatchObject({ valueDate: { value: '300115' }, valueTime: { value: '0900' }, complete: true });
    expect(t[2]).toMatchObject({ bankReference: { value: 'BK0003' }, customerReference: { value: 'WIRE0001' } });
    // D in a 03 record, then the next type code.
    expect(a2!.items.map((i) => i.typeCode.value)).toEqual(['010', '015', '100', '400']);
    expect(a2!.items[2]!.funds!.distributions.map((d) => [d.days.value, d.amount!.value])).toEqual([
      ['0', '60000'],
      ['1', '40000'],
    ]);
    expect(a2!.items[0]!.amount!.value).toBe('-25000');
    // D in a 16 record that ends with a slash, references and text on the 88.
    const d = a2!.transactions[0]!;
    expect(d.funds!.distributionCount!.value).toBe('2');
    expect(d.bankReference).toEqual({ value: 'BK0006', line: 16, start: 4, end: 9 });
    expect(d.customerReference!.value).toBe('');
    expect(d.textLines).toEqual(['TRANSFER FROM 000111222333']);
    expect(d.record.lines).toEqual([15, 16]);
  });

  it('keeps commas and slashes in text and keeps continuation lines apart', () => {
    const t = parsed.groups[0]!.accounts[0]!.transactions;
    expect(t[0]!.textLines).toEqual(['ACH CREDIT EXAMPLE CUSTOMER ONE']);
    expect(t[1]!.textLines).toEqual(['LOCKBOX DEPOSIT', 'REMITTANCE BATCH 0001, 3 ITEMS']);
    expect(t[2]!.textLines).toEqual(['INCOMING WIRE/REF 0001']);
    expect(t[3]!.textLines).toEqual([]);
    expect(t[4]!.textLines).toEqual(['ACH DEBIT EXAMPLE SUPPLIER', 'INVOICE 2030-001']);
    expect(t[4]!.record.raw).toEqual(['16,455,125000,1,BK0005,CUST0002,ACH DEBIT EXAMPLE SUPPLIER', '88,INVOICE 2030-001']);
    const note = parsed.groups[0]!.accounts[1]!.transactions[1]!;
    expect(note).toMatchObject({ typeCode: { value: '890' }, amount: { value: '' }, funds: { code: { value: '' } }, textLines: ['NOTICE: EXAMPLE DATA ONLY'] });
  });
});

describe('BAI2 parse: continuation rules', () => {
  const one = (body: string[]) => parseBai2(text(oneAccount(['03,123,,,,,/', ...body]))).groups[0]!.accounts[0]!;

  it('continues fields on an 88 when the 16 ended with a slash (the pattern in the specification)', () => {
    const t = one(['16,115,10000000,S,5000000,4000000,1000000/', '88,REF1,REF2,FIRST LINE, WITH COMMA', '88,SECOND/LINE']).transactions[0]!;
    expect(t.funds!.amounts.map((f) => f.value)).toEqual(['5000000', '4000000', '1000000']);
    expect(t.bankReference!.value).toBe('REF1');
    expect(t.customerReference!.value).toBe('REF2');
    expect(t.textLines).toEqual(['FIRST LINE, WITH COMMA', 'SECOND/LINE']);
    expect(t.textFields[0]).toEqual({ value: 'FIRST LINE, WITH COMMA', line: 5, start: 14, end: 35 });
  });

  it('continues text mid-value on an 88 when the 16 ended inside text', () => {
    const t = one(['16,165,1500000,1,DD1620,, DEALER PAY', '88,MENTS', '88,MORE, TEXT/', '88,']).transactions[0]!;
    expect(t.textLines).toEqual([' DEALER PAY', 'MENTS', 'MORE, TEXT']);
    expect(t.record.lines).toEqual([4, 5, 6, 7]);
  });

  it('takes a slash at the end of a line of text as a terminator, and says so once', () => {
    const p = parseBai2(text(oneAccount(['03,123,,,,,/', '16,409,2500,V,300115,,,,RETURNED ITEM A/B   /', '88,SECOND LINE/', '16,165,100,0,B,C,PLAIN'])));
    const t = p.groups[0]!.accounts[0]!.transactions[0]!;
    expect(t.textLines).toEqual(['RETURNED ITEM A/B   ', 'SECOND LINE']);
    expect(t.textFields.map((f) => f.value)).toEqual(['RETURNED ITEM A/B   /', 'SECOND LINE/']);
    expect(t.textSlashCount).toBe(2);
    expect(p.findings.map((f) => `${f.code}@${f.line}:${f.severity}:${f.basis}`)).toEqual(['TEXT_ENDS_WITH_SLASH@4:info:bank-practice']);
    expect(p.findings[0]!.value).toBe('2 line(s)');
    expect(p.groups[0]!.accounts[0]!.transactions[1]!.textSlashCount).toBe(0);
  });

  it('reads ",/" after the customer reference as no text, and takes later 88 lines as text', () => {
    expect(one(['16,475,100,0,B,C,/']).transactions[0]!.textLines).toEqual([]);
    expect(one(['16,475,100,0,B,C,/', '88,LATE TEXT']).transactions[0]!.textLines).toEqual(['LATE TEXT']);
    expect(one(['16,475,100,0,B,C/', '88,LATE TEXT']).transactions[0]!.textLines).toEqual(['LATE TEXT']);
    expect(one(['16,475,100,0,B,C,']).transactions[0]!.textLines).toEqual([]);
  });

  it('accepts a value time left empty after funds type V', () => {
    const t = one(['16,195,100,V,300115,,B,C,TEXT']).transactions[0]!;
    expect(t.funds).toMatchObject({ valueDate: { value: '300115' }, valueTime: { value: '' }, complete: true });
    expect(t.bankReference!.value).toBe('B');
    expect(t.textLines).toEqual(['TEXT']);
  });

  it('continues any record, including a header and another 88', () => {
    const p = parseBai2(text(['01,000000000,EXAMPLECO,300115/', '88,0600,1/', '88,,,2/', '99,0,0,4/']));
    expect(p.header!.fields.map((f) => f.value)).toEqual(['01', '000000000', 'EXAMPLECO', '300115', '0600', '1', '', '', '2']);
    expect(p.header!.lines).toEqual([1, 2, 3]);
    expect(p.recordCount).toBe(4);
    expect(bai2Field(p.header, 'versionNumber')).toEqual({ value: '2', line: 3, start: 6, end: 6 });
  });

  it('skips an account with no status data and spreads status fields across many 88s', () => {
    expect(one([]).items).toEqual([]);
    const a = parseBai2(text(oneAccount(['03,123,USD/', '88,010/', '88,500,,/', '88,015,600,,/']))).groups[0]!.accounts[0]!;
    expect(a.items.map((i) => [i.typeCode.value, i.amount!.value])).toEqual([
      ['010', '500'],
      ['015', '600'],
    ]);
    expect(a.physicalRecordCount).toBe(5);
  });

  it('disregards what follows the slash and trailing blanks (fixed-length padding)', () => {
    const padded = oneAccount(['03,123,,010,500,,/', '16,475,100,0,B,C,TEXT']).map((l) => l.padEnd(80, ' '));
    padded[0] = '01,000000000,EXAMPLECO,300115,0600,1,80,,2/ ignored, even this';
    const p = parseBai2(text(padded));
    expect(p.findings).toEqual([]);
    expect(p.header!.fields).toHaveLength(9);
    expect(p.groups[0]!.accounts[0]!.transactions[0]!.textLines).toEqual(['TEXT']);
  });
});

describe('BAI2 parse: line handling', () => {
  it('accepts LF, CRLF and CR and reports the same structure', () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const p = parseBai2(cleanLines().join(eol) + eol);
      expect(p.findings, JSON.stringify(eol)).toEqual([]);
      expect(p.recordCount).toBe(24);
    }
    expect(parseBai2(cleanLines().join('\n')).recordCount).toBe(24);
  });

  it('cuts an unbroken file into fixed-length records using the length in the 01 record', () => {
    const lines = oneAccount(['03,123,,010,500,,/', '16,475,100,0,B,C,SOME TEXT'], { total: 600, header01: '01,000000000,EXAMPLECO,300115,0600,1,60,,2/' });
    const stream = lines.map((l) => l.padEnd(60, ' ')).join('');
    expect(splitBai2Lines(stream).lines).toHaveLength(7);
    const p = parseBai2(stream);
    expect(p.findings.map((f) => f.code)).toEqual(['NO_LINE_BREAKS']);
    expect(p.findings[0]!.severity).toBe('info');
    expect(p.recordCount).toBe(7);
    expect(p.groups[0]!.accounts[0]!.transactions[0]!.textLines).toEqual(['SOME TEXT']);
    // Without a usable length the stream stays one line.
    expect(splitBai2Lines(lines.join('')).lines).toHaveLength(1);
  });

  it('ignores a byte order mark and trailing blank lines, and skips blank lines inside with a warning', () => {
    const bom = parseBai2('﻿' + text(cleanLines()) + '\n\n');
    expect(bom.findings.map((f) => f.code)).toEqual(['BYTE_ORDER_MARK']);
    expect(bom.recordCount).toBe(24);
    const lines = cleanLines();
    lines.splice(5, 0, '', '   ');
    const p = parseBai2(text(lines));
    expect(p.findings.map((f) => `${f.code}@${f.line}:${f.severity}`)).toEqual(['BLANK_LINE@6:warning']);
    expect(p.recordCount).toBe(24);
    expect(p.lineKinds[5]).toBe('blank');
  });

  it('notes characters outside ASCII once', () => {
    const lines = cleanLines();
    lines[5] = lines[5]!.replace('CUSTOMER', 'CLIENTÉ');
    const p = parseBai2(text(lines));
    expect(p.findings.map((f) => `${f.code}@${f.line}:${f.severity}:${f.basis}`)).toEqual(['NON_ASCII_CHARACTERS@6:info:tool']);
  });
});

describe('BAI2 parse: broken structure', () => {
  const codes = (lines: string[]): string[] => parseBai2(text(lines)).findings.map((f) => `${f.code}@${f.line}`);

  it('reports an empty file', () => {
    for (const input of ['', '\n\n', '   \n']) {
      const p = parseBai2(input);
      expect(p.findings.map((f) => f.code)).toEqual(['EMPTY_FILE']);
      expect(p.groups).toEqual([]);
    }
  });

  it('reports lines that are not BAI2 records, and caps the list', () => {
    const lines = cleanLines();
    lines.splice(5, 0, 'Date,Amount,Description');
    expect(codes(lines)).toEqual(['UNKNOWN_RECORD_CODE@6']);
    const csv = Array.from({ length: 50 }, (_, i) => `row${i},1,2`);
    const p = parseBai2(text(csv));
    expect(p.findings.filter((f) => f.code === 'UNKNOWN_RECORD_CODE')).toHaveLength(21);
    expect(p.findings.some((f) => f.code === 'MISSING_FILE_TRAILER')).toBe(true);
    expect(p.foreignRecordCount).toBe(50);
  });

  it('shows BTRS 89 and 90 records raw, with one note', () => {
    const lines = cleanLines();
    lines.splice(6, 0, '89,1,2,3/', '88,more/', '90,4,5,6/');
    const p = parseBai2(text(lines));
    expect(p.findings.map((f) => `${f.code}:${f.severity}`)).toEqual(['BTRS_RECORD:info']);
    expect(p.btrsLines).toEqual([7, 9]);
    expect(p.lineKinds.slice(6, 9)).toEqual(['btrs', '88', 'btrs']);
    expect(p.foreignRecordCount).toBe(3);
    expect(p.groups[0]!.accounts[0]!.foreignRecordCount).toBe(3);
    expect(p.groups[0]!.accounts[0]!.transactions).toHaveLength(5);
  });

  it('reports a missing file header, an orphan continuation and a missing file trailer', () => {
    expect(codes(cleanLines().slice(1))).toEqual(['MISSING_FILE_HEADER@1']);
    expect(codes(['88,TEXT', ...cleanLines()])).toEqual(['ORPHAN_CONTINUATION@1']);
    expect(codes(cleanLines().slice(0, 23))).toEqual(['MISSING_FILE_TRAILER@23']);
    const cut = parseBai2(text(cleanLines().slice(0, 8)));
    expect(cut.findings.map((f) => f.code)).toEqual(['MISSING_FILE_TRAILER']);
    expect(cut.findings[0]!.message).toContain('Account Trailer (49) and Group Trailer (98) are missing too');
    expect(cut.groups[0]!.accounts[0]!.transactions).toHaveLength(2);
  });

  it('reports missing account and group trailers where the next record shows it', () => {
    const lines = cleanLines();
    expect(codes(lines.filter((_, i) => i !== 12))).toEqual(['MISSING_ACCOUNT_TRAILER@13']);
    expect(codes(lines.filter((_, i) => i !== 18))).toEqual(['MISSING_GROUP_TRAILER@19']);
    expect(codes(lines.filter((_, i) => i !== 22))).toEqual(['MISSING_GROUP_TRAILER@23']);
    expect(codes(lines.filter((_, i) => i !== 17 && i !== 18))).toEqual(['MISSING_ACCOUNT_TRAILER@18', 'MISSING_GROUP_TRAILER@18']);
  });

  it('reports records outside their parent and still shows them', () => {
    const noGroup = cleanLines().filter((_, i) => i !== 1);
    const p = parseBai2(text(noGroup));
    expect(p.findings.map((f) => `${f.code}@${f.line}`)).toEqual(['RECORD_ORDER@2']);
    expect(p.groups[0]!.header).toBeNull();
    expect(p.groups[0]!.accounts).toHaveLength(2);

    const noAccount = parseBai2(text(['01,A,B,300115,0600,1,,,2/', '02,B,A,1,300114,,,/', '16,475,100,0,B,C,TEXT', '49,100,2/', '98,100,1,4/', '99,100,1,6/']));
    expect(noAccount.findings.map((f) => `${f.code}@${f.line}`)).toEqual(['RECORD_ORDER@3']);
    expect(noAccount.groups[0]!.accounts[0]!.header).toBeNull();
    expect(noAccount.groups[0]!.accounts[0]!.transactions).toHaveLength(1);

    expect(codes(['01,A,B,300115,0600,1,,,2/', '49,0,1/', '98,0,0,1/', '99,0,0,4/'])).toEqual(['RECORD_ORDER@2', 'RECORD_ORDER@3']);
  });

  it('reports a second file header and anything after the file trailer once', () => {
    const lines = cleanLines();
    expect(codes([lines[0]!, ...lines])).toEqual(['RECORD_ORDER@2']);
    const after = parseBai2(text([...lines, ...lines]));
    expect(after.findings.map((f) => `${f.code}@${f.line}`)).toEqual(['RECORD_ORDER@25']);
    expect(after.recordCount).toBe(24);
    expect(after.groups).toHaveLength(2);
  });

  it('warns once about records with no closing slash and reads them anyway', () => {
    const lines = cleanLines().map((l) => (l.startsWith('16') || l.startsWith('88,REM') || l.startsWith('88,INV') || l.startsWith('88,BK') ? l : l.replace(/\/$/, '')));
    const p = parseBai2(text(lines));
    expect(p.findings.map((f) => `${f.code}@${f.line}:${f.severity}:${f.basis}`)).toEqual(['MISSING_TERMINATOR@1:warning:bank-practice']);
    expect(p.findings[0]!.value).toBe('14 record(s)');
    expect(p.groups[0]!.accounts[0]!.items).toHaveLength(6);
    expect(bai2Value(p.trailer, 'recordCount')).toBe('24');
  });
});
