import { describe, expect, it } from 'vitest';
import {
  CPA005_BANK_PRESETS,
  CPA005_CODE_RANGES,
  CPA005_CSV_COLUMNS,
  CPA005_DATA_CENTRES,
  CPA005_HEADER_RECORD,
  CPA005_LAYOUTS,
  CPA005_RECORD_LENGTH,
  CPA005_RECORD_TYPES,
  CPA005_SAMPLE_PLANTED_ERRORS,
  CPA005_SEGMENT_LENGTH,
  CPA005_TRAILER_RECORD,
  CPA005_TRANSACTION_CODES,
  CPA005_TRANSACTION_COMMON,
  CPA005_TRANSACTION_SEGMENT,
  cpa005FieldName,
  cpa005RowToCsvCells,
  cpa005SampleCsv,
  cpa005SampleFile,
  cpa005SampleFileWithErrors,
  cpa005SegmentOffset,
  cpa005SegmentPosition,
  cpa005SegmentStart,
  cpa005ToCsv,
  cpa005ToRows,
  cpa005TransactionFields,
  cpa005TransactionTypeLabel,
  cpa005VerdictText,
  dayOfYear,
  daysBetween,
  extractCpa005Fields,
  extractCpa005SegmentFields,
  formatCpa005Date,
  formatCpa005InstitutionId,
  generate,
  generateCpa005,
  getCpa005BankPreset,
  getCpa005CodeRange,
  getCpa005DataCentre,
  getCpa005Field,
  getCpa005RecordType,
  getCpa005TransactionCode,
  isCpa005InstitutionId,
  parse,
  parseCpa005,
  parseCpa005Date,
  splitCpa005InstitutionId,
  splitCpa005Lines,
  toCpa005Text,
  utf8ByteLength,
  validate,
  validateCpa005,
  validateCpa005Spec,
} from '../src/cpa005/index.js';
import { parseDelimited } from '../src/csv/csv.js';
import { BASE_CREDIT_TOTAL, CPA_TODAY, cpaCheck, cpaCodes, cpaFind, cpaGen, cpaLines, cpaSpec, segPos, setCols, setSeg, setTrailer, txn } from './cpa005-helpers.js';

/** Assert exactly one error with the given code, at the given place. */
function expectOnlyError(lines: string[], code: string, line: number, start?: number, end?: number): void {
  const result = cpaCheck(lines);
  const errs = result.findings.filter((f) => f.severity === 'error');
  expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual([`${code}@${line}`]);
  if (start !== undefined) expect(errs[0]).toMatchObject({ start, end });
  expect(result.noErrors).toBe(false);
  expect(errs[0]!.basis).toBe('cpa005-format');
  expect(errs[0]!.message.length).toBeGreaterThan(20);
  expect(errs[0]!.fix.length).toBeGreaterThan(10);
}

/** Assert a warning (and no error) with the given code. */
function expectWarning(lines: string[] | string, code: string, line?: number, start?: number): void {
  const result = cpaCheck(lines);
  expect(cpaCodes(result, 'error')).toEqual([]);
  const f = cpaFind(result, code);
  expect(f.severity).toBe('warning');
  if (line !== undefined) expect(f.line).toBe(line);
  if (start !== undefined) expect(f.start).toBe(start);
  expect(result.noErrors).toBe(true);
}

/** A debit-only version of the base file. */
function debitSpec() {
  return cpaSpec({ transactions: cpaSpec().transactions.map((t) => ({ ...t, recordType: 'D' as const, transactionType: '430' })) });
}

