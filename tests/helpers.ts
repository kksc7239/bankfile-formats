import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  generateNacha,
  validateNacha,
  type CalendarDate,
  type Finding,
  type NachaBatchSpec,
  type NachaFileSpec,
  type ValidationResult,
} from '../src/nacha/index.js';

/** Wednesday 13 January 2027. The base file settles on Friday 15 January 2027. */
export const TODAY: CalendarDate = { year: 2027, month: 1, day: 13 };

/**
 * Routing numbers used in hand-made fixtures. All pass the check digit test
 * and are published test values or obvious example sequences:
 * 110000000 (Stripe test), 222222226 (Dwolla sandbox), 123456780 and
 * 111111118 (example digit sequences).
 */
export const RTN = { a: '110000000', b: '222222226', c: '123456780', d: '111111118' } as const;

export function baseBatch(overrides: Partial<NachaBatchSpec> = {}): NachaBatchSpec {
  return {
    companyName: 'EXAMPLE CO',
    companyIdentification: '1234567890',
    secCode: 'PPD',
    companyEntryDescription: 'PAYROLL',
    effectiveEntryDate: '270115',
    odfiIdentification: '11000000',
    entries: [
      { transactionCode: '22', routingNumber: RTN.b, accountNumber: '1001001', amountCents: 150000, name: 'ALEX EXAMPLE', identificationNumber: 'E001' },
      { transactionCode: '32', routingNumber: RTN.c, accountNumber: '2002002', amountCents: 234567, name: 'BLAKE SAMPLE', identificationNumber: 'E002', addenda: 'JAN BONUS' },
      { transactionCode: '22', routingNumber: RTN.d, accountNumber: '3003003', amountCents: 99, name: 'CASEY TESTCASE', identificationNumber: 'E003' },
    ],
    ...overrides,
  };
}

export function baseSpec(overrides: Partial<NachaFileSpec> = {}): NachaFileSpec {
  return {
    immediateDestination: RTN.a,
    immediateOrigin: '1234567890',
    immediateDestinationName: 'EXAMPLE BANK',
    immediateOriginName: 'EXAMPLE CO',
    fileCreationDate: '270113',
    fileCreationTime: '0930',
    fileIdModifier: 'A',
    batches: [baseBatch()],
    ...overrides,
  };
}

export function gen(spec: NachaFileSpec = baseSpec(), options: Parameters<typeof generateNacha>[1] = {}): string {
  const result = generateNacha(spec, options);
  if (!result.ok) throw new Error(`generate failed: ${JSON.stringify(result.errors)}`);
  return result.text;
}

/** Lines of the base file: 1 header, 2 batch header, 3 entry, 4 entry, 5 addenda, 6 entry, 7 batch control, 8 file control, 9-10 padding. */
export function baseLines(): string[] {
  return gen().trimEnd().split('\n');
}

/** Replace characters start..(start+value.length-1), 1-based, on one line. */
export function setColumns(lines: string[], lineNumber: number, start: number, value: string): string[] {
  const copy = [...lines];
  const line = copy[lineNumber - 1]!;
  copy[lineNumber - 1] = line.slice(0, start - 1) + value + line.slice(start - 1 + value.length);
  return copy;
}

export function check(lines: string[] | string, today: CalendarDate = TODAY): ValidationResult {
  const text = typeof lines === 'string' ? lines : lines.join('\n') + '\n';
  return validateNacha(text, { today });
}

export function errors(result: ValidationResult): Finding[] {
  return result.findings.filter((f) => f.severity === 'error');
}

export function codes(result: ValidationResult, severity?: Finding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function find(result: ValidationResult, code: string): Finding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}

export function moovFixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/moov/${name}`, import.meta.url)), 'latin1');
}
