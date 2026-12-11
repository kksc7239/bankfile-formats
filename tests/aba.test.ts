import { describe, expect, it } from 'vitest';
import {
  ABA_CSV_COLUMNS,
  ABA_INDICATORS,
  ABA_LAYOUTS,
  ABA_RECORD_LENGTH,
  ABA_TRANSACTION_CODES,
  abaRowToCsvCells,
  abaToRows,
  abaVerdictText,
  DESCRIPTIVE_RECORD,
  DETAIL_RECORD,
  extractAbaFields,
  FILE_TOTAL_RECORD,
  firstNonBecsCharacter,
  formatDDMMYY,
  generateAba,
  getAbaField,
  getAbaTransactionCode,
  isAccountNumber,
  isBecsText,
  isBsbFormat,
  normaliseBsb,
  parseAba,
  parseDDMMYY,
  splitAbaLines,
  toAbaFileSpec,
  validateAba,
  validateAbaSpec,
} from '../src/aba/index.js';
import { toCsv } from '../src/csv/csv.js';
import { ABA_TODAY, abaCheck, abaCodes, abaFind, abaGen, abaLines, abaSpec, setCols, tx } from './aba-helpers.js';

/** Assert exactly one error with the given code, at the given place. */
function expectOnlyError(lines: string[], code: string, line: number, start?: number, end?: number): void {
  const result = abaCheck(lines);
  const errs = result.findings.filter((f) => f.severity === 'error');
  expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual([`${code}@${line}`]);
  if (start !== undefined) expect(errs[0]).toMatchObject({ start, end });
  expect(result.noErrors).toBe(false);
  expect(errs[0]!.basis).toBe('aba-format');
  expect(errs[0]!.message.length).toBeGreaterThan(20);
  expect(errs[0]!.fix.length).toBeGreaterThan(10);
}

describe('ABA record layouts', () => {
  for (const layout of ABA_LAYOUTS) {
    it(`${layout.id} covers positions 1-120 with no gaps or overlaps`, () => {
      let next = 1;
      for (const f of layout.fields) {
        expect(f.start, `${layout.id}.${f.key} start`).toBe(next);
        expect(f.length).toBe(f.end - f.start + 1);
        expect(f.length).toBeGreaterThan(0);
        next = f.end + 1;
      }
      expect(next - 1).toBe(ABA_RECORD_LENGTH);
      const keys = layout.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const f of layout.fields) if (f.literal !== undefined) expect(f.literal.length).toBe(f.length);
      expect(layout.fields[0]!.literal).toBe(layout.recordTypeCode);
    });
  }

  it('has the three record types in file order', () => {
    expect(ABA_LAYOUTS.map((l) => l.recordTypeCode)).toEqual(['0', '1', '7']);
  });

  it('pins the positions published in the industry procedures and the bank guides', () => {
    const pos = (layout: typeof DETAIL_RECORD, key: string): [number, number] => [getAbaField(layout, key).start, getAbaField(layout, key).end];
    expect(pos(DESCRIPTIVE_RECORD, 'reelSequenceNumber')).toEqual([19, 20]);
    expect(pos(DESCRIPTIVE_RECORD, 'financialInstitution')).toEqual([21, 23]);
    expect(pos(DESCRIPTIVE_RECORD, 'userName')).toEqual([31, 56]);
    expect(pos(DESCRIPTIVE_RECORD, 'userId')).toEqual([57, 62]);
    expect(pos(DESCRIPTIVE_RECORD, 'description')).toEqual([63, 74]);
    expect(pos(DESCRIPTIVE_RECORD, 'processingDate')).toEqual([75, 80]);
    expect(pos(DETAIL_RECORD, 'bsb')).toEqual([2, 8]);
    expect(pos(DETAIL_RECORD, 'accountNumber')).toEqual([9, 17]);
    expect(pos(DETAIL_RECORD, 'indicator')).toEqual([18, 18]);
    expect(pos(DETAIL_RECORD, 'transactionCode')).toEqual([19, 20]);
    expect(pos(DETAIL_RECORD, 'amount')).toEqual([21, 30]);
    expect(pos(DETAIL_RECORD, 'accountTitle')).toEqual([31, 62]);
    expect(pos(DETAIL_RECORD, 'lodgementReference')).toEqual([63, 80]);
    expect(pos(DETAIL_RECORD, 'traceBsb')).toEqual([81, 87]);
    expect(pos(DETAIL_RECORD, 'traceAccountNumber')).toEqual([88, 96]);
    expect(pos(DETAIL_RECORD, 'remitterName')).toEqual([97, 112]);
    expect(pos(DETAIL_RECORD, 'withholdingTax')).toEqual([113, 120]);
    expect(pos(FILE_TOTAL_RECORD, 'bsbFiller')).toEqual([2, 8]);
    expect(pos(FILE_TOTAL_RECORD, 'netTotal')).toEqual([21, 30]);
    expect(pos(FILE_TOTAL_RECORD, 'creditTotal')).toEqual([31, 40]);
    expect(pos(FILE_TOTAL_RECORD, 'debitTotal')).toEqual([41, 50]);
    expect(pos(FILE_TOTAL_RECORD, 'recordCount')).toEqual([75, 80]);
    expect(() => getAbaField(DETAIL_RECORD, 'nope')).toThrow();
  });

  it('reads a detail record published in an annotated open-source sample', () => {
    // Structure of the line in mjec/aba sample-with-comments.aba, with invented values.
    const line = '1000-001 43214321 500000000001Smith Joan Emma                 ABA Test CR       000-999 12341234Mr John Smith   00000000';
    expect(line).toHaveLength(120);
    expect(extractAbaFields(DETAIL_RECORD, line)).toMatchObject({
      bsb: '000-001',
      accountNumber: ' 43214321',
      indicator: ' ',
      transactionCode: '50',
      amount: '0000000001',
      accountTitle: 'Smith Joan Emma'.padEnd(32),
      lodgementReference: 'ABA Test CR'.padEnd(18),
      traceBsb: '000-999',
      traceAccountNumber: ' 12341234',
      remitterName: 'Mr John Smith   ',
      withholdingTax: '00000000',
    });
  });

  it('lists the nine transaction codes and six indicator values', () => {
    expect(ABA_TRANSACTION_CODES.map((t) => t.code)).toEqual(['13', '50', '51', '52', '53', '54', '55', '56', '57']);
    expect(ABA_TRANSACTION_CODES.filter((t) => t.direction === 'debit').map((t) => t.code)).toEqual(['13']);
    expect(getAbaTransactionCode('53')).toMatchObject({ direction: 'credit', name: 'Pay' });
    expect(getAbaTransactionCode('22')).toBeUndefined();
    expect(ABA_INDICATORS.map((i) => i.value)).toEqual([' ', 'N', 'T', 'W', 'X', 'Y']);
    expect(ABA_INDICATORS.filter((i) => i.withholdingTax).map((i) => i.value)).toEqual(['W', 'X', 'Y']);
  });
});

