import type { LineEnding, Severity } from '../nacha/types.js';
import type { Cpa005RecordType, Cpa005TransactionRecordType } from './fields.js';

export type { LineEnding, Severity } from '../nacha/types.js';

/**
 * Why a finding is reported:
 * - cpa005-format: the CPA 005 file format itself (Payments Canada Standard 005) requires this
 * - bank-practice: not required by the format, or the sources differ, but a bank commonly requires or expects it
 * - tool: a note about what this tool did or did not check
 *
 * The shared FindingBasis in src/nacha/types.ts has no 'cpa005-format'
 * member, so the CPA 005 library carries its own finding type. It has the
 * same properties as the shared Finding plus `segment`.
 */
export type Cpa005FindingBasis = 'cpa005-format' | 'bank-practice' | 'tool';

export interface Cpa005Finding {
  /** Stable identifier of the rule, e.g. CREDIT_TOTAL_VALUE. */
  readonly code: string;
  readonly severity: Severity;
  readonly basis: Cpa005FindingBasis;
  /** 1-based physical line number in the input, or null for file-level findings. */
  readonly line: number | null;
  /** e.g. "Credit record (C)". */
  readonly recordType: string | null;
  /** Human field name, e.g. "Amount". */
  readonly field: string | null;
  /** 1-based inclusive character positions within the 1464-character record. */
  readonly start: number | null;
  readonly end: number | null;
  /** The offending value as found in the file. */
  readonly value: string | null;
  /** Plain-English explanation. */
  readonly message: string;
  /** How to fix it. */
  readonly fix: string;
  /** Segment (1 to 6) of a transaction record the finding is about, otherwise null. */
  readonly segment: number | null;
}

export type Cpa005LineKind = Cpa005RecordType | 'routing' | 'blank' | 'unknown';

/**
 * What kind of file the text appears to be:
 * - cpa005-1464: the 1464-character format this library supports
 * - unsupported-1484: records of 1484 characters, a variant mentioned in forums that could not be confirmed
 * - unsupported-80: lines of 80 characters (a wrapped transmission mode or a different 80-byte format)
 * - unsupported-ebcdic: the text looks like EBCDIC bytes, the mainframe encoding named in the standard
 */
export type Cpa005Variant = 'cpa005-1464' | 'unsupported-1484' | 'unsupported-80' | 'unsupported-ebcdic';

/** One 240-character segment of a transaction record. */
export interface Cpa005Segment {
  /** 1 to 6. */
  readonly index: number;
  /** First and last position of the segment in the record, 1-based. */
  readonly start: number;
  readonly end: number;
  /** The 240 characters (padded with spaces if the record is too short). */
  readonly text: string;
  /** True when the segment is all spaces, that is, unused. */
  readonly blank: boolean;
  /**
   * True when the segment holds nothing but zeros and spaces: an unused
   * segment that was filled with the wrong character. Not counted as a transaction.
   */
  readonly zeroFilled: boolean;
  /** Raw field values by key, exactly as sliced from the segment. */
  readonly fields: Readonly<Record<string, string>>;
}

export interface Cpa005Record {
  /** 1-based physical line number. */
  readonly line: number;
  /** 1-based position among the records of the file (the routing line and blank lines are not counted). */
  readonly ordinal: number;
  /** Record content with the line ending and tolerated trailing whitespace removed. */
  readonly text: string;
  readonly type: Cpa005RecordType;
  /** Raw values of the header, common-part or trailer fields by key. */
  readonly fields: Readonly<Record<string, string>>;
  /** The six segments of a transaction record; empty for A and Z. */
  readonly segments: readonly Cpa005Segment[];
}

export interface Cpa005TransactionRecord extends Cpa005Record {
  readonly type: Cpa005TransactionRecordType;
}

export interface ParsedCpa005File {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones and a routing line. */
  readonly lineCount: number;
  /** Number of records (non-blank lines other than a routing line). */
  readonly recordCount: number;
  /** Kind of each physical line; index 0 is line 1. */
  readonly lineKinds: readonly Cpa005LineKind[];
  readonly variant: Cpa005Variant;
  /** False when the file is a variant this library does not read. Nothing else is filled in then. */
  readonly supported: boolean;
  /** A transmission routing line ("$$...$$") found before the header, if any. */
  readonly routingLine: { readonly line: number; readonly text: string } | null;
  readonly header: Cpa005Record | null;
  /** C, D, E, F, I and J records between the header and the trailer, in file order. */
  readonly transactions: readonly Cpa005TransactionRecord[];
  readonly trailer: Cpa005Record | null;
  /** Structural findings discovered while reading the file. */
  readonly findings: Cpa005Finding[];
}

export interface Cpa005Totals {
  readonly count: number;
  /** Sum of the amounts in cents. */
  readonly valueCents: number;
  /** False when an Amount field in this group is not numeric, so the value is incomplete. */
  readonly valueComputable: boolean;
}

export interface Cpa005FileSummary {
  readonly lineEnding: LineEnding;
  readonly variant: Cpa005Variant;
  readonly supported: boolean;
  readonly hasRoutingLine: boolean;
  /** Number of 1464-character records, including header and trailer. */
  readonly recordCount: number;
  readonly originatorId: string;
  readonly fileCreationNumber: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly creationDate: string;
  readonly destinationDataCentre: string;
  /** e.g. "RBC, Toronto" when the code is one of the published ones, otherwise "". */
  readonly destinationDataCentreName: string;
  readonly currency: string;
  /** Number of transactions (used segments) in C and D records. */
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly totalCreditCents: number;
  readonly totalDebitCents: number;
  /** Computed totals as the trailer groups them: debit = D and J, credit = C and I. */
  readonly computed: {
    readonly debit: Cpa005Totals;
    readonly credit: Cpa005Totals;
    readonly errorCorrectionE: Cpa005Totals;
    readonly errorCorrectionF: Cpa005Totals;
  };
  /** Number of records of each type. */
  readonly recordTypeCounts: Readonly<Record<Cpa005RecordType, number>>;
  /** Number of transactions in E, F, I and J records, which are recognised but not fully validated. */
  readonly otherTransactionCount: number;
  /** Distinct payment dates of the C and D transactions (ISO), ascending. */
  readonly paymentDates: readonly string[];
  /** Distinct transaction types of the C and D transactions, ascending. */
  readonly transactionTypes: readonly string[];
  /** Distinct originator names found in the transactions. */
  readonly originatorShortNames: readonly string[];
  readonly originatorLongNames: readonly string[];
}

export interface Cpa005ValidationResult {
  readonly findings: Cpa005Finding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: Cpa005FileSummary;
  /**
   * True when there are no error-severity findings AND the file was actually
   * checked. A file in an unsupported variant is never reported as free of errors.
   */
  readonly noErrors: boolean;
  /** False when the file is a variant this tool cannot read, so nothing was checked. */
  readonly supported: boolean;
  /** Overall verdict sentence. Never claims a bank will accept the file. */
  readonly verdict: string;
}
