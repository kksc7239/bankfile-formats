/**
 * A file produced by other software: the sample from moov-io/cadeft
 * (Apache-2.0, see tests/fixtures/cpa005/NOTICE). It guards against false
 * errors on a file this library did not write, and checks that the totals
 * this library computes are the ones that file declares.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cpa005ToRows, parseCpa005, validateCpa005 } from '../src/cpa005/index.js';
import { cpaCodes } from './cpa005-helpers.js';

const raw = readFileSync(fileURLToPath(new URL('./fixtures/cpa005/CO14821.txt', import.meta.url)), 'latin1');
const TODAY = { year: 2023, month: 5, day: 18 };
/** The same file with every record padded to 1464 characters. */
const padded =
  raw
    .split('\r\n')
    .filter((l) => l !== '')
    .map((l) => l.padEnd(1464, ' '))
    .join('\r\n') + '\r\n';

describe('moov-io/cadeft sample file', () => {
  it('as published (trailing spaces missing) reports only the record lengths', () => {
    const result = validateCpa005(raw, { today: TODAY });
    expect(result.findings.filter((f) => f.severity === 'error').map((f) => `${f.code}@${f.line}:${f.value}`)).toEqual([
      'RECORD_LENGTH@1:58 characters',
      'RECORD_LENGTH@3:1224 characters',
      'RECORD_LENGTH@4:112 characters',
    ]);
  });

  it('padded to 1464 characters has no errors, and its declared totals equal the computed ones', () => {
    const result = validateCpa005(padded, { today: TODAY });
    expect(cpaCodes(result, 'error')).toEqual([]);
    // It is a file between institutions that mixes credits and debits.
    expect(cpaCodes(result, 'warning').sort()).toEqual(['FILE_MIXED', 'ORIGINATOR_ID_LEADING_ZEROS']);
    expect(result.summary).toMatchObject({
      recordCount: 4,
      creationDate: '2023-05-18',
      fileCreationNumber: '0001',
      currency: 'CAD',
      creditCount: 6,
      debitCount: 5,
      totalCreditCents: 160146,
      totalDebitCents: 20165,
      paymentDates: ['2023-05-17', '2023-05-18'],
      transactionTypes: ['450'],
      recordTypeCounts: { A: 1, C: 1, D: 1, E: 0, F: 0, I: 0, J: 0, Z: 1 },
    });
    // The trailer as written by the other software.
    const trailer = parseCpa005(padded).trailer!.fields;
    expect(Number(trailer.debitTotalValue)).toBe(20165);
    expect(Number(trailer.debitTotalCount)).toBe(5);
    expect(Number(trailer.creditTotalValue)).toBe(160146);
    expect(Number(trailer.creditTotalCount)).toBe(6);
  });

  it('is split into the same transactions', () => {
    const rows = cpa005ToRows(parseCpa005(padded));
    expect(rows.map((r) => [r.recordType, r.segment, r.amountCents])).toEqual([
      ['C', 1, 99999], ['C', 2, 12006], ['C', 3, 12049], ['C', 4, 12048], ['C', 5, 12037], ['C', 6, 12007],
      ['D', 1, 4042], ['D', 2, 4043], ['D', 3, 4067], ['D', 4, 4006], ['D', 5, 4007],
    ]);
    expect(rows[0]).toMatchObject({ institution: '612', transit: '14821', accountNumber: '999999', date: '2023-05-18', transactionType: '450' });
    expect(parseCpa005(padded).transactions[1]!.segments.map((s) => s.blank)).toEqual([false, false, false, false, false, true]);
  });
});