describe('CPA 005 record layouts', () => {
  const spans: Record<string, [number, number]> = { header: [1, 1464], common: [1, 24], segment: [25, 264], trailer: [1, 1464] };
  for (const layout of CPA005_LAYOUTS) {
    it(`${layout.id} covers its positions with no gaps or overlaps`, () => {
      const [first, last] = spans[layout.id]!;
      let next = first;
      for (const f of layout.fields) {
        expect(f.start, `${layout.id}.${f.key} start`).toBe(next);
        expect(f.length).toBe(f.end - f.start + 1);
        expect(f.length).toBeGreaterThan(0);
        next = f.end + 1;
      }
      expect(next - 1).toBe(last);
      expect([layout.start, layout.end]).toEqual([first, last]);
      const keys = layout.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const f of layout.fields) if (f.literal !== undefined) expect(f.literal.length).toBe(f.length);
      for (const f of layout.fields) expect(f.notes.length).toBeGreaterThan(10);
    });
  }

  it('has 24 + 6 x 240 = 1464 characters and numbers the data elements as the standard does', () => {
    expect(24 + 6 * CPA005_SEGMENT_LENGTH).toBe(CPA005_RECORD_LENGTH);
    expect(CPA005_HEADER_RECORD.fields.map((f) => f.number)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(CPA005_TRANSACTION_COMMON.fields.map((f) => f.number)).toEqual(['01', '02', '03']);
    expect(CPA005_TRANSACTION_SEGMENT.fields.map((f) => f.number)).toEqual(Array.from({ length: 18 }, (_, i) => String(i + 4).padStart(2, '0')));
    expect(CPA005_TRAILER_RECORD.fields.map((f) => f.number)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')));
  });

  it('pins the positions published in the standard and the bank guides', () => {
    const pos = (layout: typeof CPA005_HEADER_RECORD, key: string): [number, number, number] => {
      const f = getCpa005Field(layout, key);
      return [f.start, f.end, f.length];
    };
    expect(pos(CPA005_HEADER_RECORD, 'recordCount')).toEqual([2, 10, 9]);
    expect(pos(CPA005_HEADER_RECORD, 'originatorId')).toEqual([11, 20, 10]);
    expect(pos(CPA005_HEADER_RECORD, 'fileCreationNumber')).toEqual([21, 24, 4]);
    expect(pos(CPA005_HEADER_RECORD, 'creationDate')).toEqual([25, 30, 6]);
    expect(pos(CPA005_HEADER_RECORD, 'destinationDataCentre')).toEqual([31, 35, 5]);
    expect(pos(CPA005_HEADER_RECORD, 'communicationArea')).toEqual([36, 55, 20]);
    expect(pos(CPA005_HEADER_RECORD, 'currency')).toEqual([56, 58, 3]);
    expect(pos(CPA005_HEADER_RECORD, 'filler')).toEqual([59, 1464, 1406]);
    expect(pos(CPA005_TRANSACTION_COMMON, 'originationControlData')).toEqual([11, 24, 14]);
    const S = CPA005_TRANSACTION_SEGMENT;
    expect(pos(S, 'transactionType')).toEqual([25, 27, 3]);
    expect(pos(S, 'amount')).toEqual([28, 37, 10]);
    expect(pos(S, 'date')).toEqual([38, 43, 6]);
    expect(pos(S, 'institutionId')).toEqual([44, 52, 9]);
    expect(pos(S, 'accountNumber')).toEqual([53, 64, 12]);
    expect(pos(S, 'itemTraceNumber')).toEqual([65, 86, 22]);
    expect(pos(S, 'storedTransactionType')).toEqual([87, 89, 3]);
    expect(pos(S, 'originatorShortName')).toEqual([90, 104, 15]);
    expect(pos(S, 'payeeName')).toEqual([105, 134, 30]);
    expect(pos(S, 'originatorLongName')).toEqual([135, 164, 30]);
    expect(pos(S, 'userId')).toEqual([165, 174, 10]);
    expect(pos(S, 'crossReference')).toEqual([175, 193, 19]);
    expect(pos(S, 'returnInstitutionId')).toEqual([194, 202, 9]);
    expect(pos(S, 'returnAccountNumber')).toEqual([203, 214, 12]);
    expect(pos(S, 'sundryInformation')).toEqual([215, 229, 15]);
    expect(pos(S, 'filler')).toEqual([230, 251, 22]);
    expect(pos(S, 'settlementCode')).toEqual([252, 253, 2]);
    expect(pos(S, 'invalidDataElementId')).toEqual([254, 264, 11]);
    const Z = CPA005_TRAILER_RECORD;
    expect(pos(Z, 'debitTotalValue')).toEqual([25, 38, 14]);
    expect(pos(Z, 'debitTotalCount')).toEqual([39, 46, 8]);
    expect(pos(Z, 'creditTotalValue')).toEqual([47, 60, 14]);
    expect(pos(Z, 'creditTotalCount')).toEqual([61, 68, 8]);
    expect(pos(Z, 'errorCorrectionETotalValue')).toEqual([69, 82, 14]);
    expect(pos(Z, 'errorCorrectionETotalCount')).toEqual([83, 90, 8]);
    expect(pos(Z, 'errorCorrectionFTotalValue')).toEqual([91, 104, 14]);
    expect(pos(Z, 'errorCorrectionFTotalCount')).toEqual([105, 112, 8]);
    expect(pos(Z, 'filler')).toEqual([113, 1464, 1352]);
  });

  it('places segment n at 25 + 240 x (n - 1)', () => {
    expect([1, 2, 3, 4, 5, 6].map(cpa005SegmentStart)).toEqual([25, 265, 505, 745, 985, 1225]);
    const amount = getCpa005Field(CPA005_TRANSACTION_SEGMENT, 'amount');
    expect(cpa005SegmentPosition(amount, 1)).toEqual({ start: 28, end: 37 });
    expect(cpa005SegmentPosition(amount, 6)).toEqual({ start: 1228, end: 1237 });
    expect(cpa005SegmentOffset(amount)).toEqual({ start: 4, end: 13 });
    const last = getCpa005Field(CPA005_TRANSACTION_SEGMENT, 'invalidDataElementId');
    expect(cpa005SegmentPosition(last, 6).end).toBe(1464);
    expect(cpa005SegmentOffset(last)).toEqual({ start: 230, end: 240 });
  });

  it('names the fields per record type', () => {
    const S = CPA005_TRANSACTION_SEGMENT;
    expect(cpa005FieldName(getCpa005Field(S, 'date'), 'C')).toBe('Date Funds to be Available');
    expect(cpa005FieldName(getCpa005Field(S, 'date'), 'D')).toBe('Due Date');
    expect(cpa005FieldName(getCpa005Field(S, 'payeeName'), 'D')).toBe('Payor Name');
    expect(cpa005FieldName(getCpa005Field(S, 'accountNumber'), 'J')).toBe('Payor Account No.');
    expect(cpa005FieldName(getCpa005Field(S, 'filler'), 'E')).toBe('Stored Item Trace No.');
    expect(cpa005FieldName(getCpa005Field(S, 'returnAccountNumber'), 'I')).toBe('Original Account Number');
    expect(cpa005FieldName(getCpa005Field(S, 'amount'), 'D')).toBe('Amount');
    expect(cpa005FieldName(getCpa005Field(S, 'date'))).toBe('Date Funds to be Available');
    const d = cpa005TransactionFields('D');
    expect(d).toHaveLength(21);
    expect(d.map((f) => f.number)).toEqual(Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(d.find((f) => f.key === 'date')!.name).toBe('Due Date');
    expect(() => getCpa005Field(S, 'nope')).toThrow();
  });

  it('extracts fields from a record and from each segment', () => {
    const lines = cpaLines();
    const header = extractCpa005Fields(CPA005_HEADER_RECORD, lines[0]!);
    expect(header.originatorId).toBe('EXAMPLE001');
    expect(header.fileCreationNumber).toBe('0042');
    expect(header.currency).toBe('CAD');
    const seg2 = extractCpa005SegmentFields(lines[1]!, 2);
    expect(seg2.amount).toBe('0000234567');
    expect(seg2.payeeName!.trim()).toBe('BLAKE SAMPLE');
    expect(extractCpa005SegmentFields('C', 6).amount).toBe(' '.repeat(10));
    expect(extractCpa005Fields(CPA005_TRAILER_RECORD, 'Z').filler).toHaveLength(1352);
  });
});

describe('CPA 005 code tables', () => {
  it('lists every transaction code once, in ascending order, below 900', () => {
    const codes = CPA005_TRANSACTION_CODES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect([...codes].sort()).toEqual(codes);
    for (const c of CPA005_TRANSACTION_CODES) {
      expect(c.code).toMatch(/^\d{3}$/);
      expect(Number(c.code)).toBeLessThan(900);
      expect(Number(c.code)).toBeGreaterThanOrEqual(200);
      expect(c.name.length).toBeGreaterThan(2);
    }
    expect(codes.length).toBe(150);
  });

  it('knows the common codes and the debit-only ones', () => {
    expect(getCpa005TransactionCode('200')).toMatchObject({ name: 'Payroll Deposit', category: 'pre-authorized', debitOnly: false });
    expect(getCpa005TransactionCode('430')!.name).toBe('Bill Payment');
    expect(getCpa005TransactionCode('460')!.name).toBe('Accounts Payable');
    expect(getCpa005TransactionCode('700')!.category).toBe('commercial-pad');
    expect(getCpa005TransactionCode('731')).toBeDefined();
    expect(getCpa005TransactionCode('308')!.category).toBe('federal-government');
    expect(getCpa005TransactionCode('617')!.category).toBe('provincial-government');
    expect(CPA005_TRANSACTION_CODES.filter((c) => c.debitOnly).map((c) => c.code)).toEqual(['319', '650']);
    for (const missing of ['199', '208', '299', '329', '454', '618', '649', '651', '732', '750', '900', '20', '', 'abc']) {
      expect(getCpa005TransactionCode(missing), missing).toBeUndefined();
    }
  });

  it('covers 000-999 with ranges that do not overlap', () => {
    let next = 0;
    for (const r of CPA005_CODE_RANGES) {
      expect(r.from).toBe(next);
      next = r.to + 1;
    }
    expect(next).toBe(1000);
    expect(getCpa005CodeRange('200')!.restricted).toBe(false);
    expect(getCpa005CodeRange('310')!.label).toMatch(/Federal/);
    expect(getCpa005CodeRange('605')!.restricted).toBe(true);
    expect(getCpa005CodeRange('800')!.label).toMatch(/Internal/);
    expect(getCpa005CodeRange('905')!.label).toMatch(/Return/);
    expect(getCpa005CodeRange('9x5')).toBeUndefined();
    for (const c of CPA005_TRANSACTION_CODES) expect(getCpa005CodeRange(c.code), c.code).toBeDefined();
  });

  it('describes record types, data centres and presets', () => {
    expect(CPA005_RECORD_TYPES.map((r) => r.type)).toEqual(['A', 'C', 'D', 'E', 'F', 'I', 'J', 'Z']);
    expect(getCpa005RecordType('C')).toMatchObject({ direction: 'credit', totals: 'credit', fullyValidated: true });
    expect(getCpa005RecordType('D')).toMatchObject({ direction: 'debit', totals: 'debit', fullyValidated: true });
    expect(getCpa005RecordType('E')).toMatchObject({ direction: 'debit', totals: 'errorCorrectionE', fullyValidated: false });
    expect(getCpa005RecordType('F')).toMatchObject({ direction: 'credit', totals: 'errorCorrectionF', fullyValidated: false });
    expect(getCpa005RecordType('I')).toMatchObject({ direction: 'credit', totals: 'credit' });
    expect(getCpa005RecordType('J')).toMatchObject({ direction: 'debit', totals: 'debit' });
    expect(getCpa005RecordType('S')).toBeUndefined();
    expect(getCpa005DataCentre('00320')).toMatchObject({ institution: 'RBC', location: 'Toronto' });
    expect(getCpa005DataCentre('86900')!.institution).toBe('Central 1');
    expect(getCpa005DataCentre('12345')).toBeUndefined();
    for (const d of CPA005_DATA_CENTRES) expect(d.code).toMatch(/^\d{5}$/);
    expect(CPA005_BANK_PRESETS.map((p) => p.id)).toEqual(['standard', 'rbc', 'central1']);
    expect(getCpa005BankPreset('rbc')).toMatchObject({ trailerFiller: 'zeros', invalidDataElement: 'spaces' });
    expect(getCpa005BankPreset('central1')).toMatchObject({ lineEnding: 'CRLF', returnAccountRequired: true });
    expect(getCpa005BankPreset('other')).toBeUndefined();
    expect(cpa005TransactionTypeLabel('200')).toBe('Payroll Deposit');
    expect(cpa005TransactionTypeLabel('901')).toMatch(/^Return: /);
    expect(cpa005TransactionTypeLabel('   ')).toMatch(/Blank/);
    expect(cpa005TransactionTypeLabel('208')).toBe('Unknown transaction code');
  });
});

describe('CPA 005 field helpers', () => {
  it('parses 0YYDDD dates', () => {
    expect(parseCpa005Date('030015')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseCpa005Date('030001')).toEqual({ year: 2030, month: 1, day: 1 });
    expect(parseCpa005Date('030365')).toEqual({ year: 2030, month: 12, day: 31 });
    expect(parseCpa005Date('030059')).toEqual({ year: 2030, month: 2, day: 28 });
    expect(parseCpa005Date('030060')).toEqual({ year: 2030, month: 3, day: 1 });
    expect(parseCpa005Date('028060')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseCpa005Date('028366')).toEqual({ year: 2028, month: 12, day: 31 });
    // The standard's own illustration: day 274 of 2023 is 1 October.
    expect(parseCpa005Date('023274')).toEqual({ year: 2023, month: 10, day: 1 });
  });

  it('rejects what is not a 0YYDDD date', () => {
    for (const bad of ['030366', '030000', '030999', '130015', '300115', '30015', '0300150', '03O015', '      ', '', '0-0015']) {
      expect(parseCpa005Date(bad), bad).toBeNull();
    }
  });

  it('round-trips every day of a leap year and of a common year', () => {
    for (const year of [2028, 2030]) {
      let count = 0;
      for (let month = 1; month <= 12; month++) {
        for (let day = 1; day <= 31; day++) {
          const probe = new Date(Date.UTC(year, month - 1, day));
          if (probe.getUTCMonth() !== month - 1) continue;
          count++;
          const date = { year, month, day };
          expect(dayOfYear(date)).toBe(count);
          const text = formatCpa005Date(date);
          expect(text).toBe(`0${String(year % 100)}${String(count).padStart(3, '0')}`);
          expect(parseCpa005Date(text)).toEqual(date);
        }
      }
      expect(count).toBe(year === 2028 ? 366 : 365);
    }
    expect(() => formatCpa005Date({ year: 1999, month: 1, day: 1 })).toThrow(RangeError);
    expect(() => formatCpa005Date({ year: 2100, month: 1, day: 1 })).toThrow(RangeError);
  });

  it('counts days between dates', () => {
    expect(daysBetween({ year: 2030, month: 1, day: 14 }, { year: 2030, month: 1, day: 15 })).toBe(1);
    expect(daysBetween({ year: 2030, month: 1, day: 15 }, { year: 2030, month: 1, day: 14 })).toBe(-1);
    expect(daysBetween({ year: 2029, month: 12, day: 31 }, { year: 2030, month: 1, day: 1 })).toBe(1);
    expect(daysBetween({ year: 2028, month: 1, day: 1 }, { year: 2029, month: 1, day: 1 })).toBe(366);
    expect(daysBetween({ year: 2030, month: 3, day: 1 }, { year: 2030, month: 3, day: 1 })).toBe(0);
  });

  it('checks and builds institution identification numbers', () => {
    expect(isCpa005InstitutionId('099900011')).toBe(true);
    expect(isCpa005InstitutionId('000100001')).toBe(true);
    for (const bad of ['199900011', '000000011', '09990001', '0999000111', '0999 0011', '00022-999', '']) expect(isCpa005InstitutionId(bad), bad).toBe(false);
    expect(formatCpa005InstitutionId('999', '00011')).toBe('099900011');
    expect(formatCpa005InstitutionId('000', '00011')).toBeNull();
    expect(formatCpa005InstitutionId('99', '00011')).toBeNull();
    expect(formatCpa005InstitutionId('999', '0011')).toBeNull();
    expect(splitCpa005InstitutionId('099900011')).toEqual({ institution: '999', transit: '00011' });
    expect(splitCpa005InstitutionId('0999')).toBeNull();
  });

  it('folds text to ASCII and measures UTF-8 bytes', () => {
    expect(toCpa005Text('Zoé  Bélanger')).toBe('Zoe Belanger');
    expect(toCpa005Text('  O’Neil – Co\t')).toBe("O'Neil - Co");
    expect(toCpa005Text('株式会社')).toBeNull();
    expect(toCpa005Text('')).toBe('');
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
    // The case the format is known for: one accented letter makes a 1464-character record 1465 bytes.
    expect(utf8ByteLength('é'.padEnd(CPA005_RECORD_LENGTH, ' '))).toBe(1465);
  });
});

describe('parseCpa005: clean input', () => {
  it('reads the base file', () => {
    const parsed = parseCpa005(cpaGen());
    expect(parsed.findings).toEqual([]);
    expect(parsed).toMatchObject({ lineEnding: 'CRLF', lineCount: 4, recordCount: 4, variant: 'cpa005-1464', supported: true, routingLine: null });
    expect(parsed.lineKinds).toEqual(['A', 'C', 'C', 'Z']);
    expect(parsed.header).toMatchObject({ line: 1, ordinal: 1, type: 'A' });
    expect(parsed.header!.fields.creationDate).toBe('030014');
    expect(parsed.trailer).toMatchObject({ line: 4, ordinal: 4, type: 'Z' });
    expect(parsed.transactions.map((r) => [r.line, r.ordinal, r.type])).toEqual([[2, 2, 'C'], [3, 3, 'C']]);
    expect(parsed.transactions[0]!.segments.map((s) => s.blank)).toEqual([false, false, false, false, false, false]);
    expect(parsed.transactions[1]!.segments.map((s) => s.blank)).toEqual([false, true, true, true, true, true]);
    const seg = parsed.transactions[0]!.segments[2]!;
    expect(seg).toMatchObject({ index: 3, start: 505, end: 744, zeroFilled: false });
    expect(seg.text).toHaveLength(240);
    expect(seg.fields.amount).toBe('0000000099');
    expect(seg.fields.institutionId).toBe('099900033');
    expect(parsed.transactions[0]!.fields.originationControlData).toBe('EXAMPLE0010042');
    expect(parsed.header!.segments).toEqual([]);
  });

  it('is exported as parse, validate and generate too', () => {
    expect(parse).toBe(parseCpa005);
    expect(validate).toBe(validateCpa005);
    expect(generate).toBe(generateCpa005);
  });

  it('accepts LF, CRLF and no terminator, and reports which', () => {
    for (const [ending, eol] of [['CRLF', '\r\n'], ['LF', '\n'], ['none', '']] as const) {
      const text = cpaGen(cpaSpec(), { lineEnding: ending });
      expect(text.length).toBe(4 * 1464 + 4 * eol.length);
      const result = validateCpa005(text, { today: CPA_TODAY });
      expect(cpaCodes(result, 'error'), ending).toEqual([]);
      expect(cpaCodes(result, 'warning'), ending).toEqual([]);
      expect(result.summary.lineEnding).toBe(ending);
      expect(cpaFind(result, 'LINE_ENDING')).toMatchObject({ severity: 'info', value: ending, basis: 'bank-practice' });
      expect(result.summary.transactionCount).toBe(7);
    }
  });

  it('reads an unbroken stream with or without a final line ending', () => {
    const stream = cpaLines().join('');
    expect(splitCpa005Lines(stream).lines).toHaveLength(4);
    expect(splitCpa005Lines(stream + '\r\n').lines).toHaveLength(4);
    expect(splitCpa005Lines(stream)).toMatchObject({ lineEnding: 'none', unevenStream: false, hadByteOrderMark: false });
    expect(parseCpa005(stream).lineKinds).toEqual(['A', 'C', 'C', 'Z']);
  });

  it('skips a transmission routing line before the header', () => {
    const routing = '$$AA01CPA1464[PROD[NL$$';
    const text = routing + '\r\n' + cpaGen();
    const result = validateCpa005(text, { today: CPA_TODAY });
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(cpaFind(result, 'ROUTING_LINE')).toMatchObject({ severity: 'info', line: 1, basis: 'bank-practice', value: routing });
    const parsed = parseCpa005(text);
    expect(parsed.routingLine).toEqual({ line: 1, text: routing });
    expect(parsed.lineKinds).toEqual(['routing', 'A', 'C', 'C', 'Z']);
    expect(parsed.recordCount).toBe(4);
    expect(parsed.header!.line).toBe(2);
    expect(result.summary.hasRoutingLine).toBe(true);
    // In a stream without line breaks the routing line is cut off at its closing $$.
    const stream = parseCpa005(routing + cpaLines().join(''));
    expect(stream.lineKinds).toEqual(['routing', 'A', 'C', 'C', 'Z']);
    expect(stream.findings.map((f) => f.code)).toEqual(['ROUTING_LINE']);
  });
});

describe('parseCpa005: broken structure', () => {
  it('reports an empty file', () => {
    for (const empty of ['', '\n', '   \r\n  \r\n', '﻿']) {
      const result = validateCpa005(empty, { today: CPA_TODAY });
      expect(cpaCodes(result, 'error'), JSON.stringify(empty)).toContain('EMPTY_FILE');
      expect(result.noErrors).toBe(false);
      expect(result.summary.transactionCount).toBe(0);
    }
    expect(cpaCodes(validateCpa005('$$ROUTE$$\r\n', { today: CPA_TODAY }), 'error')).toEqual(['EMPTY_FILE']);
  });

  it('reports a record that is too short once, and reads the missing positions as blank', () => {
    // Trailing spaces stripped from every record, as editors and email programs do.
    const trimmed = cpaLines().map((l) => l.trimEnd());
    const result = cpaCheck(trimmed);
    const errs = result.findings.filter((f) => f.severity === 'error');
    expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual(['RECORD_LENGTH@1', 'RECORD_LENGTH@3', 'RECORD_LENGTH@4']);
    expect(errs[0]).toMatchObject({ start: 59, end: 1464, value: '58 characters' });
    expect(errs[0]!.message).toMatch(/exactly 1464/);
    expect(result.summary.transactionCount).toBe(7);
    expect(result.summary.totalCreditCents).toBe(BASE_CREDIT_TOTAL);
  });

  it('reports a record that is too long', () => {
    const lines = cpaLines();
    lines[1] = lines[1]! + 'X';
    expectOnlyError(lines, 'RECORD_LENGTH', 2, 1465, 1465);
    expect(cpaFind(cpaCheck(lines), 'RECORD_LENGTH').message).toMatch(/UTF-8/);
  });

  it('tolerates whitespace after position 1464 with a warning', () => {
    const lines = cpaLines();
    lines[0] = lines[0]! + '   ';
    lines[3] = lines[3]! + ' ';
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaFind(result, 'TRAILING_WHITESPACE')).toMatchObject({ severity: 'warning', line: 1, start: 1465, value: '2 record(s)' });
  });

  it('warns about a byte order mark, mixed and CR line endings and trailing blank lines', () => {
    expectWarning('﻿' + cpaGen(), 'BYTE_ORDER_MARK', 1);
    const lines = cpaLines();
    expectWarning(`${lines[0]}\r\n${lines[1]}\n${lines[2]}\r\n${lines[3]}\r\n`, 'MIXED_LINE_ENDINGS');
    expectWarning(lines.join('\r'), 'CR_LINE_ENDINGS');
    expectWarning(cpaGen() + '\r\n\r\n', 'TRAILING_BLANK_LINES', 5);
    expect(cpaCodes(cpaCheck(cpaGen()), 'warning')).toEqual([]);
  });

  it('reports a blank line inside the file', () => {
    const lines = cpaLines();
    expectOnlyError([lines[0]!, '', lines[1]!, lines[2]!, lines[3]!], 'BLANK_LINE', 2);
    expectOnlyError(['', ...lines], 'BLANK_LINE', 1);
  });

  it('reports an unknown record type, and names notice-of-change and lower-case types', () => {
    const lines = cpaLines();
    const withX = setCols(lines, 2, 1, 'X');
    const result = cpaCheck(withX);
    expect(cpaCodes(result, 'error')).toContain('UNKNOWN_RECORD_TYPE');
    expect(cpaFind(result, 'UNKNOWN_RECORD_TYPE')).toMatchObject({ line: 2, start: 1, end: 1, value: 'X' });
    expect(parseCpa005(withX.join('\n')).lineKinds).toEqual(['A', 'unknown', 'C', 'Z']);
    expect(cpaFind(cpaCheck(setCols(lines, 2, 1, 'S')), 'UNKNOWN_RECORD_TYPE').message).toMatch(/notice-of-change/);
    expect(cpaFind(cpaCheck(setCols(lines, 2, 1, 'c')), 'UNKNOWN_RECORD_TYPE').message).toMatch(/upper-case/);
  });

  it('reports a missing header', () => {
    const lines = cpaLines().slice(1);
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual(['MISSING_HEADER']);
    expect(cpaFind(result, 'MISSING_HEADER')).toMatchObject({ line: 1, start: 1, end: 1, value: 'C' });
    // Only a trailer: MISSING_HEADER is still reported once.
    expect(cpaCodes(cpaCheck([cpaLines()[3]!]), 'error').filter((c) => c === 'MISSING_HEADER')).toHaveLength(1);
  });

  it('reports a missing trailer', () => {
    const lines = cpaLines().slice(0, 3);
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual(['MISSING_TRAILER']);
    expect(cpaFind(result, 'MISSING_TRAILER').line).toBe(3);
  });

  it('reports a second header and a header that is not first', () => {
    const lines = cpaLines();
    const twoHeaders = cpaCheck([lines[0]!, lines[0]!, lines[1]!, lines[2]!, lines[3]!]);
    expect(cpaCodes(twoHeaders, 'error')).toContain('DUPLICATE_HEADER');
    expect(cpaFind(twoHeaders, 'DUPLICATE_HEADER').line).toBe(2);
    const late = cpaCheck([lines[1]!, lines[0]!, lines[2]!, lines[3]!]);
    expect(cpaCodes(late, 'error')).toEqual(expect.arrayContaining(['MISSING_HEADER', 'HEADER_NOT_FIRST']));
  });

  it('reports records after the trailer once and does not count them', () => {
    const lines = cpaLines();
    const result = cpaCheck([...lines, lines[1]!, lines[2]!]);
    expect(cpaCodes(result, 'error')).toEqual(['RECORD_AFTER_TRAILER']);
    expect(cpaFind(result, 'RECORD_AFTER_TRAILER').line).toBe(5);
    expect(result.summary.transactionCount).toBe(7);
    const joined = cpaCheck([...lines, ...lines]);
    expect(cpaCodes(joined, 'error')).toEqual(['RECORD_AFTER_TRAILER']);
    expect(cpaFind(joined, 'RECORD_AFTER_TRAILER').message).toMatch(/two files were joined/);
  });

  it('reports a stream whose length is not a whole number of records', () => {
    const stream = cpaLines().join('');
    const result = validateCpa005(stream.slice(0, -3), { today: CPA_TODAY });
    expect(cpaCodes(result, 'error')).toEqual(expect.arrayContaining(['STREAM_LENGTH', 'RECORD_LENGTH']));
    expect(splitCpa005Lines(stream.slice(0, -3)).unevenStream).toBe(true);
  });

  it('warns about characters outside plain ASCII and says how many bytes the record would take', () => {
    const lines = setSeg(cpaLines(), 2, 1, 81, 'ZOÉ BÉLANGER');
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual([]);
    const f = cpaFind(result, 'NON_ASCII_CHARACTER');
    expect(f).toMatchObject({ severity: 'warning', line: 2, start: segPos(1, 83), value: 'U+00C9', basis: 'bank-practice' });
    expect(f.message).toMatch(/2 characters/);
    expect(f.message).toMatch(/1466 bytes/);
    const tab = cpaFind(cpaCheck(setSeg(cpaLines(), 2, 1, 85, '\t')), 'NON_ASCII_CHARACTER');
    expect(tab.message).toMatch(/control character/);
    expect(tab.value).toBe('U+0009');
  });
});

describe('unsupported variants are detected, not guessed', () => {
  const expectUnsupported = (text: string, variant: string, value: string): void => {
    const result = validateCpa005(text, { today: CPA_TODAY });
    expect(result.supported).toBe(false);
    expect(result.noErrors).toBe(false);
    expect(result.summary.variant).toBe(variant);
    expect(result.summary.supported).toBe(false);
    expect(result.findings.map((f) => f.code)).toEqual(['UNSUPPORTED_VARIANT']);
    expect(result.findings[0]).toMatchObject({ severity: 'warning', basis: 'tool', value });
    expect(result.findings[0]!.message).toMatch(/Nothing in the file was checked/);
    expect(result.verdict).toMatch(/not checked/);
    expect(result.summary.transactionCount).toBe(0);
    const parsed = parseCpa005(text);
    expect(parsed.header).toBeNull();
    expect(parsed.transactions).toEqual([]);
  };

  it('1484-character records', () => {
    const wide = cpaLines().map((l) => l + ' '.repeat(19) + 'X');
    expect(wide[0]).toHaveLength(1484);
    expectUnsupported(wide.join('\r\n') + '\r\n', 'unsupported-1484', '1484 characters');
    expectUnsupported(wide.join(''), 'unsupported-1484', '1484 characters');
    expectUnsupported('$$AA01CPA1484[PROD[NL$$\n' + wide.join('\n'), 'unsupported-1484', '1484 characters');
  });

  it('80-character lines', () => {
    const wrapped: string[] = [];
    for (const record of cpaLines()) for (let i = 0; i < record.length; i += 80) wrapped.push(record.slice(i, i + 80).padEnd(80, ' '));
    expectUnsupported(wrapped.join('\r\n') + '\r\n', 'unsupported-80', '80 characters');
  });

  it('EBCDIC bytes', () => {
    // "A000000001" in EBCDIC, one character per byte, followed by EBCDIC spaces.
    const ebcdic = 'Á' + 'ð'.repeat(8) + 'ñ' + '@'.repeat(1454);
    expectUnsupported(ebcdic + ebcdic, 'unsupported-ebcdic', 'EBCDIC');
  });

  it('does not mistake damaged 1464-character files for a variant', () => {
    expect(parseCpa005(cpaLines().map((l) => l.trimEnd()).join('\n')).supported).toBe(true);
    const oneLong = cpaLines();
    oneLong[1] = oneLong[1]! + 'X'.repeat(20);
    expect(parseCpa005(oneLong.join('\n')).supported).toBe(true);
    expect(parseCpa005('A'.padEnd(80, ' ')).supported).toBe(true);
  });
});

describe('validateCpa005: the base file', () => {
  it('has no errors and no warnings, and summarises the file', () => {
    const result = cpaCheck(cpaLines());
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(cpaCodes(result).sort()).toEqual(['INSTITUTION_NOT_VERIFIED', 'LINE_ENDING']);
    expect(result).toMatchObject({ noErrors: true, supported: true, counts: { error: 0, warning: 0, info: 2 } });
    expect(result.verdict).toMatch(/^No format errors found\./);
    expect(result.verdict).not.toMatch(/accept/i);
    expect(result.summary).toMatchObject({
      lineEnding: 'CRLF',
      variant: 'cpa005-1464',
      recordCount: 4,
      originatorId: 'EXAMPLE001',
      fileCreationNumber: '0042',
      creationDate: '2030-01-14',
      destinationDataCentre: '99999',
      destinationDataCentreName: '',
      currency: 'CAD',
      transactionCount: 7,
      creditCount: 7,
      debitCount: 0,
      totalCreditCents: BASE_CREDIT_TOTAL,
      totalDebitCents: 0,
      otherTransactionCount: 0,
      paymentDates: ['2030-01-15'],
      transactionTypes: ['200'],
      originatorShortNames: ['EXAMPLE CO'],
      originatorLongNames: ['EXAMPLE COMPANY LTD'],
      recordTypeCounts: { A: 1, C: 2, D: 0, E: 0, F: 0, I: 0, J: 0, Z: 1 },
    });
    expect(result.summary.computed.credit).toEqual({ count: 7, valueCents: BASE_CREDIT_TOTAL, valueComputable: true });
  });

  it('accepts a parsed file as well as text, and names a published data centre', () => {
    const text = cpaGen(cpaSpec({ destinationDataCentre: '00320' }));
    const fromParsed = validateCpa005(parseCpa005(text), { today: CPA_TODAY });
    expect(fromParsed.findings).toEqual(validateCpa005(text, { today: CPA_TODAY }).findings);
    expect(fromParsed.summary.destinationDataCentreName).toBe('RBC, Toronto');
  });

  it('uses the local date when none is given', () => {
    expect(() => validateCpa005(cpaGen())).not.toThrow();
  });

  it('sorts findings by severity, then by position in the file', () => {
    let lines = setSeg(cpaLines(), 2, 5, 4, '0000000000');
    lines = setCols(lines, 1, 56, 'XXX');
    lines = setSeg(lines, 3, 1, 111, ' '.repeat(30));
    const result = cpaCheck(lines);
    const order = result.findings.map((f) => f.severity);
    expect(order).toEqual([...order].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));
    const errors = result.findings.filter((f) => f.severity === 'error');
    expect(errors.map((f) => f.line)).toEqual([...errors.map((f) => f.line)].sort((a, b) => (a ?? 0) - (b ?? 0)));
  });

  it('words the verdict by counts', () => {
    expect(cpa005VerdictText({ error: 1, warning: 0, info: 0 })).toBe('1 format error found. Fix the errors before sending this file to your bank.');
    expect(cpa005VerdictText({ error: 2, warning: 1, info: 0 })).toMatch(/^2 format errors found and 1 warning\./);
    expect(cpa005VerdictText({ error: 0, warning: 3, info: 0 })).toMatch(/^No format errors found, with 3 warnings to review\./);
    expect(cpa005VerdictText({ error: 0, warning: 0, info: 9 })).toMatch(/Your bank or credit union applies its own/);
  });
});

