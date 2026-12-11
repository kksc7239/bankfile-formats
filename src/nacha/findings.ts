import { ALL_LAYOUTS, type FieldDef, type RecordLayoutId } from './fields.js';
import type { Finding, FindingBasis, ParsedRecord, Severity } from './types.js';

const RECORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  '1': 'File Header (1)',
  '5': 'Batch Header (5)',
  '6': 'Entry Detail (6)',
  '7': 'Addenda (7)',
  '8': 'Batch Control (8)',
  '9': 'File Control (9)',
  padding: 'Padding (all 9s)',
};

export function recordTypeLabel(kind: string): string | null {
  return RECORD_TYPE_LABELS[kind] ?? null;
}

export function layoutRecordTypeLabel(layout: RecordLayoutId): string {
  return RECORD_TYPE_LABELS[ALL_LAYOUTS[layout].recordTypeCode]!;
}

export interface FindingInput {
  code: string;
  severity: Severity;
  basis?: FindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  message: string;
  fix: string;
}

export function makeFinding(input: FindingInput): Finding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'nacha-format',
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

/** Build a finding that points at one field of a parsed record. */
export function fieldFinding(
  record: ParsedRecord,
  fieldKey: string,
  input: Omit<FindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value'> & { value?: string },
): Finding {
  const def: FieldDef | undefined = ALL_LAYOUTS[record.layout].fields.find((f) => f.key === fieldKey);
  if (!def) throw new Error(`Unknown field "${fieldKey}" in layout "${record.layout}"`);
  return makeFinding({
    ...input,
    line: record.line,
    recordType: layoutRecordTypeLabel(record.layout),
    field: def.name,
    start: def.start,
    end: def.end,
    value: input.value ?? record.fields[fieldKey] ?? null,
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Sort most serious first; within a severity, in file order (file-level findings first). */
export function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
