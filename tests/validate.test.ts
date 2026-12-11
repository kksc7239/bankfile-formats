import { describe, expect, it } from 'vitest';
import { validateNacha, verdictText, type NachaEntrySpec } from '../src/nacha/index.js';
import { baseBatch, baseLines, baseSpec, check, codes, errors, find, gen, RTN, setColumns, TODAY } from './helpers.js';

const NINES = '9'.repeat(94);

/** Assert a single error with the given code, at the given place. */
function expectOnlyError(lines: string[], code: string, line: number, start?: number, end?: number): void {
  const result = check(lines);
  const errs = errors(result);
  expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual([`${code}@${line}`]);
  if (start !== undefined) expect(errs[0]).toMatchObject({ start, end });
  expect(result.noErrors).toBe(false);
  expect(errs[0]!.message.length).toBeGreaterThan(20);
  expect(errs[0]!.fix.length).toBeGreaterThan(10);
}

describe('a clean file', () => {
  it('has no errors or warnings, and reports the summary', () => {
    const result = check(baseLines());
    expect(codes(result)).toEqual(['FILE_UNBALANCED']);
    expect(result.noErrors).toBe(true);
    expect(result.summary).toMatchObject({
      batchCount: 1,
      entryCount: 3,
      addendaCount: 1,
      totalDebitCents: 0,
      totalCreditCents: 384666,
      balanced: false,
      effectiveEntryDates: ['2027-01-15'],
      secCodes: ['PPD'],
      fileCreationDate: '2027-01-13',
      immediateDestination: '110000000',
      recordCount: 10,
      paddingCount: 2,
      lineEnding: 'LF',
    });
    expect(result.summary.batches[0]).toMatchObject({ companyName: 'EXAMPLE CO', entryCount: 3, totalCreditCents: 384666, serviceClassCode: '220' });
  });

  it('never claims that a bank will accept the file', () => {
    for (const counts of [
      { error: 0, warning: 0, info: 0 },
      { error: 0, warning: 2, info: 1 },
      { error: 3, warning: 1, info: 0 },
    ]) {
      const v = verdictText(counts);
      expect(v).not.toMatch(/will accept|will be accepted|is valid|ready to send|guarantee/i);
    }
    expect(verdictText({ error: 0, warning: 0, info: 0 })).toMatch(/^No format errors found\./);
    expect(verdictText({ error: 0, warning: 0, info: 0 })).toMatch(/your bank/i);
    expect(verdictText({ error: 1, warning: 0, info: 0 })).toMatch(/^1 format error found\./);
  });

  it('accepts CRLF, LF and unbroken input identically', () => {
    const lines = baseLines();
    for (const text of [lines.join('\n'), lines.join('\n') + '\n', lines.join('\r\n') + '\r\n', lines.join(''), lines.join('') + '\n']) {
      const result = validateNacha(text, { today: TODAY });
      expect(errors(result)).toEqual([]);
      expect(result.summary.entryCount).toBe(3);
    }
    expect(codes(validateNacha(lines.join(''), { today: TODAY }))).toContain('NO_LINE_BREAKS');
  });

  it('gives every finding the full set of fields', () => {
    const lines = setColumns(baseLines(), 7, 11, '0000000001');
    const f = find(check(lines), 'ENTRY_HASH');
    expect(f).toEqual({
      code: 'ENTRY_HASH',
      severity: 'error',
      basis: 'nacha-format',
      line: 7,
      recordType: 'Batch Control (8)',
      field: 'Entry Hash',
      start: 11,
      end: 20,
      value: '0000000001',
      message: expect.stringContaining('0045679011'),
      fix: 'Set positions 11-20 to 0045679011.',
    });
  });
});