describe('validateCpa005: record counts and control data', () => {
  it('RECORD_COUNT_SEQUENCE: header must be 1', () => {
    expectOnlyError(setCols(cpaLines(), 1, 2, '000000000'), 'RECORD_COUNT_SEQUENCE', 1, 2, 10);
  });

  it('RECORD_COUNT_SEQUENCE: a wrong count is reported once, with the value to use', () => {
    const lines = setCols(cpaLines(), 3, 2, '000000007');
    expectOnlyError(lines, 'RECORD_COUNT_SEQUENCE', 3, 2, 10);
    const f = cpaFind(cpaCheck(lines), 'RECORD_COUNT_SEQUENCE');
    expect(f.fix).toBe('Set positions 2-10 to 000000003.');
    expect(f.message).toMatch(/counts records, not transactions/);
  });

  it('RECORD_COUNT_SEQUENCE: a removed record is reported once, at the gap', () => {
    const many = cpaLines(cpaSpec({ transactions: Array.from({ length: 30 }, () => txn()) }));
    expect(many).toHaveLength(7);
    const removed = [...many.slice(0, 2), ...many.slice(3)];
    const errs = cpaCheck(setTrailer(removed, { creditCount: 24, creditValue: 24 * 150000 })).findings.filter((f) => f.severity === 'error');
    expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual(['RECORD_COUNT_SEQUENCE@3']);
  });

  it('RECORD_COUNT_SEQUENCE: the count is of records, so the trailer of a 30-transaction file says 7', () => {
    const many = cpaLines(cpaSpec({ transactions: Array.from({ length: 30 }, () => txn()) }));
    expect(many.map((l) => l.slice(1, 10))).toEqual(['000000001', '000000002', '000000003', '000000004', '000000005', '000000006', '000000007']);
    expectOnlyError(setCols(many, 7, 2, '000000032'), 'RECORD_COUNT_SEQUENCE', 7, 2, 10);
  });

  it('FIELD_NOT_NUMERIC: record count', () => {
    expectOnlyError(setCols(cpaLines(), 2, 2, '       2 '), 'FIELD_NOT_NUMERIC', 2, 2, 10);
    expectOnlyError(setCols(cpaLines(), 4, 2, '00000000X'), 'FIELD_NOT_NUMERIC', 4, 2, 10);
  });

  it('ORIGINATION_CONTROL_DATA: transaction records and trailer repeat header positions 11-24', () => {
    expectOnlyError(setCols(cpaLines(), 2, 11, 'EXAMPLE0010043'), 'ORIGINATION_CONTROL_DATA', 2, 11, 24);
    expectOnlyError(setCols(cpaLines(), 4, 11, 'OTHER00001'), 'ORIGINATION_CONTROL_DATA', 4, 11, 24);
    const f = cpaFind(cpaCheck(setCols(cpaLines(), 3, 21, '0001')), 'ORIGINATION_CONTROL_DATA');
    expect(f.fix).toBe('Set positions 11-24 of this record to "EXAMPLE0010042".');
    expect(f.value).toBe('EXAMPLE0010001');
  });
});

