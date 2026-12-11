import type { CamtFinding, CamtFindingBasis, CamtLocation, CamtValue, Severity } from './types.js';

export interface CamtFindingInput {
  code: string;
  severity: Severity;
  basis?: CamtFindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  path?: string | null;
  value?: string | null;
  message: string;
  fix: string;
}

export function makeCamtFinding(input: CamtFindingInput): CamtFinding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'camt-format',
    line: input.line ?? null,
    recordType: input.recordType ?? null,
    field: input.field ?? null,
    start: input.start ?? null,
    end: input.end ?? null,
    path: input.path ?? null,
    value: input.value ?? null,
    message: input.message,
    fix: input.fix,
  };
}

type Rest = Omit<CamtFindingInput, 'line' | 'start' | 'end' | 'path' | 'value'> & { value?: string | null; path?: string };

/** A finding that points at a value read from the file. */
export function camtValueFinding(value: CamtValue, input: Rest): CamtFinding {
  return makeCamtFinding({
    ...input,
    line: value.line,
    start: value.column,
    end: value.endColumn,
    path: input.path ?? value.path,
    value: input.value === undefined ? value.text : input.value,
  });
}

/** A finding that points at an element (a statement, a balance, an entry, a transaction). */
export function camtLocationFinding(at: CamtLocation, input: Rest): CamtFinding {
  return makeCamtFinding({
    ...input,
    line: at.line,
    start: at.column,
    end: at.endColumn,
    path: input.path ?? at.path,
    value: input.value ?? null,
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then notes; within a severity, in file order. Sorts in place. */
export function sortCamtFindings(findings: CamtFinding[]): CamtFinding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.start ?? 0) - (b.start ?? 0),
  );
}