describe('ABA field helpers', () => {
  it('recognises and normalises BSBs', () => {
    expect(isBsbFormat('123-456')).toBe(true);
    for (const bad of ['123456', '123 456', '12-3456', '123-45', 'ABC-DEF', '123-4567']) expect(isBsbFormat(bad), bad).toBe(false);
    expect(normaliseBsb('123456')).toBe('123-456');
    expect(normaliseBsb(' 012 345 ')).toBe('012-345');
    expect(normaliseBsb('012-345')).toBe('012-345');
    expect(normaliseBsb('12345')).toBeNull();
    expect(normaliseBsb('1234567')).toBeNull();
    expect(normaliseBsb('12E456')).toBeNull();
  });

  it('parses and formats DDMMYY dates, day first', () => {
    expect(parseDDMMYY('150130')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseDDMMYY('290228')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseDDMMYY('290227')).toBeNull();
    expect(parseDDMMYY('301530')).toBeNull(); // YYMMDD order is not a DDMMYY date
    expect(parseDDMMYY('000130')).toBeNull();
    expect(parseDDMMYY('15013')).toBeNull();
    expect(formatDDMMYY({ year: 2030, month: 1, day: 5 })).toBe('050130');
  });

  it('applies the Direct Entry character set', () => {
    expect(isBecsText("Abc xyz 019 +-@$!%&()*./#=:;?,'[]_^")).toBe(true);
    for (const bad of ['"', '<', '>', '\\', '{', '}', '|', '~', '`', 'é', '\t']) expect(isBecsText(`A${bad}B`), bad).toBe(false);
    expect(firstNonBecsCharacter('AB<C')).toEqual({ index: 2, char: '<' });
    expect(firstNonBecsCharacter('ABC')).toBeNull();
  });

  it('accepts account numbers of letters, digits and hyphens that are not all zeros', () => {
    for (const ok of ['1', '00-1234', '123456789', 'A1234']) expect(isAccountNumber(ok), ok).toBe(true);
    for (const bad of ['', '0', '000000000', '00-00', '12 34', '12.34']) expect(isAccountNumber(bad), bad).toBe(false);
  });
});

