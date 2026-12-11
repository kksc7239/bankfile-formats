import type { LineEnding, Severity } from '../nacha/types.js';
import type { BacsLabelId, BacsLayoutId, BacsRecordLength } from './fields.js';

export type { LineEnding, Severity } from '../nacha/types.js';

/**
 * Why a finding is reported:
 * - bacs-format:   two or more independent public sources agree on the rule
 * - bank-practice: a common bank requirement: one source states it, or the
 *                  sources differ. Never an error. Check with your own bank
 * - tool:          a note about what this tool found, did or did not check
 */
export type BacsFindingBasis = 'bacs-format' | 'bank-practice' | 'tool';

/**
 * Same shape as the shared Finding (src/nacha/types.ts), with its own
 * basis values. Severity "info" is a note.
 */
export interface BacsFinding {
  /** Stable identifier of the rule, e.g. CREDIT_TOTAL. */
  readonly code: string;
  readonly severity: Severity;
  readonly basis: BacsFindingBasis;
  /** 1-based physical line number (record number in an unbroken file), or null for file-level findings. */
  readonly line: number | null;
  /** e.g. "Data Record" or "User Trailer Label (UTL1)". */
  readonly recordType: string | null;
  /** Human field name, e.g. "Credit Value Total". */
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

export type BacsLineKind = BacsLabelId | 'data' | 'contra' | 'blank' | 'unknown';

export interface BacsRecord {
  /** 1-based physical line number (record number in an unbroken file). */
  readonly line: number;
  /** Record content with the line ending and tolerated trailing whitespace removed. */
  readonly text: string;
  readonly layout: BacsLayoutId;
  /** Raw field values by key, exactly as sliced from the record. */
  readonly fields: Readonly<Record<string, string>>;
}

/**
 * One file inside the submission: HDR1 to UTL1 with the data records
 * between them. A file without labels is one group with only `records`.
 */
export interface BacsGroup {
  hdr1: BacsRecord | null;
  hdr2: BacsRecord | null;
  uhl1: BacsRecord | null;
  /** Data records in file order, contra records included (layout "contra"). */
  readonly records: BacsRecord[];
  eof1: BacsRecord | null;
  eof2: BacsRecord | null;
  utl1: BacsRecord | null;
}

export interface ParsedBacsFile {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones. */
  readonly lineCount: number;
  /** Number of records (non-blank lines). */
  readonly recordCount: number;
  /** Kind of each physical line; index 0 is line 1. */
  readonly lineKinds: readonly BacsLineKind[];
  /** True if the file has at least one label record. False for a file of data records only. */
  readonly hasLabels: boolean;
  /** Length of the data records (the commonest, if they differ), or null if there are none of a valid length. */
  readonly recordLength: BacsRecordLength | null;
  readonly vol1: BacsRecord | null;
  /** HDR1-to-UTL1 groups in file order. Normally one. */
  readonly groups: BacsGroup[];
  /** Structural findings discovered while reading the file. */
  readonly findings: BacsFinding[];
}

/** What a file contains, judged by its payment records (contra records aside). */
export type BacsFileKind = 'credit' | 'debit' | 'mixed' | 'auddis' | 'empty';

export interface BacsGroupSummary {
  /** Line of the HDR1 label, or of the first record of the group. */
  readonly line: number;
  /** SUN from the HDR1 label. */
  readonly serviceUserNumber: string;
  /** ISO date from the UHL1 label, the raw field if it is not a valid date, or "" if there is no label. */
  readonly processingDate: string;
  readonly workCode: string;
  /** Payment records: data records that are not contra records. */
  readonly paymentCount: number;
  readonly contraCount: number;
  /** As in the UTL1 label: contra records included. */
  readonly totalCreditPence: number;
  readonly totalDebitPence: number;
}

export interface BacsFileSummary {
  readonly lineEnding: LineEnding;
  readonly recordCount: number;
  readonly hasLabels: boolean;
  /** 100 (single processing day), 106 (multi processing day) or null. */
  readonly recordLength: BacsRecordLength | null;
  readonly kind: BacsFileKind;
  /** SUN of the submitter, from the VOL1 label. */
  readonly submitterServiceUserNumber: string;
  /** SUN of the originator, from the first HDR1 label. */
  readonly serviceUserNumber: string;
  /** Submission serial number, from the VOL1 label. */
  readonly serialNumber: string;
  /** Service user's name, sort code and account from the first payment record. */
  readonly originatorName: string;
  readonly originatingSortCode: string;
  readonly originatingAccountNumber: string;
  /** ISO date from the first UHL1 label; "" in a file without labels. */
  readonly processingDate: string;
  /** Distinct record dates of a 106-character file, ISO, ascending. Empty for 100-character records. */
  readonly recordDates: readonly string[];
  /** ISO dates from the first HDR1 label. */
  readonly creationDate: string;
  readonly expirationDate: string;
  /** Payment records: data records that are not contra records, AUDDIS records included. */
  readonly paymentCount: number;
  /** Sum of the payment records, contra records left out. */
  readonly paymentTotalPence: number;
  readonly contraCount: number;
  /** Number of AUDDIS instruction records (0N, 0C, 0S). */
  readonly instructionCount: number;
  /** Counts and totals as the UTL1 label carries them: contra records included. */
  readonly creditCount: number;
  readonly debitCount: number;
  readonly totalCreditPence: number;
  readonly totalDebitPence: number;
  /** True when total debits equal total credits and both are non-zero. */
  readonly balanced: boolean;
  /** Distinct transaction codes used, in ascending order. */
  readonly transactionCodes: readonly string[];
  readonly groups: readonly BacsGroupSummary[];
}

export interface BacsValidationResult {
  readonly findings: BacsFinding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: BacsFileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims a bank will accept the file. */
  readonly verdict: string;
}
