import { describe, expect, it } from 'vitest';
import {
  BAI2_ERROR_SAMPLE_PLANTED,
  bai2CleanSample,
  bai2ErrorSample,
  bai2VerdictText,
  parseBai2,
  validate,
  validateBai2,
  type Bai2CheckId,
  type Bai2ValidationResult,
} from '../src/bai2/index.js';
import { bai2Check, bai2Codes, bai2Find, cleanLines, oneAccount, setLine } from './bai2-helpers.js';

const HEADER01 = '01,000000000,EXAMPLECO,300115,0600,1,,,2/';
const HEADER02 = '02,EXAMPLECO,000000000,1,300114,2359,USD,2/';
const ACCOUNT = '03,123,,010,500,,/';

/** A file with one account whose only amount is 500, plus the given 16 records. `total` must include them. */
const withDetail = (detail: string[], total: number) => bai2Check(oneAccount([ACCOUNT, ...detail], { total }));
const outcome = (r: Bai2ValidationResult, id: Bai2CheckId, n = 0) => r.checks.filter((c) => c.id === id)[n]!.outcome;

/** Assert that the only finding of the given severity (default error) is this one. */
function expectOnly(r: Bai2ValidationResult, code: string, line: number, severity: 'error' | 'warning' | 'info' = 'error'): void {
  expect(r.findings.filter((f) => f.severity === severity).map((f) => `${f.code}@${f.line}`)).toEqual([`${code}@${line}`]);
  if (severity !== 'error') expect(bai2Codes(r, 'error')).toEqual([]);
  const f = bai2Find(r, code);
  expect(f.message.length).toBeGreaterThan(20);
  expect(f.fix.length).toBeGreaterThan(10);
}

describe('BAI2 validate: samples', () => {
  it('finds nothing in the clean sample and passes every check that can be made', () => {
    const r = validateBai2(bai2CleanSample());
    expect(validate).toBe(validateBai2);
    expect(r.findings).toEqual([]);
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(r.noErrors).toBe(true);
    expect(r.verdict).toContain('No format errors found');
    expect(r.verdict).toContain('does not show that the statement is complete');
    expect(r.checks.filter((c) => c.outcome === 'failed')).toEqual([]);
    expect(r.checks.filter((c) => c.outcome === 'notCheckable').map((c) => c.id)).toEqual(['LEDGER_BALANCE', 'CREDIT_DETAIL_SUM', 'DEBIT_DETAIL_SUM']);
    expect(r.checks).toHaveLength(3 * 5 + 2 * 3 + 3);
    // The same from an already parsed file, and with LF line endings.
    expect(validateBai2(parseBai2(bai2CleanSample('\n'))).findings).toEqual([]);
  });

  it('finds exactly the planted errors in the error sample', () => {
    const r = validateBai2(bai2ErrorSample());
    expect(r.findings.map((f) => ({ code: f.code, line: f.line }))).toEqual([...BAI2_ERROR_SAMPLE_PLANTED]);
    expect(r.findings.every((f) => f.severity === 'error' && f.basis === 'bai2-format')).toBe(true);
    expect(r.noErrors).toBe(false);
    expect(r.verdict).toContain('5 format errors found');
  });

  it('summarises the clean sample', () => {
    const s = validateBai2(bai2CleanSample()).summary;
    expect(s).toMatchObject({
      lineEnding: 'CRLF',
      recordCount: 24,
      senderId: '000000000',
      receiverId: 'EXAMPLECO',
      creationDate: '2030-01-15',
      creationTime: '06:00',
      fileId: '1',
      versionNumber: '2',
      physicalRecordLength: '',
      groupCount: 2,
      accountCount: 3,
      transactionCount: 7,
      creditCount: 4,
      debitCount: 2,
      otherCount: 1,
      asOfDates: ['2030-01-14', '2030-01-15'],
      typeCodes: ['115', '165', '195', '301', '455', '475', '890'],
    });
    expect(s.currencies).toEqual([
      { currency: 'USD', decimals: 2, decimalsSource: 'default', accountCount: 2, creditCount: 4, debitCount: 2, creditTotalMinor: '450000', creditTotal: '4500.00', debitTotalMinor: '167450', debitTotal: '1674.50' },
      { currency: 'CAD', decimals: 2, decimalsSource: 'default', accountCount: 1, creditCount: 0, debitCount: 0, creditTotalMinor: '0', creditTotal: '0.00', debitTotalMinor: '0', debitTotal: '0.00' },
    ]);
    expect(s.groups[0]).toMatchObject({
      index: 0,
      line: 2,
      ultimateReceiverId: 'EXAMPLECO',
      originatorId: '000000000',
      groupStatus: '1',
      groupStatusName: 'Update',
      asOfDate: '2030-01-14',
      asOfTime: '23:59',
      currency: 'USD',
      asOfDateModifier: '2',
      asOfDateModifierName: 'Final previous-day data',
      accountCount: 2,
      transactionCount: 7,
    });
    expect(s.groups[1]).toMatchObject({ currency: 'CAD', asOfDate: '2030-01-15', asOfDateModifierName: 'Interim same-day data', asOfTime: '12:00' });
    const a = s.groups[0]!.accounts[0]!;
    expect(a).toMatchObject({
      index: 0,
      groupIndex: 0,
      line: 3,
      accountNumber: '000111222333',
      currency: 'USD',
      currencySource: 'group',
      decimals: 2,
      transactionCount: 5,
      creditCount: 3,
      debitCount: 2,
      otherCount: 0,
      creditTotal: '3500.00',
      debitTotal: '1674.50',
      statedControlTotal: '6300000',
      computedControlTotal: '6300000',
      ledgerCheck: 'passed',
    });
    expect(a.items.map((i) => `${i.typeCode} ${i.typeLabel} ${i.amount}`)).toEqual([
      '010 Opening ledger balance 12500.00',
      '015 Closing ledger balance 14325.50',
      '040 Opening available balance 12000.00',
      '045 Closing available balance 13825.50',
      '100 Total credits 3500.00',
      '400 Total debits 1674.50',
    ]);
    expect(s.groups[1]!.accounts[0]).toMatchObject({ accountNumber: 'CA000777888', currency: 'CAD', currencySource: 'group', ledgerCheck: 'notCheckable' });
  });
});

