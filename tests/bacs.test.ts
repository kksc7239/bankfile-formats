import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BACS_BANK_ONLY_CODES,
  BACS_BASIS_CAVEAT,
  BACS_CSV_COLUMNS,
  BACS_GENERATED_FILE_CAUTION,
  BACS_LABEL_ORDER,
  BACS_LAYOUTS,
  BACS_NOT_CHECKED,
  BACS_TRANSACTION_CODES,
  BACS_WORK_CODES,
  CONTRA_RECORD,
  DATA_RECORD,
  EOF1_LABEL,
  EOF2_LABEL,
  HDR1_LABEL,
  HDR2_LABEL,
  SAMPLE_BACS_TODAY,
  UHL1_LABEL,
  UTL1_LABEL,
  VOL1_LABEL,
  addDays,
  bacsContraCodeFor,
  bacsLabelIdOf,
  bacsRowToCsvCells,
  bacsToCsvRows,
  bacsToRows,
  bacsVerdictText,
  bacsWorkCodeFor,
  dateFromDayOfYear,
  dayOfYear,
  daysBetween,
  extractBacsFields,
  firstNonBacsCharacter,
  formatBacsDate,
  formatPence,
  formatPenceGrouped,
  formatSortCode,
  generateBacs,
  getBacsField,
  getBacsTransactionCode,
  getBacsWorkCode,
  isBacsContraReference,
  isBacsText,
  isLeapYear,
  normaliseSortCode,
  parseBacs,
  parseBacsDate,
  readBacsDate,
  sampleBacs,
  sampleBacsWithErrors,
  sampleBacsWithoutLabels,
  splitBacsLines,
  toBacsFileSpec,
  toBacsText,
  validateBacs,
  validateBacsSpec,
  type BacsRecordLayout,
} from '../src/bacs/index.js';
import { toCsv } from '../src/csv/csv.js';
import { BACS_TODAY, bacsCheck, bacsCodes, bacsFind, bacsGen, bacsLines, bacsSpec, btx, debitSpec, setCols } from './bacs-helpers.js';

/** Assert that the only error is the given one, at the given place. */
function expectOnlyError(lines: string[] | string, code: string, line: number | null, start?: number, end?: number): void {
  const result = bacsCheck(lines);
  const errs = result.findings.filter((f) => f.severity === 'error');
  expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual([`${code}@${line}`]);
  if (start !== undefined) expect(errs[0]).toMatchObject({ start, end });
  expect(result.noErrors).toBe(false);
}

/** Assert a warning with the given code and basis, and no errors. */
function expectWarning(lines: string[] | string, code: string, basis: 'bank-practice' | 'bacs-format', line?: number): void {
  const result = bacsCheck(lines);
  const f = bacsFind(result, code);
  expect(f.severity).toBe('warning');
  expect(f.basis).toBe(basis);
  if (line !== undefined) expect(f.line).toBe(line);
  expect(bacsCodes(result, 'error')).toEqual([]);
}

const multiSpec = () =>
  bacsSpec({
    transactions: [
      btx({ processingDate: '2030-01-15' }),
      btx({ processingDate: '2030-01-16', amountPence: 500 }),
      btx({ processingDate: '2030-01-16', amountPence: 700 }),
    ],
  });

describe('Standard 18 record layouts', () => {
  for (const layout of BACS_LAYOUTS) {
    it(`${layout.id} covers its record with no gaps or overlaps`, () => {
      let next = 1;
      for (const f of layout.fields) {
        expect(f.start, `${layout.id}.${f.key} start`).toBe(next);
        expect(f.length).toBe(f.end - f.start + 1);
        expect(f.length).toBeGreaterThan(0);
        expect(f.number).toBe(layout.fields.indexOf(f) + 1);
        next = f.end + 1;
      }
      expect(next - 1).toBe(layout.length);
      const keys = layout.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const f of layout.fields) if (f.literal !== undefined) expect(f.literal.length).toBe(f.length);
      expect(layout.length).toBe(layout.labelCode === null ? 106 : 80);
      if (layout.labelCode !== null) {
        expect(layout.fields[0]!.literal + layout.fields[1]!.literal!).toBe(layout.labelCode);
      }
    });
  }

  it('lists the labels in file order and recognises them', () => {
    expect(BACS_LABEL_ORDER).toEqual(['vol1', 'hdr1', 'hdr2', 'uhl1', 'eof1', 'eof2', 'utl1']);
    expect(BACS_LAYOUTS.map((l) => l.id)).toEqual(['vol1', 'hdr1', 'hdr2', 'uhl1', 'data', 'contra', 'eof1', 'eof2', 'utl1']);
    expect(bacsLabelIdOf('VOL1xxxx')).toBe('vol1');
    expect(bacsLabelIdOf('UTL1')).toBe('utl1');
    expect(bacsLabelIdOf('HHL1')).toBeNull();
    expect(bacsLabelIdOf('000001')).toBeNull();
  });

  it('pins the positions the bank guides agree on', () => {
    const pos = (layout: BacsRecordLayout, key: string): [number, number] => [getBacsField(layout, key).start, getBacsField(layout, key).end];
    expect(pos(DATA_RECORD, 'destinationSortCode')).toEqual([1, 6]);
    expect(pos(DATA_RECORD, 'destinationAccountNumber')).toEqual([7, 14]);
    expect(pos(DATA_RECORD, 'accountType')).toEqual([15, 15]);
    expect(pos(DATA_RECORD, 'transactionCode')).toEqual([16, 17]);
    expect(pos(DATA_RECORD, 'originatingSortCode')).toEqual([18, 23]);
    expect(pos(DATA_RECORD, 'originatingAccountNumber')).toEqual([24, 31]);
    expect(pos(DATA_RECORD, 'freeFormat')).toEqual([32, 35]);
    expect(pos(DATA_RECORD, 'amount')).toEqual([36, 46]);
    expect(pos(DATA_RECORD, 'originatorName')).toEqual([47, 64]);
    expect(pos(DATA_RECORD, 'reference')).toEqual([65, 82]);
    expect(pos(DATA_RECORD, 'destinationName')).toEqual([83, 100]);
    expect(pos(DATA_RECORD, 'processingDate')).toEqual([101, 106]);
    expect(CONTRA_RECORD.fields.map((f) => [f.key, f.start, f.end])).toEqual(DATA_RECORD.fields.map((f) => [f.key, f.start, f.end]));
    expect(pos(VOL1_LABEL, 'serialNumber')).toEqual([5, 10]);
    expect(pos(VOL1_LABEL, 'serviceUserNumber')).toEqual([42, 47]);
    expect(pos(VOL1_LABEL, 'labelStandardLevel')).toEqual([80, 80]);
    expect(pos(HDR1_LABEL, 'serviceUserNumber')).toEqual([6, 11]);
    expect(pos(HDR1_LABEL, 'setIdentification')).toEqual([22, 27]);
    expect(pos(HDR1_LABEL, 'fileSectionNumber')).toEqual([28, 31]);
    expect(pos(HDR1_LABEL, 'creationDate')).toEqual([42, 47]);
    expect(pos(HDR1_LABEL, 'expirationDate')).toEqual([48, 53]);
    expect(pos(HDR1_LABEL, 'blockCount')).toEqual([55, 60]);
    expect(EOF1_LABEL.fields.map((f) => [f.key, f.start, f.end])).toEqual(HDR1_LABEL.fields.map((f) => [f.key, f.start, f.end]));
    expect(pos(HDR2_LABEL, 'blockLength')).toEqual([6, 10]);
    expect(pos(HDR2_LABEL, 'recordLength')).toEqual([11, 15]);
    expect(pos(HDR2_LABEL, 'bufferOffset')).toEqual([51, 52]);
    expect(EOF2_LABEL.fields.map((f) => [f.key, f.start, f.end])).toEqual(HDR2_LABEL.fields.map((f) => [f.key, f.start, f.end]));
    expect(pos(UHL1_LABEL, 'processingDate')).toEqual([5, 10]);
    expect(pos(UHL1_LABEL, 'receivingParty')).toEqual([11, 20]);
    expect(pos(UHL1_LABEL, 'currencyCode')).toEqual([21, 22]);
    expect(pos(UHL1_LABEL, 'countryCode')).toEqual([23, 28]);
    expect(pos(UHL1_LABEL, 'workCode')).toEqual([29, 37]);
    expect(pos(UHL1_LABEL, 'fileNumber')).toEqual([38, 40]);
    expect(pos(UHL1_LABEL, 'auditPrint')).toEqual([48, 54]);
    expect(pos(UTL1_LABEL, 'debitTotal')).toEqual([5, 17]);
    expect(pos(UTL1_LABEL, 'creditTotal')).toEqual([18, 30]);
    expect(pos(UTL1_LABEL, 'debitCount')).toEqual([31, 37]);
    expect(pos(UTL1_LABEL, 'creditCount')).toEqual([38, 44]);
    expect(pos(UTL1_LABEL, 'ddiCount')).toEqual([53, 59]);
    expect(() => getBacsField(DATA_RECORD, 'nope')).toThrow();
  });

  it('slices fields and reads positions past the end as spaces', () => {
    const f = extractBacsFields(DATA_RECORD, '00000111112222099');
    expect(f.destinationSortCode).toBe('000001');
    expect(f.transactionCode).toBe('99');
    expect(f.amount).toBe(' '.repeat(11));
    expect(f.processingDate).toBe('      ');
  });
});

describe('Standard 18 codes', () => {
  it('has the credit, debit and instruction codes', () => {
    const by = (d: string) => BACS_TRANSACTION_CODES.filter((t) => t.direction === d).map((t) => t.code);
    expect(by('credit')).toEqual(['99', 'Z4', 'Z5']);
    expect(by('debit')).toEqual(['01', '17', '18', '19']);
    expect(by('auddis')).toEqual(['0N', '0C', '0S']);
    expect(getBacsTransactionCode('99')!.direction).toBe('credit');
    expect(getBacsTransactionCode('17')!.direction).toBe('debit');
    expect(getBacsTransactionCode('86')).toBeUndefined();
    for (const c of BACS_BANK_ONLY_CODES) expect(getBacsTransactionCode(c)).toBeUndefined();
  });

  it('gives 17 as the contra of credits and 99 as the contra of debits', () => {
    expect(bacsContraCodeFor('credit')).toBe('17');
    expect(bacsContraCodeFor('debit')).toBe('99');
    expect(isBacsContraReference('CONTRA            ')).toBe(true);
    expect(isBacsContraReference('CONTRA PAYMENT    ')).toBe(false);
  });

  it('has nine-character work codes tied to a record length', () => {
    for (const w of BACS_WORK_CODES) expect(w.value.length).toBe(9);
    expect(bacsWorkCodeFor(100)).toBe('1 DAILY  ');
    expect(bacsWorkCodeFor(106)).toBe('4 MULTI  ');
    expect(getBacsWorkCode('4 MULTI  ')!.recordLength).toBe(106);
    expect(getBacsWorkCode('1 DAILY')).toBeUndefined();
    expect(BACS_WORK_CODES.filter((w) => w.standard).map((w) => w.value)).toEqual(['1 DAILY  ', '4 MULTI  ']);
  });
});

