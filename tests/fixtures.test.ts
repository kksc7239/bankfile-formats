/**
 * Real-shaped files from moov-io/ach (Apache-2.0, see tests/fixtures/moov).
 * These guard against false errors on files produced by other software, and
 * against false passes on files that are known to be broken.
 */
import { describe, expect, it } from 'vitest';
import { entriesToRows, parseNacha, validateNacha } from '../src/nacha/index.js';
import { codes, errors, find, moovFixture } from './helpers.js';

const TODAY = { year: 2019, month: 1, day: 1 };
const run = (name: string) => validateNacha(moovFixture(name), { today: TODAY });

describe('moov-io samples for fully supported SEC codes produce no errors', () => {
  for (const name of [
    'ppd-debit.ach',
    'ppd-credit.ach',
    'ccd-debit.ach',
    'web-credit.ach',
    'web-debit.ach',
    'tel-debit.ach',
    'ppd-mixedDebitCredit.ach',
    'two-micro-deposits.ach',
    'loan-credit.ach',
    'gl-debit.ach',
    'flattenBatchesMultipleBatchHeaders.ach',
    'NACHA_SAMPLE_TEL_REVERSAL.ach',
  ]) {
    it(name, () => {
      const result = run(name);
      expect(errors(result)).toEqual([]);
      expect(codes(result)).not.toContain('SEC_NOT_FULLY_VALIDATED');
      expect(result.summary.entryCount).toBeGreaterThan(0);
    });
  }
});

describe('moov-io samples for other SEC codes are recognised without false errors', () => {
  for (const [name, sec] of [
    ['ctx-debit.ach', 'CTX'],
    ['arc-debit.ach', 'ARC'],
    ['boc-debit.ach', 'BOC'],
    ['pop-debit.ach', 'POP'],
    ['rck-debit.ach', 'RCK'],
    ['cor-read.ach', 'COR'],
    ['iat-credit.ach', 'IAT'],
    ['adv.ach', 'ADV'],
  ] as const) {
    it(`${name} (${sec})`, () => {
      const result = run(name);
      expect(errors(result)).toEqual([]);
      const note = find(result, 'SEC_NOT_FULLY_VALIDATED');
      expect(note.severity).toBe('info');
      expect(note.message).toMatch(/recognised but not (fully )?validated/);
      expect(result.summary.secCodes).toEqual([sec]);
    });
  }

  it('return-WEB.ach is flagged as a return file, not as a broken WEB file', () => {
    const result = run('return-WEB.ach');
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toContain('RETURN_BATCH_NOT_FULLY_VALIDATED');
  });
});

describe('summaries match the sample files', () => {
  it('ppd-debit.ach', () => {
    const s = run('ppd-debit.ach').summary;
    expect(s).toMatchObject({ batchCount: 1, entryCount: 1, addendaCount: 0, totalDebitCents: 100000000, totalCreditCents: 0, secCodes: ['PPD'], effectiveEntryDates: ['2019-06-25'] });
  });
  it('20110805A.ach: four batches, IAT included, with its totals', () => {
    const result = run('20110805A.ach');
    const s = result.summary;
    expect(s.batchCount).toBe(4);
    expect(s.secCodes).toEqual(['PPD', 'IAT']);
    // Totals as stated by the file's own control record (positions 32-55).
    expect(s.totalDebitCents).toBe(5101000);
    expect(s.totalCreditCents).toBe(200);
    // The sample's file control claims five batches; the file has four.
    expect(errors(result).map((e) => e.code)).toEqual(['BATCH_COUNT']);
    expect(find(result, 'BATCH_COUNT')).toMatchObject({ line: 93, start: 2, end: 7, value: '000005' });
  });
  it('iat-credit.ach rows carry routing and amount from the shared positions', () => {
    const rows = entriesToRows(parseNacha(moovFixture('iat-credit.ach')));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ secCode: 'IAT', transactionCode: '22', routingNumber: '121042882', amountCents: 100000, direction: 'credit' });
  });
});

describe('known-bad moov-io samples are reported precisely', () => {
  it('ppd-debit-invalid-entryDetail-checkDigit.ach', () => {
    const result = run('ppd-debit-invalid-entryDetail-checkDigit.ach');
    expect(find(result, 'ROUTING_CHECK_DIGIT')).toMatchObject({ severity: 'error', line: 3, start: 4, end: 12 });
  });
  it('short-line.ach', () => {
    const result = run('short-line.ach');
    const f = find(result, 'RECORD_LENGTH');
    expect(f.severity).toBe('error');
    expect(f.value).toMatch(/^\d+ characters$/);
  });
  it('long-line.ach: whitespace after column 94 is tolerated with a warning', () => {
    const result = run('long-line.ach');
    expect(errors(result)).toEqual([]);
    expect(find(result, 'TRAILING_WHITESPACE').severity).toBe('warning');
  });
  it('ppd-debit-fixedLength.ach: unbroken stream is read as 94-character records', () => {
    const parsed = parseNacha(moovFixture('ppd-debit-fixedLength.ach'));
    expect(parsed.lineEnding).toBe('none');
    expect(parsed.lineKinds).toEqual(['1', '5', '6', '8', '9']);
    expect(parsed.findings.map((f) => f.code)).toEqual(['NO_LINE_BREAKS']);
  });
  it('bh-ed-ad-bh-ed-ad-ed-ad.ach: batches without control records', () => {
    const result = run('bh-ed-ad-bh-ed-ad-ed-ad.ach');
    expect(codes(result, 'error')).toEqual(expect.arrayContaining(['RECORD_ORDER', 'MISSING_FILE_CONTROL']));
  });
  it('return-no-batch-controls.ach', () => {
    expect(codes(run('return-no-batch-controls.ach'), 'error')).toEqual(expect.arrayContaining(['RECORD_ORDER', 'MISSING_FILE_CONTROL']));
  });
});
