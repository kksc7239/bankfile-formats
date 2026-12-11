import { describe, expect, it } from 'vitest';
import { entriesToRows, maskAccountNumber, parseNacha, splitPhysicalLines } from '../src/nacha/index.js';
import { baseLines, gen, baseSpec, baseBatch } from './helpers.js';

describe('splitPhysicalLines', () => {
  it('handles LF, CRLF, CR and a missing final line ending', () => {
    expect(splitPhysicalLines('a\nb\n')).toMatchObject({ lines: ['a', 'b'], lineEnding: 'LF' });
    expect(splitPhysicalLines('a\r\nb\r\n')).toMatchObject({ lines: ['a', 'b'], lineEnding: 'CRLF' });
    expect(splitPhysicalLines('a\rb')).toMatchObject({ lines: ['a', 'b'], lineEnding: 'CR' });
    expect(splitPhysicalLines('a\r\nb\nc')).toMatchObject({ lines: ['a', 'b', 'c'], lineEnding: 'mixed' });
    expect(splitPhysicalLines('a\n\nb')).toMatchObject({ lines: ['a', '', 'b'] });
    expect(splitPhysicalLines('')).toMatchObject({ lines: [], lineEnding: 'none' });
    expect(splitPhysicalLines('abc')).toMatchObject({ lines: ['abc'], lineEnding: 'none' });
  });
  it('strips a byte order mark', () => {
    expect(splitPhysicalLines('﻿a\nb')).toMatchObject({ lines: ['a', 'b'], hadByteOrderMark: true });
  });
  it('splits an unbroken stream into 94-character records', () => {
    const stream = 'A'.repeat(94) + 'B'.repeat(94);
    expect(splitPhysicalLines(stream).lines).toEqual(['A'.repeat(94), 'B'.repeat(94)]);
    expect(splitPhysicalLines(stream + '\r\n').lines).toHaveLength(2);
    // Not a multiple of 94: left alone, so the length error points at the real problem.
    expect(splitPhysicalLines('A'.repeat(100)).lines).toHaveLength(1);
  });
});