describe('Standard 18 field helpers', () => {
  it('reads and writes bYYDDD dates', () => {
    expect(formatBacsDate({ year: 2030, month: 1, day: 15 })).toBe(' 30015');
    expect(formatBacsDate({ year: 2028, month: 12, day: 31 })).toBe(' 28366');
    expect(formatBacsDate({ year: 2030, month: 12, day: 31 })).toBe(' 30365');
    expect(parseBacsDate(' 30015')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseBacsDate(' 28060')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseBacsDate(' 30060')).toEqual({ year: 2030, month: 3, day: 1 });
    expect(readBacsDate(' 30366')).toEqual({ ok: false, reason: 'day' });
    expect(readBacsDate(' 28366')).toMatchObject({ ok: true });
    expect(readBacsDate(' 30000')).toEqual({ ok: false, reason: 'day' });
    expect(readBacsDate('300115')).toEqual({ ok: false, reason: 'format' });
    expect(readBacsDate('30015 ')).toEqual({ ok: false, reason: 'format' });
    expect(readBacsDate('      ')).toEqual({ ok: false, reason: 'format' });
    expect(parseBacsDate(' 3001')).toBeNull();
  });

  it('round-trips every day of a leap year and an ordinary year', () => {
    for (const year of [2028, 2030]) {
      const days = isLeapYear(year) ? 366 : 365;
      for (let n = 1; n <= days; n++) {
        const d = dateFromDayOfYear(year, n)!;
        expect(dayOfYear(d)).toBe(n);
        expect(parseBacsDate(formatBacsDate(d))).toEqual(d);
      }
      expect(dateFromDayOfYear(year, days + 1)).toBeNull();
    }
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
  });

  it('does date arithmetic across month and year ends', () => {
    expect(addDays({ year: 2030, month: 12, day: 31 }, 1)).toEqual({ year: 2031, month: 1, day: 1 });
    expect(addDays({ year: 2028, month: 2, day: 28 }, 1)).toEqual({ year: 2028, month: 2, day: 29 });
    expect(addDays({ year: 2030, month: 3, day: 1 }, -1)).toEqual({ year: 2030, month: 2, day: 28 });
    expect(daysBetween({ year: 2030, month: 1, day: 15 }, { year: 2030, month: 2, day: 23 })).toBe(39);
    expect(daysBetween({ year: 2030, month: 1, day: 15 }, { year: 2030, month: 1, day: 14 })).toBe(-1);
  });

  it('knows the allowed character set', () => {
    expect(isBacsText('A-Z 0-9 . & /')).toBe(true);
    expect(isBacsText('SMITH & SONS LTD.')).toBe(true);
    for (const ch of ['a', "'", ',', '#', '_', '(', '+', '@', '"', 'é', '\t', '£']) expect(isBacsText(`X${ch}`), ch).toBe(false);
    expect(firstNonBacsCharacter("O'BRIEN")).toEqual({ index: 1, char: "'" });
    expect(firstNonBacsCharacter('Smith')).toEqual({ index: 1, char: 'm' });
    expect(firstNonBacsCharacter('Smith', true)).toBeNull();
    expect(firstNonBacsCharacter('Smith*', true)).toEqual({ index: 5, char: '*' });
  });

  it('brings text into the character set and says what it changed', () => {
    expect(toBacsText('Alex Example')).toEqual({ text: 'ALEX EXAMPLE', changed: false, replaced: [] });
    expect(toBacsText('José  Núñez')).toMatchObject({ text: 'JOSE NUNEZ', changed: true, replaced: [] });
    expect(toBacsText("O'Brien, Pat")).toMatchObject({ text: 'O BRIEN PAT', changed: true, replaced: ["'", ','] });
    expect(toBacsText('Smith & Co. (UK)')).toMatchObject({ text: 'SMITH & CO. UK', replaced: ['(', ')'] });
    expect(toBacsText('日本')).toMatchObject({ text: '', changed: true });
    expect(toBacsText('  ')).toMatchObject({ text: '', changed: false });
  });

  it('normalises and formats sort codes, and formats pence', () => {
    expect(normaliseSortCode('12-34-56')).toBe('123456');
    expect(normaliseSortCode(' 12 34 56 ')).toBe('123456');
    expect(normaliseSortCode('12345')).toBeNull();
    expect(normaliseSortCode('12345A')).toBeNull();
    expect(formatSortCode('123456')).toBe('12-34-56');
    expect(formatSortCode('12345')).toBe('12345');
    expect(formatPence(123456)).toBe('1234.56');
    expect(formatPence(5)).toBe('0.05');
    expect(formatPenceGrouped(99_999_999_999)).toBe('999,999,999.99');
    expect(() => formatPence(-1)).toThrow();
  });
});

