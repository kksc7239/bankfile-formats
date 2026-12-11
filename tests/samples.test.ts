/**
 * The library parts of the website's integration tests: the synthetic samples
 * of every format validate as documented, the planted mistakes are found, and
 * every finding basis has a label. Also the byte decoders.
 */
import { describe, expect, it } from 'vitest';
import { decodeCsvBytes, decodeFixedWidthBytes, decodeNachaBytes } from '../src/io/decode.js';
import { parseDelimited } from '../src/csv/csv.js';
import { findingBasisLabel } from '../src/findingBasis.js';
import { validateNacha } from '../src/nacha/index.js';
import { validateAba } from '../src/aba/index.js';
import { BAI2_ERROR_SAMPLE_PLANTED, bai2CleanSample, bai2ErrorSample, validateBai2 } from '../src/bai2/index.js';
import {
  CPA005_RECORD_LENGTH,
  CPA005_SAMPLE_CREATION_DATE,
  CPA005_SAMPLE_PLANTED_ERRORS,
  cpa005SampleCsv,
  cpa005SampleFile,
  cpa005SampleFileWithErrors,
  parseIsoDate,
  validateCpa005,
} from '../src/cpa005/index.js';
import { SAMPLE_BACS_SORT_CODES, SAMPLE_BACS_TODAY, sampleBacs, sampleBacsCsv, sampleBacsWithErrors, sampleBacsWithoutLabels, validateBacs } from '../src/bacs/index.js';
import { sampleCamt052, sampleCamt053, sampleCamt053V02, sampleCamt053WithErrors, sampleCamt054, validateCamt } from '../src/camt/index.js';
import { mt940SampleClean, mt940SampleEnvelope, mt940SampleWithErrors, mt942SampleClean, validateMt940 } from '../src/mt940/index.js';
import { checkCreditorId, checkIban, validateSepa } from '../src/sepa/index.js';
import {
  SAMPLE_BSBS,
  SAMPLE_CREDITOR_ID,
  SAMPLE_IBANS,
  SAMPLE_ROUTING_NUMBERS,
  SAMPLE_SEPA_NOW,
  sampleAba,
  sampleAbaCsv,
  sampleAbaWithErrors,
  sampleCsv,
  sampleNacha,
  sampleNachaWithErrors,
  samplePain001,
  samplePain001V03,
  samplePain001WithErrors,
  samplePain008,
  samplePain008WithErrors,
} from '../src/samples.js';

describe('NACHA samples', () => {
  it('uses only the documented test routing numbers, all valid by check digit', () => {
    const rows = parseDelimited(sampleCsv()).rows.slice(1);
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(SAMPLE_ROUTING_NUMBERS).toContain(row[1]);
  });

  it('sample NACHA file has no errors or warnings', () => {
    const text = sampleNacha();
    const result = validateNacha(text, { today: { year: 2030, month: 1, day: 14 } });
    expect(result.counts).toMatchObject({ error: 0, warning: 0 });
    expect(result.summary).toMatchObject({ entryCount: 8, addendaCount: 2, totalCreditCents: 1442107, recordCount: 20 });
    expect(text.split('\r\n').slice(0, 20).every((l) => l.length === 94)).toBe(true);
  });

  it('sample with errors has exactly the four planted errors and the weekend warning', () => {
    const result = validateNacha(sampleNachaWithErrors(), { today: { year: 2030, month: 1, day: 14 } });
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([
      'ROUTING_CHECK_DIGIT@3',
      'BATCH_CREDIT_TOTAL@13',
      'ENTRY_HASH@14',
      'FILE_CREDIT_TOTAL@14',
      'EFFECTIVE_DATE_WEEKEND@2',
    ]);
  });
});