describe('file-level and structural rules', () => {
  it('EMPTY_FILE', () => {
    expect(codes(check(''), 'error')).toEqual(['EMPTY_FILE']);
    expect(codes(check('\n\n  \n'), 'error')).toEqual(['EMPTY_FILE']);
  });

  it('RECORD_LENGTH: short line', () => {
    const lines = baseLines();
    lines[2] = lines[2]!.slice(0, 90);
    const result = check(lines);
    const f = find(result, 'RECORD_LENGTH');
    expect(f).toMatchObject({ severity: 'error', line: 3, start: 91, end: 94, value: '90 characters', recordType: 'Entry Detail (6)' });
  });

  it('RECORD_LENGTH: a line cut through a numeric field is reported once, not again as a bad field', () => {
    const lines = baseLines();
    lines[5] = lines[5]!.slice(0, 80);
    expectOnlyError(lines, 'RECORD_LENGTH', 6, 81, 94);
  });

  it('RECORD_LENGTH: long line', () => {
    const lines = baseLines();
    lines[1] = lines[1]! + 'X';
    expect(find(check(lines), 'RECORD_LENGTH')).toMatchObject({ line: 2, start: 95, end: 95, value: '95 characters' });
  });

  it('RECORD_LENGTH: stripped trailing spaces on the file control are the only finding for that line', () => {
    const lines = baseLines();
    lines[7] = lines[7]!.trimEnd();
    expectOnlyError(lines, 'RECORD_LENGTH', 8, 56, 94);
  });

  it('TRAILING_WHITESPACE is a warning, not an error', () => {
    const lines = baseLines().map((l, i) => (i < 3 ? l + '   ' : l));
    const result = check(lines);
    expect(errors(result)).toEqual([]);
    expect(find(result, 'TRAILING_WHITESPACE')).toMatchObject({ severity: 'warning', line: 1, start: 95, value: '3 record(s)' });
  });

  it('TRAILING_BLANK_LINES is a warning; BLANK_LINE inside the file is an error', () => {
    const trailing = check(baseLines().join('\n') + '\n\n\n');
    expect(errors(trailing)).toEqual([]);
    expect(find(trailing, 'TRAILING_BLANK_LINES')).toMatchObject({ severity: 'warning', line: 11 });

    const lines = baseLines();
    lines.splice(3, 0, '');
    const inner = check(lines);
    expect(find(inner, 'BLANK_LINE')).toMatchObject({ severity: 'error', line: 4 });
    expect(codes(inner, 'error')).toEqual(['BLANK_LINE']);
  });

  it('INVALID_CHARACTER reports the exact column', () => {
    const lines = setColumns(baseLines(), 3, 55, 'JOSÉ');
    expect(find(check(lines), 'INVALID_CHARACTER')).toMatchObject({ severity: 'error', line: 3, start: 58, end: 58, value: 'U+00C9' });
    const tab = setColumns(baseLines(), 3, 60, '\t');
    expect(find(check(tab), 'INVALID_CHARACTER').message).toMatch(/tab/);
  });

  it('UNKNOWN_RECORD_TYPE', () => {
    const lines = setColumns(baseLines(), 3, 1, '4');
    expect(find(check(lines), 'UNKNOWN_RECORD_TYPE')).toMatchObject({ line: 3, start: 1, end: 1, value: '4' });
  });

  it('BYTE_ORDER_MARK', () => {
    const result = check('﻿' + baseLines().join('\n'));
    expect(find(result, 'BYTE_ORDER_MARK').severity).toBe('warning');
    expect(errors(result)).toEqual([]);
  });

  it('MIXED_LINE_ENDINGS and CR_LINE_ENDINGS', () => {
    const lines = baseLines();
    const mixed = lines.slice(0, 5).join('\r\n') + '\n' + lines.slice(5).join('\n');
    expect(find(check(mixed), 'MIXED_LINE_ENDINGS')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    expect(find(check(lines.join('\r')), 'CR_LINE_ENDINGS').severity).toBe('warning');
    expect(errors(check(lines.join('\r')))).toEqual([]);
  });

  describe('RECORD_ORDER', () => {
    it('missing file header', () => {
      const result = check(baseLines().slice(1));
      expect(find(result, 'RECORD_ORDER')).toMatchObject({ line: 1 });
      expect(find(result, 'RECORD_ORDER').message).toMatch(/does not start with a File Header/);
    });
    it('second file header', () => {
      const lines = baseLines();
      lines.splice(1, 0, lines[0]!);
      expect(find(check(lines), 'RECORD_ORDER').message).toMatch(/second File Header/);
    });
    it('entry outside a batch', () => {
      const lines = baseLines();
      const entry = lines[2]!;
      lines.splice(7, 0, entry);
      const f = find(check(lines), 'RECORD_ORDER');
      expect(f).toMatchObject({ line: 8 });
      expect(f.message).toMatch(/not inside a batch/);
    });
    it('addenda without an entry', () => {
      const lines = baseLines();
      const addenda = lines[4]!;
      lines.splice(2, 0, addenda);
      const f = find(check(lines), 'RECORD_ORDER');
      expect(f).toMatchObject({ line: 3, recordType: 'Addenda (7)' });
    });
    it('missing batch control', () => {
      const lines = baseLines();
      lines.splice(6, 1);
      const f = find(check(lines), 'RECORD_ORDER');
      expect(f.line).toBe(7);
      expect(f.message).toMatch(/has no Batch Control/);
    });
    it('batch control without a batch', () => {
      const lines = baseLines();
      lines.splice(7, 0, lines[6]!);
      expect(find(check(lines), 'RECORD_ORDER')).toMatchObject({ line: 8, recordType: 'Batch Control (8)' });
    });
    it('record after the file control', () => {
      const lines = baseLines();
      lines.splice(8, 0, lines[2]!);
      const f = find(check(lines), 'RECORD_ORDER');
      expect(f.line).toBe(9);
      expect(f.message).toMatch(/after the File Control/);
    });
    it('padding before the file control', () => {
      const lines = baseLines();
      lines.splice(7, 0, NINES);
      lines.pop();
      const f = find(check(lines), 'RECORD_ORDER');
      expect(f).toMatchObject({ line: 8, recordType: 'Padding (all 9s)' });
    });
    it('file cut off inside a batch', () => {
      const result = check(baseLines().slice(0, 4));
      expect(codes(result, 'error')).toEqual(expect.arrayContaining(['RECORD_ORDER', 'MISSING_FILE_CONTROL']));
    });
  });

  it('MISSING_FILE_CONTROL', () => {
    const lines = baseLines().slice(0, 7);
    expect(codes(check(lines), 'error')).toEqual(['MISSING_FILE_CONTROL']);
  });

  it('NO_BATCHES', () => {
    const lines = baseLines();
    const fc = '9' + '000000' + '000001' + '00000000' + '0000000000' + '000000000000' + '000000000000' + ' '.repeat(39);
    const result = check([lines[0]!, fc, ...new Array<string>(8).fill(NINES)]);
    expect(find(result, 'NO_BATCHES').severity).toBe('warning');
  });

  it('EMPTY_BATCH', () => {
    const lines = baseLines();
    const empty = [lines[0]!, lines[1]!, setColumns(lines, 7, 5, '000000' + '0000000000' + '000000000000' + '000000000000')[6]!];
    const fc = '9' + '000001' + '000001' + '00000000' + '0000000000' + '000000000000' + '000000000000' + ' '.repeat(39);
    const result = check([...empty, fc, ...new Array<string>(6).fill(NINES)]);
    expect(codes(result, 'error')).toEqual(['EMPTY_BATCH']);
    expect(find(result, 'EMPTY_BATCH').line).toBe(2);
  });
});

describe('blocking and padding', () => {
  it('NOT_BLOCKED is a bank-practice warning when padding is missing', () => {
    const result = check(baseLines().slice(0, 8));
    expect(errors(result)).toEqual([]);
    const f = find(result, 'NOT_BLOCKED');
    expect(f).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 8 });
    expect(f.fix).toMatch(/Add 2 line\(s\) of 94 nines/);
  });

  it('BLOCK_COUNT', () => {
    expectOnlyError(setColumns(baseLines(), 8, 8, '000002'), 'BLOCK_COUNT', 8, 8, 13);
  });

  it('BLOCK_COUNT counts padding: one padding line too many changes nothing until a block is crossed', () => {
    const lines = [...baseLines(), NINES];
    const result = check(lines);
    expect(codes(result, 'error')).toEqual(['BLOCK_COUNT']);
    expect(codes(result)).toContain('NOT_BLOCKED');
  });

  it('a padding line that is not 94 nines is an error', () => {
    const lines = baseLines();
    lines[9] = '9'.repeat(93);
    expect(find(check(lines), 'RECORD_LENGTH')).toMatchObject({ line: 10, recordType: 'Padding (all 9s)' });
  });

  it('EXCESS_PADDING', () => {
    const lines = [...baseLines(), ...new Array<string>(10).fill(NINES)];
    const fixed = setColumns(lines, 8, 8, '000002');
    const result = check(fixed);
    expect(errors(result)).toEqual([]);
    expect(find(result, 'EXCESS_PADDING')).toMatchObject({ severity: 'warning', line: 9 });
  });
});