describe('Standard 18 parser', () => {
  it('reads a full file into its labels and records', () => {
    const parsed = parseBacs(bacsGen());
    expect(parsed.findings.map((f) => f.code)).toEqual(['LINE_TERMINATOR']);
    expect(parsed).toMatchObject({ lineEnding: 'CRLF', lineCount: 11, recordCount: 11, hasLabels: true, recordLength: 100 });
    expect(parsed.lineKinds).toEqual(['vol1', 'hdr1', 'hdr2', 'uhl1', 'data', 'data', 'data', 'contra', 'eof1', 'eof2', 'utl1']);
    expect(parsed.vol1!.fields.serviceUserNumber).toBe('123456');
    expect(parsed.groups).toHaveLength(1);
    const g = parsed.groups[0]!;
    expect([g.hdr1!.line, g.hdr2!.line, g.uhl1!.line, g.eof1!.line, g.eof2!.line, g.utl1!.line]).toEqual([2, 3, 4, 9, 10, 11]);
    expect(g.records.map((r) => r.layout)).toEqual(['data', 'data', 'data', 'contra']);
    expect(g.records[1]!.fields).toMatchObject({ destinationSortCode: '000002', amount: '00000234567', destinationName: 'BLAKE SAMPLE      ' });
    expect(g.uhl1!.fields.workCode).toBe('1 DAILY  ');
    expect(g.utl1!.fields.creditCount).toBe('0000003');
  });

  it('reads a file of data records only', () => {
    const parsed = parseBacs(bacsGen(bacsSpec(), { labels: false }));
    expect(parsed).toMatchObject({ hasLabels: false, recordLength: 100, vol1: null, recordCount: 4 });
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.records).toHaveLength(4);
    expect(parsed.findings.map((f) => `${f.severity}:${f.code}`)).toEqual(['info:LINE_TERMINATOR', 'info:NO_LABELS']);
  });

  it('reports the line terminator it found: CRLF, LF, CR, mixed or none', () => {
    const term = (text: string) => parseBacs(text).findings.find((f) => f.code === 'LINE_TERMINATOR')!;
    const lines = bacsLines();
    expect(term(lines.join('\r\n') + '\r\n')).toMatchObject({ severity: 'info', basis: 'tool', value: 'CRLF' });
    expect(term(lines.join('\n') + '\n').value).toBe('LF');
    expect(term(lines.join('\n')).value).toBe('LF');
    expect(term(lines.join('\r')).value).toBe('CR');
    expect(term(lines.slice(0, 5).join('\r\n') + '\n' + lines.slice(5).join('\r\n')).value).toBe('mixed');
    expect(term(lines.join('')).value).toBe('none');
    expect(term(lines.join('')).message).toContain('continuous stream');
  });

  it('gives the same records for CRLF, LF and an unbroken stream, at both record lengths', () => {
    for (const [spec, length] of [[bacsSpec(), 100], [multiSpec(), 106]] as const) {
      const lines = bacsLines(spec, { recordLength: length });
      const want = parseBacs(lines.join('\r\n'));
      for (const text of [lines.join('\n') + '\n', lines.join(''), lines.join('') + '\r\n']) {
        const got = parseBacs(text);
        expect(got.recordLength).toBe(length);
        expect(got.lineKinds).toEqual(want.lineKinds);
        expect(got.groups[0]!.records.map((r) => r.text)).toEqual(want.groups[0]!.records.map((r) => r.text));
        expect(got.groups[0]!.utl1!.text).toBe(want.groups[0]!.utl1!.text);
        expect(bacsCodes(bacsCheck(text), 'error')).toEqual([]);
      }
    }
  });

  it('cuts an unbroken file of data records by the length that fits', () => {
    for (const length of [100, 106] as const) {
      const lines = bacsLines(length === 106 ? multiSpec() : bacsSpec(), { labels: false, recordLength: length });
      const split = splitBacsLines(lines.join(''));
      expect(split.streamRecordLength).toBe(length);
      expect(split.lines).toEqual(lines);
      expect(split.lineEnding).toBe('none');
    }
    // 53 records of 100 characters are as long as 50 of 106: the content decides.
    const one = bacsLines(bacsSpec({ transactions: [btx()] }), { labels: false, contra: false })[0]!;
    const split = splitBacsLines(one.repeat(53));
    expect(split.streamRecordLength).toBe(100);
    expect(split.lines).toHaveLength(53);
    // A single record is one line, not a stream.
    expect(splitBacsLines(one)).toMatchObject({ lines: [one], streamRecordLength: null });
    expect(splitBacsLines('')).toMatchObject({ lines: [], lineEnding: 'none' });
  });

  it('reports an empty file and a byte order mark', () => {
    expect(bacsCodes(bacsCheck(''), 'error')).toEqual(['EMPTY_FILE']);
    expect(bacsCodes(bacsCheck('\r\n \r\n'), 'error')).toEqual(['EMPTY_FILE']);
    const withBom = bacsCheck('﻿' + bacsGen());
    expect(bacsFind(withBom, 'BYTE_ORDER_MARK')).toMatchObject({ severity: 'warning', line: 1 });
    expect(bacsCodes(withBom, 'error')).toEqual([]);
    expect(bacsCodes(bacsCheck(bacsGen()))).not.toContain('BYTE_ORDER_MARK');
  });

  it('skips blank lines with a warning inside the file and a note at the end', () => {
    const lines = bacsLines();
    const inside = bacsCheck([...lines.slice(0, 5), '', ...lines.slice(5)]);
    expect(bacsFind(inside, 'BLANK_LINE')).toMatchObject({ severity: 'warning', line: 6 });
    expect(bacsCodes(inside, 'error')).toEqual([]);
    const atEnd = bacsCheck(lines.join('\r\n') + '\r\n\r\n\r\n');
    expect(bacsFind(atEnd, 'TRAILING_BLANK_LINES')).toMatchObject({ severity: 'info', line: 12 });
    expect(bacsCodes(atEnd)).not.toContain('BLANK_LINE');
  });

  it('reports a label that is not 80 characters and a data record that is not 100 or 106', () => {
    const lines = bacsLines();
    expectOnlyError([...lines.slice(0, 2), lines[2]!.trimEnd(), ...lines.slice(3)], 'RECORD_LENGTH', 3, 53, 80);
    const longLabel = [...lines];
    longLabel[3] = lines[3]! + 'X';
    expectOnlyError(longLabel, 'RECORD_LENGTH', 4, 81, 81);
    const shortData = [...lines];
    shortData[4] = lines[4]!.slice(0, 99);
    expectOnlyError(shortData, 'RECORD_LENGTH', 5, 100, 100);
    const longData = [...lines];
    longData[4] = lines[4]! + 'ABCDEFGH';
    expectOnlyError(longData, 'RECORD_LENGTH', 5, 107, 108);
    const between = [...lines];
    between[4] = lines[4]! + 'ABC';
    expectOnlyError(between, 'RECORD_LENGTH', 5, 104, 106);
  });

  it('tolerates whitespace after the last position, with a warning', () => {
    const lines = bacsLines();
    const padded = [...lines];
    padded[2] = lines[2]! + '   ';
    padded[5] = lines[5]! + '  ';
    padded[6] = lines[6]! + ' '.repeat(9);
    const result = bacsCheck(padded);
    expect(bacsFind(result, 'TRAILING_WHITESPACE')).toMatchObject({ severity: 'warning', line: 3, value: '3 record(s)' });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(bacsCodes(bacsCheck(lines))).not.toContain('TRAILING_WHITESPACE');
  });

  it('reports data records of different lengths', () => {
    const lines = bacsLines();
    const mixed = [...lines];
    mixed[5] = lines[5]! + ' 30015';
    const result = bacsCheck(mixed);
    expect(bacsFind(result, 'MIXED_RECORD_LENGTHS')).toMatchObject({ severity: 'error', line: 6, value: '3 of 100, 1 of 106' });
    expect(parseBacs(mixed.join('\n')).recordLength).toBe(100);
  });

  it('reports an unknown label', () => {
    const lines = setCols(bacsLines(), 4, 1, 'HHL1');
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'UNKNOWN_LABEL')).toMatchObject({ severity: 'error', line: 4, start: 1, end: 4, value: 'HHL1' });
    expect(bacsFind(result, 'MISSING_LABEL').value).toBe('UHL1');
    expect(parseBacs(lines.join('\n')).lineKinds[3]).toBe('unknown');
  });

  it('reports labels out of order', () => {
    const l = bacsLines();
    // HDR2 after UHL1
    expectOnlyError([l[0]!, l[1]!, l[3]!, l[2]!, ...l.slice(4)], 'LABEL_ORDER', 4, 1, 4);
    // a data record after EOF1
    expectOnlyError([...l.slice(0, 4), ...l.slice(5, 9), l[4]!, ...l.slice(9)], 'LABEL_ORDER', 9);
    // VOL1 not first
    expectOnlyError([l[1]!, l[0]!, ...l.slice(2)], 'LABEL_ORDER', 2, 1, 4);
    // a second VOL1
    expectOnlyError([l[0]!, ...l], 'LABEL_ORDER', 2, 1, 4);
    // a second UHL1
    expectOnlyError([...l.slice(0, 4), l[3]!, ...l.slice(4)], 'LABEL_ORDER', 5, 1, 4);
    // a record after UTL1
    const after = bacsCheck([...l, l[4]!]);
    expect(bacsFind(after, 'LABEL_ORDER')).toMatchObject({ line: 12, severity: 'error' });
    // a second HDR1 before the first file's UTL1
    const second = bacsCheck([...l.slice(0, 8), ...l.slice(1)]);
    expect(bacsFind(second, 'LABEL_ORDER')).toMatchObject({ line: 9 });
    expect(bacsFind(second, 'LABEL_ORDER').message).toContain('second HDR1');
  });

  it('requires VOL1, HDR1, UHL1 and UTL1 when the file has labels, and warns about HDR2, EOF1 and EOF2', () => {
    const l = bacsLines();
    const without = (i: number) => l.filter((_, idx) => idx !== i);
    for (const [index, label] of [[0, 'VOL1'], [1, 'HDR1'], [3, 'UHL1'], [10, 'UTL1']] as const) {
      const result = bacsCheck(without(index));
      const f = bacsFind(result, 'MISSING_LABEL');
      expect(f).toMatchObject({ severity: 'error', basis: 'bacs-format', value: label });
      expect(bacsCodes(result, 'error')).toEqual(['MISSING_LABEL']);
    }
    for (const [index, label] of [[2, 'HDR2'], [8, 'EOF1'], [9, 'EOF2']] as const) {
      const result = bacsCheck(without(index));
      expect(bacsFind(result, 'MISSING_OPTIONAL_LABEL')).toMatchObject({ severity: 'warning', basis: 'bank-practice', value: label });
      expect(bacsCodes(result, 'error')).toEqual([]);
    }
    expect(bacsCodes(bacsCheck(l))).toEqual(['LINE_TERMINATOR']);
  });

  it('reads several files after one VOL1 label', () => {
    const l = bacsLines();
    const result = bacsCheck([...l, ...l.slice(1)]);
    expect(parseBacs([...l, ...l.slice(1)].join('\n')).groups).toHaveLength(2);
    expect(bacsFind(result, 'MULTIPLE_FILES')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 12 });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(result.summary.groups).toHaveLength(2);
    expect(result.summary.paymentCount).toBe(6);
  });

  it('never throws on malformed or hostile input', () => {
    const base = bacsGen();
    const inputs = [
      '\u0000\u0001\u0002',
      'VOL1',
      'UTL1',
      'HDR1\nHDR1\nHDR1',
      'EOF1\nVOL1\nUTL1\nUHL1',
      '<script>alert(1)</script>',
      '=HYPERLINK("http://example.invalid")',
      'Name,Sort Code,Account,Amount\nAlex,00-00-01,11112222,10.00',
      '{"json": true}',
      '💥'.repeat(500),
      'A'.repeat(107),
      '9'.repeat(100_003),
      ' '.repeat(5000),
      '\r\r\r\n\n\n',
      base.slice(0, 333),
      base.slice(57),
      base.replace(/\r\n/g, ''),
      base.replace(/\r\n/g, '').slice(0, 777),
      base.split('').reverse().join(''),
      base.toLowerCase(),
      base.replace(/0/g, ' '),
      base.replace(/ /g, '\t'),
      `${base}￿`,
      'UTL1' + 'Z'.repeat(76),
      '__proto__\nconstructor\ntoString',
    ];
    for (const input of inputs) {
      expect(() => {
        const result = bacsCheck(input);
        bacsToRows(parseBacs(input));
        bacsToCsvRows(parseBacs(input), { maskAccounts: true });
        toBacsFileSpec(parseBacs(input));
        expect(typeof result.verdict).toBe('string');
      }, JSON.stringify(input.slice(0, 40))).not.toThrow();
    }
  });
});