describe('validateCpa005: header rules', () => {
  it('ORIGINATOR_ID_BLANK and ORIGINATOR_ID_LEADING_ZEROS are warnings', () => {
    const blank = cpaLines(cpaSpec()).map((l, i) => (i === 0 ? l : l)).map((l) => l.slice(0, 10) + ' '.repeat(10) + l.slice(20));
    expectWarning(blank, 'ORIGINATOR_ID_BLANK', 1, 11);
    const zeros = cpaLines().map((l) => l.slice(0, 10) + '0000012345' + l.slice(20));
    expectWarning(zeros, 'ORIGINATOR_ID_LEADING_ZEROS', 1, 11);
    const four = cpaLines().map((l) => l.slice(0, 10) + '0000123456' + l.slice(20)).map((l) => (l.startsWith('C') ? setSegAll(l, 141, '0000123456') : l));
    expect(cpaCodes(cpaCheck(four), 'warning')).toEqual([]);
  });

  it('file creation number: TEST is a note, 0000 a warning, other text an error', () => {
    const withFcn = (fcn: string): string[] => cpaLines().map((l) => l.slice(0, 20) + fcn + l.slice(24));
    const test = cpaCheck(withFcn('TEST'));
    expect(cpaCodes(test, 'error')).toEqual([]);
    expect(cpaFind(test, 'FILE_CREATION_NUMBER_TEST')).toMatchObject({ severity: 'info', basis: 'bank-practice', start: 21, end: 24 });
    expectWarning(withFcn('0000'), 'FILE_CREATION_NUMBER_ZERO', 1, 21);
    expectOnlyError(withFcn('00A1'), 'FIELD_NOT_NUMERIC', 1, 21, 24);
    expect(cpaCodes(cpaCheck(withFcn('9999')), 'warning')).toEqual([]);
  });

  it('INVALID_DATE and FIELD_NOT_NUMERIC: creation date', () => {
    expectOnlyError(setCols(cpaLines(), 1, 25, '030366'), 'INVALID_DATE', 1, 25, 30);
    expectOnlyError(setCols(cpaLines(), 1, 25, '300114'), 'INVALID_DATE', 1, 25, 30);
    expectOnlyError(setCols(cpaLines(), 1, 25, '03O014'), 'FIELD_NOT_NUMERIC', 1, 25, 30);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 25, '030366')), 'INVALID_DATE').message).toMatch(/leap year/);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 25, '300114')), 'INVALID_DATE').message).toMatch(/YYMMDD/);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 25, '030000')), 'INVALID_DATE').message).toMatch(/000/);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 25, '030400')), 'INVALID_DATE').message).toMatch(/does not exist/);
  });

  it('CREATION_DATE_OLD: more than seven days before today', () => {
    const lines = cpaLines();
    expect(cpaCodes(cpaCheck(lines, { year: 2030, month: 1, day: 21 }), 'warning')).toEqual([]);
    const result = cpaCheck(lines, { year: 2030, month: 1, day: 22 });
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaFind(result, 'CREATION_DATE_OLD')).toMatchObject({ severity: 'warning', line: 1, start: 25, end: 30 });
    // A creation date after "today" (a file prepared ahead, or another time zone) is not flagged.
    expect(cpaCodes(cpaCheck(lines, { year: 2029, month: 12, day: 1 }), 'warning')).toEqual([]);
  });

  it('FIELD_NOT_NUMERIC: destination data centre', () => {
    expectOnlyError(setCols(cpaLines(), 1, 31, '     '), 'FIELD_NOT_NUMERIC', 1, 31, 35);
    expectOnlyError(setCols(cpaLines(), 1, 31, '8690O'), 'FIELD_NOT_NUMERIC', 1, 31, 35);
  });

  it('COMMUNICATION_AREA_USED is a note', () => {
    const result = cpaCheck(setCols(cpaLines(), 1, 36, 'AGREED WITH BANK'));
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(cpaFind(result, 'COMMUNICATION_AREA_USED')).toMatchObject({ severity: 'info', start: 36, end: 55 });
  });

  it('INVALID_CURRENCY is an error; a blank currency is a warning', () => {
    expectOnlyError(setCols(cpaLines(), 1, 56, 'EUR'), 'INVALID_CURRENCY', 1, 56, 58);
    expectOnlyError(setCols(cpaLines(), 1, 56, 'cad'), 'INVALID_CURRENCY', 1, 56, 58);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 56, 'cad')), 'INVALID_CURRENCY').message).toMatch(/upper case/);
    expectWarning(setCols(cpaLines(), 1, 56, '   '), 'CURRENCY_BLANK', 1, 56);
    expect(cpaFind(cpaCheck(setCols(cpaLines(), 1, 56, '   ')), 'CURRENCY_BLANK').basis).toBe('bank-practice');
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec({ currency: 'USD' }))), 'warning')).toEqual([]);
    expect(cpaCheck(cpaLines(cpaSpec({ currency: 'USD' }))).summary.currency).toBe('USD');
  });

  it('RESERVED_NOT_BLANK: header filler', () => {
    expectWarning(setCols(cpaLines(), 1, 100, 'X'), 'RESERVED_NOT_BLANK', 1, 100);
  });
});

/** Write a value at the same segment offset in every used segment of one record. */
function setSegAll(line: string, offset: number, value: string): string {
  let out = line;
  for (let n = 1; n <= 6; n++) {
    const start = segPos(n, 1);
    if (out.slice(start - 1, start + 239).trim() === '') continue;
    const at = segPos(n, offset) - 1;
    out = out.slice(0, at) + value + out.slice(at + value.length);
  }
  return out;
}

