import type { Severity } from '../nacha/types.js';
import { mt940TagLabel } from './fields.js';
import type { Mt940Field, Mt940Finding, Mt940FindingBasis, Mt940Span } from './types.js';

export interface Mt940FindingInput {
  code: string;
  severity: Severity;
  basis?: Mt940FindingBasis;
  line?: number | null;
  /** Tag label, e.g. ":61: Statement line". */
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  message: string;
  fix: string;
}

export function makeMt940Finding(input: Mt940FindingInput): Mt940Finding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'mt940-format',
    line: input.line ?? null,
    recordType: input.recordType ?? null,
    field: input.field ?? null,
    start: input.start ?? null,
    end: input.end ?? null,
    value: input.value ?? null,
    message: input.message,
    fix: input.fix,
  };
}

/**
 * Build a finding that points at a field, or at one sub-field of it when a
 * span is given. Without a span it covers the first line of the field's value.
 */
export function mt940FieldFinding(
  field: Mt940Field,
  input: Omit<Mt940FindingInput, 'line' | 'recordType' | 'start' | 'end'> & { span?: Mt940Span | undefined },
): Mt940Finding {
  const { span, ...rest } = input;
  const first = field.lines[0];
  const whole: Mt940Span | null = first
    ? { line: first.line, start: first.col, end: Math.max(first.col, first.col + first.text.length - 1) }
    : null;
  const at = span ?? whole;
  return makeMt940Finding({
    ...rest,
    line: at ? at.line : field.line,
    recordType: mt940TagLabel(field.tag),
    start: at ? at.start : null,
    end: at ? at.end : null,
    value: rest.value ?? (span ? null : (first?.text ?? null)),
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Sort most serious first; within a severity, in file order (file-level findings first). */
export function sortMt940Findings(findings: Mt940Finding[]): Mt940Finding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