describe('Standard 18 validator: labels', () => {
  it('finds nothing but the line terminator note in a clean file', () => {
    const result = bacsCheck(bacsLines());
    expect(result.findings.map((f) => `${f.severity}:${f.code}`)).toEqual(['info:LINE_TERMINATOR']);
    expect(result.noErrors).toBe(true);
    expect(result.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(result.verdict).toContain('No format errors found');
  });

  it('warns about a fixed value that differs, and about data in a reserved area', () => {
    expectWarning(setCols(bacsLines(), 1, 80, '2'), 'FIXED_VALUE', 'bacs-format', 1);
    expectWarning(setCols(bacsLines(), 4, 21, '01'), 'FIXED_VALUE', 'bacs-format', 4);
    expectWarning(setCols(bacsLines(), 1, 12, 'X'), 'RESERVED_NOT_BLANK', 'bacs-format', 1);
    expectWarning(setCols(bacsLines(), 1, 32, 'HSBC'), 'RESERVED_NOT_BLANK', 'bank-practice', 1);
    expectWarning(setCols(bacsLines(), 1, 11, 'X'), 'ACCESSIBILITY_INDICATOR', 'bacs-format', 1);
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 1, 11, '0')))).toEqual(['LINE_TERMINATOR']);
  });

  it('warns about a Service User Number that is blank or not six digits', () => {
    expectWarning(setCols(bacsLines(), 1, 42, '      '), 'SUN_BLANK', 'bank-practice', 1);
    expectWarning(setCols(bacsLines(), 1, 42, '12345A'), 'SUN_FORMAT', 'bank-practice', 1);
    const hdr = setCols(setCols(bacsLines(), 2, 6, 'B12345'), 9, 6, 'B12345');
    expectWarning(hdr, 'SUN_FORMAT', 'bank-practice', 2);
  });

  it('warns about a blank or zero serial number, and one that differs between VOL1 and HDR1', () => {
    const zero = setCols(setCols(setCols(bacsLines(), 1, 5, '000000'), 2, 22, '000000'), 9, 22, '000000');
    expectWarning(zero, 'SERIAL_NUMBER', 'bank-practice', 1);
    const differs = setCols(setCols(bacsLines(), 2, 22, '000008'), 9, 22, '000008');
    expectWarning(differs, 'SERIAL_MISMATCH', 'bacs-format', 2);
    expect(bacsFind(bacsCheck(differs), 'SERIAL_MISMATCH')).toMatchObject({ start: 22, end: 27, value: '000008' });
  });

  it('checks the HDR1 dates', () => {
    const both = (start: number, value: string) => setCols(setCols(bacsLines(), 2, start, value), 9, start, value);
    expectWarning(both(42, '      '), 'LABEL_DATE_BLANK', 'bank-practice', 2);
    expectOnlyError(both(42, '300114'), 'INVALID_DATE', 2, 42, 47);
    expectOnlyError(both(48, ' 30366'), 'INVALID_DATE', 2, 48, 53);
    expectWarning(both(42, ' 30016'), 'CREATION_AFTER_PROCESSING', 'bank-practice', 2);
    expectWarning(both(48, ' 30015'), 'EXPIRATION_NOT_AFTER_PROCESSING', 'bacs-format', 2);
    expectWarning(both(48, ' 30010'), 'EXPIRATION_NOT_AFTER_PROCESSING', 'bacs-format', 2);
    expect(bacsCodes(bacsCheck(both(42, ' 30015')))).toEqual(['LINE_TERMINATOR']);
  });

  it('compares the expiration date with the last record date of a multi-day file', () => {
    const lines = bacsLines(multiSpec(), { recordLength: 106 });
    expect(bacsCodes(bacsCheck(lines))).toEqual(['LINE_TERMINATOR']);
    expect(lines[1]!.slice(47, 53)).toBe(' 30017');
    const early = setCols(setCols(lines, 2, 48, ' 30016'), 10, 48, ' 30016');
    expectWarning(early, 'EXPIRATION_NOT_AFTER_PROCESSING', 'bacs-format', 2);
  });

  it('warns about the HDR1 block count and the HDR2 block length', () => {
    expectWarning(setCols(bacsLines(), 2, 55, '      '), 'BLOCK_COUNT', 'bank-practice', 2);
    const block = (v: string) => setCols(setCols(bacsLines(), 3, 6, v), 10, 6, v);
    expectWarning(block('01060'), 'BLOCK_LENGTH', 'bank-practice', 3);
    expectWarning(block('     '), 'BLOCK_LENGTH', 'bank-practice', 3);
  });

  it('requires the declared record length to be 00100 or 00106 and to match the data', () => {
    const declared = (v: string) => setCols(setCols(bacsLines(), 3, 11, v), 10, 11, v);
    expectOnlyError(declared('00080'), 'DECLARED_RECORD_LENGTH', 3, 11, 15);
    expectOnlyError(declared('00106'), 'RECORD_LENGTH_MISMATCH', 3, 11, 15);
    expectOnlyError(setCols(bacsLines(), 4, 29, '4 MULTI  '), 'RECORD_LENGTH_MISMATCH', 4, 29, 37);
    const multi = bacsLines(multiSpec(), { recordLength: 106 });
    expectOnlyError(setCols(multi, 4, 29, '1 DAILY  '), 'RECORD_LENGTH_MISMATCH', 4, 29, 37);
  });

  it('warns about a work code that is not one of the two standard values', () => {
    expectWarning(setCols(bacsLines(), 4, 29, '1DAILY   '), 'WORK_CODE', 'bank-practice', 4);
    expectWarning(setCols(bacsLines(), 4, 29, '1UDAILY  '), 'WORK_CODE', 'bank-practice', 4);
    expectWarning(setCols(bacsLines(), 4, 29, '2 FPS    '), 'WORK_CODE', 'bank-practice', 4);
  });

  it('checks the UHL1 processing date', () => {
    expectOnlyError(setCols(bacsLines(), 4, 5, '150130'), 'INVALID_DATE', 4, 5, 10);
    expectOnlyError(setCols(bacsLines(), 4, 5, ' 30400'), 'INVALID_DATE', 4, 5, 10);
    expectOnlyError(setCols(bacsLines(), 4, 5, '      '), 'INVALID_DATE', 4, 5, 10);
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 4, 5, ' 30400')), 'INVALID_DATE').message).toContain('day of the year');
    // In a multi-day file one guide wants six spaces here: accepted.
    const multi = setCols(bacsLines(multiSpec(), { recordLength: 106 }), 4, 5, '      ');
    expect(bacsCodes(bacsCheck(multi), 'error')).toEqual([]);
    expect(bacsCodes(bacsCheck(multi))).not.toContain('LABEL_DATE_BLANK');
  });

  it('warns about a processing date at the weekend or in the past', () => {
    // 19 January 2030 is a Saturday, 20 January a Sunday.
    for (const [day, name] of [['2030-01-19', 'Saturday'], ['2030-01-20', 'Sunday']] as const) {
      const result = bacsCheck(bacsLines(bacsSpec({ processingDate: day })));
      expect(bacsFind(result, 'PROCESSING_DATE_WEEKEND')).toMatchObject({ severity: 'warning', basis: 'bacs-format', line: 4 });
      expect(bacsFind(result, 'PROCESSING_DATE_WEEKEND').message).toContain(name);
    }
    const past = bacsCheck(bacsLines(), { year: 2030, month: 1, day: 16 });
    expect(bacsFind(past, 'PROCESSING_DATE_PAST')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 4 });
    expect(bacsCodes(bacsCheck(bacsLines(), { year: 2030, month: 1, day: 15 }))).not.toContain('PROCESSING_DATE_PAST');
  });

  it('warns about other UHL1 values the guides differ on', () => {
    expectWarning(setCols(bacsLines(), 4, 11, '111111    '), 'RECEIVING_PARTY', 'bank-practice', 4);
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 4, 11, '123456    ')))).toEqual(['LINE_TERMINATOR']);
    expectWarning(setCols(bacsLines(), 4, 38, '  1'), 'FILE_NUMBER', 'bank-practice', 4);
    expectWarning(setCols(bacsLines(), 4, 48, 'AUDIT  '), 'AUDIT_PRINT', 'bank-practice', 4);
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 4, 48, 'AUD0010')))).toEqual(['LINE_TERMINATOR']);
  });

  it('warns when EOF1 or EOF2 does not repeat its header, ignoring the EOF1 block count', () => {
    expectWarning(setCols(bacsLines(), 9, 42, ' 30013'), 'EOF1_MISMATCH', 'bacs-format', 9);
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 9, 42, ' 30013')), 'EOF1_MISMATCH')).toMatchObject({ start: 47, end: 47 });
    expectWarning(setCols(bacsLines(), 9, 80, 'X'), 'EOF1_MISMATCH', 'bacs-format', 9);
    expectWarning(setCols(bacsLines(), 10, 6, '01060'), 'EOF2_MISMATCH', 'bacs-format', 10);
    for (const blockCount of ['      ', '000001', 'ABCDEF']) {
      expect(bacsCodes(bacsCheck(setCols(bacsLines(), 9, 55, blockCount)))).toEqual(['LINE_TERMINATOR']);
    }
  });

  it('notes a file with labels and no data records', () => {
    const l = bacsLines();
    const empty = [...l.slice(0, 4), l[8]!, l[9]!, 'UTL1' + '0'.repeat(40) + ' '.repeat(8) + '0000000' + ' '.repeat(21)];
    const result = bacsCheck(empty);
    expect(bacsFind(result, 'NO_DATA_RECORDS')).toMatchObject({ severity: 'info', basis: 'tool' });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(result.summary.kind).toBe('empty');
  });
});

describe('Standard 18 validator: data records', () => {
  it('requires six-digit sort codes and eight-digit account numbers', () => {
    expectOnlyError(setCols(bacsLines(), 5, 1, '00-00-'), 'SORT_CODE_FORMAT', 5, 1, 6);
    expectOnlyError(setCols(bacsLines(), 6, 18, '00009 '), 'SORT_CODE_FORMAT', 6, 18, 23);
    expectOnlyError(setCols(bacsLines(), 5, 7, ' 1112222'), 'ACCOUNT_NUMBER_FORMAT', 5, 7, 14);
    expectOnlyError(setCols(bacsLines(), 5, 7, '1111222X'), 'ACCOUNT_NUMBER_FORMAT', 5, 7, 14);
    expectOnlyError(setCols(bacsLines(), 6, 24, '1234567 '), 'ACCOUNT_NUMBER_FORMAT', 6, 24, 31);
  });

  it('warns when the account type is not 0', () => {
    expectWarning(setCols(bacsLines(), 5, 15, '1'), 'ACCOUNT_TYPE', 'bank-practice', 5);
    expectWarning(setCols(bacsLines(), 5, 15, ' '), 'ACCOUNT_TYPE', 'bank-practice', 5);
  });

  it('rejects a transaction code that is not in the table', () => {
    for (const code of ['XX', '98', '86', 'RA', '  ', '9 ']) {
      const result = bacsCheck(setCols(bacsLines(), 5, 16, code));
      expect(bacsFind(result, 'INVALID_TRANSACTION_CODE')).toMatchObject({ severity: 'error', line: 5, start: 16, end: 17, value: code });
      // Totals cannot be recomputed with an unreadable code, so no second error is piled on.
      expect(bacsCodes(result, 'error')).toEqual(['INVALID_TRANSACTION_CODE']);
    }
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 5, 16, '86')), 'INVALID_TRANSACTION_CODE').message).toContain('banks use between themselves');
    for (const code of ['Z4', 'Z5']) expect(bacsCodes(bacsCheck(setCols(bacsLines(), 5, 16, code)))).toEqual(['LINE_TERMINATOR']);
  });

  it('takes a blank transaction code as a credit in a file without labels, with a warning', () => {
    const lines = setCols(bacsLines(bacsSpec(), { labels: false }), 1, 16, '  ');
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'BLANK_TRANSACTION_CODE')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 1 });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(result.summary.creditCount).toBe(3);
  });

  it('requires an eleven-digit amount', () => {
    expectOnlyError(setCols(bacsLines(), 5, 36, '     150000'), 'AMOUNT_FORMAT', 5, 36, 46);
    expectOnlyError(setCols(bacsLines(), 5, 36, '00001500.00'), 'AMOUNT_FORMAT', 5, 36, 46);
    expectOnlyError(setCols(bacsLines(), 5, 36, '-0000150000'), 'AMOUNT_FORMAT', 5, 36, 46);
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 5, 36, '00001500.00')), 'AMOUNT_FORMAT').message).toContain('decimal point');
  });

  it('warns about a zero amount and about an amount over a common bank limit', () => {
    const zero = bacsCheck(setCols(bacsLines(), 5, 36, '00000000000'));
    expect(bacsFind(zero, 'ZERO_AMOUNT')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 5 });
    const big = bacsLines(bacsSpec({ transactions: [btx({ amountPence: 2_000_000_001 })] }));
    expectWarning(big, 'AMOUNT_OVER_COMMON_LIMIT', 'bank-practice', 5);
    // The contra carries the same amount and is not flagged, and the limit itself is allowed.
    expect(bacsCheck(big).findings.filter((f) => f.code === 'AMOUNT_OVER_COMMON_LIMIT')).toHaveLength(1);
    expect(bacsCodes(bacsCheck(bacsLines(bacsSpec({ transactions: [btx({ amountPence: 2_000_000_000 })] }))))).toEqual(['LINE_TERMINATOR']);
  });

  it('rejects characters outside the allowed set and warns about lower case', () => {
    for (const ch of ["'", ',', '#', '_', '(', '*', '\t', 'é', '£']) {
      const result = bacsCheck(setCols(bacsLines(), 5, 85, ch));
      const f = bacsFind(result, 'CHARACTER_NOT_ALLOWED');
      expect(f, ch).toMatchObject({ severity: 'error', line: 5, start: 85, end: 85 });
      expect(bacsCodes(result, 'error')).toEqual(['CHARACTER_NOT_ALLOWED']);
    }
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 5, 85, 'é')), 'CHARACTER_NOT_ALLOWED').value).toBe('U+00E9');
    expect(bacsFind(bacsCheck(setCols(bacsLines(), 5, 65, 'PAY#1')), 'CHARACTER_NOT_ALLOWED')).toMatchObject({ start: 68, value: '#' });
    expectOnlyError(setCols(bacsLines(), 5, 32, '*   '), 'CHARACTER_NOT_ALLOWED', 5, 32, 32);
    for (const ok of ['A.B&C/D-E', 'SMITH & SONS']) expect(bacsCodes(bacsCheck(setCols(bacsLines(), 5, 83, ok)))).toEqual(['LINE_TERMINATOR']);

    const lower = bacsCheck(setCols(setCols(bacsLines(), 5, 83, 'Alex Example'), 5, 47, 'Example Co Ltd'));
    expect(lower.findings.filter((f) => f.code === 'LOWER_CASE')).toHaveLength(1);
    expect(bacsFind(lower, 'LOWER_CASE')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 5, start: 47 });
    expect(bacsCodes(lower, 'error')).toEqual([]);
  });

  it('warns about text that is not left-justified', () => {
    expectWarning(setCols(bacsLines(), 5, 83, ' ALEX EXAMPLE'), 'NOT_LEFT_JUSTIFIED', 'bacs-format', 5);
    expectWarning(setCols(bacsLines(), 5, 65, '  PAY 15JAN'), 'NOT_LEFT_JUSTIFIED', 'bacs-format', 5);
    // A blank reference or name is not flagged: no source has a rule about it.
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 5, 65, ' '.repeat(18))))).toEqual(['LINE_TERMINATOR']);
  });

  it('notes data in the free format field once for the file', () => {
    const lines = setCols(setCols(bacsLines(), 5, 32, '/A1B'), 6, 32, 'SNGL');
    const result = bacsCheck(lines);
    expect(result.findings.filter((f) => f.code === 'FREE_FORMAT_USED')).toHaveLength(1);
    expect(bacsFind(result, 'FREE_FORMAT_USED')).toMatchObject({ severity: 'info', line: 5, start: 32, end: 35 });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 5, 32, '0000')))).toEqual(['LINE_TERMINATOR']);
  });

  it('checks the date on each record of a multi-day file', () => {
    const lines = bacsLines(multiSpec(), { recordLength: 106 });
    expect(lines[4]!.length).toBe(106);
    expectOnlyError(setCols(lines, 5, 101, '300115'), 'INVALID_DATE', 5, 101, 106);
    expectOnlyError(setCols(lines, 5, 101, ' 30999'), 'INVALID_DATE', 5, 101, 106);
    expectOnlyError(setCols(lines, 5, 101, '      '), 'INVALID_DATE', 5, 101, 106);
  });

  it('warns about a record date outside the UHL1 date and the 39 days after it', () => {
    const at = (date: string) =>
      bacsCheck(bacsLines(bacsSpec({ transactions: [btx({ processingDate: '2030-01-15' }), btx({ processingDate: date }), btx({ processingDate: date })] }), { recordLength: 106 }));
    // 39 days after 15 January 2030 is Saturday 23 February; 40 days is Sunday 24 February.
    expect(bacsCodes(at('2030-02-22'))).toEqual(['LINE_TERMINATOR']);
    expect(bacsCodes(at('2030-02-23'))).toEqual(['PROCESSING_DATE_WEEKEND', 'LINE_TERMINATOR']);
    const late = at('2030-02-25');
    expect(late.findings.filter((f) => f.code === 'RECORD_DATE_RANGE')).toHaveLength(1);
    expect(bacsFind(late, 'RECORD_DATE_RANGE')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 6, start: 101, end: 106 });
    expect(bacsFind(at('2030-01-14'), 'RECORD_DATE_RANGE').message).toContain('earlier');
    expect(bacsCodes(late, 'error')).toEqual([]);
  });
});