describe('validateCpa005: transaction rules (segments)', () => {
  it('reports the absolute position and the segment number', () => {
    const lines = setSeg(cpaLines(), 2, 4, 4, '0000000000');
    const f = cpaFind(cpaCheck(setTrailer(lines, { creditValue: BASE_CREDIT_TOTAL - 5000 })), 'ZERO_AMOUNT');
    expect(f).toMatchObject({ line: 2, segment: 4, start: 748, end: 757, field: 'Amount', recordType: 'Credit record (C)', value: '0000000000' });
  });

  it('ZERO_AMOUNT', () => {
    expectOnlyError(setTrailer(setSeg(cpaLines(), 3, 1, 4, '0000000000'), { creditValue: BASE_CREDIT_TOTAL - 1 }), 'ZERO_AMOUNT', 3, 28, 37);
  });

  it('FIELD_NOT_NUMERIC: amount with spaces, a decimal point or letters', () => {
    expectOnlyError(setSeg(cpaLines(), 2, 2, 4, '    234567'), 'FIELD_NOT_NUMERIC', 2, segPos(2, 4), segPos(2, 13));
    expectOnlyError(setSeg(cpaLines(), 2, 2, 4, '0002345.67'), 'FIELD_NOT_NUMERIC', 2, segPos(2, 4), segPos(2, 13));
    expect(cpaFind(cpaCheck(setSeg(cpaLines(), 2, 2, 4, '0002345.67')), 'FIELD_NOT_NUMERIC').message).toMatch(/decimal point/);
    // The value total cannot be computed then, so it is not reported as a mismatch; the count still is checked.
    expect(cpaCheck(setSeg(cpaLines(), 2, 2, 4, '0002345.67')).summary.computed.credit).toMatchObject({ count: 7, valueComputable: false });
  });

  it('INVALID_DATE and FIELD_NOT_NUMERIC: payment date', () => {
    expectOnlyError(setSeg(cpaLines(), 2, 3, 14, '030366'), 'INVALID_DATE', 2, segPos(3, 14), segPos(3, 19));
    expectOnlyError(setSeg(cpaLines(), 2, 3, 14, '300115'), 'INVALID_DATE', 2, segPos(3, 14), segPos(3, 19));
    expectOnlyError(setSeg(cpaLines(), 2, 3, 14, '15JAN3'), 'FIELD_NOT_NUMERIC', 2, segPos(3, 14), segPos(3, 19));
    // Day 366 is valid in a leap year.
    const leap = cpaLines(cpaSpec({ creationDate: '028360', transactions: [txn({ date: '028366' })] }));
    expect(cpaCodes(cpaCheck(leap, { year: 2028, month: 12, day: 25 }), 'error')).toEqual([]);
    expect(cpaCheck(leap, { year: 2028, month: 12, day: 25 }).summary.paymentDates).toEqual(['2028-12-31']);
  });

  it('names the date field by record type', () => {
    const debit = setSeg(cpaLines(debitSpec()), 2, 1, 14, '030999');
    expect(cpaFind(cpaCheck(debit), 'INVALID_DATE')).toMatchObject({ field: 'Due Date', recordType: 'Debit record (D)' });
    const credit = setSeg(cpaLines(), 2, 1, 14, '030999');
    expect(cpaFind(cpaCheck(credit), 'INVALID_DATE').field).toBe('Date Funds to be Available');
  });

  it('PAYMENT_DATE_TOO_OLD: credits more than 30 days, debits more than 173 days before the creation date', () => {
    // Creation date 14 January 2030 (030014). 30 days before is 15 December 2029 (029349).
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec({ transactions: [txn({ date: '029349' })] }))), 'warning')).toEqual([]);
    const old = cpaLines(cpaSpec({ transactions: [txn({ date: '029348' })] }));
    expectWarning(old, 'PAYMENT_DATE_TOO_OLD', 2, 38);
    expect(cpaFind(cpaCheck(old), 'PAYMENT_DATE_TOO_OLD').message).toMatch(/31 days before/);
    // 173 days before is 25 July 2029 (029206).
    const debit = (date: string): string[] => cpaLines(cpaSpec({ transactions: [txn({ recordType: 'D', transactionType: '430', date })] }));
    expect(cpaCodes(cpaCheck(debit('029206')), 'warning')).toEqual([]);
    expectWarning(debit('029205'), 'PAYMENT_DATE_TOO_OLD', 2, 38);
    expect(cpaFind(cpaCheck(debit('029205')), 'PAYMENT_DATE_TOO_OLD').message).toMatch(/173 calendar days/);
  });

  it('PAYMENT_DATE_FAR_FUTURE: more than 45 days after the creation date', () => {
    // 45 days after 14 January 2030 is 28 February 2030 (030059).
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec({ transactions: [txn({ date: '030059' })] }))), 'warning')).toEqual([]);
    const far = cpaLines(cpaSpec({ transactions: [txn({ date: '030060' })] }));
    expectWarning(far, 'PAYMENT_DATE_FAR_FUTURE', 2, 38);
    expect(cpaFind(cpaCheck(far), 'PAYMENT_DATE_FAR_FUTURE').basis).toBe('bank-practice');
  });

  it('PAYMENT_DATE_WEEKEND is a note, reported once', () => {
    // 19 January 2030 is a Saturday (030019).
    const result = cpaCheck(cpaLines(cpaSpec({ transactions: [txn({ date: '030019' }), txn({ date: '030020' }), txn()] })));
    expect(cpaCodes(result, 'warning')).toEqual([]);
    const notes = result.findings.filter((f) => f.code === 'PAYMENT_DATE_WEEKEND');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ severity: 'info', line: 2, segment: 1 });
    expect(notes[0]!.message).toMatch(/^2 transaction\(s\)/);
  });

  it('INSTITUTION_ID_FORMAT', () => {
    const at = (value: string): string[] => setSeg(cpaLines(), 2, 2, 20, value);
    expectOnlyError(at('199900022'), 'INSTITUTION_ID_FORMAT', 2, segPos(2, 20), segPos(2, 28));
    expectOnlyError(at('000000022'), 'INSTITUTION_ID_FORMAT', 2, segPos(2, 20), segPos(2, 28));
    expectOnlyError(at('99900022 '), 'INSTITUTION_ID_FORMAT', 2, segPos(2, 20), segPos(2, 28));
    expectOnlyError(at('00022-999'), 'INSTITUTION_ID_FORMAT', 2, segPos(2, 20), segPos(2, 28));
    expect(cpaFind(cpaCheck(at('199900022')), 'INSTITUTION_ID_FORMAT').message).toMatch(/does not start with a zero/);
    expect(cpaFind(cpaCheck(at('000000022')), 'INSTITUTION_ID_FORMAT').message).toMatch(/institution number 000/);
    expect(cpaFind(cpaCheck(at('99900022 ')), 'INSTITUTION_ID_FORMAT').message).toMatch(/spaces/);
    expect(cpaCodes(cpaCheck(at('000100001')), 'error')).toEqual([]);
  });

  it('ACCOUNT_NUMBER_BLANK', () => {
    expectOnlyError(setSeg(cpaLines(), 2, 6, 29, ' '.repeat(12)), 'ACCOUNT_NUMBER_BLANK', 2, segPos(6, 29), segPos(6, 40));
    expect(cpaFind(cpaCheck(setSeg(cpaLines(debitSpec()), 2, 6, 29, ' '.repeat(12))), 'ACCOUNT_NUMBER_BLANK').field).toBe('Payor Account No.');
  });

  it('PAYEE_NAME_BLANK', () => {
    expectOnlyError(setSeg(cpaLines(), 3, 1, 81, ' '.repeat(30)), 'PAYEE_NAME_BLANK', 3, 105, 134);
    expect(cpaFind(cpaCheck(setSeg(cpaLines(debitSpec()), 3, 1, 81, ' '.repeat(30))), 'PAYEE_NAME_BLANK').field).toBe('Payor Name');
  });

  it('SEGMENT_GAP: a used segment after a blank one', () => {
    const lines = cpaLines();
    const gap = setCols(lines, 3, segPos(3, 1), lines[2]!.slice(24, 264));
    const result = cpaCheck(setTrailer(gap, { creditCount: 8, creditValue: BASE_CREDIT_TOTAL + 1 }));
    const errs = result.findings.filter((f) => f.severity === 'error');
    expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual(['SEGMENT_GAP@3']);
    expect(errs[0]).toMatchObject({ start: 505, end: 744, segment: 3 });
    expect(errs[0]!.message).toMatch(/segment 2 before it is unused/);
    // The stray segment is still a transaction as far as the totals are concerned.
    expect(result.summary.transactionCount).toBe(8);
  });

  it('a partly filled record in the middle of the file is allowed', () => {
    const spec = cpaSpec({
      transactions: [txn(), txn({ recordType: 'D', transactionType: '430' }), txn(), txn()],
    });
    const lines = cpaLines(spec);
    expect(lines.map((l) => l[0])).toEqual(['A', 'C', 'D', 'C', 'Z']);
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual(['FILE_MIXED']);
  });

  it('UNUSED_SEGMENT_NOT_BLANK: an unused segment filled with zeros', () => {
    const lines = setCols(cpaLines(), 3, segPos(2, 1), '0'.repeat(240));
    const result = cpaCheck(lines);
    const errs = result.findings.filter((f) => f.severity === 'error');
    expect(errs.map((e) => `${e.code}@${e.line}`)).toEqual(['UNUSED_SEGMENT_NOT_BLANK@3']);
    expect(errs[0]).toMatchObject({ start: 265, end: 504, segment: 2 });
    expect(result.summary.transactionCount).toBe(7);
    expect(parseCpa005(lines.join('\n')).transactions[1]!.segments[1]).toMatchObject({ blank: false, zeroFilled: true });
  });

  it('EMPTY_TRANSACTION_RECORD: a transaction record with no used segment', () => {
    const lines = cpaLines();
    const empty = [lines[0]!, lines[1]!, 'C000000003EXAMPLE0010042'.padEnd(1464, ' '), setCols([lines[3]!], 1, 61, '00000006')[0]!];
    const fixed = setCols(empty, 4, 47, String(BASE_CREDIT_TOTAL - 1).padStart(14, '0'));
    expectWarning(fixed, 'EMPTY_TRANSACTION_RECORD', 3, 25);
  });
});

describe('validateCpa005: transaction type', () => {
  const withType = (code: string, recordType: 'C' | 'D' = 'C'): string[] => setSeg(cpaLines(recordType === 'D' ? debitSpec() : cpaSpec()), 2, 1, 1, code);

  it('accepts listed codes', () => {
    for (const code of ['200', '207', '230', '430', '450', '460', '700']) expect(cpaCodes(cpaCheck(withType(code)), 'warning'), code).toEqual([]);
  });

  it('FIELD_NOT_NUMERIC: not three digits', () => {
    expectOnlyError(withType('2O0'), 'FIELD_NOT_NUMERIC', 2, 25, 27);
    expectOnlyError(withType(' 20'), 'FIELD_NOT_NUMERIC', 2, 25, 27);
  });

  it('TRANSACTION_TYPE_RETURN_CODE: 900 series', () => {
    expectOnlyError(withType('900'), 'TRANSACTION_TYPE_RETURN_CODE', 2, 25, 27);
    expectOnlyError(withType('999', 'D'), 'TRANSACTION_TYPE_RETURN_CODE', 2, 25, 27);
    expect(cpaCodes(cpaCheck(withType('899')), 'error')).toEqual([]);
  });

  it('TRANSACTION_TYPE_BLANK is a warning labelled as a bank requirement', () => {
    expectWarning(withType('   '), 'TRANSACTION_TYPE_BLANK', 2, 25);
    expect(cpaFind(cpaCheck(withType('   ')), 'TRANSACTION_TYPE_BLANK').basis).toBe('bank-practice');
  });

  it('TRANSACTION_TYPE_UNKNOWN: not in the standard list', () => {
    for (const code of ['208', '299', '454', '649', '750', '899', '150', '000']) expectWarning(withType(code), 'TRANSACTION_TYPE_UNKNOWN', 2, 25);
    expect(cpaFind(cpaCheck(withType('800')), 'TRANSACTION_TYPE_UNKNOWN').message).toMatch(/range 750-899: internal use/);
  });

  it('TRANSACTION_TYPE_RESTRICTED: government and inter-institution codes', () => {
    expectWarning(withType('310'), 'TRANSACTION_TYPE_RESTRICTED', 2, 25);
    expectWarning(withType('605'), 'TRANSACTION_TYPE_RESTRICTED', 2, 25);
    expectWarning(withType('650', 'D'), 'TRANSACTION_TYPE_RESTRICTED', 2, 25);
    expect(cpaFind(cpaCheck(withType('310')), 'TRANSACTION_TYPE_RESTRICTED').message).toMatch(/federal government/);
  });

  it('TRANSACTION_TYPE_DEBIT_ONLY: 319 and 650 on a credit record', () => {
    expect(cpaCodes(cpaCheck(withType('650')), 'warning').sort()).toEqual(['TRANSACTION_TYPE_DEBIT_ONLY', 'TRANSACTION_TYPE_RESTRICTED']);
    expect(cpaCodes(cpaCheck(withType('319')), 'warning')).toContain('TRANSACTION_TYPE_DEBIT_ONLY');
    expect(cpaCodes(cpaCheck(withType('319', 'D')), 'warning')).toEqual(['TRANSACTION_TYPE_RESTRICTED']);
    expect(cpaCodes(cpaCheck(withType('650')), 'error')).toEqual([]);
  });
});