describe('file header rules', () => {
  it('FIXED_VALUE: priority code, record size, blocking factor, format code', () => {
    expectOnlyError(setColumns(baseLines(), 1, 2, '02'), 'FIXED_VALUE', 1, 2, 3);
    expectOnlyError(setColumns(baseLines(), 1, 35, '080'), 'FIXED_VALUE', 1, 35, 37);
    expectOnlyError(setColumns(baseLines(), 1, 38, '01'), 'FIXED_VALUE', 1, 38, 39);
    expectOnlyError(setColumns(baseLines(), 1, 40, '2'), 'FIXED_VALUE', 1, 40, 40);
  });

  it('IMMEDIATE_DESTINATION_FORMAT', () => {
    expectOnlyError(setColumns(baseLines(), 1, 4, '110000000 '), 'IMMEDIATE_DESTINATION_FORMAT', 1, 4, 13);
    expectOnlyError(setColumns(baseLines(), 1, 4, '          '), 'IMMEDIATE_DESTINATION_FORMAT', 1, 4, 13);
  });

  it('IMMEDIATE_DESTINATION_CHECK_DIGIT is a warning', () => {
    const result = check(setColumns(baseLines(), 1, 4, ' 110000001'));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'IMMEDIATE_DESTINATION_CHECK_DIGIT').severity).toBe('warning');
  });

  it('IMMEDIATE_DESTINATION_LEADING_DIGIT is a bank-practice warning', () => {
    const result = check(setColumns(baseLines(), 1, 4, '0110000000'));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'IMMEDIATE_DESTINATION_LEADING_DIGIT')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
  });

  it('IMMEDIATE_ORIGIN_MISSING, _ZEROS and _FORMAT', () => {
    expectOnlyError(setColumns(baseLines(), 1, 14, '          '), 'IMMEDIATE_ORIGIN_MISSING', 1, 14, 23);
    const zeros = check(setColumns(baseLines(), 1, 14, '0000000000'));
    expect(find(zeros, 'IMMEDIATE_ORIGIN_ZEROS')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    const shifted = check(setColumns(baseLines(), 1, 14, '123456789 '));
    expect(find(shifted, 'IMMEDIATE_ORIGIN_FORMAT').severity).toBe('warning');
    for (const ok of [' 123456780', '1234567890', 'A123456789']) {
      const r = check(setColumns(baseLines(), 1, 14, ok));
      expect(codes(r).filter((c) => c.startsWith('IMMEDIATE_ORIGIN'))).toEqual([]);
    }
  });

  it('INVALID_DATE and FIELD_NOT_NUMERIC on File Creation Date', () => {
    expectOnlyError(setColumns(baseLines(), 1, 24, '271301'), 'INVALID_DATE', 1, 24, 29);
    expectOnlyError(setColumns(baseLines(), 1, 24, '27JAN1'), 'FIELD_NOT_NUMERIC', 1, 24, 29);
  });

  it('INVALID_TIME, but a blank time is allowed', () => {
    expectOnlyError(setColumns(baseLines(), 1, 30, '2460'), 'INVALID_TIME', 1, 30, 33);
    expect(errors(check(setColumns(baseLines(), 1, 30, '    ')))).toEqual([]);
  });

  it('FILE_ID_MODIFIER', () => {
    expectOnlyError(setColumns(baseLines(), 1, 34, 'a'), 'FILE_ID_MODIFIER', 1, 34, 34);
    expectOnlyError(setColumns(baseLines(), 1, 34, ' '), 'FILE_ID_MODIFIER', 1, 34, 34);
    expect(errors(check(setColumns(baseLines(), 1, 34, '0')))).toEqual([]);
  });

  it('DESTINATION_NAME_BLANK and ORIGIN_NAME_BLANK are bank-practice warnings', () => {
    const result = check(setColumns(baseLines(), 1, 41, ' '.repeat(46)));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'DESTINATION_NAME_BLANK')).toMatchObject({ severity: 'warning', basis: 'bank-practice', start: 41, end: 63 });
    expect(find(result, 'ORIGIN_NAME_BLANK')).toMatchObject({ severity: 'warning', basis: 'bank-practice', start: 64, end: 86 });
  });
});