describe('Standard 18 validator: contra records', () => {
  it('recognises a contra by its reference and checks it has the same account on both sides', () => {
    const lines = setCols(bacsLines(), 8, 1, '000001');
    expectOnlyError(lines, 'CONTRA_ACCOUNT_MISMATCH', 8, 1, 14);
    expectOnlyError(setCols(bacsLines(), 8, 7, '12345679'), 'CONTRA_ACCOUNT_MISMATCH', 8, 1, 14);
  });

  it('requires the reference to be CONTRA and twelve spaces exactly', () => {
    expectOnlyError(setCols(bacsLines(), 8, 65, 'contra'), 'CONTRA_REFERENCE', 8, 65, 82);
    expectOnlyError(setCols(bacsLines(), 8, 65, ' CONTRA'), 'CONTRA_REFERENCE', 8, 65, 82);
  });

  it('requires code 17 for a contra of credits and 99 for a contra of debits', () => {
    const wrongWay = bacsCheck(setCols(bacsLines(), 8, 16, '99'));
    expect(bacsFind(wrongWay, 'CONTRA_TRANSACTION_CODE')).toMatchObject({ severity: 'error', line: 8, start: 16, end: 17, value: '99' });
    expect(bacsCodes(wrongWay)).not.toContain('CONTRA_AMOUNT');
    const notContraCode = bacsCheck(setCols(bacsLines(), 8, 16, '01'));
    expect(bacsFind(notContraCode, 'CONTRA_TRANSACTION_CODE').message).toContain('"01"');
    const debit = bacsLines(debitSpec());
    expect(debit[7]!.slice(15, 17)).toBe('99');
    expect(bacsCodes(bacsCheck(debit))).toEqual(['LINE_TERMINATOR']);
    expect(bacsFind(bacsCheck(setCols(debit, 8, 16, '17')), 'CONTRA_TRANSACTION_CODE').message).toContain('all debits');
  });

  it('requires the contra amount to equal the records it balances', () => {
    const lines = setCols(bacsLines(), 8, 36, '00000384665');
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'CONTRA_AMOUNT')).toMatchObject({ severity: 'error', line: 8, start: 36, end: 46, value: '00000384665' });
    expect(bacsFind(result, 'CONTRA_AMOUNT').fix).toContain('00000384666');
    // The UTL1 debit total no longer matches either.
    expect(bacsCodes(result, 'error').sort()).toEqual(['CONTRA_AMOUNT', 'DEBIT_TOTAL']);
    // A contra for an account no payment record uses balances nothing.
    const other = setCols(setCols(bacsLines(), 8, 1, '00009887654321'), 8, 18, '00009887654321');
    expect(bacsCodes(bacsCheck(other), 'error')).toEqual(['CONTRA_AMOUNT']);
  });

  it('checks the contra of each processing date separately in a multi-day file', () => {
    const lines = bacsLines(multiSpec(), { recordLength: 106 });
    // 5-7 payments, 8 contra for 15 Jan (150000), 9 contra for 16 Jan (1200)
    expect(lines[7]!.slice(35, 46) + lines[7]!.slice(100)).toBe('00000150000 30015');
    expect(lines[8]!.slice(35, 46) + lines[8]!.slice(100)).toBe('00000001200 30016');
    // Swapping the two amounts keeps every total right, but each contra is now wrong for its day.
    const swapped = setCols(setCols(lines, 8, 36, '00000001200'), 9, 36, '00000150000');
    const result = bacsCheck(swapped);
    expect(result.findings.filter((f) => f.code === 'CONTRA_AMOUNT').map((f) => f.line)).toEqual([8, 9]);
    expect(bacsCodes(result, 'error')).toEqual(['CONTRA_AMOUNT', 'CONTRA_AMOUNT']);
    expect(bacsFind(result, 'CONTRA_AMOUNT').message).toContain('2030-01-15');
  });

  it('adds several contras for the same account and day together, with a warning', () => {
    const l = bacsLines();
    // Split the one contra (384666) into 384000 + 666 and correct the debit count.
    const first = setCols(l, 8, 36, '00000384000')[7]!;
    const second = setCols(l, 8, 36, '00000000666')[7]!;
    const lines = setCols([...l.slice(0, 7), first, second, ...l.slice(8)], 12, 31, '0000002');
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'MULTIPLE_CONTRAS')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 8 });
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(result.summary.contraCount).toBe(2);
  });

  it('warns when payment records use different originating accounts', () => {
    const result = bacsCheck(setCols(bacsLines(), 6, 24, '87654321'));
    expect(bacsFind(result, 'ORIGINATING_ACCOUNT_VARIES')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 6, start: 18, end: 31 });
    // ...and the contra no longer covers that record.
    expect(bacsCodes(result, 'error')).toEqual(['CONTRA_AMOUNT']);
  });

  it('warns about credits and debits in one file', () => {
    const spec = bacsSpec({ transactions: [btx(), btx({ transactionCode: '17', reference: 'MEMBER-0001' })] });
    const lines = bacsLines(spec);
    // 5 credit, 6 debit, 7 contra 17 for the credit, 8 contra 99 for the debit
    expect(lines.slice(6, 8).map((x) => x.slice(15, 17))).toEqual(['17', '99']);
    expectWarning(lines, 'MIXED_CREDITS_DEBITS', 'bank-practice', 6);
    expect(bacsCheck(lines).summary.kind).toBe('mixed');
  });
});

