import type { Finding, LineEnding } from '../nacha/types.js';
import type { AbaLayoutId } from './fields.js';

export type { Finding, FindingBasis, LineEnding, Severity } from '../nacha/types.js';

export type AbaLineKind = '0' | '1' | '7' | 'blank' | 'unknown';

export interface AbaRecord {
  /** 1-based physical line number. */
  readonly line: number;
  /** Record content with the line ending and tolerated trailing whitespace removed. */
  readonly text: string;
  readonly layout: AbaLayoutId;
  /** Raw field values by key, exactly as sliced from the record. */
  readonly fields: Readonly<Record<string, string>>;
}

/**
 * One descriptive record, its detail records and its file total record.
 * A normal file is exactly one of these.
 */
export interface AbaBatch {
  header: AbaRecord | null;
  readonly details: AbaRecord[];
  total: AbaRecord | null;
}

export interface ParsedAbaFile {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones. */
  readonly lineCount: number;
  /** Number of records (non-blank lines). */
  readonly recordCount: number;
  /** Kind of each physical line; index 0 is line 1. */
  readonly lineKinds: readonly AbaLineKind[];
  /** Header/detail/trailer groups in file order. Normally one. */
  readonly batches: AbaBatch[];
  /** Structural findings discovered while reading the file. */
  readonly findings: Finding[];
}

export interface AbaBatchSummary {
  /** Line of the descriptive record, or of the first record of the group. */
  readonly line: number;
  readonly financialInstitution: string;
  readonly userName: string;
  readonly userId: string;
  readonly description: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly processingDate: string;
  readonly transactionCount: number;
  readonly totalCreditCents: number;
  readonly totalDebitCents: number;
}

export interface AbaFileSummary {
  readonly lineEnding: LineEnding;
  readonly recordCount: number;
  readonly financialInstitution: string;
  readonly userName: string;
  readonly userId: string;
  readonly description: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly processingDate: string;
  /** Number of detail (type 1) records. */
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly totalCreditCents: number;
  readonly totalDebitCents: number;
  /** Absolute difference between credits and debits. */
  readonly netTotalCents: number;
  /** True when total debits equal total credits and both are non-zero (a self-balanced file). */
  readonly balanced: boolean;
  /** Distinct transaction codes used, in ascending order. */
  readonly transactionCodes: readonly string[];
  readonly batches: readonly AbaBatchSummary[];
}

export interface AbaValidationResult {
  readonly findings: Finding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: AbaFileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims a bank will accept the file. */
  readonly verdict: string;
}