describe('ABA samples', () => {
  const today = { year: 2030, month: 1, day: 14 };

  it('uses only invented BSBs with the 000 prefix', () => {
    const rows = parseDelimited(sampleAbaCsv()).rows.slice(1);
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(SAMPLE_BSBS).toContain(row[1]);
      expect(row[1]).toMatch(/^000-\d{3}$/);
    }
  });

  it('sample ABA file has no errors or warnings', () => {
    const text = sampleAba();
    const result = validateAba(text, { today });
    expect(result.counts).toMatchObject({ error: 0, warning: 0 });
    expect(result.summary).toMatchObject({ transactionCount: 8, totalCreditCents: 1442107, totalDebitCents: 0, recordCount: 10, lineEnding: 'CRLF' });
    const lines = text.split('\r\n');
    expect(lines).toHaveLength(11);
    expect(lines.slice(0, 10).every((l) => l.length === 120)).toBe(true);
    expect(text).toMatch(/^[\x20-\x7E\r\n]+$/);
  });

  it('sample with errors has exactly the planted errors and the weekend warning', () => {
    const result = validateAba(sampleAbaWithErrors(), { today });
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([
      'BSB_FORMAT@2',
      'NET_TOTAL@10',
      'CREDIT_TOTAL@10',
      'RECORD_COUNT@10',
      'PROCESSING_DATE_WEEKEND@1',
    ]);
  });
});

describe('BAI2 samples', () => {
  it('clean sample has no findings at all', () => {
    const result = validateBai2(bai2CleanSample());
    expect(result.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(result.summary).toMatchObject({ groupCount: 2, accountCount: 3, transactionCount: 7, recordCount: 24 });
    expect(bai2CleanSample()).toMatch(/^[\x20-\x7E\r\n]+$/);
  });

  it('sample with errors has exactly the planted errors, each with a labelled basis', () => {
    const result = validateBai2(bai2ErrorSample());
    expect(result.findings.filter((f) => f.severity === 'error').map((f) => ({ code: f.code, line: f.line }))).toEqual([...BAI2_ERROR_SAMPLE_PLANTED]);
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });
});

describe('CPA 005 samples', () => {
  const today = parseIsoDate(CPA005_SAMPLE_CREATION_DATE)!;

  it('clean sample has no errors or warnings, and every finding basis has a label', () => {
    const text = cpa005SampleFile();
    const result = validateCpa005(text, { today });
    expect(result.counts).toMatchObject({ error: 0, warning: 0 });
    expect(result.supported).toBe(true);
    expect(result.summary).toMatchObject({ transactionCount: 8, creditCount: 8, totalCreditCents: 1442107, recordCount: 4, lineEnding: 'CRLF' });
    const lines = text.split('\r\n');
    expect(lines.slice(0, 4).every((l) => l.length === CPA005_RECORD_LENGTH)).toBe(true);
    expect(text).toMatch(/^[\x20-\x7E\r\n]+$/);
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });

  it('sample with errors has exactly the planted errors', () => {
    const result = validateCpa005(cpa005SampleFileWithErrors(), { today });
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => ({ code: f.code, line: f.line }))).toEqual(
      CPA005_SAMPLE_PLANTED_ERRORS.map((e) => ({ code: e.code, line: e.line })),
    );
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });

  it('uses only the placeholder institution number in the sample rows', () => {
    const rows = parseDelimited(cpa005SampleCsv()).rows.slice(1);
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row[1]).toBe('999');
  });
});

describe('Bacs Standard 18 samples', () => {
  const today = SAMPLE_BACS_TODAY;

  it('clean samples have no errors or warnings, and every finding basis has a label', () => {
    for (const text of [sampleBacs(), sampleBacsWithoutLabels()]) {
      const result = validateBacs(text, { today });
      expect(result.counts).toMatchObject({ error: 0, warning: 0 });
      expect(result.summary).toMatchObject({ paymentCount: 8, paymentTotalPence: 1442107, contraCount: 1, balanced: true, recordLength: 100 });
      expect(text).toMatch(/^[\x20-\x7E\r\n]+$/);
      for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
    }
    expect(validateBacs(sampleBacs(), { today }).summary).toMatchObject({ hasLabels: true, recordCount: 16 });
    expect(validateBacs(sampleBacsWithoutLabels(), { today }).summary).toMatchObject({ hasLabels: false, recordCount: 9 });
  });

  it('sample with errors has the planted mistakes and what follows from them', () => {
    const result = validateBacs(sampleBacsWithErrors(), { today });
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([
      'SORT_CODE_FORMAT@6',
      'CHARACTER_NOT_ALLOWED@10',
      'CONTRA_AMOUNT@13',
      'CREDIT_TOTAL@16',
      'CREDIT_COUNT@16',
      'LOWER_CASE@10',
    ]);
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });

  it('uses only invented sort codes starting with 00', () => {
    const rows = parseDelimited(sampleBacsCsv()).rows.slice(1);
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(SAMPLE_BACS_SORT_CODES).toContain(row[1]!.replace(/-/g, ''));
  });
});