describe('validateCpa005: bank-specific fields are warnings or notes, never errors', () => {
  it('ITEM_TRACE_FORMAT: zeros, digits or spaces are accepted', () => {
    expect(cpaCodes(cpaCheck(setSeg(cpaLines(), 2, 1, 41, ' '.repeat(22))), 'warning')).toEqual([]);
    expect(cpaCodes(cpaCheck(setSeg(cpaLines(), 2, 1, 41, '9999123450042000000001')), 'warning')).toEqual([]);
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec(), { itemTrace: 'spaces' })), 'warning')).toEqual([]);
    expectWarning(setSeg(cpaLines(), 2, 1, 41, 'TRACE-0001'), 'ITEM_TRACE_FORMAT', 2, 65);
    expect(cpaFind(cpaCheck(setSeg(cpaLines(), 2, 1, 41, 'TRACE-0001')), 'ITEM_TRACE_FORMAT').basis).toBe('bank-practice');
  });

  it('STORED_TRANSACTION_TYPE_NOT_ZERO', () => {
    expectWarning(setSeg(cpaLines(), 2, 1, 63, '200'), 'STORED_TRANSACTION_TYPE_NOT_ZERO', 2, 87);
    expect(cpaCodes(cpaCheck(setSeg(cpaLines(), 2, 1, 63, '   ')), 'warning')).toEqual([]);
  });

  it('ORIGINATOR_SHORT_NAME_BLANK, ORIGINATOR_SHORT_NAME_ZEROS and ORIGINATOR_LONG_NAME_BLANK', () => {
    expectWarning(setSeg(cpaLines(), 2, 1, 66, ' '.repeat(15)), 'ORIGINATOR_SHORT_NAME_BLANK', 2, 90);
    expect(cpaFind(cpaCheck(setSeg(cpaLines(), 2, 1, 66, ' '.repeat(15))), 'ORIGINATOR_SHORT_NAME_BLANK').basis).toBe('bank-practice');
    expectWarning(setSeg(cpaLines(), 2, 1, 66, '0'.repeat(15)), 'ORIGINATOR_SHORT_NAME_ZEROS', 2, 90);
    expectWarning(setSeg(cpaLines(), 2, 1, 111, ' '.repeat(30)), 'ORIGINATOR_LONG_NAME_BLANK', 2, 135);
  });

  it('USER_ID_MISMATCH: field 14 differs from the header originator ID', () => {
    expectWarning(setSeg(cpaLines(), 2, 3, 141, 'OTHERID999'), 'USER_ID_MISMATCH', 2, segPos(3, 141));
    expect(cpaCodes(cpaCheck(setSeg(cpaLines(), 2, 3, 141, ' '.repeat(10))), 'warning')).toEqual([]);
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec({ userId: 'EXAMPLE001' }))), 'warning')).toEqual([]);
  });

  it('RETURN_INSTITUTION_ID_FORMAT, and one note when the return fields are not used', () => {
    expectWarning(setSeg(cpaLines(), 2, 1, 170, '999000990'), 'RETURN_INSTITUTION_ID_FORMAT', 2, 194);
    const { returnInstitutionId: _a, returnAccountNumber: _b, ...withoutReturn } = cpaSpec();
    const result = cpaCheck(cpaLines(withoutReturn));
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    const notes = result.findings.filter((f) => f.code === 'RETURN_ACCOUNT_NOT_SET');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ severity: 'info', basis: 'bank-practice', line: 2, segment: 1, start: 194 });
    expect(notes[0]!.message).toMatch(/^7 transaction\(s\)/);
    expect(cpaCodes(cpaCheck(cpaLines()))).not.toContain('RETURN_ACCOUNT_NOT_SET');
  });

  it('RESERVED_NOT_BLANK: segment filler', () => {
    expectWarning(setSeg(cpaLines(), 2, 2, 206, 'X'), 'RESERVED_NOT_BLANK', 2, segPos(2, 206));
  });

  it('SETTLEMENT_CODE_USED is a note', () => {
    const result = cpaCheck(cpaLines(cpaSpec({ settlementCode: '01' })));
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(cpaFind(result, 'SETTLEMENT_CODE_USED')).toMatchObject({ severity: 'info', start: 252, end: 253 });
  });

  it('INVALID_DATA_ELEMENT_NOT_ZERO: zeros or spaces are accepted', () => {
    expect(cpaCodes(cpaCheck(cpaLines(cpaSpec(), { invalidDataElement: 'spaces' })), 'warning')).toEqual([]);
    expectWarning(setSeg(cpaLines(), 2, 1, 230, '04070000000'), 'INVALID_DATA_ELEMENT_NOT_ZERO', 2, 254);
  });

  it('ACCOUNT_NUMBER_SPACES_OR_DASHES and LOWERCASE_TEXT are notes', () => {
    const dashed = cpaCheck(setSeg(cpaLines(), 2, 1, 29, '100-1001    '));
    expect(cpaCodes(dashed, 'warning')).toEqual([]);
    expect(cpaFind(dashed, 'ACCOUNT_NUMBER_SPACES_OR_DASHES')).toMatchObject({ severity: 'info', line: 2, segment: 1 });
    const lower = cpaCheck(cpaLines(cpaSpec({ transactions: [txn({ payeeName: 'Alex Example' }), txn()] })));
    expect(cpaCodes(lower, 'warning')).toEqual([]);
    expect(cpaFind(lower, 'LOWERCASE_TEXT').message).toMatch(/^1 transaction\(s\)/);
  });

  it('FILE_MIXED: credits and debits in one file', () => {
    const result = cpaCheck(cpaLines(cpaSpec({ transactions: [txn(), txn({ recordType: 'D', transactionType: '430', amountCents: 777 })] })));
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaFind(result, 'FILE_MIXED')).toMatchObject({ severity: 'warning', basis: 'bank-practice', line: 3 });
    expect(result.summary).toMatchObject({ creditCount: 1, debitCount: 1, totalCreditCents: 150000, totalDebitCents: 777 });
    expect(cpaCodes(cpaCheck(cpaLines(debitSpec())))).not.toContain('FILE_MIXED');
  });

  it('NO_TRANSACTIONS', () => {
    const lines = cpaLines();
    const empty = [lines[0]!, setCols(setTrailer([lines[3]!], { creditCount: 0, creditValue: 0 }), 1, 2, '000000002')[0]!];
    expectWarning(empty, 'NO_TRANSACTIONS', 2);
  });
});

describe('validateCpa005: trailer totals', () => {
  it('computes counts by segment and values in cents', () => {
    const lines = cpaLines();
    const trailer = lines[3]!;
    expect(trailer.slice(24, 38)).toBe('00000000000000');
    expect(trailer.slice(38, 46)).toBe('00000000');
    expect(trailer.slice(46, 60)).toBe(String(BASE_CREDIT_TOTAL).padStart(14, '0'));
    expect(trailer.slice(60, 68)).toBe('00000007');
    expect(trailer.slice(68, 112)).toBe('0'.repeat(44));
    expect(trailer.slice(112)).toBe(' '.repeat(1352));
  });

  it('CREDIT_TOTAL_VALUE', () => {
    const lines = setTrailer(cpaLines(), { creditValue: BASE_CREDIT_TOTAL + 1 });
    expectOnlyError(lines, 'CREDIT_TOTAL_VALUE', 4, 47, 60);
    const f = cpaFind(cpaCheck(lines), 'CREDIT_TOTAL_VALUE');
    expect(f.message).toMatch(/says 6,397\.68, but .* add up to 6,397\.67/);
    expect(f.fix).toBe(`Set positions 47-60 to ${String(BASE_CREDIT_TOTAL).padStart(14, '0')}.`);
  });

  it('CREDIT_TOTAL_COUNT: counts transactions, not records', () => {
    const lines = setTrailer(cpaLines(), { creditCount: 2 });
    expectOnlyError(lines, 'CREDIT_TOTAL_COUNT', 4, 61, 68);
    expect(cpaFind(cpaCheck(lines), 'CREDIT_TOTAL_COUNT').fix).toBe('Set positions 61-68 to 00000007.');
  });

  it('DEBIT_TOTAL_VALUE and DEBIT_TOTAL_COUNT', () => {
    const lines = cpaLines(debitSpec());
    expect(cpaCodes(cpaCheck(lines), 'error')).toEqual([]);
    expect(cpaCheck(lines).summary).toMatchObject({ debitCount: 7, creditCount: 0, totalDebitCents: BASE_CREDIT_TOTAL, totalCreditCents: 0 });
    expectOnlyError(setTrailer(lines, { debitValue: 1 }), 'DEBIT_TOTAL_VALUE', 4, 25, 38);
    expectOnlyError(setTrailer(lines, { debitCount: 6 }), 'DEBIT_TOTAL_COUNT', 4, 39, 46);
  });

  it('a total must be zero when the file has no transactions of that kind', () => {
    expectOnlyError(setTrailer(cpaLines(), { debitCount: 1 }), 'DEBIT_TOTAL_COUNT', 4, 39, 46);
    expectOnlyError(setTrailer(cpaLines(), { debitValue: 500 }), 'DEBIT_TOTAL_VALUE', 4, 25, 38);
    expectOnlyError(setTrailer(cpaLines(debitSpec()), { creditValue: BASE_CREDIT_TOTAL, creditCount: 0 }), 'CREDIT_TOTAL_VALUE', 4, 47, 60);
  });

  it('totals of a mixed file are kept apart', () => {
    const spec = cpaSpec({
      transactions: [txn({ amountCents: 100 }), txn({ amountCents: 250 }), txn({ recordType: 'D', transactionType: '430', amountCents: 999 }), txn({ amountCents: 1 })],
    });
    const trailer = cpaLines(spec)[4]!;
    expect(trailer.slice(24, 46)).toBe('00000000000999' + '00000001');
    expect(trailer.slice(46, 68)).toBe('00000000000351' + '00000003');
    expect(cpaCodes(cpaCheck(cpaLines(spec)), 'error')).toEqual([]);
  });

  it('adds large amounts exactly', () => {
    const max = 9_999_999_999;
    const lines = cpaLines(cpaSpec({ transactions: Array.from({ length: 13 }, () => txn({ amountCents: max })) }));
    expect(lines[lines.length - 1]!.slice(46, 60)).toBe(String(13 * max).padStart(14, '0'));
    expect(cpaCodes(cpaCheck(lines), 'error')).toEqual([]);
    expect(cpaCheck(lines).summary.totalCreditCents).toBe(129_999_999_987);
    // 0.10 + 0.20 style amounts: integer cents, no floating point drift.
    const small = cpaLines(cpaSpec({ transactions: [txn({ amountCents: 10 }), txn({ amountCents: 20 }), txn({ amountCents: 70 })] }));
    expect(small[2]!.slice(46, 60)).toBe('00000000000100');
  });

  it('FIELD_NOT_NUMERIC: trailer totals and counts', () => {
    expectOnlyError(setCols(cpaLines(), 4, 47, '        639767'), 'FIELD_NOT_NUMERIC', 4, 47, 60);
    expectOnlyError(setCols(cpaLines(), 4, 61, '       7'), 'FIELD_NOT_NUMERIC', 4, 61, 68);
    expectOnlyError(setCols(cpaLines(), 4, 25, '0000000000000X'), 'FIELD_NOT_NUMERIC', 4, 25, 38);
    expectOnlyError(setCols(cpaLines(), 4, 83, '        '), 'FIELD_NOT_NUMERIC', 4, 83, 90);
  });

  it('ERROR_CORRECTION_TOTAL: non-zero E or F totals without such records are a warning', () => {
    expectWarning(setCols(cpaLines(), 4, 83, '00000001'), 'ERROR_CORRECTION_TOTAL', 4, 83);
    expectWarning(setCols(cpaLines(), 4, 91, '00000000000100'), 'ERROR_CORRECTION_TOTAL', 4, 91);
  });

  it('trailer filler: spaces or zeros are accepted, anything else is a warning', () => {
    const zeros = cpaLines(cpaSpec(), { trailerFiller: 'zeros' });
    expect(zeros[3]!.slice(112)).toBe('0'.repeat(1352));
    expect(cpaCodes(cpaCheck(zeros), 'error')).toEqual([]);
    expect(cpaCodes(cpaCheck(zeros), 'warning')).toEqual([]);
    expectWarning(setCols(cpaLines(), 4, 200, 'X'), 'RESERVED_NOT_BLANK', 4, 200);
    expectWarning(setCols(zeros, 4, 300, ' '), 'RESERVED_NOT_BLANK', 4);
  });
});