describe('Standard 18 validator: Direct Debits and instructions', () => {
  it('checks the Direct Debit reference', () => {
    const ref = (value: string) => bacsCheck(setCols(bacsLines(debitSpec()), 5, 65, value.padEnd(18, ' ')));
    expect(bacsFind(ref('AB-12'), 'DD_REFERENCE_SHORT')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 5 });
    expect(bacsFind(ref('A.B.C.D.E'), 'DD_REFERENCE_SHORT').message).toContain('5 letters and digits');
    expect(bacsFind(ref('111-111'), 'DD_REFERENCE_REPEATED')).toMatchObject({ severity: 'warning', basis: 'bacs-format' });
    expect(bacsFind(ref('DDIC123456'), 'DD_REFERENCE_DDIC')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    expect(bacsCodes(ref('ABC123'))).toEqual(['LINE_TERMINATOR']);
    expect(bacsCodes(ref('AB-12'), 'error')).toEqual([]);
    // The same short reference on a credit is not a Direct Debit reference.
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 5, 65, 'AB-12'.padEnd(18, ' '))))).toEqual(['LINE_TERMINATOR']);
  });

  /** A file of two Direct Debit Instructions: no contra, UTL1 all zeros with a DDI count of 2. */
  const auddis = (): string[] => {
    const l = bacsLines(debitSpec({ transactions: debitSpec().transactions.slice(0, 2) }), { contra: false });
    let lines = setCols(setCols(l, 5, 16, '0N'), 5, 36, '00000000000');
    lines = setCols(setCols(lines, 6, 16, '0C'), 6, 36, '00000000000');
    return setCols(lines, 9, 5, '0'.repeat(40) + ' '.repeat(8) + '0000002');
  };

  it('reads a file of Direct Debit Instructions', () => {
    const result = bacsCheck(auddis());
    expect(bacsCodes(result)).toEqual(['LINE_TERMINATOR']);
    expect(result.summary).toMatchObject({ kind: 'auddis', instructionCount: 2, creditCount: 0, debitCount: 0, totalDebitPence: 0 });
  });

  it('warns, never errors, about totals in a file with instruction records', () => {
    const counted = bacsCheck(setCols(auddis(), 9, 31, '0000002'));
    expect(bacsFind(counted, 'DEBIT_COUNT')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    expect(bacsCodes(counted, 'error')).toEqual([]);
    expect(bacsFind(bacsCheck(setCols(auddis(), 9, 53, '0000003')), 'DDI_COUNT')).toMatchObject({ severity: 'warning', basis: 'bank-practice', start: 53, end: 59 });
    expect(bacsFind(bacsCheck(setCols(auddis(), 9, 53, '       ')), 'DDI_COUNT').message).toContain('spaces');
    expect(bacsFind(bacsCheck(setCols(auddis(), 5, 36, '00000000100')), 'AUDDIS_AMOUNT')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 5 });
  });

  it('warns about a contra record in a file with instruction records', () => {
    const l = auddis();
    const contra = bacsLines()[7]!;
    const lines = [...l.slice(0, 6), setCols([contra], 1, 36, '00000000000')[0]!, ...l.slice(6)];
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'CONTRA_IN_AUDDIS')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 7 });
    expect(bacsCodes(result, 'error')).toEqual([]);
  });

  it('accepts spaces or zeros as the DDI count of a payment file and warns about anything else', () => {
    expect(bacsCodes(bacsCheck(setCols(bacsLines(), 11, 53, '       ')))).toEqual(['LINE_TERMINATOR']);
    expectWarning(setCols(bacsLines(), 11, 53, '0000001'), 'DDI_COUNT', 'bank-practice', 11);
    expectWarning(setCols(bacsLines(), 11, 53, 'ABCDEFG'), 'DDI_COUNT', 'bank-practice', 11);
  });
});

describe('Standard 18 validator: UTL1 totals', () => {
  it('counts contra records in the totals and counts', () => {
    // Published worked example: credits of 1p and 2p and a 3p contra.
    const lines = bacsLines(bacsSpec({ transactions: [btx({ amountPence: 1 }), btx({ amountPence: 2 })] }));
    expect(lines[9]!.slice(0, 44)).toBe('UTL10000000000003000000000000300000010000002');
    const result = bacsCheck(lines);
    expect(result.summary).toMatchObject({ totalDebitPence: 3, totalCreditPence: 3, debitCount: 1, creditCount: 2, paymentCount: 2, contraCount: 1, paymentTotalPence: 3, balanced: true });
  });

  it('counts eighteen credits and one contra as 18 credit items and 1 debit item', () => {
    const lines = bacsLines(bacsSpec({ transactions: Array.from({ length: 18 }, (_, i) => btx({ amountPence: 100 + i })) }));
    const utl = lines[lines.length - 1]!;
    expect(utl.slice(30, 37)).toBe('0000001');
    expect(utl.slice(37, 44)).toBe('0000018');
    expect(bacsCodes(bacsCheck(lines))).toEqual(['LINE_TERMINATOR']);
  });

  it('reports each total and count that does not match the records', () => {
    const debit = bacsCheck(setCols(bacsLines(), 11, 5, '0000000384665'));
    expect(bacsFind(debit, 'DEBIT_TOTAL')).toMatchObject({ severity: 'error', line: 11, start: 5, end: 17 });
    expect(bacsCodes(debit, 'error').sort()).toEqual(['DEBIT_TOTAL', 'TOTALS_NOT_BALANCED']);
    expectOnlyError(setCols(bacsLines(), 11, 31, '0000002'), 'DEBIT_COUNT', 11, 31, 37);
    expectOnlyError(setCols(bacsLines(), 11, 38, '0000004'), 'CREDIT_COUNT', 11, 38, 44);
    const credit = bacsCheck(setCols(bacsLines(), 11, 18, '0000000384667'));
    expect(bacsFind(credit, 'CREDIT_TOTAL')).toMatchObject({ severity: 'error', line: 11, start: 18, end: 30 });
    expect(bacsFind(credit, 'CREDIT_TOTAL').fix).toContain('0000000384666');
    expect(bacsCodes(credit, 'error').sort()).toEqual(['CREDIT_TOTAL', 'TOTALS_NOT_BALANCED']);
  });

  it('reports a record changed after the totals were written', () => {
    const result = bacsCheck(setCols(bacsLines(), 6, 36, '00000234568'));
    expect(bacsCodes(result, 'error').sort()).toEqual(['CONTRA_AMOUNT', 'CREDIT_TOTAL']);
  });

  it('requires the debit total to equal the credit total', () => {
    const lines = bacsLines(bacsSpec(), { contra: false });
    const result = bacsCheck(lines);
    expect(bacsFind(result, 'TOTALS_NOT_BALANCED')).toMatchObject({ severity: 'error', line: 10, start: 5, end: 30 });
    expect(bacsFind(result, 'TOTALS_NOT_BALANCED').message).toContain('no contra record');
    expect(bacsCodes(result, 'error')).toEqual(['TOTALS_NOT_BALANCED']);
    // A file without labels has no UTL1, so nothing to balance.
    expect(bacsCodes(bacsCheck(bacsLines(bacsSpec(), { contra: false, labels: false })), 'error')).toEqual([]);
  });

  it('requires digits in the totals and counts', () => {
    expectOnlyError(setCols(bacsLines(), 11, 5, '       384666'), 'FIELD_NOT_NUMERIC', 11, 5, 17);
    expectOnlyError(setCols(bacsLines(), 11, 38, '000000X'), 'FIELD_NOT_NUMERIC', 11, 38, 44);
  });
});

describe('Standard 18 summary and verdict', () => {
  it('summarises a full credit file', () => {
    const { summary } = bacsCheck(bacsLines());
    expect(summary).toEqual({
      lineEnding: 'CRLF',
      recordCount: 11,
      hasLabels: true,
      recordLength: 100,
      kind: 'credit',
      submitterServiceUserNumber: '123456',
      serviceUserNumber: '123456',
      serialNumber: '000007',
      originatorName: 'EXAMPLE CO LTD',
      originatingSortCode: '000099',
      originatingAccountNumber: '12345678',
      processingDate: '2030-01-15',
      recordDates: [],
      creationDate: '2030-01-14',
      expirationDate: '2030-01-16',
      paymentCount: 3,
      paymentTotalPence: 384666,
      contraCount: 1,
      instructionCount: 0,
      creditCount: 3,
      debitCount: 1,
      totalCreditPence: 384666,
      totalDebitPence: 384666,
      balanced: true,
      transactionCodes: ['17', '99'],
      groups: [{ line: 2, serviceUserNumber: '123456', processingDate: '2030-01-15', workCode: '1 DAILY', paymentCount: 3, contraCount: 1, totalCreditPence: 384666, totalDebitPence: 384666 }],
    });
  });

  it('summarises debit, multi-day and label-less files', () => {
    expect(bacsCheck(bacsLines(debitSpec())).summary).toMatchObject({ kind: 'debit', debitCount: 3, creditCount: 1, transactionCodes: ['01', '17', '99'] });
    expect(bacsCheck(bacsLines(multiSpec(), { recordLength: 106 })).summary).toMatchObject({ recordLength: 106, recordDates: ['2030-01-15', '2030-01-16'], contraCount: 2, debitCount: 2 });
    expect(bacsCheck(bacsLines(bacsSpec(), { labels: false, contra: false })).summary).toMatchObject({
      hasLabels: false,
      processingDate: '',
      serviceUserNumber: '',
      kind: 'credit',
      paymentCount: 3,
      contraCount: 0,
      totalDebitPence: 0,
      balanced: false,
    });
    expect(bacsCheck('').summary).toMatchObject({ kind: 'empty', recordCount: 0, recordLength: null, groups: [] });
  });

  it('never says a bank will accept the file, and never claims approval', () => {
    const texts = [
      bacsVerdictText({ error: 0, warning: 0, info: 0 }),
      bacsVerdictText({ error: 0, warning: 2, info: 0 }),
      bacsVerdictText({ error: 1, warning: 0, info: 0 }),
      bacsVerdictText({ error: 3, warning: 1, info: 0 }),
      BACS_BASIS_CAVEAT,
      BACS_GENERATED_FILE_CAUTION,
      ...BACS_NOT_CHECKED,
    ];
    for (const t of texts) expect(t).not.toMatch(/approved|will accept|compliant|official(?!\s+Standard 18 specification is not public)/i);
    expect(texts[0]).toContain('No format errors found');
    expect(texts[1]).toContain('2 warnings');
    expect(texts[2]).toContain('1 format error found');
    expect(texts[3]).toContain('3 format errors found and 1 warning');
    expect(BACS_BASIS_CAVEAT).toContain('not public');
    expect(BACS_GENERATED_FILE_CAUTION).toMatch(/Test this file with your bank or bureau/);
    expect(BACS_NOT_CHECKED.join(' ')).toMatch(/modulus check.*not performed/);
    expect(BACS_NOT_CHECKED.join(' ')).toMatch(/sort code or an account exists is not checked/);
  });

  it('sorts findings by severity, then by line', () => {
    const result = bacsCheck(sampleBacsWithErrors(), SAMPLE_BACS_TODAY);
    const order = { error: 0, warning: 1, info: 2 } as const;
    const keys = result.findings.map((f) => order[f.severity] * 1000 + (f.line ?? 0));
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
  });
});

