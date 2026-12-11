import { validateMt940, type Mt940Finding, type Mt940ValidationResult } from '../src/mt940/index.js';

/**
 * A small MT940 statement that adds up: 100,00 + 50,00 - 20,00 = 130,00.
 * Line numbers: 1 :20:, 2 :25:, 3 :28C:, 4 :60F:, 5 :61:, 6 :86:, 7 :61:, 8 :86:, 9 :62F:, 10 "-".
 */
export function base940(): string[] {
  return [
    ':20:REF1',
    ':25:DE00999999990000012345',
    ':28C:1/1',
    ':60F:C300114EUR100,00',
    ':61:3001150115C50,00NTRFNONREF//BR1',
    ':86:Text one',
    ':61:3001150115D20,00NTRFNONREF//BR2',
    ':86:Text two',
    ':62F:C300115EUR130,00',
    '-',
  ];
}

/** A small MT942 report whose :90D: / :90C: totals match its entries. */
export function base942(): string[] {
  return [
    ':20:REF2',
    ':25:DE00999999990000012345',
    ':28C:0',
    ':34F:EUR0,',
    ':13D:3001151200+0100',
    ':61:3001150115C50,00NTRFNONREF//BR1',
    ':61:3001150115D20,00NTRFNONREF//BR2',
    ':61:3001150115D0,50NCHGNONREF//BR3',
    ':90D:2EUR20,50',
    ':90C:1EUR50,00',
    '-',
  ];
}

/** Replace the first line that starts with `prefix`. */
export function swap(lines: string[], prefix: string, replacement: string | string[]): string[] {
  const i = lines.findIndex((l) => l.startsWith(prefix));
  if (i < 0) throw new Error(`No line starts with ${prefix}`);
  const copy = [...lines];
  copy.splice(i, 1, ...(Array.isArray(replacement) ? replacement : [replacement]));
  return copy;
}

/** Remove the first line that starts with `prefix`. */
export function drop(lines: string[], prefix: string): string[] {
  return swap(lines, prefix, []);
}

/** Insert lines before the first line that starts with `prefix`. */
export function before(lines: string[], prefix: string, added: string | string[]): string[] {
  const i = lines.findIndex((l) => l.startsWith(prefix));
  if (i < 0) throw new Error(`No line starts with ${prefix}`);
  const copy = [...lines];
  copy.splice(i, 0, ...(Array.isArray(added) ? added : [added]));
  return copy;
}

export function text(lines: string[] | string): string {
  return typeof lines === 'string' ? lines : lines.join('\r\n') + '\r\n';
}

export function check(lines: string[] | string): Mt940ValidationResult {
  return validateMt940(text(lines));
}

export function codes(result: Mt940ValidationResult, severity?: Mt940Finding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function find(result: Mt940ValidationResult, code: string): Mt940Finding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}