describe('batch header rules', () => {
  it('INVALID_SERVICE_CLASS_CODE', () => {
    const lines = setColumns(setColumns(baseLines(), 2, 2, '210'), 7, 2, '210');
    expectOnlyError(lines, 'INVALID_SERVICE_CLASS_CODE', 2, 2, 4);
  });

  it('COMPANY_NAME_BLANK', () => {
    expectOnlyError(setColumns(baseLines(), 2, 5, ' '.repeat(16)), 'COMPANY_NAME_BLANK', 2, 5, 20);
  });

  it('COMPANY_ID_BLANK, COMPANY_ID_ZEROS and COMPANY_ID_LENGTH', () => {
    const blank = setColumns(setColumns(baseLines(), 2, 41, ' '.repeat(10)), 7, 45, ' '.repeat(10));
    expectOnlyError(blank, 'COMPANY_ID_BLANK', 2, 41, 50);
    const zeros = check(setColumns(setColumns(baseLines(), 2, 41, '0000000000'), 7, 45, '0000000000'));
    expect(errors(zeros)).toEqual([]);
    expect(find(zeros, 'COMPANY_ID_ZEROS')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
    const short = check(setColumns(setColumns(baseLines(), 2, 41, '123456789 '), 7, 45, '123456789 '));
    expect(errors(short)).toEqual([]);
    expect(find(short, 'COMPANY_ID_LENGTH')).toMatchObject({ severity: 'warning', basis: 'bank-practice' });
  });

  it('UNKNOWN_SEC_CODE', () => {
    expectOnlyError(setColumns(baseLines(), 2, 51, 'XYZ'), 'UNKNOWN_SEC_CODE', 2, 51, 53);
    const lower = find(check(setColumns(baseLines(), 2, 51, 'ppd')), 'UNKNOWN_SEC_CODE');
    expect(lower.message).toMatch(/upper case/);
  });

  it('ENTRY_DESCRIPTION_BLANK', () => {
    expectOnlyError(setColumns(baseLines(), 2, 54, ' '.repeat(10)), 'ENTRY_DESCRIPTION_BLANK', 2, 54, 63);
  });

  it('INVALID_DATE on Effective Entry Date', () => {
    expectOnlyError(setColumns(baseLines(), 2, 70, '270231'), 'INVALID_DATE', 2, 70, 75);
    expectOnlyError(setColumns(baseLines(), 2, 70, '      '), 'FIELD_NOT_NUMERIC', 2, 70, 75);
  });

  it('EFFECTIVE_DATE_WEEKEND is a warning', () => {
    const result = check(setColumns(baseLines(), 2, 70, '270116'));
    expect(errors(result)).toEqual([]);
    const f = find(result, 'EFFECTIVE_DATE_WEEKEND');
    expect(f).toMatchObject({ severity: 'warning', line: 2, start: 70, end: 75 });
    expect(f.message).toMatch(/Saturday/);
    expect(find(check(setColumns(baseLines(), 2, 70, '270117')), 'EFFECTIVE_DATE_WEEKEND').message).toMatch(/Sunday/);
  });

  it('EFFECTIVE_DATE_PAST is a warning relative to today', () => {
    const result = check(baseLines(), { year: 2027, month: 1, day: 18 });
    expect(errors(result)).toEqual([]);
    expect(find(result, 'EFFECTIVE_DATE_PAST').severity).toBe('warning');
    expect(codes(check(baseLines(), { year: 2027, month: 1, day: 15 }))).not.toContain('EFFECTIVE_DATE_PAST');
  });

  it('EFFECTIVE_DATE_BEFORE_CREATION is a warning', () => {
    const result = check(setColumns(baseLines(), 2, 70, '270112'));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'EFFECTIVE_DATE_BEFORE_CREATION').severity).toBe('warning');
    expect(codes(result)).not.toContain('EFFECTIVE_DATE_PAST');
  });

  it('SETTLEMENT_DATE_PRESENT is informational', () => {
    const result = check(setColumns(baseLines(), 2, 76, '015'));
    expect(find(result, 'SETTLEMENT_DATE_PRESENT').severity).toBe('info');
    expect(errors(result)).toEqual([]);
  });

  it('ORIGINATOR_STATUS_CODE', () => {
    expectOnlyError(setColumns(baseLines(), 2, 79, '3'), 'ORIGINATOR_STATUS_CODE', 2, 79, 79);
    expectOnlyError(setColumns(baseLines(), 2, 79, ' '), 'ORIGINATOR_STATUS_CODE', 2, 79, 79);
  });

  it('BATCH_NUMBER_NOT_ASCENDING and BATCH_NUMBER_NOT_SEQUENTIAL', () => {
    const two = gen(baseSpec({ batches: [baseBatch(), baseBatch()] })).trimEnd().split('\n');
    expect(errors(check(two))).toEqual([]);
    // Second batch header is line 8, its control line 13.
    const same = setColumns(setColumns(two, 8, 88, '0000001'), 13, 88, '0000001');
    expectOnlyError(same, 'BATCH_NUMBER_NOT_ASCENDING', 8, 88, 94);
    const gap = check(setColumns(setColumns(two, 8, 88, '0000005'), 13, 88, '0000005'));
    expect(errors(gap)).toEqual([]);
    expect(find(gap, 'BATCH_NUMBER_NOT_SEQUENTIAL')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 8 });
  });

  it('SERVICE_CLASS_BROADER_THAN_NEEDED is informational', () => {
    const result = check(gen(baseSpec({ batches: [baseBatch({ serviceClassCode: '200' })] })));
    expect(find(result, 'SERVICE_CLASS_BROADER_THAN_NEEDED').severity).toBe('info');
    expect(errors(result)).toEqual([]);
  });
});