describe('parseAba', () => {
  it('groups header, details and trailer', () => {
    const parsed = parseAba(abaGen());
    expect(parsed).toMatchObject({ lineEnding: 'CRLF', lineCount: 5, recordCount: 5, lineKinds: ['0', '1', '1', '1', '7'], findings: [] });
    expect(parsed.batches).toHaveLength(1);
    expect(parsed.batches[0]!.header!.fields.userName).toBe('EXAMPLE CO PTY LTD'.padEnd(26));
    expect(parsed.batches[0]!.details.map((d) => d.line)).toEqual([2, 3, 4]);
    expect(parsed.batches[0]!.total!.fields.recordCount).toBe('000003');
  });

  it('never throws on arbitrary input', () => {
    for (const input of ['', '\n\n', 'hello', '0', '1', '7', 'x'.repeat(5000), '\u0000\u0001', 'a,b,c\n1,2,3\n', '7999-999\n0\n1\n']) {
      expect(() => validateAba(input, { today: ABA_TODAY })).not.toThrow();
    }
    expect(abaCodes(abaCheck(''))).toEqual(['EMPTY_FILE']);
    expect(abaCodes(abaCheck('\n \n'))).toContain('EMPTY_FILE');
  });

  it('reads an unbroken stream of 120-character records', () => {
    const stream = abaLines().join('');
    expect(splitAbaLines(stream).lines).toHaveLength(5);
    const result = abaCheck(stream);
    expect(abaCodes(result, 'error')).toEqual([]);
    expect(abaFind(result, 'NO_LINE_BREAKS').severity).toBe('info');
    expect(result.summary.transactionCount).toBe(3);
  });

  it('accepts a file with or without a line ending after the file total record', () => {
    expect(abaCodes(abaCheck(abaGen(abaSpec(), { finalNewline: false })))).toEqual(['FILE_UNBALANCED']);
    expect(abaCodes(abaCheck(abaGen(abaSpec(), { finalNewline: true })))).toEqual(['FILE_UNBALANCED']);
  });

  it('reports line ending problems', () => {
    const lines = abaLines();
    expect(abaFind(abaCheck(lines.join('\n') + '\n'), 'LF_LINE_ENDINGS')).toMatchObject({ severity: 'info', basis: 'bank-practice' });
    expect(abaFind(abaCheck(lines.slice(0, 2).join('\r\n') + '\n' + lines.slice(2).join('\r\n')), 'MIXED_LINE_ENDINGS').severity).toBe('warning');
    expect(abaFind(abaCheck(lines.join('\r')), 'CR_LINE_ENDINGS').severity).toBe('warning');
    expect(abaFind(abaCheck('﻿' + lines.join('\r\n')), 'BYTE_ORDER_MARK')).toMatchObject({ severity: 'warning', line: 1 });
  });

  it('reports blank lines inside the file as errors and at the end as a warning', () => {
    const lines = abaLines();
    expectOnlyError([...lines.slice(0, 2), '', ...lines.slice(2)], 'BLANK_LINE', 3);
    const trailing = abaCheck(lines.join('\r\n') + '\r\n\r\n\r\n');
    expect(abaCodes(trailing, 'error')).toEqual([]);
    expect(abaFind(trailing, 'TRAILING_BLANK_LINES')).toMatchObject({ severity: 'warning', line: 6 });
  });

  it('reports a short record once and reads the missing positions as blank', () => {
    const lines = abaLines();
    lines[0] = lines[0]!.trimEnd();
    lines[4] = lines[4]!.trimEnd();
    const result = abaCheck(lines);
    expect(result.findings.filter((f) => f.severity === 'error').map((f) => `${f.code}@${f.line}`)).toEqual(['RECORD_LENGTH@1', 'RECORD_LENGTH@5']);
    expect(abaFind(result, 'RECORD_LENGTH')).toMatchObject({ start: 81, end: 120, value: '80 characters' });
    expect(result.summary).toMatchObject({ transactionCount: 3, totalCreditCents: 384666 });
  });

  it('reports a long record, and tolerates trailing whitespace with a warning', () => {
    const lines = abaLines();
    const long = [...lines];
    long[1] = long[1]! + 'X';
    expectOnlyError(long, 'RECORD_LENGTH', 2, 121, 121);
    const spaced = [...lines];
    spaced[1] = spaced[1]! + '  ';
    const result = abaCheck(spaced);
    expect(abaCodes(result, 'error')).toEqual([]);
    expect(abaFind(result, 'TRAILING_WHITESPACE')).toMatchObject({ severity: 'warning', line: 2, start: 121 });
  });

  it('reports characters outside printable ASCII', () => {
    const lines = setCols(abaLines(), 2, 31, 'JOSÉ');
    expectOnlyError(lines, 'INVALID_CHARACTER', 2, 34, 34);
    expect(abaFind(abaCheck(setCols(abaLines(), 2, 35, '\t')), 'INVALID_CHARACTER').message).toMatch(/tab/);
  });

  it('reports unknown record types', () => {
    const lines = abaLines();
    expectOnlyError([lines[0]!, '5' + lines[1]!.slice(1), ...lines.slice(1)], 'UNKNOWN_RECORD_TYPE', 2, 1, 1);
  });

  it('reports structural order problems', () => {
    const lines = abaLines();
    // No header.
    expect(abaCodes(abaCheck(lines.slice(1)), 'error')).toEqual(['RECORD_ORDER']);
    expect(abaFind(abaCheck(lines.slice(1)), 'RECORD_ORDER')).toMatchObject({ line: 1, start: 1, end: 1 });
    // No trailer.
    expectOnlyError(lines.slice(0, 4), 'MISSING_FILE_TOTAL', 4);
    // Records after the trailer: reported once, not counted.
    const after = abaCheck([...lines, lines[1]!, lines[2]!]);
    expect(after.findings.filter((f) => f.severity === 'error').map((f) => `${f.code}@${f.line}`)).toEqual(['RECORD_ORDER@6']);
    expect(after.summary.transactionCount).toBe(3);
    // A second header before the first trailer.
    const second = abaCheck([lines[0]!, lines[1]!, ...lines]);
    expect(abaCodes(second, 'error')).toContain('RECORD_ORDER');
    expect(abaFind(second, 'RECORD_ORDER').line).toBe(3);
  });

  it('checks each header/trailer set of a multi-batch file and warns that most banks accept one', () => {
    const lines = abaLines();
    const result = abaCheck([...lines, ...lines]);
    expect(abaCodes(result, 'error')).toEqual([]);
    expect(abaFind(result, 'MULTIPLE_BATCHES')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 6 });
    expect(result.summary).toMatchObject({ transactionCount: 6, totalCreditCents: 769332 });
    expect(result.summary.batches).toHaveLength(2);
  });
});