describe('error corrections and returned items: recognised, not fully validated', () => {
  /** Base file plus one record of another type holding two transactions of 1,000.00 and 5.00. */
  function withRecord(type: 'E' | 'F' | 'I' | 'J', trailer: (lines: string[]) => string[]): string[] {
    const lines = cpaLines();
    let extra = setCols([lines[1]!], 1, 1, type)[0]!;
    extra = setCols([extra], 1, 2, '000000004')[0]!;
    extra = extra.slice(0, 24) + extra.slice(24, 24 + 480) + ' '.repeat(960);
    extra = setSeg([extra], 1, 1, 4, '0000100000')[0]!;
    extra = setSeg([extra], 1, 2, 4, '0000000500')[0]!;
    if (type === 'I' || type === 'J') extra = setSeg(setSeg([extra], 1, 1, 1, '905'), 1, 2, 1, '901')[0]!;
    const out = [lines[0]!, lines[1]!, lines[2]!, extra, setCols([lines[3]!], 1, 2, '000000005')[0]!];
    return trailer(out);
  }

  it('E records count in the E totals', () => {
    const lines = withRecord('E', (l) => setCols(setCols(l, 5, 69, '00000000100500'), 5, 83, '00000002'));
    const result = cpaCheck(lines);
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    const note = cpaFind(result, 'RECORDS_NOT_FULLY_VALIDATED');
    expect(note).toMatchObject({ severity: 'info', basis: 'tool', line: 4, value: 'E' });
    expect(note.message).toMatch(/recognised, not fully validated/);
    expect(result.summary).toMatchObject({ transactionCount: 7, otherTransactionCount: 2 });
    expect(result.summary.computed.errorCorrectionE).toEqual({ count: 2, valueCents: 100500, valueComputable: true });
    expect(result.summary.recordTypeCounts.E).toBe(1);
    expect(parseCpa005(lines.join('\n')).lineKinds).toEqual(['A', 'C', 'C', 'E', 'Z']);
  });

  it('F records count in the F totals; a mismatch there is a warning', () => {
    const ok = withRecord('F', (l) => setCols(setCols(l, 5, 91, '00000000100500'), 5, 105, '00000002'));
    expect(cpaCodes(cpaCheck(ok), 'warning')).toEqual([]);
    const off = withRecord('F', (l) => l);
    const result = cpaCheck(off);
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual(['ERROR_CORRECTION_TOTAL', 'ERROR_CORRECTION_TOTAL']);
  });

  it('I records are added to the credit totals, J records to the debit totals', () => {
    const credit = withRecord('I', (l) => setTrailer(l, { creditValue: BASE_CREDIT_TOTAL + 100500, creditCount: 9 }));
    const r1 = cpaCheck(credit);
    expect(cpaCodes(r1, 'error')).toEqual([]);
    expect(cpaCodes(r1, 'warning')).toEqual([]);
    expect(r1.summary.computed.credit).toMatchObject({ count: 9, valueCents: BASE_CREDIT_TOTAL + 100500 });
    expect(r1.summary).toMatchObject({ creditCount: 7, totalCreditCents: BASE_CREDIT_TOTAL });
    const debit = withRecord('J', (l) => setTrailer(l, { debitValue: 100500, debitCount: 2 }));
    expect(cpaCodes(cpaCheck(debit), 'error')).toEqual([]);
    expect(cpaCodes(cpaCheck(debit), 'warning')).toEqual([]);
    // A mismatch that involves returned items is reported as a warning, not an error.
    const off = cpaCheck(withRecord('I', (l) => l));
    expect(cpaCodes(off, 'error')).toEqual([]);
    expect(cpaCodes(off, 'warning')).toEqual(['CREDIT_TOTAL_VALUE', 'CREDIT_TOTAL_COUNT']);
    expect(cpaFind(off, 'CREDIT_TOTAL_VALUE').message).toMatch(/C and I records/);
  });

  it('their fields are not checked one by one, but structure is', () => {
    // A 900-series code and a non-zero stored transaction type are normal on returned items.
    const lines = withRecord('J', (l) => setTrailer(l, { debitValue: 100500, debitCount: 2 }));
    const stored = setSeg(lines, 4, 1, 63, '430');
    expect(cpaCodes(cpaCheck(stored), 'warning')).toEqual([]);
    // Structure: segment gap, record count and length are still errors.
    const gap = setCols(lines, 4, segPos(4, 1), lines[3]!.slice(24, 264));
    expect(cpaCodes(cpaCheck(setTrailer(gap, { debitValue: 201000, debitCount: 3 })), 'error')).toEqual(['SEGMENT_GAP']);
    expect(cpaCodes(cpaCheck(setCols(lines, 4, 2, '000000009')), 'error')).toEqual(['RECORD_COUNT_SEQUENCE']);
    // Control data and a non-numeric amount are warnings for these types.
    const control = cpaCheck(setCols(lines, 4, 11, 'OTHER000019999'));
    expect(cpaCodes(control, 'error')).toEqual([]);
    expect(cpaFind(control, 'ORIGINATION_CONTROL_DATA').severity).toBe('warning');
    const amount = cpaCheck(setSeg(lines, 4, 1, 4, '00001000.0'));
    expect(cpaCodes(amount, 'error')).toEqual([]);
    expect(cpaFind(amount, 'FIELD_NOT_NUMERIC')).toMatchObject({ severity: 'warning', line: 4, segment: 1 });
  });
});

describe('generateCpa005', () => {
  it('writes 1464-character records and packs six transactions per record', () => {
    for (const [count, records] of [[1, 3], [6, 3], [7, 4], [12, 4], [13, 5]] as const) {
      const lines = cpaLines(cpaSpec({ transactions: Array.from({ length: count }, (_, i) => txn({ amountCents: i + 1 })) }));
      expect(lines, String(count)).toHaveLength(records);
      for (const l of lines) expect(l).toHaveLength(1464);
      expect(lines[lines.length - 1]!.slice(1, 10)).toBe(String(records).padStart(9, '0'));
      expect(lines[lines.length - 1]!.slice(60, 68)).toBe(String(count).padStart(8, '0'));
      const used = parseCpa005(lines.join('\n')).transactions.map((r) => r.segments.filter((s) => !s.blank).length);
      expect(used.reduce((a, b) => a + b, 0)).toBe(count);
      expect(used.slice(0, -1).every((n) => n === 6)).toBe(true);
    }
  });

  it('builds the header and a segment field by field', () => {
    const lines = cpaLines();
    expect(lines[0]!.slice(0, 58)).toBe('A' + '000000001' + 'EXAMPLE001' + '0042' + '030014' + '99999' + ' '.repeat(20) + 'CAD');
    expect(lines[0]!.slice(58)).toBe(' '.repeat(1406));
    const seg = lines[1]!.slice(24, 264);
    expect(seg).toBe(
      '200' + '0000150000' + '030015' + '099900011' + '1001001     ' + '0'.repeat(22) + '000' +
        'EXAMPLE CO     ' + 'ALEX EXAMPLE'.padEnd(30) + 'EXAMPLE COMPANY LTD'.padEnd(30) + 'EXAMPLE001' + 'E0001'.padEnd(19) +
        '099900099' + '9009009     ' + ' '.repeat(15) + ' '.repeat(22) + '  ' + '0'.repeat(11),
    );
    expect(lines[1]!.slice(0, 24)).toBe('C' + '000000002' + 'EXAMPLE0010042');
    expect(lines[2]!.slice(264)).toBe(' '.repeat(1200));
  });

  it('pads a short originator ID and file creation number, and writes TEST where asked', () => {
    const lines = cpaLines(cpaSpec({ originatorId: 'ABC123', fileCreationNumber: '7' }));
    expect(lines[0]!.slice(10, 24)).toBe('ABC123    0007');
    expect(lines[1]!.slice(10, 24)).toBe('ABC123    0007');
    expect(cpaCodes(cpaCheck(lines), 'error')).toEqual([]);
    expect(cpaCodes(cpaCheck(lines), 'warning')).toEqual([]);
    const test = cpaLines(cpaSpec({ fileCreationNumber: 'TEST' }));
    expect(test[0]!.slice(20, 24)).toBe('TEST');
    expect(cpaCodes(cpaCheck(test), 'error')).toEqual([]);
  });

  it('honours the line ending, final newline, filler and routing line options', () => {
    const records = cpaLines();
    expect(cpaGen()).toBe(records.join('\r\n') + '\r\n');
    expect(cpaGen(cpaSpec(), { lineEnding: 'LF' })).toBe(records.join('\n') + '\n');
    expect(cpaGen(cpaSpec(), { finalNewline: false })).toBe(records.join('\r\n'));
    expect(cpaGen(cpaSpec(), { lineEnding: 'none' })).toBe(records.join(''));
    const routed = cpaGen(cpaSpec(), { routingLine: '$$AA01CPA1464[PROD[NL$$', lineEnding: 'LF' });
    expect(routed.startsWith('$$AA01CPA1464[PROD[NL$$\nA000000001')).toBe(true);
    const rbc = cpaLines(cpaSpec(), { trailerFiller: 'zeros', invalidDataElement: 'spaces', itemTrace: 'spaces' });
    expect(rbc[1]!.slice(253, 264)).toBe(' '.repeat(11));
    expect(rbc[1]!.slice(64, 86)).toBe(' '.repeat(22));
    expect(rbc[3]!.slice(68)).toBe('0'.repeat(1396));
  });

  it('writes zeros and spaces in the return fields when they are not given', () => {
    const { returnInstitutionId: _a, returnAccountNumber: _b, ...spec } = cpaSpec();
    const seg = cpaLines(spec)[1]!;
    expect(seg.slice(193, 202)).toBe('000000000');
    expect(seg.slice(202, 214)).toBe(' '.repeat(12));
  });

  it('every combination of options validates with zero errors and zero warnings', () => {
    for (const lineEnding of ['CRLF', 'LF', 'none'] as const) {
      for (const trailerFiller of ['spaces', 'zeros'] as const) {
        for (const invalidDataElement of ['zeros', 'spaces'] as const) {
          for (const itemTrace of ['zeros', 'spaces'] as const) {
            for (const spec of [cpaSpec(), debitSpec(), cpaSpec({ currency: 'USD', transactions: [txn()] })]) {
              const text = cpaGen(spec, { lineEnding, trailerFiller, invalidDataElement, itemTrace });
              const result = validateCpa005(text, { today: CPA_TODAY });
              const label = `${lineEnding}/${trailerFiller}/${invalidDataElement}/${itemTrace}`;
              expect(cpaCodes(result, 'error'), label).toEqual([]);
              expect(cpaCodes(result, 'warning'), label).toEqual([]);
            }
          }
        }
      }
    }
  });

  it('round-trips through the parser', () => {
    const spec = cpaSpec();
    const rows = cpa005ToRows(parseCpa005(cpaGen(spec)));
    expect(rows).toHaveLength(spec.transactions.length);
    rows.forEach((row, i) => {
      const t = spec.transactions[i]!;
      expect(row).toMatchObject({
        recordType: t.recordType,
        transactionType: t.transactionType,
        amountCents: t.amountCents,
        date: '2030-01-15',
        institutionId: t.institutionId,
        accountNumber: t.accountNumber,
        name: t.payeeName,
        crossReference: t.crossReference,
        originatorShortName: spec.originatorShortName,
        originatorLongName: spec.originatorLongName,
        returnInstitutionId: spec.returnInstitutionId,
        returnAccountNumber: spec.returnAccountNumber,
      });
    });
  });

  it('refuses a specification that is wrong, listing every problem with its path', () => {
    const paths = (spec: Parameters<typeof validateCpa005Spec>[0], options = {}): string[] => validateCpa005Spec(spec, options).map((e) => e.path);
    expect(paths(cpaSpec())).toEqual([]);
    expect(paths(cpaSpec({ originatorId: '' }))).toEqual(['originatorId']);
    expect(paths(cpaSpec({ originatorId: 'ELEVENCHARS' }))).toEqual(['originatorId']);
    expect(paths(cpaSpec({ originatorId: '0000012345' }))).toEqual(['originatorId']);
    expect(paths(cpaSpec({ fileCreationNumber: '0' }))).toEqual(['fileCreationNumber']);
    expect(paths(cpaSpec({ fileCreationNumber: '10000' }))).toEqual(['fileCreationNumber']);
    expect(paths(cpaSpec({ creationDate: '300114' }))).toEqual(['creationDate']);
    expect(paths(cpaSpec({ destinationDataCentre: '8690' }))).toEqual(['destinationDataCentre']);
    expect(paths(cpaSpec({ currency: 'EUR' as 'CAD' }))).toEqual(['currency']);
    expect(paths(cpaSpec({ originatorShortName: 'SIXTEEN CHARS XX' }))).toEqual(['originatorShortName']);
    expect(paths(cpaSpec({ originatorLongName: '' }))).toEqual(['originatorLongName']);
    expect(paths(cpaSpec({ originatorLongName: 'SOCIÉTÉ EXEMPLE' }))).toEqual(['originatorLongName']);
    expect(paths(cpaSpec({ returnInstitutionId: '99900099' }))).toEqual(['returnInstitutionId']);
    expect(paths(cpaSpec({ returnAccountNumber: '' }))).toEqual(['returnAccountNumber']);
    expect(paths(cpaSpec({ transactions: [] }))).toEqual(['transactions']);
    expect(paths(cpaSpec({ transactions: [txn({ recordType: 'E' as 'C' })] }))).toEqual(['transactions[0].recordType']);
    expect(paths(cpaSpec({ transactions: [txn({ transactionType: '20' })] }))).toEqual(['transactions[0].transactionType']);
    expect(paths(cpaSpec({ transactions: [txn({ transactionType: '905' })] }))).toEqual(['transactions[0].transactionType']);
    expect(paths(cpaSpec({ transactions: [txn(), txn({ amountCents: 0 })] }))).toEqual(['transactions[1].amountCents']);
    expect(paths(cpaSpec({ transactions: [txn({ amountCents: 1.5 })] }))).toEqual(['transactions[0].amountCents']);
    expect(paths(cpaSpec({ transactions: [txn({ amountCents: -1 })] }))).toEqual(['transactions[0].amountCents']);
    expect(paths(cpaSpec({ transactions: [txn({ amountCents: 10_000_000_000 })] }))).toEqual(['transactions[0].amountCents']);
    expect(paths(cpaSpec({ transactions: [txn({ date: '030366' })] }))).toEqual(['transactions[0].date']);
    expect(paths(cpaSpec({ transactions: [txn({ institutionId: '00022-999' })] }))).toEqual(['transactions[0].institutionId']);
    expect(paths(cpaSpec({ transactions: [txn({ accountNumber: '' })] }))).toEqual(['transactions[0].accountNumber']);
    expect(paths(cpaSpec({ transactions: [txn({ accountNumber: '1234567890123' })] }))).toEqual(['transactions[0].accountNumber']);
    expect(paths(cpaSpec({ transactions: [txn({ payeeName: ' ' })] }))).toEqual(['transactions[0].payeeName']);
    expect(paths(cpaSpec({ transactions: [txn({ payeeName: 'X'.repeat(31) })] }))).toEqual(['transactions[0].payeeName']);
    expect(paths(cpaSpec({ transactions: [txn({ payeeName: ' LEADING SPACE' })] }))).toEqual(['transactions[0].payeeName']);
    expect(paths(cpaSpec({ transactions: [txn({ crossReference: 'X'.repeat(20) })] }))).toEqual(['transactions[0].crossReference']);
    expect(paths(cpaSpec({ transactions: [txn({ sundryInformation: 'X'.repeat(16) })] }))).toEqual(['transactions[0].sundryInformation']);
    expect(paths(cpaSpec(), { routingLine: 'AA01CPA1464' })).toEqual(['routingLine']);
    expect(paths(cpaSpec(), { routingLine: '$$AA01$$', lineEnding: 'none' })).toEqual(['routingLine']);
    const result = generateCpa005(cpaSpec({ originatorId: '', transactions: [txn({ amountCents: 0 })] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.path)).toEqual(['originatorId', 'transactions[0].amountCents']);
  });

  it('never alters a value to make it fit', () => {
    const long = generateCpa005(cpaSpec({ transactions: [txn({ payeeName: 'A VERY LONG NAME THAT DOES NOT FIT IN THIRTY' })] }));
    expect(long.ok).toBe(false);
    const accent = generateCpa005(cpaSpec({ transactions: [txn({ payeeName: 'ZOÉ BÉLANGER' })] }));
    expect(accent.ok).toBe(false);
  });
});

describe('transactions table and CSV export', () => {
  it('has one row per used segment with the fields split out', () => {
    const rows = cpa005ToRows(parseCpa005(cpaGen()));
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => [r.line, r.segment])).toEqual([[2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6], [3, 1]]);
    expect(rows[1]).toEqual({
      line: 2,
      segment: 2,
      segmentStart: 265,
      recordType: 'C',
      direction: 'credit',
      fullyValidated: true,
      transactionType: '200',
      transactionMeaning: 'Payroll Deposit',
      amountCents: 234567,
      date: '2030-01-15',
      institution: '999',
      transit: '00022',
      institutionId: '099900022',
      accountNumber: '20020022',
      name: 'BLAKE SAMPLE',
      originatorShortName: 'EXAMPLE CO',
      originatorLongName: 'EXAMPLE COMPANY LTD',
      crossReference: 'E0002',
      sundryInformation: '',
      returnInstitutionId: '099900099',
      returnAccountNumber: '9009009',
    });
    expect(cpa005ToRows(parseCpa005(cpaGen(debitSpec())))[0]).toMatchObject({ recordType: 'D', direction: 'debit', transactionMeaning: 'Bill Payment' });
  });

  it('keeps unreadable values visible instead of throwing', () => {
    let lines = setSeg(cpaLines(), 2, 1, 4, '00001500.0');
    lines = setSeg(lines, 2, 1, 14, '300115');
    lines = setSeg(lines, 2, 1, 20, '00011-999');
    lines = setSeg(lines, 2, 1, 1, '   ');
    const row = cpa005ToRows(parseCpa005(lines.join('\n')))[0]!;
    expect(row).toMatchObject({ amountCents: null, date: '300115', institution: '', transit: '', institutionId: '00011-999', transactionType: '', transactionMeaning: 'Blank (bank default)' });
    expect(cpa005RowToCsvCells(row, false)[8]).toBe('');
  });

  it('masks the account and the return account, in the same columns as the header', () => {
    const row = cpa005ToRows(parseCpa005(cpaGen()))[1]!;
    const plain = cpa005RowToCsvCells(row, false);
    const masked = cpa005RowToCsvCells(row, true);
    expect(plain).toHaveLength(CPA005_CSV_COLUMNS.length);
    expect(masked).toHaveLength(CPA005_CSV_COLUMNS.length);
    const col = (name: (typeof CPA005_CSV_COLUMNS)[number]): number => CPA005_CSV_COLUMNS.indexOf(name);
    expect(plain[col('Account Number')]).toBe('20020022');
    expect(masked[col('Account Number')]).toBe('****0022');
    expect(plain[col('Return Account Number')]).toBe('9009009');
    expect(masked[col('Return Account Number')]).toBe('***9009');
    expect(plain[col('Amount')]).toBe('2345.67');
    expect(plain[col('Institution')]).toBe('999');
    expect(plain[col('Transit')]).toBe('00022');
    expect(plain[col('Name')]).toBe('BLAKE SAMPLE');
    expect(masked.join('|')).not.toContain('20020022');
  });

  it('neutralises spreadsheet formulas in the exported CSV', () => {
    const spec = cpaSpec({
      transactions: [txn({ payeeName: '=HYPERLINK("http://x","y")', crossReference: '+1+1', sundryInformation: '@SUM(A1)' }), txn({ payeeName: '-2+3' })],
    });
    const csv = cpa005ToCsv(parseCpa005(cpaGen(spec)));
    const parsed = parseDelimited(csv);
    expect(parsed.rows[0]).toEqual([...CPA005_CSV_COLUMNS]);
    expect(parsed.rows).toHaveLength(3);
    const name = CPA005_CSV_COLUMNS.indexOf('Name');
    expect(parsed.rows[1]![name]).toBe(`'=HYPERLINK("http://x","y")`);
    expect(parsed.rows[1]![CPA005_CSV_COLUMNS.indexOf('Cross Reference')]).toBe("'+1+1");
    expect(parsed.rows[1]![CPA005_CSV_COLUMNS.indexOf('Sundry Information')]).toBe("'@SUM(A1)");
    expect(parsed.rows[2]![name]).toBe("'-2+3");
    for (const row of parsed.rows.slice(1)) for (const cell of row) expect(cell).not.toMatch(/^[=+\-@]/);
    const maskedCsv = cpa005ToCsv(parseCpa005(cpaGen()), { maskAccounts: true });
    expect(maskedCsv).not.toContain('20020022');
    expect(maskedCsv).toContain('****0022');
  });

  it('lists E, F, I and J transactions with their direction, marked as not fully validated', () => {
    const lines = cpaLines();
    const returned = setSeg([setCols([lines[2]!], 1, 1, 'J')[0]!], 1, 1, 1, '901');
    const rows = cpa005ToRows(parseCpa005([lines[0]!, lines[1]!, returned[0]!, lines[3]!].join('\n')));
    expect(rows[6]).toMatchObject({ recordType: 'J', direction: 'debit', fullyValidated: false, transactionMeaning: 'Return: Not sufficient funds (debit only)' });
  });
});

