import { BAI2_LAYOUTS_BY_CODE, isBai2RecordCode } from './fields.js';
import type { Bai2Field, Bai2Finding, Bai2FindingBasis, Bai2Record, Severity } from './types.js';

/** e.g. "Group Header (02)", or null for a code that is not a BAI2 record. */
export function bai2RecordLabel(code: string): string | null {
  return isBai2RecordCode(code) ? `${BAI2_LAYOUTS_BY_CODE[code].name} (${code})` : null;
}

export interface Bai2FindingInput {
  code: string;
  severity: Severity;
  basis?: Bai2FindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  message: string;
  fix: string;
}

export function makeBai2Finding(input: Bai2FindingInput): Bai2Finding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'bai2-format',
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

/** Build a finding that points at one field of a record. */
export function bai2FieldFinding(
  record: Bai2Record,
  field: Bai2Field,
  fieldName: string,
  input: Omit<Bai2FindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value'> & { value?: string },
): Bai2Finding {
  return makeBai2Finding({
    ...input,
    line: field.line,
    recordType: bai2RecordLabel(record.code),
    field: fieldName,
    start: field.start,
    end: field.end,
    value: input.value ?? field.value,
  });
}

/** Build a finding that points at a whole record. */
export function bai2RecordFinding(record: Bai2Record, input: Omit<Bai2FindingInput, 'line' | 'recordType'>): Bai2Finding {
  return makeBai2Finding({ ...input, line: record.line, recordType: bai2RecordLabel(record.code) });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then notes; within a severity, in file order. Sorts in place. */
export function sortBai2Findings(findings: Bai2Finding[]): Bai2Finding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