describe('CAMT samples', () => {
  it('clean samples have no errors or warnings, and every finding basis has a label', () => {
    for (const sample of [sampleCamt053(), sampleCamt053V02(), sampleCamt052(), sampleCamt054()]) {
      const result = validateCamt(sample);
      expect(result.counts).toMatchObject({ error: 0, warning: 0 });
      for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
      expect(sample).toMatch(/^[\x20-\x7E\n]+$/);
    }
    expect(validateCamt(sampleCamt053()).summary.statements[0]!.balanceCheck.status).toBe('ok');
    expect(validateCamt(sampleCamt053V02()).summary.statements[0]!.balanceCheck.status).toBe('ok');
  });

  it('sample with errors has exactly the planted errors and warnings, each with a labelled basis', () => {
    const result = validateCamt(sampleCamt053WithErrors());
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([
      'AMOUNT_FORMAT@42',
      'CREDIT_DEBIT_INVALID@62',
      'DATE_FORMAT@86',
      'DATE_FORMAT@89',
      'AMOUNT_FORMAT@99',
      'CURRENCY_MISSING@99',
      'BALANCE_MISMATCH@139',
      'SUMMARY_MISMATCH@153',
    ]);
    expect(result.findings.find((f) => f.code === 'BALANCE_MISMATCH')).toMatchObject({ severity: 'warning', basis: 'consistency-check' });
    expect(validateCamt(sampleCamt053()).verdict).toContain('not XML Schema (XSD) validation');
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });
});