describe('samples', () => {
  it('the clean sample has no errors and no warnings', () => {
    const text = cpa005SampleFile();
    const result = validateCpa005(text, { today: CPA_TODAY });
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(result.summary).toMatchObject({ recordCount: 4, transactionCount: 8, creditCount: 8, totalCreditCents: 1442107, creationDate: '2030-01-14', paymentDates: ['2030-01-15'] });
    expect(text.split('\r\n').slice(0, 4).every((l) => l.length === 1464)).toBe(true);
    // Checked on any day before the sample's dates go stale, it still has no warnings.
    expect(cpaCodes(validateCpa005(text, { today: { year: 2026, month: 12, day: 11 } }), 'warning')).toEqual([]);
  });

  it('the sample with errors has exactly the planted errors', () => {
    const result = validateCpa005(cpa005SampleFileWithErrors(), { today: CPA_TODAY });
    const errors = result.findings.filter((f) => f.severity === 'error');
    expect(errors.map((f) => `${f.code}@${f.line}`)).toEqual(CPA005_SAMPLE_PLANTED_ERRORS.map((p) => `${p.code}@${p.line}`));
    expect(cpaCodes(result, 'warning')).toEqual([]);
    expect(result.noErrors).toBe(false);
    expect(cpa005SampleFileWithErrors().split('\r\n').slice(0, 4).every((l) => l.length === 1464)).toBe(true);
  });

  it('the CSV sample has a header row and eight data rows', () => {
    const parsed = parseDelimited(cpa005SampleCsv());
    expect(parsed.rows).toHaveLength(9);
    expect(parsed.rows[0]).toEqual(['Name', 'Institution', 'Transit', 'Account Number', 'Amount', 'Employee Number']);
    expect(parsed.rows[1]).toEqual(['Alex Example', '999', '00011', '1001001', '1500.00', 'E0001']);
  });

  it('uses only placeholder identifiers', () => {
    const rows = cpa005ToRows(parseCpa005(cpa005SampleFile()));
    for (const row of rows) expect(row.institution).toBe('999');
    expect(parseCpa005(cpa005SampleFile()).header!.fields.destinationDataCentre).toBe('99999');
  });
});

describe('large and hostile input', () => {
  it('validates 60,000 transactions (10,002 records, about 14.6 MB) quickly', () => {
    const transactions = Array.from({ length: 60_000 }, (_, i) => txn({ amountCents: (i % 5000) + 1, accountNumber: String(1_000_000 + i) }));
    const text = cpaGen(cpaSpec({ transactions }));
    expect(text.length).toBe(10_002 * 1466);
    const started = Date.now();
    const result = validateCpa005(text, { today: CPA_TODAY });
    const elapsed = Date.now() - started;
    expect(cpaCodes(result, 'error')).toEqual([]);
    expect(result.summary.transactionCount).toBe(60_000);
    expect(result.summary.recordCount).toBe(10_002);
    let expected = 0;
    for (let i = 0; i < 60_000; i++) expected += (i % 5000) + 1;
    expect(result.summary.totalCreditCents).toBe(expected);
    expect(cpa005ToRows(parseCpa005(text))).toHaveLength(60_000);
    expect(elapsed).toBeLessThan(5000);
  }, 30_000);

  it('never throws, whatever it is given', () => {
    const base = cpaGen();
    const hostile: string[] = [
      'A',
      'Z',
      'C',
      'AZ',
      '$$',
      '$$$$',
      '$$\n$$\n$$',
      '\0\0\0',
      '\r\r\r\n\n',
      'A'.repeat(1464),
      'C'.repeat(1464 * 3),
      'Z'.repeat(1463),
      '9'.repeat(5000),
      ' '.repeat(1464) + '\n' + base,
      base.replace(/0/g, 'O'),
      base.replace(/ /g, '\t'),
      base.split('').reverse().join(''),
      base.slice(0, 2000),
      base.slice(700),
      base + base,
      '<script>alert(1)</script>'.padEnd(1464, ' '),
      'name,institution,transit,account,amount\nAlex,999,00011,1001001,15.00\n',
      '{"a":1}',
      '﻿﻿' + base,
      '😀'.repeat(800),
      'A' + 'é'.repeat(1463),
      'C' + '9'.repeat(1463) + '\nZ' + '9'.repeat(1463),
    ];
    // Deterministic pseudo-random damage: overwrite, delete and insert characters.
    let seed = 12345;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const alphabet = 'AZCD0123456789 \n\r\t$é-.,x';
    for (let i = 0; i < 150; i++) {
      const chars = base.split('');
      for (let k = 0; k < 1 + rand(40); k++) {
        const at = rand(chars.length);
        const op = rand(3);
        const ch = alphabet[rand(alphabet.length)]!;
        if (op === 0) chars[at] = ch;
        else if (op === 1) chars.splice(at, 1 + rand(30));
        else chars.splice(at, 0, ch.repeat(1 + rand(5)));
      }
      hostile.push(chars.join(''));
    }
    for (const input of hostile) {
      const label = JSON.stringify(input.slice(0, 30));
      expect(() => parseCpa005(input), label).not.toThrow();
      let result!: ReturnType<typeof validateCpa005>;
      expect(() => {
        result = validateCpa005(input, { today: CPA_TODAY });
      }, label).not.toThrow();
      expect(() => cpa005ToCsv(parseCpa005(input), { maskAccounts: true }), label).not.toThrow();
      expect(result.counts.error + result.counts.warning + result.counts.info).toBe(result.findings.length);
      for (const f of result.findings) {
        expect(['error', 'warning', 'info']).toContain(f.severity);
        expect(['cpa005-format', 'bank-practice', 'tool']).toContain(f.basis);
        expect(f.message.length).toBeGreaterThan(10);
        expect(f.fix.length).toBeGreaterThan(5);
        if (f.start !== null && f.end !== null) expect(f.end).toBeGreaterThanOrEqual(f.start);
      }
    }
  });
});
