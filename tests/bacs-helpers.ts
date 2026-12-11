import {
  generateBacs,
  validateBacs,
  type BacsFileSpec,
  type BacsFinding,
  type BacsGenerateOptions,
  type BacsTransactionSpec,
  type BacsValidationResult,
  type CalendarDate,
} from '../src/bacs/index.js';

/** Monday 14 January 2030. The base file is processed on Tuesday 15 January 2030. */
export const BACS_TODAY: CalendarDate = { year: 2030, month: 1, day: 14 };

export function btx(overrides: Partial<BacsTransactionSpec> = {}): BacsTransactionSpec {
  return {
    sortCode: '000001',
    accountNumber: '11112222',
    transactionCode: '99',
    amountPence: 150000,
    name: 'ALEX EXAMPLE',
    reference: 'PAY 15JAN',
    ...overrides,
  };
}

export function bacsSpec(overrides: Partial<BacsFileSpec> = {}): BacsFileSpec {
  return {
    serviceUserNumber: '123456',
    serialNumber: '000007',
    originatingSortCode: '000099',
    originatingAccountNumber: '12345678',
    originatorName: 'EXAMPLE CO LTD',
    processingDate: '2030-01-15',
    creationDate: '2030-01-14',
    transactions: [
      btx(),
      btx({ sortCode: '000002', accountNumber: '22223333', amountPence: 234567, name: 'BLAKE SAMPLE' }),
      btx({ sortCode: '000003', accountNumber: '33334444', amountPence: 99, name: 'CASEY TESTCASE' }),
    ],
    ...overrides,
  };
}

/** A Direct Debit file: three collections (codes 01, 17, 17) and a code 99 contra. */
export function debitSpec(overrides: Partial<BacsFileSpec> = {}): BacsFileSpec {
  return bacsSpec({
    transactions: [
      btx({ transactionCode: '01', reference: 'MEMBER-0001' }),
      btx({ transactionCode: '17', reference: 'MEMBER-0002', sortCode: '000002', accountNumber: '22223333' }),
      btx({ transactionCode: '17', reference: 'MEMBER-0003', sortCode: '000003', accountNumber: '33334444' }),
    ],
    ...overrides,
  });
}

export function bacsGen(spec: BacsFileSpec = bacsSpec(), options: BacsGenerateOptions = {}): string {
  const result = generateBacs(spec, options);
  if (!result.ok) throw new Error(`generate failed: ${JSON.stringify(result.errors)}`);
  return result.text;
}

/**
 * Lines of the base file: 1 VOL1, 2 HDR1, 3 HDR2, 4 UHL1, 5-7 payments,
 * 8 contra, 9 EOF1, 10 EOF2, 11 UTL1.
 */
export function bacsLines(spec: BacsFileSpec = bacsSpec(), options: BacsGenerateOptions = {}): string[] {
  const result = generateBacs(spec, { ...options, lineEnding: 'CRLF', finalNewline: false });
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

/** Codes of rules that the spec marks CONFIRMED: the only ones that may be errors. */
export const CONFIRMED_ERROR_CODES: ReadonlySet<string> = new Set([
  'EMPTY_FILE',
  'UNKNOWN_LABEL',
  'RECORD_LENGTH',
  'MIXED_RECORD_LENGTHS',
  'LABEL_ORDER',
  'MISSING_LABEL',
  'DECLARED_RECORD_LENGTH',
  'RECORD_LENGTH_MISMATCH',
  'SORT_CODE_FORMAT',
  'ACCOUNT_NUMBER_FORMAT',
  'INVALID_TRANSACTION_CODE',
  'AMOUNT_FORMAT',
  'CHARACTER_NOT_ALLOWED',
  'INVALID_DATE',
  'CONTRA_ACCOUNT_MISMATCH',
  'CONTRA_REFERENCE',
  'CONTRA_TRANSACTION_CODE',
  'CONTRA_AMOUNT',
  'FIELD_NOT_NUMERIC',
  'DEBIT_TOTAL',
  'CREDIT_TOTAL',
  'DEBIT_COUNT',
  'CREDIT_COUNT',
  'TOTALS_NOT_BALANCED',
]);

/**
 * Validate, and assert the severity policy on every result: an error always
 * has basis "bacs-format" and a code from the confirmed list; nothing with
 * basis "bank-practice" or "tool" is ever an error.
 */
export function bacsCheck(lines: string[] | string, today: CalendarDate = BACS_TODAY): BacsValidationResult {
  const text = typeof lines === 'string' ? lines : lines.join('\r\n') + '\r\n';
  const result = validateBacs(text, { today });
  for (const f of result.findings) {
    if (f.severity === 'error') {
      if (f.basis !== 'bacs-format' || !CONFIRMED_ERROR_CODES.has(f.code)) {
        throw new Error(`Severity policy broken: ${f.code} is an error with basis ${f.basis}`);
      }
    }
    if (f.message.length < 20 || f.fix.length < 10) throw new Error(`Finding ${f.code} has no usable message or fix`);
    if (/approv|accredit|certif/i.test(f.message + f.fix)) throw new Error(`Finding ${f.code} implies scheme approval`);
  }
  return result;
}

export function bacsCodes(result: BacsValidationResult, severity?: BacsFinding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function bacsFind(result: BacsValidationResult, code: string): BacsFinding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}