describe('entry detail rules', () => {
  it('INVALID_TRANSACTION_CODE', () => {
    const result = check(setColumns(baseLines(), 3, 2, '25'));
    expect(find(result, 'INVALID_TRANSACTION_CODE')).toMatchObject({ severity: 'error', line: 3, start: 2, end: 3, value: '25' });
  });

  it('SERVICE_CLASS_MISMATCH: a debit in a credits-only batch', () => {
    const result = check(setColumns(baseLines(), 3, 2, '27'));
    expect(find(result, 'SERVICE_CLASS_MISMATCH')).toMatchObject({ severity: 'error', line: 3, start: 2, end: 3 });
    // The totals in the control records are now wrong as well, and are reported separately.
    expect(codes(result, 'error')).toEqual(expect.arrayContaining(['SERVICE_CLASS_MISMATCH', 'BATCH_DEBIT_TOTAL', 'BATCH_CREDIT_TOTAL']));
  });

  it('SERVICE_CLASS_MISMATCH: a credit in a debits-only batch', () => {
    const debit: NachaEntrySpec = { transactionCode: '27', routingNumber: RTN.b, accountNumber: '1', amountCents: 100, name: 'D' };
    const lines = gen(baseSpec({ batches: [baseBatch({ entries: [debit, { ...debit, accountNumber: '2' }] })] })).trimEnd().split('\n');
    expect(find(check(setColumns(lines, 4, 2, '32')), 'SERVICE_CLASS_MISMATCH').line).toBe(4);
  });

  it('ROUTING_CHECK_DIGIT', () => {
    // Change the check digit only: hash is unaffected, so this is the only error.
    const lines = setColumns(baseLines(), 3, 12, '7');
    expectOnlyError(lines, 'ROUTING_CHECK_DIGIT', 3, 4, 12);
    const f = find(check(lines), 'ROUTING_CHECK_DIGIT');
    expect(f.value).toBe('222222227');
    expect(f.message).toMatch(/should be 6, not 7/);
  });

  it('FIELD_NOT_NUMERIC: space-filled amount', () => {
    const result = check(setColumns(baseLines(), 3, 30, '    150000'));
    const f = find(result, 'FIELD_NOT_NUMERIC');
    expect(f).toMatchObject({ line: 3, field: 'Amount', start: 30, end: 39 });
    expect(f.message).toMatch(/zeros, not spaces/);
  });

  it('ZERO_AMOUNT and PRENOTE_AMOUNT', () => {
    const zero = check(setColumns(baseLines(), 3, 30, '0000000000'));
    expect(find(zero, 'ZERO_AMOUNT')).toMatchObject({ severity: 'error', line: 3, start: 30, end: 39 });
    const prenote = check(setColumns(baseLines(), 3, 2, '23'));
    expect(find(prenote, 'PRENOTE_AMOUNT')).toMatchObject({ severity: 'error', line: 3, start: 30, end: 39 });
  });

  it('ACCOUNT_NUMBER_BLANK and NAME_BLANK', () => {
    expectOnlyError(setColumns(baseLines(), 3, 13, ' '.repeat(17)), 'ACCOUNT_NUMBER_BLANK', 3, 13, 29);
    expectOnlyError(setColumns(baseLines(), 3, 55, ' '.repeat(22)), 'NAME_BLANK', 3, 55, 76);
  });

  it('NOT_LEFT_JUSTIFIED is a warning', () => {
    const result = check(setColumns(baseLines(), 3, 13, '          1001001'));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'NOT_LEFT_JUSTIFIED')).toMatchObject({ severity: 'warning', line: 3, start: 13, end: 29 });
  });

  it('SEC_DIRECTION: credits are not allowed in TEL, except in a reversal batch', () => {
    const debit: NachaEntrySpec = { transactionCode: '27', routingNumber: RTN.b, accountNumber: '1', amountCents: 100, name: 'D' };
    const lines = gen(baseSpec({ batches: [baseBatch({ secCode: 'TEL', serviceClassCode: '200', entries: [debit, { ...debit, accountNumber: '2' }] })] })).trimEnd().split('\n');
    const withCredit = setColumns(lines, 4, 2, '22');
    expect(find(check(withCredit), 'SEC_DIRECTION')).toMatchObject({ severity: 'error', line: 4 });
    const reversal = setColumns(withCredit, 2, 54, 'REVERSAL  ');
    expect(codes(check(reversal))).not.toContain('SEC_DIRECTION');
  });

  it('TRACE_ODFI_MISMATCH', () => {
    expectOnlyError(setColumns(baseLines(), 3, 80, '22222222'), 'TRACE_ODFI_MISMATCH', 3, 80, 87);
  });

  it('TRACE_NOT_ASCENDING', () => {
    const lines = setColumns(baseLines(), 6, 88, '0000001');
    expectOnlyError(lines, 'TRACE_NOT_ASCENDING', 6, 80, 94);
  });

  it('DUPLICATE_TRACE_NUMBER across batches is one aggregated warning', () => {
    const batch = baseBatch();
    const withTraces = (b: typeof batch) => ({ ...b, entries: b.entries.map((e, i) => ({ ...e, traceNumber: `11000000${String(i + 1).padStart(7, '0')}` })) });
    // The generator refuses duplicates, so build two single-batch files and splice the second batch in by hand.
    const one = gen(baseSpec({ batches: [withTraces(batch)] })).trimEnd().split('\n');
    const batchLines = one.slice(1, 7);
    const second = setColumns(setColumns(batchLines, 1, 88, '0000002'), 6, 88, '0000002');
    const fc = '9' + '000002' + '000002' + '00000008' + '0091358022' + '000000000000' + '000000769332' + ' '.repeat(39);
    const lines = [one[0]!, ...batchLines, ...second, fc, ...new Array<string>(6).fill(NINES)];
    const result = check(lines);
    expect(errors(result)).toEqual([]);
    const dup = result.findings.filter((f) => f.code === 'DUPLICATE_TRACE_NUMBER');
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ severity: 'warning', line: 9, start: 80, end: 94 });
    expect(dup[0]!.message).toMatch(/^3 entries reuse/);
  });
});