describe('MT940 samples', () => {
  it('clean samples have no errors or warnings, and every finding basis has a label', () => {
    for (const sample of [mt940SampleClean(), mt940SampleEnvelope(), mt942SampleClean()]) {
      const result = validateMt940(sample);
      expect(result.counts).toMatchObject({ error: 0, warning: 0 });
      expect(result.summary.balanceChecks).toMatchObject({ failed: 0, notCheckable: 0 });
      for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
      expect(sample).toMatch(/^[\x20-\x7E\r\n]+$/);
      expect(result.verdict).toContain('not validation against the SWIFT standard');
    }
  });

  it('sample with errors has exactly the planted errors and the missing-tag warning', () => {
    const result = validateMt940(mt940SampleWithErrors());
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}@${f.line}`)).toEqual([
      'AMOUNT_FORMAT@11',
      'BALANCE_MISMATCH@13',
      'ENTRY_VALUE_DATE@21',
      'ENTRY_TYPE_CODE@23',
      'MISSING_TAG@16',
    ]);
    for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
  });
});

describe('SEPA samples', () => {
  const TODAY = SAMPLE_SEPA_NOW.date;

  it('use only invented identifiers that pass the check digit tests', () => {
    for (const iban of Object.values(SAMPLE_IBANS)) {
      expect(checkIban(iban).ok, iban).toBe(true);
      expect(iban).toMatch(/9{3,}|TEST/);
    }
    expect(checkCreditorId(SAMPLE_CREDITOR_ID).ok).toBe(true);
  });

  it('clean samples have no errors or warnings in any of the four versions', () => {
    const files = {
      'pain.001.001.09': samplePain001(),
      'pain.001.001.03': samplePain001V03(),
      'pain.008.001.08': samplePain008(),
      'pain.008.001.02': samplePain008('pain.008.001.02'),
    };
    for (const [version, text] of Object.entries(files)) {
      const result = validateSepa(text, { today: TODAY });
      expect(result.summary.version, version).toBe(version);
      expect(result.counts.error, version).toBe(0);
      expect(result.findings.filter((f) => f.severity === 'warning').map((f) => f.code), version).toEqual(version.endsWith('.09') || version.endsWith('.08') ? [] : ['LEGACY_VERSION']);
      for (const f of result.findings) expect(findingBasisLabel(f.basis)).toBeTruthy();
      expect(result.verdict).toMatch(/confirm with your bank/);
      expect(result.verdict).not.toMatch(/will accept/i);
    }
  });

  it('samples with errors have exactly the planted problems, each with a labelled basis and a location', () => {
    const ct = validateSepa(samplePain001WithErrors(), { today: TODAY });
    expect(ct.findings.filter((f) => f.severity !== 'info').map((f) => `${f.severity}:${f.code}`).sort()).toEqual(
      ['error:GRP_CTRL_SUM_MISMATCH', 'error:IBAN_CHECKSUM', 'error:PMT_CTRL_SUM_MISMATCH', 'error:UNKNOWN_ELEMENT', 'warning:REQUESTED_DATE_WEEKEND'].sort(),
    );
    const dd = validateSepa(samplePain008WithErrors(), { today: TODAY });
    expect(dd.findings.filter((f) => f.severity !== 'info').map((f) => `${f.severity}:${f.code}`).sort()).toEqual(
      ['error:CREDITOR_ID_CHECK_DIGITS', 'error:GRP_NB_OF_TXS_MISMATCH', 'error:MANDATE_DATE_MISSING', 'error:VALUE_NOT_ALLOWED'].sort(),
    );
    for (const f of [...ct.findings, ...dd.findings]) {
      expect(findingBasisLabel(f.basis)).toBeTruthy();
      if (f.severity !== 'info') {
        expect(f.line, f.code).not.toBeNull();
        expect(f.path, f.code).toMatch(/^Document\//);
      }
    }
  });

  it('clean samples have no errors or warnings on the real clock', () => {
    for (const text of [samplePain001(), samplePain008()]) {
      const result = validateSepa(text);
      expect(result.findings.filter((f) => f.severity !== 'info').map((f) => f.code)).toEqual([]);
    }
  });
});

describe('decoding', () => {
  const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);
  const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

  it('reads fixed-width bytes one byte per character', () => {
    expect(decodeNachaBytes(bytes(...ascii('101 ABC'))).text).toBe('101 ABC');
    const utf8 = decodeNachaBytes(bytes(...ascii('JOS'), 0xc3, 0xa9));
    expect(utf8.text).toHaveLength(5);
    expect(decodeNachaBytes(bytes(...ascii('JOS'), 0xe9)).text).toBe('JOSé');
  });

  it('keeps a UTF-8 byte order mark visible to the validator and flags UTF-16', () => {
    expect(decodeNachaBytes(bytes(0xef, 0xbb, 0xbf, ...ascii('101'))).text).toBe('﻿101');
    const utf16 = decodeNachaBytes(bytes(0xff, 0xfe, 0x31, 0x00, 0x30, 0x00, 0x31, 0x00));
    expect(utf16.text.replace('﻿', '')).toBe('101');
    expect(utf16.note).toMatch(/UTF-16/);
  });

  it('handles a large file without overflowing the call stack', () => {
    const big = new Uint8Array(5_000_000).fill(0x39);
    expect(decodeNachaBytes(big).text).toHaveLength(5_000_000);
    expect(decodeFixedWidthBytes).toBe(decodeNachaBytes);
  });

  it('reads CSV as UTF-8, falling back to Windows-1252', () => {
    expect(decodeCsvBytes(bytes(...ascii('Jos'), 0xc3, 0xa9)).text).toBe('José');
    expect(decodeCsvBytes(bytes(...ascii('Jos'), 0xe9)).text).toBe('José');
    expect(decodeCsvBytes(bytes(0xff, 0xfe, 0x61, 0x00)).text.replace('﻿', '')).toBe('a');
  });
});