describe('Standard 18 generator', () => {
  it('writes records of the right lengths that pass the validator', () => {
    const variants = [
      { labels: true, recordLength: 100 },
      { labels: true, recordLength: 106 },
      { labels: false, recordLength: 100 },
      { labels: false, recordLength: 106 },
    ] as const;
    for (const v of variants) {
      for (const lineEnding of ['CRLF', 'LF', 'none'] as const) {
        for (const spec of [v.recordLength === 106 ? multiSpec() : bacsSpec(), debitSpec()]) {
          const result = generateBacs(spec, { ...v, lineEnding });
          if (!result.ok) throw new Error(JSON.stringify(result.errors));
          for (const r of result.records) {
            expect(r.length).toBe(/^(VOL1|HDR[12]|UHL1|EOF[12]|UTL1)/.test(r) ? 80 : v.recordLength);
            expect(r).toMatch(/^[A-Z0-9.&/ -]*$/);
          }
          const checked = bacsCheck(result.text);
          expect(checked.counts.error, `${JSON.stringify(v)} ${lineEnding}`).toBe(0);
          expect(checked.counts.warning).toBe(0);
          expect(checked.summary.lineEnding).toBe(lineEnding === 'none' ? 'none' : lineEnding);
          expect(checked.summary.recordLength).toBe(v.recordLength);
          expect(checked.summary.hasLabels).toBe(v.labels);
        }
      }
    }
  });

  it('writes the labels in order with the documented defaults', () => {
    const r = bacsLines();
    expect(r.map((x) => x.slice(0, 4))).toEqual(['VOL1', 'HDR1', 'HDR2', 'UHL1', '0000', '0000', '0000', '0000', 'EOF1', 'EOF2', 'UTL1']);
    expect(r[0]).toBe('VOL1000007' + ' '.repeat(31) + '123456' + ' '.repeat(32) + '1');
    expect(r[1]).toBe('HDR1A123456S  112345600000700010001       30014 30016 000000' + ' '.repeat(20));
    expect(r[2]).toBe('HDR2F0200000100' + ' '.repeat(35) + '00' + ' '.repeat(28));
    expect(r[3]).toBe('UHL1 30015999999    000000001 DAILY  001' + ' '.repeat(40));
    expect(r[4]).toBe('0000011111222209900009912345678    00000150000EXAMPLE CO LTD    PAY 15JAN         ALEX EXAMPLE      ');
    expect(r[7]).toBe('0000991234567801700009912345678    00000384666EXAMPLE CO LTD    CONTRA            EXAMPLE CO LTD    ');
    expect(r[8]).toBe('EOF1' + r[1]!.slice(4));
    expect(r[9]).toBe('EOF2' + r[2]!.slice(4));
    expect(r[10]).toBe('UTL10000000384666000000038466600000010000003        0000000' + ' '.repeat(21));
  });

  it('exposes an option for each point the sources differ on', () => {
    const r = bacsLines(bacsSpec({ fileNumber: '042', expirationDate: '2030-02-01', contraNarrative: 'BACS PAYMENTS', contraAccountName: '' }), {
      blockLength: '01060',
      receivingParty: '123456',
      eof1BlockCount: 'blank',
      fileIdNumber: ' ',
      repeatSunInFileId: false,
    });
    expect(r[1]!.slice(0, 21)).toBe('HDR1A123456S         ');
    expect(r[1]!.slice(47, 53)).toBe(' 30032');
    expect(r[2]!.slice(5, 10)).toBe('01060');
    expect(r[3]!.slice(10, 20)).toBe('123456    ');
    expect(r[3]!.slice(37, 40)).toBe('042');
    expect(r[7]!.slice(46, 64)).toBe('BACS PAYMENTS     ');
    expect(r[7]!.slice(82, 100)).toBe(' '.repeat(18));
    expect(r[8]!.slice(54, 60)).toBe('      ');
    expect(r[9]!.slice(5, 10)).toBe('01060');
    const result = bacsCheck(r);
    expect(bacsCodes(result, 'error')).toEqual([]);
    expect(bacsCodes(result, 'warning')).toEqual(['BLOCK_LENGTH']);
  });

  it('writes one contra per direction and processing date', () => {
    const r = bacsLines(multiSpec(), { recordLength: 106 });
    expect(r.map((x) => x.length)).toEqual([80, 80, 80, 80, 106, 106, 106, 106, 106, 80, 80, 80]);
    expect(r[2]!.slice(10, 15)).toBe('00106');
    expect(r[3]!.slice(28, 37)).toBe('4 MULTI  ');
    expect(r[5]!.slice(100)).toBe(' 30016');
    expect(r.slice(7, 9).map((x) => `${x.slice(15, 17)} ${x.slice(35, 46)} ${x.slice(100)}`)).toEqual(['17 00000150000  30015', '17 00000001200  30016']);
    expect(r[11]!.slice(4, 44)).toBe('0000000151200' + '0000000151200' + '0000002' + '0000003');
  });

  it('handles line ending and final newline options', () => {
    const spec = bacsSpec();
    expect(bacsGen(spec).endsWith('\r\n')).toBe(true);
    expect(bacsGen(spec).split('\r\n')).toHaveLength(12);
    expect(bacsGen(spec, { lineEnding: 'LF' })).not.toContain('\r');
    expect(bacsGen(spec, { lineEnding: 'LF', finalNewline: false }).endsWith('\n')).toBe(false);
    const stream = bacsGen(spec, { lineEnding: 'none' });
    expect(stream).not.toMatch(/[\r\n]/);
    expect(stream.length).toBe(7 * 80 + 4 * 100);
  });

  it('rejects a specification it cannot write faithfully', () => {
    const paths = (spec: ReturnType<typeof bacsSpec>, options = {}) => validateBacsSpec(spec, options).map((e) => e.path);
    expect(paths(bacsSpec())).toEqual([]);
    expect(paths(bacsSpec({ serviceUserNumber: '12345' }))).toEqual(['serviceUserNumber']);
    expect(paths(bacsSpec({ serialNumber: '000000' }))).toEqual(['serialNumber']);
    expect(paths(bacsSpec({ serialNumber: 'ab' }))).toEqual(['serialNumber']);
    expect(paths(bacsSpec({ creationDate: '2030-02-30' }))).toEqual(['creationDate']);
    expect(paths(bacsSpec({ processingDate: '15/01/2030' }))).toEqual(['processingDate']);
    expect(paths(bacsSpec({ processingDate: '1999-12-31' }))).toEqual(['processingDate']);
    expect(paths(bacsSpec({ expirationDate: '2030-01-15' }))).toEqual(['expirationDate']);
    expect(paths(bacsSpec({ fileNumber: '1' }))).toEqual(['fileNumber']);
    expect(paths(bacsSpec({ originatingSortCode: '00-00-99' }))).toEqual(['originatingSortCode']);
    expect(paths(bacsSpec({ originatingAccountNumber: '1234567' }))).toEqual(['originatingAccountNumber']);
    expect(paths(bacsSpec({ originatorName: 'Example Co' }))).toEqual(['originatorName']);
    expect(paths(bacsSpec({ originatorName: '' }))).toEqual(['originatorName']);
    expect(paths(bacsSpec({ contraNarrative: 'A'.repeat(19) }))).toEqual(['contraNarrative']);
    expect(paths(bacsSpec({ transactions: [] }))).toEqual(['transactions']);
    const one = (t: Parameters<typeof btx>[0]) => paths(bacsSpec({ transactions: [btx(t)] }));
    expect(one({ sortCode: '12345' })).toEqual(['transactions[0].sortCode']);
    expect(one({ accountNumber: '123456789' })).toEqual(['transactions[0].accountNumber']);
    expect(one({ transactionCode: '98' })).toEqual(['transactions[0].transactionCode']);
    expect(one({ transactionCode: '0N' })).toEqual(['transactions[0].transactionCode']);
    expect(one({ amountPence: 0 })).toEqual(['transactions[0].amountPence']);
    expect(one({ amountPence: 10.5 })).toEqual(['transactions[0].amountPence']);
    expect(one({ amountPence: -5 })).toEqual(['transactions[0].amountPence']);
    expect(one({ amountPence: 100_000_000_000 })).toEqual(['transactions[0].amountPence']);
    expect(one({ name: "O'BRIEN" })).toEqual(['transactions[0].name']);
    expect(one({ name: 'A'.repeat(19) })).toEqual(['transactions[0].name']);
    expect(one({ name: '' })).toEqual(['transactions[0].name']);
    expect(one({ reference: 'CONTRA' })).toEqual(['transactions[0].reference']);
    expect(one({ reference: ' LEADING' })).toEqual(['transactions[0].reference']);
    expect(one({ reference: '' })).toEqual([]);
    expect(one({ freeFormat: 'ABCDE' })).toEqual(['transactions[0].freeFormat']);
    expect(one({ processingDate: '2030-01-16' })).toEqual(['transactions[0].processingDate']);
    expect(paths(bacsSpec(), { blockLength: '2000' })).toEqual(['options.blockLength']);
    expect(paths(bacsSpec(), { receivingParty: 'x' })).toEqual(['options.receivingParty']);
    expect(paths(bacsSpec(), { fileIdNumber: 'A' })).toEqual(['options.fileIdNumber']);
    expect(paths(bacsSpec(), { recordLength: 120 as never })).toEqual(['options.recordLength']);
    expect(paths(bacsSpec(), { lineEnding: 'CR' as never })).toEqual(['options.lineEnding']);
    expect(paths(bacsSpec({ transactions: [btx({ processingDate: 'tomorrow' })] }), { recordLength: 106 })).toEqual(['transactions[0].processingDate']);
    // Labels off: the label fields are not needed.
    expect(paths({ originatingSortCode: '000099', originatingAccountNumber: '12345678', originatorName: 'EXAMPLE CO', transactions: [btx()] }, { labels: false })).toEqual([]);
    expect(paths({ originatingSortCode: '000099', originatingAccountNumber: '12345678', originatorName: 'EXAMPLE CO', transactions: [btx()] }, { labels: false, recordLength: 106 })).toEqual(['processingDate', 'transactions[0].processingDate']);
    const failed = generateBacs(bacsSpec({ originatorName: '' }));
    expect(failed.ok).toBe(false);
  });

  it('refuses a total that a single contra cannot carry, unless contras are off', () => {
    const big = bacsSpec({ transactions: [btx({ amountPence: 99_999_999_999 }), btx({ amountPence: 1 })] });
    expect(validateBacsSpec(big).map((e) => e.path)).toEqual(['transactions']);
    expect(validateBacsSpec(big, { contra: false })).toEqual([]);
    const r = bacsLines(bacsSpec({ transactions: [btx({ amountPence: 99_999_999_999 })] }));
    expect(r[4]!.slice(35, 46)).toBe('99999999999');
    expect(r[8]!.slice(4, 30)).toBe('0099999999999' + '0099999999999');
  });

  it('round-trips: generate -> parse -> toBacsFileSpec -> generate', () => {
    const cases: [ReturnType<typeof bacsSpec>, Parameters<typeof generateBacs>[1]][] = [
      [bacsSpec(), {}],
      [debitSpec(), { lineEnding: 'LF' }],
      [multiSpec(), { recordLength: 106 }],
      [multiSpec(), { recordLength: 106, lineEnding: 'none' }],
      [bacsSpec({ contraNarrative: 'PAYMENTS', contraAccountName: '', fileNumber: '009', transactions: [btx({ freeFormat: '/X1Y' }), btx({ reference: '' })] }), { blockLength: '01060', eof1BlockCount: 'blank', fileIdNumber: ' ', repeatSunInFileId: false, receivingParty: '123456' }],
      [bacsSpec(), { labels: false }],
      [bacsSpec(), { labels: false, contra: false, lineEnding: 'LF' }],
      [multiSpec(), { labels: false, recordLength: 106 }],
    ];
    for (const [spec, options] of cases) {
      const text = bacsGen(spec, options);
      const back = toBacsFileSpec(parseBacs(text));
      expect(back, JSON.stringify(options)).not.toBeNull();
      expect(bacsGen(back!.spec, back!.options)).toBe(text);
    }
    expect(toBacsFileSpec(parseBacs(''))).toBeNull();
    expect(toBacsFileSpec(parseBacs(bacsLines().slice(0, 10).join('\n')))).toBeNull();
  });
});

