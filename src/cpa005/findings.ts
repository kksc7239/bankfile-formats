import type { Severity } from '../nacha/types.js';
import {
  CPA005_LAYOUTS_BY_ID,
  CPA005_TRANSACTION_SEGMENT,
  cpa005FieldName,
  cpa005SegmentPosition,
  type Cpa005FieldDef,
} from './fields.js';
import type { Cpa005Finding, Cpa005FindingBasis, Cpa005Record } from './types.js';

const RECORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  A: 'Header record (A)',
  C: 'Credit record (C)',
  D: 'Debit record (D)',
  E: 'Error correction record (E)',
  F: 'Error correction record (F)',
  I: 'Returned credit record (I)',
  J: 'Returned debit record (J)',
  Z: 'Trailer record (Z)',
  routing: 'Routing line',
};

export function cpa005RecordTypeLabel(kind: string): string | null {
  return RECORD_TYPE_LABELS[kind] ?? null;
}

export interface Cpa005FindingInput {
  code: string;
  severity: Severity;
  basis?: Cpa005FindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  segment?: number | null;
  message: string;
  fix: string;
}

export function makeCpa005Finding(input: Cpa005FindingInput): Cpa005Finding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'cpa005-format',
    line: input.line ?? null,
    recordType: input.recordType ?? null,
    field: input.field ?? null,
    start: input.start ?? null,
    end: input.end ?? null,
    value: input.value ?? null,
    message: input.message,
    fix: input.fix,
    segment: input.segment ?? null,
  };
}

type FieldInput = Omit<Cpa005FindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value' | 'segment'> & {
  value?: string;
};

function fieldDef(record: Cpa005Record, key: string): Cpa005FieldDef {
  const layout = record.type === 'A' ? CPA005_LAYOUTS_BY_ID.header : record.type === 'Z' ? CPA005_LAYOUTS_BY_ID.trailer : CPA005_LAYOUTS_BY_ID.common;
  const def = layout.fields.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown field "${key}" in a type ${record.type} record`);
  return def;
}

/** Build a finding that points at one field of the header, the trailer or the common part of a transaction record. */
export function cpa005FieldFinding(record: Cpa005Record, fieldKey: string, input: FieldInput): Cpa005Finding {
  const def = fieldDef(record, fieldKey);
  return makeCpa005Finding({
    ...input,
    line: record.line,
    recordType: cpa005RecordTypeLabel(record.type),
    field: def.name,
    start: def.start,
    end: def.end,
    value: input.value ?? record.fields[fieldKey] ?? null,
  });
}

/** Build a finding that points at one field of one segment (1 to 6) of a transaction record. */
export function cpa005SegmentFinding(record: Cpa005Record, segment: number, fieldKey: string, input: FieldInput): Cpa005Finding {
  const def = CPA005_TRANSACTION_SEGMENT.fields.find((f) => f.key === fieldKey);
  if (!def) throw new Error(`Unknown segment field "${fieldKey}"`);
  const pos = cpa005SegmentPosition(def, segment);
  return makeCpa005Finding({
    ...input,
    line: record.line,
    recordType: cpa005RecordTypeLabel(record.type),
    field: cpa005FieldName(def, record.type),
    start: pos.start,
    end: pos.end,
    value: input.value ?? record.segments[segment - 1]?.fields[fieldKey] ?? null,
    segment,
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Sort most serious first; within a severity, in file order (file-level findings first). */
export function sortCpa005Findings(findings: Cpa005Finding[]): Cpa005Finding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
