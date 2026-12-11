import { generateAba, validateAba, type AbaFileSpec, type AbaTransactionSpec, type AbaValidationResult, type CalendarDate, type Finding } from '../src/aba/index.js';

/** Monday 14 January 2030. The base file is processed on Tuesday 15 January 2030. */
export const ABA_TODAY: CalendarDate = { year: 2030, month: 1, day: 14 };

export function tx(overrides: Partial<AbaTransactionSpec> = {}): AbaTransactionSpec {
  return {
    bsb: '000-001',
    accountNumber: '11112222',
    transactionCode: '53',
    amountCents: 150000,
    accountTitle: 'ALEX EXAMPLE',
    lodgementReference: 'PAY 15JAN',
    traceBsb: '000-999',
    traceAccountNumber: '12345678',
    remitterName: 'EXAMPLE CO',
    ...overrides,
  };
}

export function abaSpec(overrides: Partial<AbaFileSpec> = {}): AbaFileSpec {
  return {
    financialInstitution: 'XXX',
    userName: 'EXAMPLE CO PTY LTD',
    userId: '123456',
    description: 'PAYROLL',
    processingDate: '150130',
    transactions: [
      tx(),
      tx({ bsb: '000-002', accountNumber: '222333', amountCents: 234567, accountTitle: 'BLAKE SAMPLE' }),
      tx({ bsb: '000-003', accountNumber: '333344445', amountCents: 99, accountTitle: 'CASEY TESTCASE', transactionCode: '50' }),
    ],
    ...overrides,
  };
}

export function abaGen(spec: AbaFileSpec = abaSpec(), options: Parameters<typeof generateAba>[1] = {}): string {
  const result = generateAba(spec, options);
  if (!result.ok) throw new Error(`generate failed: ${JSON.stringify(result.errors)}`);
  return result.text;
}

/** Lines of the base file: 1 descriptive, 2-4 detail, 5 file total. */
export function abaLines(spec: AbaFileSpec = abaSpec()): string[] {
  return abaGen(spec, { finalNewline: false }).split('\r\n');
}

/** Replace characters start..(start+value.length-1), 1-based, on one line. */
export function setCols(lines: string[], lineNumber: number, start: number, value: string): string[] {
  const copy = [...lines];
  const line = copy[lineNumber - 1]!;
  copy[lineNumber - 1] = line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
  return copy;
}

export function abaCheck(lines: string[] | string, today: CalendarDate = ABA_TODAY): AbaValidationResult {
  const text = typeof lines === 'string' ? lines : lines.join('\r\n') + '\r\n';
  return validateAba(text, { today });
}

export function abaCodes(result: AbaValidationResult, severity?: Finding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function abaFind(result: AbaValidationResult, code: string): Finding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}
