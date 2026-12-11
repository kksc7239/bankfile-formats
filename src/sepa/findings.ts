import type { Severity } from '../nacha/types.js';
import { sepaElementLabel } from './codes.js';
import type { SepaFinding, SepaFindingBasis } from './types.js';
import { xmlPosition, type XmlDocument, type XmlElement } from './xml.js';

export interface SepaFindingInput {
  code: string;
  severity: Severity;
  basis?: SepaFindingBasis;
  line?: number | null;
  recordType?: string | null;
  field?: string | null;
  start?: number | null;
  end?: number | null;
  value?: string | null;
  message: string;
  fix: string;
  path?: string | null;
}

export function makeSepaFinding(input: SepaFindingInput): SepaFinding {
  return {
    code: input.code,
    severity: input.severity,
    basis: input.basis ?? 'sepa-rule',
    line: input.line ?? null,
    recordType: input.recordType ?? null,
    field: input.field ?? null,
    start: input.start ?? null,
    end: input.end ?? null,
    value: input.value ?? null,
    message: input.message,
    fix: input.fix,
    path: input.path ?? null,
  };
}

export interface SepaLocation {
  readonly line: number;
  readonly start: number | null;
  readonly end: number | null;
}

/**
 * Where to point for an element: its text when it has text on a single line,
 * otherwise its start tag.
 */
export function sepaElementLocation(doc: XmlDocument, el: XmlElement): SepaLocation {
  if (el.children.length === 0 && el.textPos >= 0 && el.textEnd > el.textPos) {
    const a = xmlPosition(doc, el.textPos);
    const b = xmlPosition(doc, el.textEnd - 1);
    if (a.line === b.line) return { line: a.line, start: a.column, end: b.column };
    return { line: a.line, start: a.column, end: null };
  }
  const a = xmlPosition(doc, el.pos);
  const b = xmlPosition(doc, Math.max(el.pos, el.startTagEnd - 1));
  return { line: a.line, start: a.column, end: a.line === b.line ? b.column : null };
}

/**
 * "Payment Information 2, transaction 5" style label from an element path.
 */
export function sepaRecordLabel(path: string): string | null {
  const parts = path.split('/');
  let payment: string | null = null;
  let tx: string | null = null;
  let header = false;
  for (const p of parts) {
    const m = /^([A-Za-z0-9]+)(?:\[(\d+)\])?$/.exec(p);
    if (!m) continue;
    if (m[1] === 'GrpHdr') header = true;
    else if (m[1] === 'PmtInf') payment = m[2] ?? '1';
    else if (m[1] === 'CdtTrfTxInf' || m[1] === 'DrctDbtTxInf') tx = m[2] ?? '1';
  }
  if (header) return 'Group Header';
  if (payment !== null) return tx !== null ? `Payment Information ${payment}, transaction ${tx}` : `Payment Information ${payment}`;
  return null;
}

const CONTEXT_PARENTS = new Set(['Dbtr', 'Cdtr', 'DbtrAcct', 'CdtrAcct', 'DbtrAgt', 'CdtrAgt', 'UltmtDbtr', 'UltmtCdtr', 'InitgPty', 'CdtrSchmeId', 'PmtTpInf', 'RmtInf', 'MndtRltdInf', 'GrpHdr', 'PmtInf', 'SvcLvl', 'LclInstrm', 'CtgyPurp', 'Purp', 'PstlAdr', 'ReqdExctnDt']);

/** "Creditor Account / IBAN" style field name from an element path. */
export function sepaFieldLabel(path: string): string {
  const names = path.split('/').map((p) => p.replace(/\[\d+\]$/, '').replace(/^@/, ''));
  const leaf = names[names.length - 1] ?? '';
  const generic = ['Id', 'Cd', 'Prtry', 'Nm', 'IBAN', 'BIC', 'BICFI', 'Othr', 'FinInstnId', 'Ctry', 'AdrLine', 'TwnNm', 'Dt', 'DtTm', 'Ccy', 'PrvtId', 'OrgId', 'SchmeNm'];
  if (!generic.includes(leaf)) return sepaElementLabel(leaf);
  for (let i = names.length - 2; i >= 0; i--) {
    const n = names[i]!;
    if (CONTEXT_PARENTS.has(n) && n !== 'GrpHdr' && n !== 'PmtInf') return `${sepaElementLabel(n)} / ${sepaElementLabel(leaf)}`;
  }
  return sepaElementLabel(leaf);
}

/** Build a finding that points at one element of the parsed tree. */
export function sepaElementFinding(
  doc: XmlDocument,
  el: XmlElement,
  path: string,
  input: Omit<SepaFindingInput, 'line' | 'recordType' | 'start' | 'end' | 'path'>,
): SepaFinding {
  const loc = sepaElementLocation(doc, el);
  const value = input.value !== undefined ? input.value : el.children.length === 0 ? el.text.trim() : null;
  return makeSepaFinding({
    ...input,
    line: loc.line,
    start: loc.start,
    end: loc.end,
    recordType: sepaRecordLabel(path),
    field: input.field ?? sepaFieldLabel(path),
    value: value !== null && value !== undefined && value.length > 200 ? `${value.slice(0, 200)}...` : (value ?? null),
    path,
  });
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** Most serious first; within a severity, in file order (file-level findings first). */
export function sortSepaFindings(findings: SepaFinding[]): SepaFinding[] {
  return findings.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.line ?? 0) - (b.line ?? 0) || (a.start ?? 0) - (b.start ?? 0),
  );
}
