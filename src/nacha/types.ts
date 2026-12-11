import type { FindingBasis } from '../findingBasis.js';
import type { RecordLayoutId } from './fields.js';

export type Severity = 'error' | 'warning' | 'info';

/**
 * Why a finding is reported. The values and their labels live in one place,
 * src/findingBasis.ts, shared by every format.
 */
export type { FindingBasis } from '../findingBasis.js';

export interface Finding {
  /** Stable identifier of the rule, e.g. ENTRY_HASH_MISMATCH. */
  readonly code: string;
  readonly severity: Severity;
  readonly basis: FindingBasis;
  /** 1-based physical line number in the input, or null for file-level findings. */
  readonly line: number | null;
  /** e.g. "Entry Detail (6)". */
  readonly recordType: string | null;
  /** Human field name, e.g. "Entry Hash". */
  readonly field: string | null;
  /** 1-based inclusive character positions, when the finding concerns specific columns. */
  readonly start: number | null;
  readonly end: number | null;
  /** The offending value as found in the file. */
  readonly value: string | null;
  /** Plain-English explanation. */
  readonly message: string;
  /** How to fix it. */
  readonly fix: string;
}

export type LineKind = '1' | '5' | '6' | '7' | '8' | '9' | 'padding' | 'blank' | 'unknown';

export type LineEnding = 'LF' | 'CRLF' | 'CR' | 'mixed' | 'none';

export interface ParsedRecord {
  /** 1-based physical line number. */
  readonly line: number;
  /** Record content with the line ending and tolerated trailing whitespace removed. */
  readonly text: string;
  readonly layout: RecordLayoutId;
  /** Raw field values by key, exactly as sliced from the record. */
  readonly fields: Readonly<Record<string, string>>;
}

export interface ParsedEntry extends ParsedRecord {
  readonly addenda: ParsedRecord[];
}

export interface ParsedBatch {
  readonly header: ParsedRecord;
  readonly secCode: string;
  readonly entries: ParsedEntry[];
  control: ParsedRecord | null;
}

export interface ParsedFile {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones. */
  readonly lineCount: number;
  /** Number of records (non-blank lines), including padding. */
  readonly recordCount: number;
  /** Kind of each physical line; index 0 is line 1. */
  readonly lineKinds: readonly LineKind[];
  readonly fileHeader: ParsedRecord | null;
  readonly batches: ParsedBatch[];
  readonly fileControl: ParsedRecord | null;
  /** Line numbers of all-9 padding records. */
  readonly paddingLines: readonly number[];
  /** Structural findings discovered while reading the file. */
  readonly findings: Finding[];
}

export interface BatchSummary {
  readonly line: number;
  readonly batchNumber: string;
  readonly secCode: string;
  readonly serviceClassCode: string;
  readonly companyName: string;
  readonly companyIdentification: string;
  readonly companyEntryDescription: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly effectiveEntryDate: string;
  readonly entryCount: number;
  readonly addendaCount: number;
  readonly totalDebitCents: number;
  readonly totalCreditCents: number;
}

export interface FileSummary {
  readonly lineEnding: LineEnding;
  readonly recordCount: number;
  readonly paddingCount: number;
  readonly immediateDestination: string;
  readonly immediateDestinationName: string;
  readonly immediateOrigin: string;
  readonly immediateOriginName: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly fileCreationDate: string;
  readonly fileIdModifier: string;
  readonly batchCount: number;
  readonly entryCount: number;
  readonly addendaCount: number;
  readonly totalDebitCents: number;
  readonly totalCreditCents: number;
  /** True when total debits equal total credits and both are non-zero. */
  readonly balanced: boolean;
  readonly effectiveEntryDates: readonly string[];
  readonly secCodes: readonly string[];
  readonly batches: readonly BatchSummary[];
}

export interface ValidationResult {
  readonly findings: Finding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: FileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims a bank will accept the file. */
  readonly verdict: string;
}