describe('parseNacha', () => {
  it('builds the file -> batch -> entry -> addenda structure', () => {
    const parsed = parseNacha(baseLines().join('\r\n') + '\r\n');
    expect(parsed.lineEnding).toBe('CRLF');
    expect(parsed.lineCount).toBe(10);
    expect(parsed.recordCount).toBe(10);
    expect(parsed.lineKinds).toEqual(['1', '5', '6', '6', '7', '6', '8', '9', 'padding', 'padding']);
    expect(parsed.findings).toEqual([]);
    expect(parsed.fileHeader!.fields).toMatchObject({
      immediateDestination: ' 110000000',
      immediateOrigin: '1234567890',
      fileCreationDate: '270113',
      fileCreationTime: '0930',
      fileIdModifier: 'A',
      immediateDestinationName: 'EXAMPLE BANK'.padEnd(23),
    });
    expect(parsed.batches).toHaveLength(1);
    const batch = parsed.batches[0]!;
    expect(batch.secCode).toBe('PPD');
    expect(batch.header.fields).toMatchObject({ serviceClassCode: '220', companyIdentification: '1234567890', effectiveEntryDate: '270115', odfiIdentification: '11000000', batchNumber: '0000001' });
    expect(batch.entries.map((e) => e.line)).toEqual([3, 4, 6]);
    expect(batch.entries[1]!.fields).toMatchObject({
      transactionCode: '32',
      rdfiIdentification: '12345678',
      checkDigit: '0',
      dfiAccountNumber: '2002002'.padEnd(17),
      amount: '0000234567',
      individualName: 'BLAKE SAMPLE'.padEnd(22),
      addendaRecordIndicator: '1',
      traceNumber: '110000000000002',
    });
    expect(batch.entries[1]!.addenda).toHaveLength(1);
    expect(batch.entries[1]!.addenda[0]!.fields.paymentRelatedInformation!.trimEnd()).toBe('JAN BONUS');
    expect(batch.control!.line).toBe(7);
    expect(parsed.fileControl!.line).toBe(8);
    expect(parsed.paddingLines).toEqual([9, 10]);
  });

  it('never throws on arbitrary input', () => {
    const inputs = [
      '',
      '\n',
      'hello world',
      'name,routing,account,amount\nA,1,2,3\n',
      '\u0000\u0001\u0002',
      '9'.repeat(94),
      '6'.repeat(940),
      '5\n6\n7\n8\n9\n1\n',
      '7'.repeat(10) + '\n' + '8',
      'x'.repeat(100000),
    ];
    for (const input of inputs) {
      expect(() => parseNacha(input)).not.toThrow();
    }
    let seed = 7;
    for (let i = 0; i < 300; i++) {
      let s = '';
      const n = 1 + (i % 12);
      for (let l = 0; l < n; l++) {
        seed = (seed * 48271) % 2147483647;
        const type = '15678 9X'[seed % 8]!;
        const len = [94, 94, 94, 93, 95, 0, 10][seed % 7]!;
        s += type + String(seed).repeat(12).slice(0, Math.max(len - 1, 0)) + (seed % 3 === 0 ? '\r\n' : '\n');
      }
      expect(() => parseNacha(s)).not.toThrow();
    }
  });

  it('keeps physical line numbers when blank lines are present', () => {
    const lines = baseLines();
    lines.splice(1, 0, '');
    const parsed = parseNacha(lines.join('\n'));
    expect(parsed.lineKinds[1]).toBe('blank');
    expect(parsed.batches[0]!.header.line).toBe(3);
    expect(parsed.recordCount).toBe(10);
    expect(parsed.lineCount).toBe(11);
  });

  it('selects the IAT and CTX layouts by SEC code', () => {
    const lines = baseLines();
    const iat = parseNacha(lines.map((l, i) => (i === 1 ? l.slice(0, 50) + 'IAT' + l.slice(53) : l)).join('\n'));
    expect(iat.batches[0]!.header.layout).toBe('iatBatchHeader');
    expect(iat.batches[0]!.entries[0]!.layout).toBe('iatEntryDetail');
    const ctx = parseNacha(lines.map((l, i) => (i === 1 ? l.slice(0, 50) + 'CTX' + l.slice(53) : l)).join('\n'));
    expect(ctx.batches[0]!.entries[0]!.layout).toBe('ctxEntryDetail');
  });
});

describe('entriesToRows', () => {
  it('flattens entries with batch context', () => {
    const text = gen(baseSpec({ batches: [baseBatch(), baseBatch({ secCode: 'CCD', companyEntryDescription: 'VENDOR PMT', entries: [{ transactionCode: '27', routingNumber: '123456780', accountNumber: '998877665544', amountCents: 5, name: 'DEBTOR', addenda: 'INV 7' }] })] }));
    const rows = entriesToRows(parseNacha(text));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      line: 3,
      batchNumber: '1',
      secCode: 'PPD',
      companyName: 'EXAMPLE CO',
      companyEntryDescription: 'PAYROLL',
      effectiveEntryDate: '2027-01-15',
      transactionCode: '22',
      transactionMeaning: 'Checking credit (deposit)',
      direction: 'credit',
      name: 'ALEX EXAMPLE',
      routingNumber: '222222226',
      accountNumber: '1001001',
      amountCents: 150000,
      identificationNumber: 'E001',
      traceNumber: '110000000000001',
      addenda: '',
      addendaCount: 0,
    });
    expect(rows[1]).toMatchObject({ addenda: 'JAN BONUS', addendaCount: 1, direction: 'credit', transactionMeaning: 'Savings credit (deposit)' });
    expect(rows[3]).toMatchObject({ batchNumber: '2', secCode: 'CCD', direction: 'debit', amountCents: 5, addenda: 'INV 7' });
  });

  it('masks account numbers to the last four characters', () => {
    expect(maskAccountNumber('998877665544')).toBe('••••••••5544');
    expect(maskAccountNumber('12345')).toBe('•2345');
    expect(maskAccountNumber('1234')).toBe('••••');
    expect(maskAccountNumber('')).toBe('');
  });
});