describe('BAI2 validate: control totals and record counts', () => {
  it('adds status, summary and transaction amounts, and leaves out funds-type amounts and item counts', () => {
    // 010 -300 + 100 1000 (count 7, S amounts) + 400 200 + 16s 1000 and 200 (V and D fields) = 2100
    const body = ['03,123,,010,-300,,,100,1000,7,S,600,300,100/', '88,400,200,9,Z/', '16,165,1000,D,2,0,900,1,100,B,C,T', '16,475,200,V,300115,0900,B,C,T'];
    const ok = bai2Check(oneAccount(body, { total: 2100 }));
    expect(ok.findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(outcome(ok, 'ACCOUNT_CONTROL_TOTAL')).toBe('passed');
    expect(ok.summary.groups[0]!.accounts[0]!.computedControlTotal).toBe('2100');
    const bad = bai2Check(oneAccount(body, { total: 3909 }));
    expect(bai2Codes(bad)).toEqual(['ACCOUNT_CONTROL_TOTAL_MISMATCH']);
  });

  it('accepts a negative and a signed control total', () => {
    expect(bai2Check(oneAccount(['03,123,,010,-700,,/'], { total: -700 })).findings).toEqual([]);
    expect(bai2Check(oneAccount(['03,123,,010,+700,,/'], { total: '+700' })).findings).toEqual([]);
  });

  it('reports an account control total mismatch as a warning by default and as an error on request', () => {
    const lines = setLine(cleanLines(), 13, '49,6300001,11/');
    const r = bai2Check(lines);
    // The group total was the sum of the stated 49 values, so it no longer adds up either.
    expect(r.findings.map((f) => `${f.code}@${f.line}:${f.severity}:${f.basis}`)).toEqual([
      'ACCOUNT_CONTROL_TOTAL_MISMATCH@13:warning:bai2-format',
      'GROUP_CONTROL_TOTAL_MISMATCH@19:warning:bai2-format',
    ]);
    expect(r.noErrors).toBe(true);
    expect(r.verdict).toContain('2 warnings');
    const f = bai2Find(r, 'ACCOUNT_CONTROL_TOTAL_MISMATCH');
    expect(f).toMatchObject({ start: 4, end: 10, value: '6300001', recordType: 'Account Trailer (49)', field: 'Account Control Total' });
    expect(f.message).toContain('6300000');
    expect(f.message).toContain('not a balance');
    expect(outcome(r, 'ACCOUNT_CONTROL_TOTAL')).toBe('failed');
    expect(outcome(r, 'ACCOUNT_CONTROL_TOTAL', 1)).toBe('passed');
    const strict = bai2Check(lines, { controlTotalSeverity: 'error' });
    expect(bai2Codes(strict, 'error')).toEqual(['ACCOUNT_CONTROL_TOTAL_MISMATCH', 'GROUP_CONTROL_TOTAL_MISMATCH']);
  });

  it('recognises the two documented ways a bank total can differ', () => {
    const legacy = bai2Check(oneAccount(['03,123,,010,500,,,100,300,,,400,100,,/', '16,165,300,0,B,C,T', '16,475,100,0,B,C,T'], { total: 900 }));
    expect(bai2Find(legacy, 'ACCOUNT_CONTROL_TOTAL_MISMATCH').message).toContain('total credits (100) and total debits (400) amounts of the 03 record are left out');
    const note = bai2Check(oneAccount([ACCOUNT, '16,890,50,,,,NOTE'], { total: 500 }));
    expect(bai2Find(note, 'ACCOUNT_CONTROL_TOTAL_MISMATCH').message).toContain('type code 890');
    expect(bai2Find(bai2Check(oneAccount([ACCOUNT], { total: 1 })), 'ACCOUNT_CONTROL_TOTAL_MISMATCH').message).not.toContain('variant');
  });

  it('checks group and file control totals against the stated totals below them', () => {
    const group = bai2Check(setLine(cleanLines(), 19, '98,6550001,2,18/'));
    expect(group.findings.map((f) => `${f.code}@${f.line}:${f.severity}`)).toEqual(['GROUP_CONTROL_TOTAL_MISMATCH@19:warning', 'FILE_CONTROL_TOTAL_MISMATCH@24:warning']);
    const file = bai2Check(setLine(cleanLines(), 24, '99,7550001,2,24/'));
    expect(file.findings.map((f) => `${f.code}@${f.line}:${f.severity}`)).toEqual(['FILE_CONTROL_TOTAL_MISMATCH@24:warning']);
    expect(bai2Find(file, 'FILE_CONTROL_TOTAL_MISMATCH').message).toContain('7550000');
    expect(bai2Codes(bai2Check(setLine(cleanLines(), 24, '99,7550001,2,24/'), { controlTotalSeverity: 'error' }), 'error')).toEqual(['FILE_CONTROL_TOTAL_MISMATCH']);
  });

  it('counts physical records, every 88 included', () => {
    expectOnly(bai2Check(setLine(cleanLines(), 13, '49,6300000,8/')), 'ACCOUNT_RECORD_COUNT_MISMATCH', 13);
    const g = bai2Check(setLine(cleanLines(), 19, '98,6550000,2,14/'));
    expectOnly(g, 'GROUP_RECORD_COUNT_MISMATCH', 19);
    expect(bai2Find(g, 'GROUP_RECORD_COUNT_MISMATCH')).toMatchObject({ start: 14, end: 15, value: '14', basis: 'bai2-format' });
    expect(bai2Find(g, 'GROUP_RECORD_COUNT_MISMATCH').message).toContain('18 were found');
    expectOnly(bai2Check(setLine(cleanLines(), 24, '99,7550000,2,23/')), 'FILE_RECORD_COUNT_MISMATCH', 24);
    // Removing a continuation line changes all three counts.
    const cut = bai2Check(cleanLines().filter((_, i) => i !== 11));
    expect(bai2Codes(cut, 'error')).toEqual(['ACCOUNT_RECORD_COUNT_MISMATCH', 'GROUP_RECORD_COUNT_MISMATCH', 'FILE_RECORD_COUNT_MISMATCH']);
    expect(bai2Codes(cut, 'warning')).toEqual([]);
  });

  it('checks the number of accounts and the number of groups', () => {
    expectOnly(bai2Check(setLine(cleanLines(), 19, '98,6550000,3,18/')), 'GROUP_ACCOUNT_COUNT_MISMATCH', 19);
    expectOnly(bai2Check(setLine(cleanLines(), 24, '99,7550000,1,24/')), 'FILE_GROUP_COUNT_MISMATCH', 24);
  });

  it('downgrades a record count mismatch when records that are not BAI2 sit inside', () => {
    const lines = cleanLines();
    lines.splice(6, 0, '89,1,2,3/');
    const r = bai2Check(lines);
    expect(r.findings.map((f) => `${f.code}:${f.severity}:${f.basis}`)).toEqual([
      'ACCOUNT_RECORD_COUNT_MISMATCH:warning:tool',
      'GROUP_RECORD_COUNT_MISMATCH:warning:tool',
      'FILE_RECORD_COUNT_MISMATCH:warning:tool',
      'BTRS_RECORD:info:tool',
    ]);
    // When the sender did count them, nothing is reported.
    const counted = [...lines];
    counted[13] = '49,6300000,12/';
    counted[19] = '98,6550000,2,19/';
    counted[24] = '99,7550000,2,25/';
    expect(bai2Codes(bai2Check(counted))).toEqual(['BTRS_RECORD']);
  });

  it('says not checkable, not failed, when a trailer or an amount is unusable', () => {
    const noTrailer = bai2Check(cleanLines().filter((_, i) => i !== 12));
    expect(outcome(noTrailer, 'ACCOUNT_CONTROL_TOTAL')).toBe('notCheckable');
    expect(outcome(noTrailer, 'ACCOUNT_RECORD_COUNT')).toBe('notCheckable');
    const badAmount = withDetail(['16,165,12x,0,B,C,T'], 500);
    expect(bai2Codes(badAmount)).toEqual(['AMOUNT_NOT_NUMERIC']);
    expect(outcome(badAmount, 'ACCOUNT_CONTROL_TOTAL')).toBe('notCheckable');
    expect(outcome(badAmount, 'GROUP_CONTROL_TOTAL')).toBe('passed');
    const badTotal = bai2Check(setLine(cleanLines(), 13, '49,63000.00,11/'));
    expectOnly(badTotal, 'CONTROL_TOTAL_NOT_NUMERIC', 13);
    expect(outcome(badTotal, 'ACCOUNT_CONTROL_TOTAL')).toBe('notCheckable');
    // The group then falls back on the recomputed account total.
    expect(outcome(badTotal, 'GROUP_CONTROL_TOTAL')).toBe('passed');
    expectOnly(bai2Check(setLine(cleanLines(), 13, '49,6300000,x/')), 'FIELD_NOT_NUMERIC', 13);
  });

  it('handles totals far beyond 2^53 exactly', () => {
    const big = '9007199254740993123456';
    const r = bai2Check(oneAccount([`03,123,,010,${big},,/`, '16,165,1,0,B,C,T'], { total: '9007199254740993123457' }));
    expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(r.summary.groups[0]!.accounts[0]!.items[0]!.amount).toBe('90071992547409931234.56');
    expect(bai2Codes(bai2Check(oneAccount([`03,123,,010,${big},,/`, '16,165,1,0,B,C,T'], { total: '9007199254740993123458' })))).toEqual(['ACCOUNT_CONTROL_TOTAL_MISMATCH']);
  });
});

describe('BAI2 validate: ledger identity and detail sums', () => {
  const account = (closing: number, credits = 300, debits = 100) => [`03,123,,010,500,,,100,${credits},,,400,${debits},,,015,${closing},,/`, '16,165,300,0,B,C,T', '16,475,100,0,B,C,T'];

  it('passes when opening + credits - debits = closing', () => {
    const r = bai2Check(oneAccount(account(700), { total: 2000 }));
    expect(r.findings).toEqual([]);
    expect(outcome(r, 'LEDGER_BALANCE')).toBe('passed');
    expect(outcome(r, 'CREDIT_DETAIL_SUM')).toBe('passed');
    expect(outcome(r, 'DEBIT_DETAIL_SUM')).toBe('passed');
  });

  it('warns when it does not', () => {
    const r = bai2Check(oneAccount(account(701), { total: 2001 }));
    expectOnly(r, 'LEDGER_BALANCE_MISMATCH', 3, 'warning');
    expect(bai2Find(r, 'LEDGER_BALANCE_MISMATCH').message).toContain('5.00 + total credits 3.00 - total debits 1.00 = 7.00, but the closing ledger balance is 7.01');
    expect(r.checks.find((c) => c.id === 'LEDGER_BALANCE')).toMatchObject({ outcome: 'failed', stated: '701', computed: '700', accountNumber: '123', scope: 'account' });
    expect(r.summary.groups[0]!.accounts[0]!.ledgerCheck).toBe('failed');
  });

  it('is not checkable when a code is absent or repeated', () => {
    const absent = bai2Check(oneAccount(['03,123,,010,500,,,015,700,,/'], { total: 1200 }));
    expect(absent.findings).toEqual([]);
    expect(absent.checks.find((c) => c.id === 'LEDGER_BALANCE')).toMatchObject({ outcome: 'notCheckable' });
    expect(absent.checks.find((c) => c.id === 'LEDGER_BALANCE')!.detail).toContain('100, 400');
    const repeated = bai2Check(oneAccount(['03,123,,010,500,,,010,500,,,100,0,,,400,0,,,015,500,,/'], { total: 1500 }));
    expect(repeated.findings).toEqual([]);
    expect(repeated.checks.find((c) => c.id === 'LEDGER_BALANCE')!.detail).toContain('more than once');
  });

  it('notes, without warning, when the transactions do not add up to the summary totals', () => {
    const r = bai2Check(oneAccount(account(900, 500, 100), { total: 2400 }));
    expect(r.findings.map((f) => `${f.code}:${f.severity}:${f.basis}`)).toEqual(['CREDIT_DETAIL_SUM_DIFFERS:info:tool']);
    expect(outcome(r, 'CREDIT_DETAIL_SUM')).toBe('failed');
    expect(outcome(r, 'DEBIT_DETAIL_SUM')).toBe('passed');
    expect(bai2Find(r, 'CREDIT_DETAIL_SUM_DIFFERS').message).toContain('not necessarily an error');
    const debit = bai2Check(oneAccount(account(600, 300, 200), { total: 2000 }));
    expect(bai2Codes(debit)).toEqual(['DEBIT_DETAIL_SUM_DIFFERS']);
  });

  it('does not compare detail sums when the account lists no transactions', () => {
    const r = bai2Check(oneAccount(['03,123,,010,500,,,100,300,,,400,100,,,015,700,,/'], { total: 1600 }));
    expect(r.findings).toEqual([]);
    expect(outcome(r, 'CREDIT_DETAIL_SUM')).toBe('notCheckable');
    expect(outcome(r, 'LEDGER_BALANCE')).toBe('passed');
  });
});

describe('BAI2 validate: file header (01)', () => {
  const h = (header01: string) => bai2Check(oneAccount([ACCOUNT], { total: 500, header01 }));

  it('accepts the base header', () => expect(h(HEADER01).findings).toEqual([]));

  it('requires sender, receiver, date and file id', () => {
    expectOnly(h('01,,EXAMPLECO,300115,0600,1,,,2/'), 'FIELD_REQUIRED', 1);
    expect(bai2Find(h('01,,EXAMPLECO,300115,0600,1,,,2/'), 'FIELD_REQUIRED')).toMatchObject({ field: 'Sender Identification', start: 4, end: 4, value: '' });
    expectOnly(h('01,000000000,,300115,0600,1,,,2/'), 'FIELD_REQUIRED', 1);
    expectOnly(h('01,000000000,EXAMPLECO,,0600,1,,,2/'), 'FIELD_REQUIRED', 1);
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,,,,2/'), 'FIELD_REQUIRED', 1);
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,1,,,/'), 'FIELD_REQUIRED', 1);
  });

  it('only warns about an empty creation time', () => {
    const r = h('01,000000000,EXAMPLECO,300115,,1,,,2/');
    expectOnly(r, 'FIELD_REQUIRED', 1, 'warning');
    expect(bai2Find(r, 'FIELD_REQUIRED').basis).toBe('bank-practice');
  });

  it('checks the creation date and time', () => {
    const d = h('01,000000000,EXAMPLECO,301315,0600,1,,,2/');
    expectOnly(d, 'INVALID_DATE', 1);
    expect(bai2Find(d, 'INVALID_DATE')).toMatchObject({ start: 24, end: 29, value: '301315', field: 'File Creation Date', recordType: 'File Header (01)' });
    expectOnly(h('01,000000000,EXAMPLECO,20300115,0600,1,,,2/'), 'INVALID_DATE', 1);
    expectOnly(h('01,000000000,EXAMPLECO,300115,2530,1,,,2/'), 'INVALID_TIME', 1);
    for (const t of ['0000', '2400', '9999']) expect(h(`01,000000000,EXAMPLECO,300115,${t},1,,,2/`).findings, t).toEqual([]);
  });

  it('warns about a record length or block size that is not a number', () => {
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,1,eighty,,2/'), 'FIELD_NOT_NUMERIC', 1, 'warning');
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,1,,x,2/'), 'FIELD_NOT_NUMERIC', 1, 'warning');
    expect(h('01,000000000,EXAMPLECO,300115,0600,1,80,1,2/').findings).toEqual([]);
  });

  it('accepts version 2, notes version 3 and rejects anything else', () => {
    const v3 = h('01,000000000,EXAMPLECO,300115,0600,1,,,3/');
    expectOnly(v3, 'BTRS_VERSION', 1, 'info');
    expect(v3.findings).toHaveLength(1);
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,1,,,1/'), 'INVALID_VERSION', 1);
    expectOnly(h('01,000000000,EXAMPLECO,300115,0600,1,,,X/'), 'INVALID_VERSION', 1);
  });

  it('reports missing and extra fields', () => {
    const short = h('01,000000000,EXAMPLECO,300115,0600,1/');
    expectOnly(short, 'MISSING_FIELDS', 1);
    expect(bai2Find(short, 'MISSING_FIELDS').message).toContain('Physical Record Length (field 7) and what follows it are missing');
    const long = h('01,000000000,EXAMPLE, CO,300115,0600,1,,,2/');
    expect(bai2Codes(long, 'warning')).toEqual(['EXTRA_FIELDS']);
    expect(bai2Find(long, 'EXTRA_FIELDS').basis).toBe('tool');
  });
});

describe('BAI2 validate: group header (02)', () => {
  const g = (header02: string) => bai2Check(oneAccount([ACCOUNT], { total: 500, header02 }));

  it('accepts optional fields left empty', () => {
    expect(g(HEADER02).findings).toEqual([]);
    const r = g('02,,000000000,1,300114,,,/');
    expect(r.findings).toEqual([]);
    expect(r.summary.groups[0]).toMatchObject({ currency: 'USD', asOfTime: '', asOfDateModifier: '', asOfDateModifierName: '', ultimateReceiverId: '' });
    expect(r.summary.groups[0]!.accounts[0]!.currencySource).toBe('default');
  });

  it('requires the originator, group status and as-of date', () => {
    expectOnly(g('02,EXAMPLECO,,1,300114,2359,USD,2/'), 'FIELD_REQUIRED', 2);
    expectOnly(g('02,EXAMPLECO,000000000,,300114,2359,USD,2/'), 'FIELD_REQUIRED', 2);
    expectOnly(g('02,EXAMPLECO,000000000,1,,2359,USD,2/'), 'FIELD_REQUIRED', 2);
  });

  it('checks group status 1-4', () => {
    for (const s of ['1', '2', '3', '4']) expect(g(`02,EXAMPLECO,000000000,${s},300114,2359,USD,2/`).findings, s).toEqual([]);
    const r = g('02,EXAMPLECO,000000000,5,300114,2359,USD,2/');
    expectOnly(r, 'INVALID_GROUP_STATUS', 2);
    expect(bai2Find(r, 'INVALID_GROUP_STATUS')).toMatchObject({ start: 24, end: 24, value: '5' });
    expect(g('02,EXAMPLECO,000000000,U,300114,2359,USD,2/').findings.map((f) => f.code)).toEqual(['INVALID_GROUP_STATUS']);
  });

  it('checks the as-of date, and only warns about the reference-only as-of time', () => {
    expectOnly(g('02,EXAMPLECO,000000000,1,300230,2359,USD,2/'), 'INVALID_DATE', 2);
    expectOnly(g('02,EXAMPLECO,000000000,1,300114,2360,USD,2/'), 'INVALID_TIME', 2, 'warning');
    expect(g('02,EXAMPLECO,000000000,1,300114,9999,USD,2/').findings).toEqual([]);
  });

  it('checks the as-of-date modifier 1-4 or empty', () => {
    for (const m of ['', '1', '2', '3', '4']) expect(g(`02,EXAMPLECO,000000000,1,300114,2359,USD,${m}/`).findings, m).toEqual([]);
    expectOnly(g('02,EXAMPLECO,000000000,1,300114,2359,USD,5/'), 'INVALID_AS_OF_DATE_MODIFIER', 2);
    expect(g('02,EXAMPLECO,000000000,1,300114,2359,USD,F/').findings.map((f) => f.code)).toEqual(['INVALID_AS_OF_DATE_MODIFIER']);
  });

  it('warns about a currency code that is not three letters', () => {
    const r = g('02,EXAMPLECO,000000000,1,300114,2359,US$,2/');
    expectOnly(r, 'CURRENCY_CODE_FORMAT', 2, 'warning');
    expect(bai2Find(r, 'CURRENCY_CODE_FORMAT').basis).toBe('tool');
  });

  it('warns when only optional fields at the end are dropped, and errors when a mandatory one is', () => {
    const optional = g('02,EXAMPLECO,000000000,1,300114,2359,USD/');
    expectOnly(optional, 'MISSING_FIELDS', 2, 'warning');
    expectOnly(g('02,EXAMPLECO,000000000,1/'), 'MISSING_FIELDS', 2);
  });

  it('requires at least one group and one account', () => {
    expect(bai2Codes(bai2Check([HEADER01, '99,0,0,2/']))).toEqual(['NO_GROUPS']);
    expect(bai2Codes(bai2Check([HEADER01, HEADER02, '98,0,0,2/', '99,0,1,4/']))).toEqual(['NO_ACCOUNTS']);
    expect(bai2Codes(bai2Check(''))).toEqual(['EMPTY_FILE']);
  });
});

describe('BAI2 validate: account identifier (03)', () => {
  const a = (line: string, total = 0, more: string[] = []) => bai2Check(oneAccount([line, ...more], { total }));

  it('accepts an account with no status data', () => {
    const r = a('03,123,,,,,/');
    expect(r.findings).toEqual([]);
    expect(r.summary.groups[0]!.accounts[0]!.items).toEqual([]);
  });

  it('requires the account number', () => {
    const r = a('03,,,010,500,,/', 500);
    expectOnly(r, 'FIELD_REQUIRED', 3);
    expect(bai2Find(r, 'FIELD_REQUIRED').field).toBe('Customer Account Number');
    expectOnly(a('03/'), 'MISSING_FIELDS', 3);
    expectOnly(a('03,123/'), 'MISSING_FIELDS', 3, 'warning');
  });

  it('resolves the currency from the account, then the group, then USD', () => {
    const own = a('03,123,CAD,010,500,,/', 500).summary.groups[0]!.accounts[0]!;
    expect(own).toMatchObject({ currency: 'CAD', currencySource: 'account' });
    const inherited = a('03,123,,010,500,,/', 500).summary.groups[0]!.accounts[0]!;
    expect(inherited).toMatchObject({ currency: 'USD', currencySource: 'group' });
    expectOnly(a('03,123,DOLLARS,010,500,,/', 500), 'CURRENCY_CODE_FORMAT', 3, 'warning');
  });

  it('checks the type code format', () => {
    const r = a('03,123,,10,500,,/', 500);
    expectOnly(r, 'TYPE_CODE_FORMAT', 3);
    expect(bai2Find(r, 'TYPE_CODE_FORMAT')).toMatchObject({ start: 9, end: 10, value: '10', field: 'Type Code' });
    expectOnly(a('03,123,,,500,,/', 500), 'TYPE_CODE_MISSING', 3);
    expect(a('03,123,,010,500,,/', 500).findings).toEqual([]);
  });

  it('shows a type code outside every range by number, with a warning', () => {
    const r = a('03,123,,850,500,,/', 500);
    expectOnly(r, 'TYPE_CODE_RANGE', 3, 'warning');
    expect(r.summary.groups[0]!.accounts[0]!.items[0]).toMatchObject({ typeCode: '850', typeDescription: null, typeLabel: 'Type code 850', kind: '', direction: '' });
    expect(a('03,123,,905,500,,,930,1,,,970,2,,,720,3,,/', 506).findings).toEqual([]);
  });

  it('warns about the non-monetary code in a 03 record', () => {
    expectOnly(a('03,123,,890,,,/'), 'TYPE_CODE_PLACEMENT', 3, 'warning');
  });

  it('checks amounts: digits only, sign only on status codes', () => {
    expect(bai2Codes(a('03,123,,010,5.00,,/'))).toEqual(['AMOUNT_NOT_NUMERIC']);
    expect(bai2Find(a('03,123,,010,5.00,,/'), 'AMOUNT_NOT_NUMERIC').message).toContain('no decimal point');
    expect(a('03,123,,010,-500,,,015,+500,,/', 0).findings).toEqual([]);
    expect(a('03,123,,905,-500,,/', -500).findings).toEqual([]);
    expectOnly(a('03,123,,100,-500,,/', -500), 'AMOUNT_SIGN', 3);
    expect(a('03,123,,100,+500,,/', 500).findings).toEqual([]);
    expect(a('03,123,,010,,,/', 0).findings).toEqual([]);
  });

  it('checks item counts', () => {
    expect(a('03,123,,100,500,12,/', 500).findings).toEqual([]);
    expectOnly(a('03,123,,100,500,x,/', 500), 'ITEM_COUNT_NOT_NUMERIC', 3);
    const r = a('03,123,,010,500,2,/', 500);
    expectOnly(r, 'ITEM_COUNT_ON_STATUS', 3, 'warning');
    expect(bai2Find(r, 'ITEM_COUNT_ON_STATUS')).toMatchObject({ start: 17, end: 17, value: '2' });
  });

  it('warns about a funds type after a status code', () => {
    expect(a('03,123,,100,500,,0/', 500).findings).toEqual([]);
    expectOnly(a('03,123,,010,500,,0/', 500), 'FUNDS_TYPE_ON_STATUS', 3, 'warning');
  });

  it('warns when the fields after a type code are cut short', () => {
    expectOnly(a('03,123,,010,500/', 500), 'INCOMPLETE_FIELDS', 3, 'warning');
    expectOnly(a('03,123,,010,500,/', 500), 'INCOMPLETE_FIELDS', 3, 'warning');
    expect(a('03,123,,010,500,,/', 500).findings).toEqual([]);
  });

  it('reports a finding on the continuation line it occurs on', () => {
    const r = a('03,123,,010,500,,/', 500, ['88,100,3.5,,/']);
    expectOnly(r, 'AMOUNT_NOT_NUMERIC', 4);
    expect(bai2Find(r, 'AMOUNT_NOT_NUMERIC')).toMatchObject({ line: 4, start: 8, end: 10, value: '3.5', recordType: 'Account Identifier and Summary/Status (03)' });
  });
});

describe('BAI2 validate: transaction detail (16)', () => {
  it('accepts every funds type with the fields it needs', () => {
    for (const funds of ['', 'Z', '0', '1', '2', 'V,300115,0900', 'V,300115,', 'S,60,30,10', 'S,-60,+30,10', 'D,0', 'D,1,0,100', 'D,3,0,50,1,30,2,20']) {
      const r = withDetail([`16,165,100,${funds},BANKREF,CUSTREF,TEXT`], 600);
      expect(r.findings.filter((f) => f.severity !== 'info'), funds).toEqual([]);
      expect(r.summary.transactionCount).toBe(1);
    }
  });

  it('rejects a funds type that is not one of 0, 1, 2, S, V, D, Z', () => {
    const r = withDetail(['16,165,100,X,B,C,T'], 600);
    expectOnly(r, 'FUNDS_TYPE_UNKNOWN', 4);
    expect(bai2Find(r, 'FUNDS_TYPE_UNKNOWN')).toMatchObject({ start: 12, end: 12, value: 'X', field: 'Funds Type' });
    expectOnly(withDetail(['16,165,100,v,300115,,B,C,T'], 600), 'FUNDS_TYPE_UNKNOWN', 4);
  });

  it('requires a valid value date after V, and a valid time when one is given', () => {
    expectOnly(withDetail(['16,165,100,V,301340,0900,B,C,T'], 600), 'FUNDS_VALUE_DATE', 4);
    expectOnly(withDetail(['16,165,100,V,,0900,B,C,T'], 600), 'FUNDS_VALUE_DATE', 4);
    expectOnly(withDetail(['16,165,100,V,300115,2500,B,C,T'], 600), 'FUNDS_VALUE_TIME', 4);
  });

  it('requires all the fields a funds type calls for', () => {
    expect(bai2Codes(withDetail(['16,165,100,S,60,30/'], 600), 'error')).toEqual(['FUNDS_TYPE_INCOMPLETE']);
    expect(bai2Codes(withDetail(['16,165,100,V/'], 600), 'error')).toEqual(['FUNDS_TYPE_INCOMPLETE']);
    expect(bai2Codes(withDetail(['16,165,100,D,2,0,60/'], 600), 'error')).toEqual(['FUNDS_TYPE_INCOMPLETE']);
    const count = withDetail(['16,165,100,D,two,B,C,T'], 600);
    expect(bai2Codes(count, 'error')).toEqual(['FUNDS_TYPE_INCOMPLETE']);
    expect(bai2Find(count, 'FUNDS_TYPE_INCOMPLETE').message).toContain('"two" is not a number');
  });

  it('checks the amounts and days that follow S and D', () => {
    expectOnly(withDetail(['16,165,100,S,60,3.0,10,B,C,T'], 600), 'FUNDS_AMOUNT_NOT_NUMERIC', 4);
    expectOnly(withDetail(['16,165,100,D,1,0,1.00,B,C,T'], 600), 'FUNDS_AMOUNT_NOT_NUMERIC', 4);
    expectOnly(withDetail(['16,165,100,D,1,x,100,B,C,T'], 600), 'FUNDS_DAYS_NOT_NUMERIC', 4);
  });

  it('requires a three-digit type code', () => {
    expectOnly(withDetail(['16,,100,0,B,C,T'], 600), 'TYPE_CODE_MISSING', 4);
    expectOnly(withDetail(['16,47,100,0,B,C,T'], 600), 'TYPE_CODE_FORMAT', 4);
    expectOnly(withDetail(['16,4750,100,0,B,C,T'], 600), 'TYPE_CODE_FORMAT', 4);
    expect(bai2Codes(withDetail(['16'], 500), 'error')).toEqual(['TYPE_CODE_MISSING']);
  });

  it('rejects status and total codes on a transaction, and warns about custom status and unknown ranges', () => {
    for (const code of ['015', '100', '400']) {
      const r = withDetail([`16,${code},100,0,B,C,T`], 600);
      expect(bai2Codes(r, 'error'), code).toEqual(['TYPE_CODE_PLACEMENT']);
    }
    const custom = withDetail(['16,905,100,0,B,C,T'], 600);
    expectOnly(custom, 'TYPE_CODE_PLACEMENT', 4, 'warning');
    expect(bai2Find(custom, 'TYPE_CODE_PLACEMENT').basis).toBe('bank-practice');
    expectOnly(withDetail(['16,850,100,0,B,C,T'], 600), 'TYPE_CODE_RANGE', 4, 'warning');
    for (const code of ['101', '399', '401', '699', '720', '890', '920', '999']) {
      const r = withDetail([`16,${code},,0,B,C,T`], 500);
      expect(r.findings.filter((f) => f.severity !== 'info'), code).toEqual([]);
    }
  });

  it('checks the amount: digits only and never negative', () => {
    expectOnly(withDetail(['16,165,1.00,0,B,C,T'], 500), 'AMOUNT_NOT_NUMERIC', 4);
    expectOnly(withDetail(['16,165,"100",0,B,C,T'], 500), 'AMOUNT_NOT_NUMERIC', 4);
    expectOnly(withDetail(['16,475,-100,0,B,C,T'], 400), 'AMOUNT_SIGN', 4);
    expect(withDetail(['16,165,+100,0,B,C,T'], 600).findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(withDetail(['16,165,,0,B,C,T'], 500).findings.filter((f) => f.severity !== 'info')).toEqual([]);
  });

  it('warns about an amount on the non-monetary code 890', () => {
    expect(withDetail(['16,890,,,,,NOTE'], 500).findings).toEqual([]);
    expect(withDetail(['16,890,0,,,,NOTE'], 500).findings).toEqual([]);
    expectOnly(withDetail(['16,890,50,,,,NOTE'], 550), 'NON_MONETARY_AMOUNT', 4, 'warning');
  });

  it('warns when the record ends before the customer reference', () => {
    expectOnly(withDetail(['16,165,100,0,B/'], 600), 'INCOMPLETE_FIELDS', 4, 'warning');
    expectOnly(withDetail(['16,165,100/'], 600), 'INCOMPLETE_FIELDS', 4, 'warning');
    expect(withDetail(['16,165,100,0,B,C/'], 600).findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(withDetail(['16,165,100,,,/'], 600).findings.filter((f) => f.severity !== 'info')).toEqual([]);
  });

  it('counts credits, debits and the rest by type code range', () => {
    const r = withDetail(['16,165,100,0,B,C,T', '16,930,50,0,B,C,T', '16,475,30,0,B,C,T', '16,970,20,0,B,C,T', '16,720,7,0,B,C,T', '16,890,,,,,N'], 707);
    expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(r.summary).toMatchObject({ transactionCount: 6, creditCount: 2, debitCount: 2, otherCount: 2 });
    expect(r.summary.groups[0]!.accounts[0]).toMatchObject({ creditTotal: '1.50', debitTotal: '0.50', creditTotalMinor: '150', debitTotalMinor: '50' });
  });
});

describe('BAI2 validate: implied decimals', () => {
  const jpy = oneAccount(['03,123,JPY,010,150000,,/', '16,165,2500,0,B,C,T'], { total: 152500 });

  it('reads a zero-decimal currency by the ISO 4217 hint and warns that it did', () => {
    const r = bai2Check(jpy);
    expectOnly(r, 'IMPLIED_DECIMALS_ASSUMED', 3, 'warning');
    expect(bai2Find(r, 'IMPLIED_DECIMALS_ASSUMED')).toMatchObject({ basis: 'tool', value: 'JPY' });
    const a = r.summary.groups[0]!.accounts[0]!;
    expect(a).toMatchObject({ currency: 'JPY', decimals: 0, decimalsSource: 'iso4217', creditTotal: '2500' });
    expect(a.items[0]!.amount).toBe('150000');
    expect(r.summary.currencies[0]).toMatchObject({ currency: 'JPY', decimals: 0, decimalsSource: 'iso4217' });
  });

  it('uses the override without a warning', () => {
    const r = bai2Check(jpy, { decimalOverrides: { JPY: 2 } });
    expect(r.findings).toEqual([]);
    expect(r.summary.groups[0]!.accounts[0]).toMatchObject({ decimals: 2, decimalsSource: 'override', creditTotal: '25.00' });
    const usd = bai2Check(oneAccount([ACCOUNT], { total: 500 }), { decimalOverrides: { USD: 3 } });
    expect(usd.summary.groups[0]!.accounts[0]!.items[0]!.amount).toBe('0.500');
  });
});

describe('BAI2 validate: result shape', () => {
  it('sorts errors before warnings before notes, each in file order', () => {
    const lines = cleanLines();
    lines[23] = '99,7550000,2,99/';
    lines[5] = '16,165,150000,X,BK0001,CUST0001,TÉXT';
    lines[12] = '49,1,11/';
    const r = bai2Check(lines);
    const severities = r.findings.map((f) => f.severity);
    expect(severities).toEqual([...severities].sort((x, y) => ['error', 'warning', 'info'].indexOf(x) - ['error', 'warning', 'info'].indexOf(y)));
    expect(bai2Codes(r, 'error')).toEqual(['FUNDS_TYPE_UNKNOWN', 'FILE_RECORD_COUNT_MISMATCH']);
    expect(r.counts.error + r.counts.warning + r.counts.info).toBe(r.findings.length);
    for (const f of r.findings) {
      expect(['bai2-format', 'bank-practice', 'tool']).toContain(f.basis);
      expect(f.message.length).toBeGreaterThan(20);
      expect(f.fix.length).toBeGreaterThan(5);
    }
  });

  it('words the verdict without promising anything', () => {
    expect(bai2VerdictText({ error: 0, warning: 0, info: 3 })).toMatch(/^No format errors found\. This checks/);
    expect(bai2VerdictText({ error: 0, warning: 1, info: 0 })).toContain('with 1 warning to review');
    expect(bai2VerdictText({ error: 1, warning: 2, info: 0 })).toContain('1 format error found and 2 warnings');
    for (const c of [{ error: 0, warning: 0, info: 0 }, { error: 2, warning: 0, info: 0 }]) expect(bai2VerdictText(c)).not.toMatch(/valid|correct|accepted/i);
  });
});
