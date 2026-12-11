import { describe, expect, it } from 'vitest';
import {
  ALL_LAYOUTS,
  SUPPORTED_LAYOUTS,
  RECORD_LENGTH,
  extractFields,
  FILE_CONTROL,
  BATCH_CONTROL,
  ENTRY_DETAIL,
  getField,
  TRANSACTION_CODES,
  getTransactionCode,
  SEC_CODES,
  SERVICE_CLASS_CODES,
} from '../src/nacha/index.js';

describe('record layouts', () => {
  for (const layout of Object.values(ALL_LAYOUTS)) {
    it(`${layout.id} covers positions 1-94 with no gaps or overlaps`, () => {
      let next = 1;
      for (const f of layout.fields) {
        expect(f.start, `${layout.id}.${f.key} start`).toBe(next);
        expect(f.length).toBe(f.end - f.start + 1);
        expect(f.length).toBeGreaterThan(0);
        next = f.end + 1;
      }
      expect(next - 1).toBe(RECORD_LENGTH);
    });

    it(`${layout.id} has unique field keys and literal values of the right length`, () => {
      const keys = layout.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const f of layout.fields) {
        if (f.literal !== undefined) expect(f.literal.length).toBe(f.length);
      }
      expect(layout.fields[0]!.literal).toBe(layout.recordTypeCode);
    });
  }

  it('has the six supported record types in file order', () => {
    expect(SUPPORTED_LAYOUTS.map((l) => l.recordTypeCode)).toEqual(['1', '5', '6', '7', '8', '9']);
  });

  it('pins the positions that the control totals depend on', () => {
    expect(getField(ENTRY_DETAIL, 'rdfiIdentification')).toMatchObject({ start: 4, end: 11 });
    expect(getField(ENTRY_DETAIL, 'checkDigit')).toMatchObject({ start: 12, end: 12 });
    expect(getField(ENTRY_DETAIL, 'dfiAccountNumber')).toMatchObject({ start: 13, end: 29 });
    expect(getField(ENTRY_DETAIL, 'amount')).toMatchObject({ start: 30, end: 39 });
    expect(getField(ENTRY_DETAIL, 'individualName')).toMatchObject({ start: 55, end: 76 });
    expect(getField(ENTRY_DETAIL, 'traceNumber')).toMatchObject({ start: 80, end: 94 });
    expect(getField(BATCH_CONTROL, 'entryAddendaCount')).toMatchObject({ start: 5, end: 10 });
    expect(getField(BATCH_CONTROL, 'entryHash')).toMatchObject({ start: 11, end: 20 });
    expect(getField(BATCH_CONTROL, 'totalDebitAmount')).toMatchObject({ start: 21, end: 32 });
    expect(getField(BATCH_CONTROL, 'totalCreditAmount')).toMatchObject({ start: 33, end: 44 });
    expect(getField(FILE_CONTROL, 'batchCount')).toMatchObject({ start: 2, end: 7 });
    expect(getField(FILE_CONTROL, 'blockCount')).toMatchObject({ start: 8, end: 13 });
    expect(getField(FILE_CONTROL, 'entryAddendaCount')).toMatchObject({ start: 14, end: 21 });
    expect(getField(FILE_CONTROL, 'entryHash')).toMatchObject({ start: 22, end: 31 });
    expect(getField(FILE_CONTROL, 'totalDebitAmount')).toMatchObject({ start: 32, end: 43 });
    expect(getField(FILE_CONTROL, 'totalCreditAmount')).toMatchObject({ start: 44, end: 55 });
  });

  it('extracts fields by position and pads short lines with blanks', () => {
    const line = '9000001000001000000030045567900000000000000000000384666';
    const fields = extractFields(FILE_CONTROL, line);
    expect(fields.batchCount).toBe('000001');
    expect(fields.entryHash).toBe('0045567900');
    expect(fields.totalCreditAmount).toBe('000000384666');
    expect(fields.reserved).toBe(' '.repeat(39));
  });
});

describe('code tables', () => {
  it('maps the common transaction codes', () => {
    expect(getTransactionCode('22')).toMatchObject({ accountType: 'checking', direction: 'credit', kind: 'live' });
    expect(getTransactionCode('27')).toMatchObject({ accountType: 'checking', direction: 'debit', kind: 'live' });
    expect(getTransactionCode('32')).toMatchObject({ accountType: 'savings', direction: 'credit', kind: 'live' });
    expect(getTransactionCode('37')).toMatchObject({ accountType: 'savings', direction: 'debit', kind: 'live' });
    expect(getTransactionCode('23')).toMatchObject({ direction: 'credit', kind: 'prenote' });
    expect(getTransactionCode('28')).toMatchObject({ direction: 'debit', kind: 'prenote' });
    expect(getTransactionCode('33')).toMatchObject({ direction: 'credit', kind: 'prenote' });
    expect(getTransactionCode('38')).toMatchObject({ direction: 'debit', kind: 'prenote' });
    expect(getTransactionCode('42')).toMatchObject({ accountType: 'general-ledger', direction: 'credit' });
    expect(getTransactionCode('47')).toMatchObject({ accountType: 'general-ledger', direction: 'debit' });
    expect(getTransactionCode('52')).toMatchObject({ accountType: 'loan', direction: 'credit' });
    expect(getTransactionCode('55')).toMatchObject({ accountType: 'loan', direction: 'debit' });
    expect(getTransactionCode('25')).toBeUndefined();
    expect(getTransactionCode('99')).toBeUndefined();
  });

  it('has unique codes in every table', () => {
    for (const table of [TRANSACTION_CODES, SEC_CODES, SERVICE_CLASS_CODES]) {
      const list = table.map((t) => t.code);
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('marks only PPD, CCD, WEB and TEL as generatable', () => {
    expect(SEC_CODES.filter((s) => s.support === 'generate').map((s) => s.code)).toEqual(['PPD', 'CCD', 'WEB', 'TEL']);
    expect(SEC_CODES.find((s) => s.code === 'IAT')!.support).toBe('recognised');
  });
});