describe('Standard 18 table and CSV export', () => {
  it('gives one row per data record, with the contra marked', () => {
    const rows = bacsToRows(parseBacs(bacsGen()));
    expect(rows).toHaveLength(4);
    expect(rows[1]).toEqual({
      line: 6,
      isContra: false,
      processingDate: '2030-01-15',
      destinationSortCode: '000002',
      destinationAccountNumber: '22223333',
      destinationName: 'BLAKE SAMPLE',
      amountPence: 234567,
      direction: 'credit',
      transactionCode: '99',
      transactionMeaning: 'Direct Credit',
      reference: 'PAY 15JAN',
      originatorName: 'EXAMPLE CO LTD',
      originatingSortCode: '000099',
      originatingAccountNumber: '12345678',
      freeFormat: '',
    });
    expect(rows[3]).toMatchObject({ isContra: true, direction: 'debit', transactionCode: '17', transactionMeaning: 'Contra', amountPence: 384666 });
    expect(bacsToRows(parseBacs(bacsGen()), { includeContras: false })).toHaveLength(3);
  });

  it('uses the record date in a multi-day file and no date in a label-less 100-character file', () => {
    const multi = bacsToRows(parseBacs(bacsGen(multiSpec(), { recordLength: 106 })));
    expect(multi.map((r) => r.processingDate)).toEqual(['2030-01-15', '2030-01-16', '2030-01-16', '2030-01-15', '2030-01-16']);
    expect(bacsToRows(parseBacs(bacsGen(bacsSpec(), { labels: false })))[0]!.processingDate).toBe('');
  });

  it('keeps unreadable values visible instead of dropping the row', () => {
    const lines = setCols(setCols(bacsLines(), 5, 36, '   ABC     '), 6, 16, 'XX');
    const rows = bacsToRows(parseBacs(lines.join('\n')));
    expect(rows[0]!.amountPence).toBeNull();
    expect(rows[1]).toMatchObject({ direction: '', transactionCode: 'XX', transactionMeaning: 'Unknown transaction code' });
    expect(bacsRowToCsvCells(rows[0]!, false)[4]).toBe('');
  });

  it('exports CSV cells in column order, with optional masking of both accounts', () => {
    const parsed = parseBacs(bacsGen());
    const rows = bacsToCsvRows(parsed);
    expect(rows[0]).toEqual([...BACS_CSV_COLUMNS]);
    expect(rows).toHaveLength(5);
    for (const r of rows) expect(r).toHaveLength(BACS_CSV_COLUMNS.length);
    expect(rows[1]).toEqual(['2030-01-15', 'ALEX EXAMPLE', '000001', '11112222', '1500.00', 'credit', '99', 'Direct Credit', 'PAY 15JAN', 'EXAMPLE CO LTD', '000099', '12345678', '', '']);
    expect(rows[4]![13]).toBe('yes');
    const masked = bacsToCsvRows(parsed, { maskAccounts: true, includeContras: false });
    expect(masked).toHaveLength(4);
    expect(masked[1]![3]).toBe('****2222');
    expect(masked[1]![11]).toBe('****5678');
    expect(masked.flat().join('|')).not.toContain('11112222');
    expect(masked.flat().join('|')).not.toContain('12345678');
  });

  it('neutralises spreadsheet formulas when the rows go through toCsv', () => {
    // Hand-made hostile records: a name and a reference that a spreadsheet would run.
    const lines = setCols(setCols(bacsLines(), 5, 83, '=HYPERLINK("X")   '), 6, 65, '-2+3              ');
    const csv = toCsv(bacsToCsvRows(parseBacs(lines.join('\r\n'))));
    expect(csv).toContain(`"'=HYPERLINK(""X"")"`);
    expect(csv).toContain("'-2+3");
    expect(csv.split('\r\n')[0]).toBe(BACS_CSV_COLUMNS.join(','));
    for (const cell of csv.split(/[\r\n,]+/)) expect(cell).not.toMatch(/^"?[=+\-@]/);
  });
});

describe('Standard 18 samples', () => {
  it('the clean sample has no errors and no warnings', () => {
    const result = bacsCheck(sampleBacs(), SAMPLE_BACS_TODAY);
    expect(result.findings.map((f) => `${f.severity}:${f.code}`)).toEqual(['info:LINE_TERMINATOR']);
    expect(result.summary).toMatchObject({ kind: 'credit', paymentCount: 8, paymentTotalPence: 1442107, contraCount: 1, totalDebitPence: 1442107, totalCreditPence: 1442107, creditCount: 8, debitCount: 1, processingDate: '2030-01-15' });
  });

  it('the label-less sample has the same data records', () => {
    const full = parseBacs(sampleBacs());
    const bare = parseBacs(sampleBacsWithoutLabels());
    expect(bare.hasLabels).toBe(false);
    expect(bare.groups[0]!.records.map((r) => r.text)).toEqual(full.groups[0]!.records.map((r) => r.text));
    expect(bacsCheck(sampleBacsWithoutLabels(), SAMPLE_BACS_TODAY).counts).toEqual({ error: 0, warning: 0, info: 2 });
  });

  it('the sample with errors has exactly the planted mistakes', () => {
    const result = bacsCheck(sampleBacsWithErrors(), SAMPLE_BACS_TODAY);
    expect(result.findings.map((f) => `${f.severity}:${f.code}@${f.line}`)).toEqual([
      'error:SORT_CODE_FORMAT@6',
      'error:CHARACTER_NOT_ALLOWED@10',
      'error:CONTRA_AMOUNT@13',
      'error:CREDIT_TOTAL@16',
      'error:CREDIT_COUNT@16',
      'warning:LOWER_CASE@10',
      'info:LINE_TERMINATOR@null',
    ]);
    expect(result.noErrors).toBe(false);
  });

  it('uses only invented identifiers', () => {
    for (const text of [sampleBacs(), sampleBacsWithoutLabels(), sampleBacsWithErrors()]) {
      for (const r of parseBacs(text).groups[0]!.records) {
        if (/^\d{6}$/.test(r.fields.destinationSortCode!)) expect(r.fields.destinationSortCode).toMatch(/^0000/);
        expect(r.fields.originatingSortCode).toBe('000099');
      }
    }
  });
});

describe('Standard 18 synthetic fixtures (written independently from the spec positions)', () => {
  const dir = fileURLToPath(new URL('./fixtures/bacs/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort();
  const today = { year: 2031, month: 2, day: 17 };

  it('has the expected set of fixtures', () => {
    expect(files).toEqual([
      'full-credit-100-crlf.txt',
      'full-credit-100-stream.txt',
      'full-debit-106-lf.txt',
      'full-debit-106-stream.txt',
      'headerless-100-crlf.txt',
      'headerless-106-lf.txt',
    ]);
    expect(readFileSync(dir + 'NOTICE', 'utf8')).toContain('SYNTHETIC');
  });

  for (const file of files) {
    it(`${file} validates with no errors and no warnings`, () => {
      const text = readFileSync(dir + file, 'latin1');
      const result = bacsCheck(text, today);
      expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([]);
      const s = result.summary;
      expect(s.hasLabels).toBe(file.startsWith('full'));
      expect(s.recordLength).toBe(file.includes('106') ? 106 : 100);
      expect(s.lineEnding).toBe(file.includes('crlf') ? 'CRLF' : file.includes('-lf') ? 'LF' : 'none');
      expect(s.paymentCount).toBe(5);
      if (file.includes('credit') || file === 'headerless-100-crlf.txt') {
        expect(s).toMatchObject({ kind: 'credit', paymentTotalPence: 2727484, contraCount: 1, creditCount: 5, debitCount: 1, totalDebitPence: 2727484, balanced: true });
      } else {
        expect(s).toMatchObject({ kind: 'debit', paymentTotalPence: 14747, contraCount: 3, creditCount: 3, debitCount: 5, totalCreditPence: 14747, recordDates: ['2031-03-03', '2031-03-04', '2031-03-05'] });
      }
    });
  }

  it('reads the stream fixtures exactly as their line-terminated twins', () => {
    const records = (f: string) => parseBacs(readFileSync(dir + f, 'latin1')).groups[0]!.records.map((r) => r.text);
    expect(records('full-credit-100-stream.txt')).toEqual(records('full-credit-100-crlf.txt'));
    expect(records('full-debit-106-stream.txt')).toEqual(records('full-debit-106-lf.txt'));
  });

  it('the generator reproduces the independently written credit fixture byte for byte', () => {
    const text = readFileSync(dir + 'full-credit-100-crlf.txt', 'latin1');
    const back = toBacsFileSpec(parseBacs(text))!;
    expect(bacsGen(back.spec, back.options)).toBe(text);
    const lf = readFileSync(dir + 'full-debit-106-lf.txt', 'latin1');
    const backLf = toBacsFileSpec(parseBacs(lf))!;
    expect(bacsGen(backLf.spec, backLf.options)).toBe(lf);
  });
});

describe('Standard 18 large input', () => {
  it('generates, validates and tabulates 50,000 payments quickly', () => {
    const transactions = Array.from({ length: 50_000 }, (_, i) =>
      btx({ sortCode: String(1 + (i % 97)).padStart(6, '0'), accountNumber: String(10_000_000 + i), amountPence: 1 + (i % 9999), name: `PAYEE ${i}`, reference: `REF ${i}` }),
    );
    const total = transactions.reduce((a, t) => a + t.amountPence, 0);
    const started = Date.now();
    const text = bacsGen(bacsSpec({ transactions }));
    const result = validateBacs(text, { today: BACS_TODAY });
    const rows = bacsToRows(parseBacs(text));
    const elapsed = Date.now() - started;
    expect(result.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(result.summary).toMatchObject({ paymentCount: 50_000, paymentTotalPence: total, totalDebitPence: total, creditCount: 50_000, debitCount: 1 });
    expect(rows).toHaveLength(50_001);
    expect(elapsed).toBeLessThan(5000);
  });

  it('validates a large unbroken stream and a large file of bad records without throwing', () => {
    const transactions = Array.from({ length: 20_000 }, (_, i) => btx({ amountPence: i + 1 }));
    const stream = bacsGen(bacsSpec({ transactions }), { lineEnding: 'none' });
    expect(validateBacs(stream, { today: BACS_TODAY }).counts.error).toBe(0);
    const bad = Array.from({ length: 20_000 }, () => 'x'.repeat(100)).join('\n');
    const result = validateBacs(bad, { today: BACS_TODAY });
    expect(result.counts.error).toBeGreaterThan(20_000);
  });
});
