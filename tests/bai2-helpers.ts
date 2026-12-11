import { bai2CleanSample, validateBai2, type Bai2Finding, type Bai2ValidateOptions, type Bai2ValidationResult } from '../src/bai2/index.js';

/** The 24 physical lines of the clean sample. */
export function cleanLines(): string[] {
  return bai2CleanSample('\n').trimEnd().split('\n');
}

export interface OneAccountOptions {
  /** Account control total to write in the 49, 98 and 99 records. */
  total?: string | number;
  header01?: string;
  header02?: string;
}

/**
 * Wrap the lines of one account (its 03 record, 88s and 16s) in a complete
 * file with one group. Record counts are filled in from the number of lines;
 * the control total is whatever the test says it should be.
 */
export function oneAccount(body: string[], options: OneAccountOptions = {}): string[] {
  const total = String(options.total ?? 0);
  return [
    options.header01 ?? '01,000000000,EXAMPLECO,300115,0600,1,,,2/',
    options.header02 ?? '02,EXAMPLECO,000000000,1,300114,2359,USD,2/',
    ...body,
    `49,${total},${body.length + 1}/`,
    `98,${total},1,${body.length + 3}/`,
    `99,${total},1,${body.length + 5}/`,
  ];
}

export function bai2Check(lines: string[] | string, options: Bai2ValidateOptions = {}): Bai2ValidationResult {
  return validateBai2(typeof lines === 'string' ? lines : lines.join('\n') + '\n', options);
}

export function bai2Codes(result: Bai2ValidationResult, severity?: Bai2Finding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function bai2Find(result: Bai2ValidationResult, code: string): Bai2Finding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}

/** Replace one line (1-based) of a list of lines. */
export function setLine(lines: string[], lineNumber: number, value: string): string[] {
  const copy = [...lines];
  copy[lineNumber - 1] = value;
  return copy;
}