describe('validateAba: a clean file', () => {
  it('has no errors or warnings, and reports the summary', () => {
    const result = abaCheck(abaLines());
    expect(abaCodes(result)).toEqual(['FILE_UNBALANCED']);
    expect(result.noErrors).toBe(true);
    expect(result.summary).toMatchObject({
      lineEnding: 'CRLF',
      recordCount: 5,
      financialInstitution: 'XXX',
      userName: 'EXAMPLE CO PTY LTD',
      userId: '123456',
      description: 'PAYROLL',
      processingDate: '2030-01-15',
      transactionCount: 3,
      creditCount: 3,
      debitCount: 0,
      totalCreditCents: 384666,
      totalDebitCents: 0,
      netTotalCents: 384666,
      balanced: false,
      transactionCodes: ['50', '53'],
    });
    expect(result.verdict).toMatch(/^No format errors found\. This checks the ABA file format only\./);
    expect(result.verdict).toMatch(/confirm with your bank/);
  });

  it('accepts every transaction code and indicator, and lower case text', () => {
    const transactions = ABA_TRANSACTION_CODES.map((t) => tx({ transactionCode: t.code, accountTitle: 'Lower case name', amountCents: 100 }));
    transactions.push(...['N', 'T'].map((indicator) => tx({ indicator })));
    transactions.push(...['W', 'X', 'Y'].map((indicator) => tx({ indicator, transactionCode: '56', withholdingTaxCents: 1500 })));
    const result = abaCheck(abaLines(abaSpec({ transactions })));
    expect(abaCodes(result).filter((c) => c !== 'FILE_MIXED')).toEqual([]);
    expect(result.summary.transactionCodes).toEqual(ABA_TRANSACTION_CODES.map((t) => t.code));
  });

  it('never says a bank will accept the file', () => {
    for (const counts of [{ error: 0, warning: 0, info: 0 }, { error: 0, warning: 2, info: 1 }, { error: 1, warning: 0, info: 0 }, { error: 3, warning: 1, info: 0 }]) {
      const text = abaVerdictText(counts);
      expect(text).not.toMatch(/will accept|is valid|approved/i);
      if (counts.error === 0) expect(text).toMatch(/confirm with your bank/);
    }
    expect(abaVerdictText({ error: 1, warning: 0, info: 0 })).toMatch(/^1 format error found\./);
    expect(abaVerdictText({ error: 2, warning: 1, info: 0 })).toMatch(/^2 format errors found and 1 warning\./);
    expect(abaVerdictText({ error: 0, warning: 2, info: 0 })).toMatch(/with 2 warnings to review/);
  });
});

describe('validateAba: descriptive record rules', () => {
  const L = abaLines;

  it('data in the blank positions is a bank-practice warning in the header (bank variants exist)', () => {
    const funding = abaCheck(setCols(L(), 1, 2, '000-999 12345678'));
    expect(abaCodes(funding, 'error')).toEqual([]);
    expect(abaFind(funding, 'RESERVED_NOT_BLANK')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 1, start: 2, end: 18 });
    expect(abaFind(abaCheck(setCols(L(), 1, 81, '1530')), 'RESERVED_NOT_BLANK')).toMatchObject({ basis: 'bank-practice', start: 81, end: 120 });
    expect(abaFind(abaCheck(setCols(L(), 1, 24, 'X')), 'RESERVED_NOT_BLANK')).toMatchObject({ basis: 'aba-format', start: 24, end: 30 });
  });

  it('reel sequence number: not numeric is an error, not 01 is a bank-practice warning', () => {
    expectOnlyError(setCols(L(), 1, 19, ' 1'), 'FIELD_NOT_NUMERIC', 1, 19, 20);
    const r = abaCheck(setCols(L(), 1, 19, '02'));
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'REEL_SEQUENCE')).toMatchObject({ severity: 'warning', basis: 'bank-practice', value: '02' });
  });

  it('financial institution: blank is an error, an odd value a warning', () => {
    expectOnlyError(setCols(L(), 1, 21, '   '), 'FIELD_BLANK', 1, 21, 23);
    expect(abaFind(abaCheck(setCols(L(), 1, 21, 'cb ')), 'FINANCIAL_INSTITUTION_FORMAT').severity).toBe('warning');
  });

  it('user name: blank is an error, a leading space a warning', () => {
    expectOnlyError(setCols(L(), 1, 31, ' '.repeat(26)), 'FIELD_BLANK', 1, 31, 56);
    expect(abaFind(abaCheck(setCols(L(), 1, 31, ' EXAMPLE CO PTY LTD')), 'NOT_LEFT_JUSTIFIED')).toMatchObject({ severity: 'warning', start: 31 });
  });

  it('user ID: must be numeric; all zeros is a bank-practice warning', () => {
    expectOnlyError(setCols(L(), 1, 57, '12345 '), 'FIELD_NOT_NUMERIC', 1, 57, 62);
    expect(abaFind(abaCheck(setCols(L(), 1, 57, '000000')), 'USER_ID_ZEROS')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
  });

  it('a blank description is a bank-practice warning', () => {
    const r = abaCheck(setCols(L(), 1, 63, ' '.repeat(12)));
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'DESCRIPTION_BLANK')).toMatchObject({ severity: 'warning', basis: 'bank-practice', start: 63, end: 74 });
  });

  it('processing date: invalid is an error (with a hint when it looks like YYMMDD)', () => {
    expectOnlyError(setCols(L(), 1, 75, '310230'), 'INVALID_DATE', 1, 75, 80);
    expect(abaFind(abaCheck(setCols(L(), 1, 75, '311130')), 'INVALID_DATE').message).toMatch(/YYMMDD/);
    expectOnlyError(setCols(L(), 1, 75, '15JAN3'), 'FIELD_NOT_NUMERIC', 1, 75, 80);
  });

  it('processing date: weekend and past dates are warnings', () => {
    expect(abaFind(abaCheck(setCols(L(), 1, 75, '190130')), 'PROCESSING_DATE_WEEKEND').message).toMatch(/Saturday/);
    expect(abaFind(abaCheck(setCols(L(), 1, 75, '200130')), 'PROCESSING_DATE_WEEKEND').message).toMatch(/Sunday/);
    const past = abaCheck(setCols(L(), 1, 75, '110130'));
    expect(abaCodes(past, 'error')).toEqual([]);
    expect(abaFind(past, 'PROCESSING_DATE_PAST')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    expect(abaCodes(abaCheck(setCols(L(), 1, 75, '140130')))).not.toContain('PROCESSING_DATE_PAST'); // today
    // 300115 is a valid DDMMYY date in 2015; the message suggests the YYMMDD reading.
    const swapped = abaFind(abaCheck(setCols(L(), 1, 75, '300115')), 'PROCESSING_DATE_PAST');
    expect(swapped.message).toMatch(/2015-01-30/);
    expect(swapped.message).toMatch(/Read as YYMMDD it would be 2030-01-15/);
    expect(past.findings.find((f) => f.code === 'PROCESSING_DATE_PAST')!.message).not.toMatch(/YYMMDD/);
  });
});

