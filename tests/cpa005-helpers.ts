import {
  cpa005SegmentStart,
  generateCpa005,
  validateCpa005,
  type CalendarDate,
  type Cpa005FileSpec,
  type Cpa005Finding,
  type Cpa005GenerateOptions,
  type Cpa005TransactionSpec,
  type Cpa005ValidationResult,
} from '../src/cpa005/index.js';

/** Monday 14 January 2030. The base file is created that day for payment on Tuesday 15 January 2030. */
export const CPA_TODAY: CalendarDate = { year: 2030, month: 1, day: 14 };

export function txn(overrides: Partial<Cpa005TransactionSpec> = {}): Cpa005TransactionSpec {
  return {
    recordType: 'C',
    transactionType: '200',
    amountCents: 150000,
    date: '030015',
    institutionId: '099900011',
    accountNumber: '1001001',
    payeeName: 'ALEX EXAMPLE',
    crossReference: 'E0001',
    ...overrides,
  };
}

/**
 * Seven credits: record 2 holds six segments, record 3 holds one.
 * Lines: 1 header (A), 2 credit (C, six segments), 3 credit (C, one segment), 4 trailer (Z).
 * Credit total: 150000 + 234567 + 99 + 5000 + 100 + 250000 + 1 = 639767 cents.
 */
export function cpaSpec(overrides: Partial<Cpa005FileSpec> = {}): Cpa005FileSpec {
  return {
    originatorId: 'EXAMPLE001',
    fileCreationNumber: '0042',
    creationDate: '030014',
    destinationDataCentre: '99999',
    currency: 'CAD',
    originatorShortName: 'EXAMPLE CO',
    originatorLongName: 'EXAMPLE COMPANY LTD',
    returnInstitutionId: '099900099',
    returnAccountNumber: '9009009',
    transactions: [
      txn(),
      txn({ institutionId: '099900022', accountNumber: '20020022', amountCents: 234567, payeeName: 'BLAKE SAMPLE', crossReference: 'E0002' }),
      txn({ institutionId: '099900033', accountNumber: '300300300', amountCents: 99, payeeName: 'CASEY TESTCASE', crossReference: 'E0003' }),
      txn({ accountNumber: '4004004', amountCents: 5000, payeeName: 'DEVON PLACEHOLDER', crossReference: 'E0004' }),
      txn({ accountNumber: '5005005', amountCents: 100, payeeName: 'EMERY FICTIONAL', crossReference: 'E0005' }),
      txn({ accountNumber: '6006006', amountCents: 250000, payeeName: 'FINLEY MADEUP', crossReference: 'E0006' }),
      txn({ accountNumber: '7007007', amountCents: 1, payeeName: 'GRAY SPECIMEN', crossReference: 'E0007' }),
    ],
    ...overrides,
  };
}

export const BASE_CREDIT_TOTAL = 639767;

export function cpaGen(spec: Cpa005FileSpec = cpaSpec(), options: Cpa005GenerateOptions = {}): string {
  const result = generateCpa005(spec, options);
  if (!result.ok) throw new Error(`generate failed: ${JSON.stringify(result.errors)}`);
  return result.text;
}

/** Records of the base file, without line endings. */
export function cpaLines(spec: Cpa005FileSpec = cpaSpec(), options: Cpa005GenerateOptions = {}): string[] {
  const result = generateCpa005(spec, options);
  if (!result.ok) throw new Error(`generate failed: ${JSON.stringify(result.errors)}`);
  return result.records;
}

/** Replace characters start..(start+value.length-1), 1-based, on one line. */
export function setCols(lines: string[], lineNumber: number, start: number, value: string): string[] {
  const copy = [...lines];
  const line = copy[lineNumber - 1]!;
  copy[lineNumber - 1] = line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
  return copy;
}

/** Replace characters in a segment: offset is the 1-based position within the 240-character segment. */
export function setSeg(lines: string[], lineNumber: number, segment: number, offset: number, value: string): string[] {
  return setCols(lines, lineNumber, cpa005SegmentStart(segment) + offset - 1, value);
}

/** Absolute position of a segment offset. */
export function segPos(segment: number, offset: number): number {
  return cpa005SegmentStart(segment) + offset - 1;
}

export function cpaCheck(lines: string[] | string, today: CalendarDate = CPA_TODAY): Cpa005ValidationResult {
  const text = typeof lines === 'string' ? lines : lines.join('\r\n') + '\r\n';
  return validateCpa005(text, { today });
}

export function cpaCodes(result: Cpa005ValidationResult, severity?: Cpa005Finding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function cpaFind(result: Cpa005ValidationResult, code: string): Cpa005Finding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}

/** Rewrite the trailer of a set of records so that its counts and totals match the given values. */
export function setTrailer(lines: string[], values: { debitValue?: number; debitCount?: number; creditValue?: number; creditCount?: number }): string[] {
  const n = lines.length;
  let out = lines;
  if (values.debitValue !== undefined) out = setCols(out, n, 25, String(values.debitValue).padStart(14, '0'));
  if (values.debitCount !== undefined) out = setCols(out, n, 39, String(values.debitCount).padStart(8, '0'));
  if (values.creditValue !== undefined) out = setCols(out, n, 47, String(values.creditValue).padStart(14, '0'));
  if (values.creditCount !== undefined) out = setCols(out, n, 61, String(values.creditCount).padStart(8, '0'));
  return out;
}