describe('addenda rules', () => {
  it('ADDENDA_INDICATOR_MISMATCH: indicator 1 with no addenda', () => {
    expectOnlyError(setColumns(baseLines(), 3, 79, '1'), 'ADDENDA_INDICATOR_MISMATCH', 3, 79, 79);
  });

  it('ADDENDA_INDICATOR_MISMATCH: indicator 0 with an addenda record', () => {
    expectOnlyError(setColumns(baseLines(), 4, 79, '0'), 'ADDENDA_INDICATOR_MISMATCH', 4, 79, 79);
  });

  it('ADDENDA_INDICATOR_VALUE', () => {
    expectOnlyError(setColumns(baseLines(), 3, 79, '2'), 'ADDENDA_INDICATOR_VALUE', 3, 79, 79);
  });

  it('ADDENDA_SEQUENCE', () => {
    expectOnlyError(setColumns(baseLines(), 5, 84, '0002'), 'ADDENDA_SEQUENCE', 5, 84, 87);
  });

  it('ADDENDA_ENTRY_SEQUENCE', () => {
    const lines = setColumns(baseLines(), 5, 88, '0000001');
    expectOnlyError(lines, 'ADDENDA_ENTRY_SEQUENCE', 5, 88, 94);
    expect(find(check(lines), 'ADDENDA_ENTRY_SEQUENCE').fix).toBe('Set positions 88-94 to 0000002.');
  });

  it('INVALID_ADDENDA_TYPE', () => {
    expect(find(check(setColumns(baseLines(), 5, 2, '06')), 'INVALID_ADDENDA_TYPE')).toMatchObject({ severity: 'error', line: 5, start: 2, end: 3, value: '06' });
    expect(find(check(setColumns(baseLines(), 5, 2, '10')), 'INVALID_ADDENDA_TYPE').message).toMatch(/not used with PPD/);
  });

  it('TOO_MANY_ADDENDA', () => {
    const lines = baseLines();
    lines.splice(5, 0, setColumns(lines, 5, 84, '0002')[4]!);
    lines.pop();
    const fixed = setColumns(setColumns(lines, 8, 5, '000005'), 9, 14, '00000005');
    expectOnlyError(fixed, 'TOO_MANY_ADDENDA', 6);
  });

  it('ADDENDA_NOT_ALLOWED in TEL', () => {
    const lines = gen(baseSpec({ batches: [baseBatch({ secCode: 'WEB', entries: [{ transactionCode: '27', routingNumber: RTN.b, accountNumber: '1', amountCents: 100, name: 'D', addenda: 'NOTE' }] })] })).trimEnd().split('\n');
    expect(errors(check(lines))).toEqual([]);
    expectOnlyError(setColumns(lines, 2, 51, 'TEL'), 'ADDENDA_NOT_ALLOWED', 4);
  });

  it('RETURN_BATCH_NOT_FULLY_VALIDATED when a type 99 addenda is present', () => {
    const result = check(setColumns(baseLines(), 5, 2, '99'));
    expect(find(result, 'RETURN_BATCH_NOT_FULLY_VALIDATED')).toMatchObject({ severity: 'info', basis: 'tool', line: 2 });
  });
});