describe('validateAba: detail record rules', () => {
  const L = abaLines;

  it('BSB and trace BSB must be NNN-NNN', () => {
    expectOnlyError(setCols(L(), 2, 2, '000001 '), 'BSB_FORMAT', 2, 2, 8);
    expect(abaFind(abaCheck(setCols(L(), 2, 2, '000001 ')), 'BSB_FORMAT').message).toMatch(/no hyphen/);
    expectOnlyError(setCols(L(), 2, 2, '00-0001'), 'BSB_FORMAT', 2, 2, 8);
    expectOnlyError(setCols(L(), 3, 81, '000 999'), 'BSB_FORMAT', 3, 81, 87);
  });

  it('account number: blank or all zeros is an error', () => {
    expectOnlyError(setCols(L(), 2, 9, ' '.repeat(9)), 'ACCOUNT_NUMBER_BLANK', 2, 9, 17);
    expectOnlyError(setCols(L(), 2, 9, '000000000'), 'ACCOUNT_NUMBER_BLANK', 2, 9, 17);
    expectOnlyError(setCols(L(), 2, 88, '        0'), 'ACCOUNT_NUMBER_BLANK', 2, 88, 96);
  });

  it('account number: punctuation is an error, letters a bank-practice warning, hyphens fine', () => {
    expectOnlyError(setCols(L(), 2, 9, ' 1111.222'), 'ACCOUNT_NUMBER_CHARACTERS', 2, 9, 17);
    const letters = abaCheck(setCols(L(), 2, 9, ' A1112222'));
    expect(abaCodes(letters, 'error')).toEqual([]);
    expect(abaFind(letters, 'ACCOUNT_NUMBER_LETTERS')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    expect(abaCodes(abaCheck(setCols(L(), 2, 9, '  00-1234')))).toEqual(['FILE_UNBALANCED']);
  });

  it('account number: not right-justified is a warning that shows the corrected field', () => {
    const r = abaCheck(setCols(L(), 2, 9, '11112222 '));
    expect(abaCodes(r, 'error')).toEqual([]);
    const f = abaFind(r, 'ACCOUNT_NOT_RIGHT_JUSTIFIED');
    expect(f).toMatchObject({ severity: 'warning', line: 2, start: 9, end: 17 });
    expect(f.fix).toContain('" 11112222"');
  });

  it('indicator must be a space, N, T, W, X or Y', () => {
    expectOnlyError(setCols(L(), 2, 18, 'Z'), 'INVALID_INDICATOR', 2, 18, 18);
    expectOnlyError(setCols(L(), 2, 18, 'n'), 'INVALID_INDICATOR', 2, 18, 18);
  });

  it('transaction code must be 13 or 50-57', () => {
    for (const bad of ['22', '14', '58', '49', '00']) expectOnlyError(setCols(L(), 2, 19, bad), 'INVALID_TRANSACTION_CODE', 2, 19, 20);
    // A non-numeric code is reported once, as a format error.
    expectOnlyError(setCols(L(), 2, 19, 'CR'), 'FIELD_NOT_NUMERIC', 2, 19, 20);
  });

  it('amount must be numeric and greater than zero', () => {
    expectOnlyError(setCols(L(), 2, 21, '    150000'), 'FIELD_NOT_NUMERIC', 2, 21, 30);
    expectOnlyError(setCols(L(), 2, 21, '0001500.00'), 'FIELD_NOT_NUMERIC', 2, 21, 30);
    const zero = abaCheck(setCols(L(), 2, 21, '0000000000'));
    expect(abaFind(zero, 'ZERO_AMOUNT')).toMatchObject({ severity: 'error', line: 2, start: 21, end: 30 });
  });

  it('title of account and name of remitter must not be blank', () => {
    expectOnlyError(setCols(L(), 2, 31, ' '.repeat(32)), 'FIELD_BLANK', 2, 31, 62);
    expectOnlyError(setCols(L(), 3, 97, ' '.repeat(16)), 'FIELD_BLANK', 3, 97, 112);
    expect(abaFind(abaCheck(setCols(L(), 2, 31, ' ALEX')), 'NOT_LEFT_JUSTIFIED').start).toBe(31);
  });

  it('a blank lodgement reference is a bank-practice warning', () => {
    const r = abaCheck(setCols(L(), 2, 63, ' '.repeat(18)));
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'LODGEMENT_REFERENCE_BLANK')).toMatchObject({ severity: 'warning', basis: 'bank-practice', start: 63, end: 80 });
  });

  it('characters outside the Direct Entry character set are errors, pointing at the character', () => {
    expectOnlyError(setCols(L(), 2, 33, '"'), 'CHARACTER_NOT_ALLOWED', 2, 33, 33);
    expectOnlyError(setCols(L(), 3, 65, '<'), 'CHARACTER_NOT_ALLOWED', 3, 65, 65);
    expect(abaFind(abaCheck(setCols(L(), 3, 65, '<')), 'CHARACTER_NOT_ALLOWED').value).toBe('<');
  });

  it('withholding tax: must be numeric; non-zero without W, X or Y is a warning', () => {
    expectOnlyError(setCols(L(), 2, 113, '        '), 'FIELD_NOT_NUMERIC', 2, 113, 120);
    const r = abaCheck(setCols(L(), 2, 113, '00001200'));
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'WITHHOLDING_TAX_WITHOUT_INDICATOR')).toMatchObject({ severity: 'warning', line: 2, start: 113, end: 120 });
    expect(abaCodes(abaCheck(setCols(setCols(L(), 2, 113, '00001200'), 2, 18, 'W')))).toEqual(['FILE_UNBALANCED']);
  });

  it('different trace accounts in one file are noted, not an error', () => {
    const r = abaCheck(setCols(L(), 3, 88, ' 87654321'));
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'TRACE_ACCOUNT_VARIES')).toMatchObject({ severity: 'info', basis: 'bank-practice', line: 3, start: 81, end: 96 });
  });

  it('a file with no detail records is flagged', () => {
    const lines = L();
    const empty = [lines[0]!, setCols(setCols(setCols([lines[4]!], 1, 21, '0000000000'), 1, 31, '0000000000'), 1, 75, '000000')[0]!];
    const r = abaCheck(empty);
    expect(abaCodes(r, 'error')).toEqual([]);
    expect(abaFind(r, 'NO_DETAIL_RECORDS').severity).toBe('warning');
  });
});

