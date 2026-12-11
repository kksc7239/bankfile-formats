import type { Finding, FindingBasis, Severity } from '../nacha/types.js';
import { ABA_LAYOUTS_BY_ID, type AbaLayoutId } from './fields.js';
import type { AbaRecord } from './types.js';

const RECORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  '0': 'Descriptive Record (0)',
  '1': 'Detail Record (1)',
  '7': 'File Total Record (7)',
};

export function abaRecordTypeLabel(kind: string): string | null {
  return RECORD_TYPE_LABELS[kind] ?? null;
}

export function abaLayoutLabel(layout: AbaLayoutId): string {
  return RECORD_TYPE_LABELS[ABA_LAYOUTS_BY_ID[layout].recordTypeCode]!;
}

export interface AbaFindingInput {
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

export function makeAbaFinding(input: AbaFindingInput): Finding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'aba-format',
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
export function abaFieldFinding(
  record: AbaRecord,
  fieldKey: string,
  input: Omit<AbaFindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value'> & { value?: string },
): Finding {
  const def = ABA_LAYOUTS_BY_ID[record.layout].fields.find((f) => f.key === fieldKey);
  if (!def) throw new Error(`Unknown field "${fieldKey}" in layout "${record.layout}"`);
  return makeAbaFinding({
    ...input,
    line: record.line,
    recordType: abaLayoutLabel(record.layout),
    field: def.name,
    start: def.start,
    end: def.end,
    value: input.value ?? record.fields[fieldKey] ?? null,
  });
}