describe('batch control rules', () => {
  it('ENTRY_ADDENDA_COUNT', () => {
    expectOnlyError(setColumns(baseLines(), 7, 5, '000003'), 'ENTRY_ADDENDA_COUNT', 7, 5, 10);
  });

  it('ENTRY_HASH', () => {
    expectOnlyError(setColumns(baseLines(), 7, 11, '0045679012'), 'ENTRY_HASH', 7, 11, 20);
  });

  it('ENTRY_HASH: an untruncated or wrongly truncated hash is rejected', () => {
    const entries: NachaEntrySpec[] = Array.from({ length: 101 }, (_, i) => ({
      transactionCode: '22', routingNumber: '999999992', accountNumber: String(i + 1), amountCents: 1, name: 'HASH',
    }));
    const lines = gen(baseSpec({ batches: [baseBatch({ entries })] })).trimEnd().split('\n');
    expect(errors(check(lines))).toEqual([]);
    const bcLine = lines.findIndex((l) => l.startsWith('8')) + 1;
    expect(lines[bcLine - 1]!.slice(10, 20)).toBe('0099999899');
    // Leftmost ten digits of 10099999899 instead of the rightmost ten.
    const wrong = setColumns(lines, bcLine, 11, '1009999989');
    const result = check(wrong);
    expect(codes(result, 'error')).toEqual(['ENTRY_HASH']);
    expect(find(result, 'ENTRY_HASH').fix).toBe('Set positions 11-20 to 0099999899.');
  });

  it('BATCH_CREDIT_TOTAL and BATCH_DEBIT_TOTAL', () => {
    expectOnlyError(setColumns(baseLines(), 7, 33, '000000384667'), 'BATCH_CREDIT_TOTAL', 7, 33, 44);
    expectOnlyError(setColumns(baseLines(), 7, 21, '000000000001'), 'BATCH_DEBIT_TOTAL', 7, 21, 32);
  });

  it('a changed entry amount is caught by both the batch and the file total', () => {
    const result = check(setColumns(baseLines(), 3, 30, '0000150001'));
    expect(errors(result).map((e) => `${e.code}@${e.line}`)).toEqual(['BATCH_CREDIT_TOTAL@7', 'FILE_CREDIT_TOTAL@8']);
    expect(find(result, 'BATCH_CREDIT_TOTAL').message).toMatch(/says 3,846\.66.*add up to 3,846\.67/);
  });

  it('CONTROL_MISMATCH: service class, company ID, ODFI, batch number', () => {
    expectOnlyError(setColumns(baseLines(), 7, 2, '200'), 'CONTROL_MISMATCH', 7, 2, 4);
    expectOnlyError(setColumns(baseLines(), 7, 45, '9876543210'), 'CONTROL_MISMATCH', 7, 45, 54);
    expectOnlyError(setColumns(baseLines(), 7, 80, '22222222'), 'CONTROL_MISMATCH', 7, 80, 87);
    expectOnlyError(setColumns(baseLines(), 7, 88, '0000002'), 'CONTROL_MISMATCH', 7, 88, 94);
  });

  it('RESERVED_NOT_BLANK is a warning', () => {
    const result = check(setColumns(baseLines(), 7, 74, 'XXXXXX'));
    expect(errors(result)).toEqual([]);
    expect(find(result, 'RESERVED_NOT_BLANK')).toMatchObject({ severity: 'warning', line: 7, start: 74, end: 79 });
  });
});