describe('validateAba: file total record rules', () => {
  const L = abaLines;

  it('BSB filler must be 999-999', () => {
    expectOnlyError(setCols(L(), 5, 2, '999999 '), 'FIXED_VALUE', 5, 2, 8);
    expectOnlyError(setCols(L(), 5, 2, '000-000'), 'FIXED_VALUE', 5, 2, 8);
  });

  it('credit, debit and net totals must equal the sums of the detail records', () => {
    expectOnlyError(setCols(L(), 5, 31, '0000384667'), 'CREDIT_TOTAL', 5, 31, 40);
    expect(abaFind(abaCheck(setCols(L(), 5, 31, '0000384667')), 'CREDIT_TOTAL').fix).toContain('0000384666');
    expectOnlyError(setCols(L(), 5, 41, '0000000001'), 'DEBIT_TOTAL', 5, 41, 50);
    expectOnlyError(setCols(L(), 5, 21, '0000000000'), 'NET_TOTAL', 5, 21, 30);
    expect(abaFind(abaCheck(setCols(L(), 5, 21, '0000000000')), 'NET_TOTAL').fix).toContain('0000384666');
  });

  it('an amount edited after the totals were written is caught by the totals', () => {
    const r = abaCheck(setCols(L(), 2, 21, '0000160000'));
    expect(r.findings.filter((f) => f.severity === 'error').map((f) => f.code)).toEqual(['NET_TOTAL', 'CREDIT_TOTAL']);
  });

  it('record count must equal the number of type 1 records', () => {
    expectOnlyError(setCols(L(), 5, 75, '000005'), 'RECORD_COUNT', 5, 75, 80);
    expect(abaFind(abaCheck(setCols(L(), 5, 75, '000005')), 'RECORD_COUNT').fix).toContain('000003');
  });

  it('numeric fields with spaces and non-blank fillers are reported', () => {
    expectOnlyError(setCols(L(), 5, 75, '     3'), 'FIELD_NOT_NUMERIC', 5, 75, 80);
    expect(abaFind(abaCheck(setCols(L(), 5, 51, 'X')), 'RESERVED_NOT_BLANK')).toMatchObject({ severity: 'warning', basis: 'aba-format', line: 5, start: 51, end: 74 });
  });

  it('totals are not second-guessed when a detail record cannot be read', () => {
    const r = abaCheck(setCols(L(), 2, 19, '99'));
    expect(r.findings.filter((f) => f.severity === 'error').map((f) => f.code)).toEqual(['INVALID_TRANSACTION_CODE']);
  });
});

