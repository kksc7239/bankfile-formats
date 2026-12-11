import { BACS_LAYOUTS_BY_ID, type BacsLayoutId } from './fields.js';
import type { BacsFinding, BacsFindingBasis, BacsRecord, Severity } from './types.js';

/** Shown next to every "bank-practice" finding. */
export const BACS_BANK_PRACTICE_LABEL = 'Common bank requirement: check with your bank';

export const BACS_BASIS_LABELS: Readonly<Record<BacsFindingBasis, string>> = {
  'bacs-format': 'Standard 18 layout, as the published bank guides agree on it',
  'bank-practice': BACS_BANK_PRACTICE_LABEL,
  tool: 'Note from this tool',
};

export function bacsLayoutLabel(layout: BacsLayoutId): string {
  return BACS_LAYOUTS_BY_ID[layout].name;
}

export interface BacsFindingInput {
  code: string;
  severity: Severity;
  basis?: BacsFindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  message: string;
  fix: string;
}

export function makeBacsFinding(input: BacsFindingInput): BacsFinding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'bacs-format',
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
export function bacsFieldFinding(
  record: BacsRecord,
  fieldKey: string,
  input: Omit<BacsFindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value'> & { value?: string },
): BacsFinding {
  const def = BACS_LAYOUTS_BY_ID[record.layout].fields.find((f) => f.key === fieldKey);
  if (!def) throw new Error(`Unknown field "${fieldKey}" in layout "${record.layout}"`);
  return makeBacsFinding({
    ...input,
    line: record.line,
    recordType: bacsLayoutLabel(record.layout),
    field: def.name,
    start: def.start,
    end: def.end,
    value: input.value ?? record.fields[fieldKey] ?? null,
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Sort most serious first; within a severity, in file order (file-level findings first). */
export function sortBacsFindings(findings: BacsFinding[]): BacsFinding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