describe('file control rules', () => {
  it('BATCH_COUNT', () => {
    expectOnlyError(setColumns(baseLines(), 8, 2, '000002'), 'BATCH_COUNT', 8, 2, 7);
  });
  it('ENTRY_ADDENDA_COUNT', () => {
    expectOnlyError(setColumns(baseLines(), 8, 14, '00000003'), 'ENTRY_ADDENDA_COUNT', 8, 14, 21);
  });
  it('ENTRY_HASH', () => {
    expectOnlyError(setColumns(baseLines(), 8, 22, '0000000000'), 'ENTRY_HASH', 8, 22, 31);
  });
  it('FILE_DEBIT_TOTAL and FILE_CREDIT_TOTAL', () => {
    expectOnlyError(setColumns(baseLines(), 8, 32, '000000000100'), 'FILE_DEBIT_TOTAL', 8, 32, 43);
    expectOnlyError(setColumns(baseLines(), 8, 44, '000000384600'), 'FILE_CREDIT_TOTAL', 8, 44, 55);
  });
  it('file totals are checked against the entries of all batches', () => {
    const lines = gen(baseSpec({ batches: [baseBatch(), baseBatch()] })).trimEnd().split('\n');
    const fcLine = lines.findIndex((l) => l.startsWith('9') && l !== NINES) + 1;
    expect(lines[fcLine - 1]!.slice(43, 55)).toBe('000000769332');
    expect(lines[fcLine - 1]!.slice(21, 31)).toBe('0091358022');
    expectOnlyError(setColumns(lines, fcLine, 44, '000000384666'), 'FILE_CREDIT_TOTAL', fcLine, 44, 55);
  });
});

describe('balanced and unbalanced files', () => {
  it('FILE_UNBALANCED and FILE_BALANCED are informational', () => {
    expect(find(check(baseLines()), 'FILE_UNBALANCED')).toMatchObject({ severity: 'info', basis: 'bank-practice' });
    const balanced = gen(
      baseSpec({
        batches: [
          baseBatch({
            entries: [
              ...baseBatch().entries,
              { transactionCode: '27', routingNumber: RTN.a, accountNumber: '900900', amountCents: 384666, name: 'EXAMPLE CO' },
            ],
          }),
        ],
      }),
    );
    const result = check(balanced);
    expect(errors(result)).toEqual([]);
    expect(find(result, 'FILE_BALANCED').severity).toBe('info');
    expect(result.summary.balanced).toBe(true);
  });
});

describe('SEC codes that are recognised but not fully validated', () => {
  it('does not apply PPD entry rules to a CTX batch, and says so', () => {
    const lines = setColumns(baseLines(), 2, 51, 'CTX');
    const result = check(lines);
    expect(find(result, 'SEC_NOT_FULLY_VALIDATED')).toMatchObject({ severity: 'info', basis: 'tool', line: 2 });
    expect(find(result, 'SEC_NOT_FULLY_VALIDATED').message).toMatch(/recognised but not fully validated/);
  });

  it('still checks the hash and totals of such a batch', () => {
    const lines = setColumns(setColumns(baseLines(), 2, 51, 'ARC'), 7, 11, '0000000001');
    expect(codes(check(lines), 'error')).toContain('ENTRY_HASH');
  });
});