describe('validateAba: balanced, unbalanced and mixed files', () => {
  it('recognises a self-balanced file: net zero, credit equals debit, count includes the balancing record', () => {
    const spec = abaSpec();
    spec.transactions.push(tx({ bsb: '000-999', accountNumber: '12345678', transactionCode: '13', amountCents: 384666, accountTitle: 'EXAMPLE CO PTY LTD' }));
    const lines = abaLines(spec);
    expect(lines[5]!.slice(20, 50)).toBe('0000000000' + '0000384666' + '0000384666');
    expect(lines[5]!.slice(74, 80)).toBe('000004');
    const r = abaCheck(lines);
    expect(abaCodes(r)).toEqual(['FILE_BALANCED']);
    expect(r.summary).toMatchObject({ balanced: true, netTotalCents: 0, creditCount: 3, debitCount: 1, transactionCount: 4 });
  });

  it('notes a mixed file that does not balance', () => {
    const spec = abaSpec();
    spec.transactions.push(tx({ transactionCode: '13', amountCents: 100 }));
    const r = abaCheck(abaLines(spec));
    expect(abaCodes(r)).toEqual(['FILE_MIXED']);
    expect(abaFind(r, 'FILE_MIXED')).toMatchObject({ severity: 'info', basis: 'bank-practice' });
    expect(r.summary.netTotalCents).toBe(384566);
  });

  it('writes the net total unsigned when debits exceed credits', () => {
    const lines = abaLines(abaSpec({ transactions: [tx({ transactionCode: '13', amountCents: 500 }), tx({ amountCents: 200 })] }));
    expect(lines[3]!.slice(20, 50)).toBe('0000000300' + '0000000200' + '0000000500');
    expect(abaCodes(abaCheck(lines), 'error')).toEqual([]);
  });
});

describe('generateAba', () => {
  it('writes 120-character records with CRLF and the documented field formats', () => {
    const text = abaGen();
    const lines = text.split('\r\n');
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe('');
    expect(lines.slice(0, 5).every((l) => l.length === 120)).toBe(true);
    expect(lines[0]).toBe('0' + ' '.repeat(17) + '01' + 'XXX' + ' '.repeat(7) + 'EXAMPLE CO PTY LTD'.padEnd(26) + '123456' + 'PAYROLL'.padEnd(12) + '150130' + ' '.repeat(40));
    expect(lines[2]).toBe('1' + '000-002' + '   222333' + ' ' + '53' + '0000234567' + 'BLAKE SAMPLE'.padEnd(32) + 'PAY 15JAN'.padEnd(18) + '000-999' + ' 12345678' + 'EXAMPLE CO'.padEnd(16) + '00000000');
    expect(lines[4]).toBe('7' + '999-999' + ' '.repeat(12) + '0000384666' + '0000384666' + '0000000000' + ' '.repeat(24) + '000003' + ' '.repeat(40));
  });

  it('honours line ending and final newline options', () => {
    expect(abaGen(abaSpec(), { lineEnding: 'LF' }).split('\n')).toHaveLength(6);
    expect(abaGen(abaSpec(), { lineEnding: 'LF' })).not.toContain('\r');
    expect(abaGen(abaSpec(), { finalNewline: false }).endsWith(' ')).toBe(true);
  });

  it('zero-fills a short user ID on the left and writes indicator and withholding tax', () => {
    const lines = abaLines(abaSpec({ userId: '42', transactions: [tx({ indicator: 'W', transactionCode: '56', withholdingTaxCents: 1234 })] }));
    expect(lines[0]!.slice(56, 62)).toBe('000042');
    expect(lines[1]!.charAt(17)).toBe('W');
    expect(lines[1]!.slice(112)).toBe('00001234');
  });

  it('output always validates clean, for a range of shapes', () => {
    const shapes = [
      abaSpec(),
      abaSpec({ transactions: [tx({ amountCents: 1 })] }),
      abaSpec({ transactions: [tx({ amountCents: 9_999_999_999 })] }),
      abaSpec({ transactions: Array.from({ length: 500 }, (_, i) => tx({ accountNumber: String(100000 + i), amountCents: 1000 + i })) }),
      abaSpec({ transactions: [tx({ transactionCode: '13' }), tx({ transactionCode: '13', accountNumber: '00-1234' })] }),
      abaSpec({ userName: 'A'.repeat(26), description: 'B'.repeat(12), transactions: [tx({ accountTitle: 'C'.repeat(32), lodgementReference: 'D'.repeat(18), remitterName: 'E'.repeat(16), accountNumber: '123456789' })] }),
    ];
    for (const spec of shapes) {
      const result = abaCheck(abaGen(spec));
      expect(result.findings.filter((f) => f.severity !== 'info')).toEqual([]);
      expect(result.summary.transactionCount).toBe(spec.transactions.length);
    }
  });

  it('round-trips: parse -> toAbaFileSpec -> generate reproduces the file', () => {
    const spec = abaSpec();
    spec.transactions.push(tx({ indicator: 'X', transactionCode: '57', withholdingTaxCents: 99, accountNumber: '00-12', lodgementReference: 'ref with lower' }));
    const text = abaGen(spec);
    const back = toAbaFileSpec(parseAba(text));
    expect(back).not.toBeNull();
    expect(abaGen(back!)).toBe(text);
    expect(toAbaFileSpec(parseAba(text.split('\r\n').slice(0, 3).join('\r\n')))).toBeNull();
    expect(toAbaFileSpec(parseAba(text + text))).toBeNull();
  });

  it('rejects bad specifications with a path and never truncates', () => {
    const bad = (spec: ReturnType<typeof abaSpec>, path: string): void => {
      const result = generateAba(spec);
      expect(result.ok, path).toBe(false);
      if (!result.ok) expect(result.errors.map((e) => e.path), path).toContain(path);
    };
    bad(abaSpec({ financialInstitution: 'cba' }), 'financialInstitution');
    bad(abaSpec({ financialInstitution: 'ABCD' }), 'financialInstitution');
    bad(abaSpec({ userName: '' }), 'userName');
    bad(abaSpec({ userName: 'X'.repeat(27) }), 'userName');
    bad(abaSpec({ userName: ' LEADING' }), 'userName');
    bad(abaSpec({ userId: '1234567' }), 'userId');
    bad(abaSpec({ userId: '12A' }), 'userId');
    bad(abaSpec({ description: 'THIRTEEN CHAR' }), 'description');
    bad(abaSpec({ description: 'BAD "Q"' }), 'description');
    bad(abaSpec({ processingDate: '310230' }), 'processingDate');
    bad(abaSpec({ reelSequenceNumber: '1' }), 'reelSequenceNumber');
    bad(abaSpec({ transactions: [] }), 'transactions');
    bad(abaSpec({ transactions: [tx({ bsb: '000001' })] }), 'transactions[0].bsb');
    bad(abaSpec({ transactions: [tx({ accountNumber: '1234567890' })] }), 'transactions[0].accountNumber');
    bad(abaSpec({ transactions: [tx({ accountNumber: '000' })] }), 'transactions[0].accountNumber');
    bad(abaSpec({ transactions: [tx({ accountNumber: '12 34' })] }), 'transactions[0].accountNumber');
    bad(abaSpec({ transactions: [tx({ indicator: 'Q' })] }), 'transactions[0].indicator');
    bad(abaSpec({ transactions: [tx({ transactionCode: '22' })] }), 'transactions[0].transactionCode');
    bad(abaSpec({ transactions: [tx({ amountCents: 0 })] }), 'transactions[0].amountCents');
    bad(abaSpec({ transactions: [tx({ amountCents: 1.5 })] }), 'transactions[0].amountCents');
    bad(abaSpec({ transactions: [tx({ amountCents: 10_000_000_000 })] }), 'transactions[0].amountCents');
    bad(abaSpec({ transactions: [tx({ accountTitle: 'X'.repeat(33) })] }), 'transactions[0].accountTitle');
    bad(abaSpec({ transactions: [tx({ lodgementReference: 'X'.repeat(19) })] }), 'transactions[0].lodgementReference');
    bad(abaSpec({ transactions: [tx({ lodgementReference: '' })] }), 'transactions[0].lodgementReference');
    bad(abaSpec({ transactions: [tx({ traceBsb: '' })] }), 'transactions[0].traceBsb');
    bad(abaSpec({ transactions: [tx({ traceAccountNumber: '' })] }), 'transactions[0].traceAccountNumber');
    bad(abaSpec({ transactions: [tx({ remitterName: 'SEVENTEEN CHARS!!' })] }), 'transactions[0].remitterName');
    bad(abaSpec({ transactions: [tx({ withholdingTaxCents: 100_000_000 })] }), 'transactions[0].withholdingTaxCents');
    bad(abaSpec({ transactions: [tx({ amountCents: 9_999_999_999 }), tx({ amountCents: 1 })] }), 'transactions');
    expect(validateAbaSpec(abaSpec())).toEqual([]);
  });
});

describe('ABA table export', () => {
  it('produces one row per detail record with header details', () => {
    const spec = abaSpec();
    spec.transactions.push(tx({ transactionCode: '13', amountCents: 500, indicator: 'N' }));
    const rows = abaToRows(parseAba(abaGen(spec)));
    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatchObject({
      line: 3,
      processingDate: '2030-01-15',
      description: 'PAYROLL',
      bsb: '000-002',
      accountNumber: '222333',
      accountTitle: 'BLAKE SAMPLE',
      amountCents: 234567,
      direction: 'credit',
      transactionCode: '53',
      transactionMeaning: 'Pay',
      lodgementReference: 'PAY 15JAN',
      indicator: '',
      traceBsb: '000-999',
      traceAccountNumber: '12345678',
      remitterName: 'EXAMPLE CO',
      withholdingTaxCents: 0,
    });
    expect(rows[3]).toMatchObject({ direction: 'debit', indicator: 'N', transactionMeaning: 'Externally initiated debit' });
  });

  it('masks the payee account and the trace account by default, and writes exact decimals', () => {
    const rows = abaToRows(parseAba(abaGen()));
    const masked = abaRowToCsvCells(rows[0]!, true);
    expect(masked).toHaveLength(ABA_CSV_COLUMNS.length);
    expect(masked[ABA_CSV_COLUMNS.indexOf('Account Number')]).toBe('****2222');
    expect(masked[ABA_CSV_COLUMNS.indexOf('Trace Account Number')]).toBe('****5678');
    expect(masked[ABA_CSV_COLUMNS.indexOf('Amount')]).toBe('1500.00');
    expect(masked.join('|')).not.toContain('11112222');
    const full = abaRowToCsvCells(rows[0]!, false);
    expect(full[ABA_CSV_COLUMNS.indexOf('Account Number')]).toBe('11112222');
    expect(full[ABA_CSV_COLUMNS.indexOf('BSB')]).toBe('000-001');
  });

  it('neutralises formula-like values when written to CSV', () => {
    const lines = setCols(setCols(abaLines(), 2, 31, '=HYPERLINK(1)'), 2, 63, '-REF');
    const rows = abaToRows(parseAba(lines.join('\r\n')));
    const csv = toCsv([abaRowToCsvCells(rows[0]!, true)]);
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain("'-REF");
  });

  it('still reads a damaged file', () => {
    const lines = setCols(setCols(abaLines(), 2, 21, 'ABCDEFGHIJ'), 3, 19, '99');
    const rows = abaToRows(parseAba(lines.join('\r\n')));
    expect(rows[0]!.amountCents).toBeNull();
    expect(rows[1]).toMatchObject({ direction: '', transactionMeaning: 'Unknown transaction code' });
  });
});
