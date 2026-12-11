import type { CalendarDate } from '../nacha/format.js';
import type { Finding, LineEnding } from '../nacha/types.js';
import type { Mt940Mark } from './codes.js';
import type { Mt940MessageType } from './fields.js';

export type { LineEnding, Severity } from '../nacha/types.js';
export type { CalendarDate } from '../nacha/format.js';

/**
 * Why a finding is reported:
 * - mt940-format: the message format, as restated consistently by several bank guides
 * - bank-practice: a rule or convention of some banks or of one national rulebook
 * - tool: a note about what this tool did or could not check
 */
export type Mt940FindingBasis = 'mt940-format' | 'bank-practice' | 'tool';

/**
 * Same shape as the site's shared Finding, with this format's own basis
 * labels. `recordType` holds the tag label (e.g. ":61: Statement line") and
 * `start`/`end` are 1-based inclusive columns of the physical line.
 */
export interface Mt940Finding extends Omit<Finding, 'basis'> {
  readonly basis: Mt940FindingBasis;
}

/** 1-based inclusive columns on one physical line. */
export interface Mt940Span {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

/** One physical line (or part of one) that belongs to a field. */
export interface Mt940Line {
  /** 1-based physical line number. */
  readonly line: number;
  /** 1-based column of the first character of `text` in the physical line. */
  readonly col: number;
  readonly text: string;
}

/** One tagged field with its continuation lines. */
export interface Mt940Field {
  /** Tag without colons, upper-cased: "20", "60F", "61". */
  readonly tag: string;
  /** Line on which the tag stands. */
  readonly line: number;
  /** Content lines. The first excludes the ":NN:" prefix. */
  readonly lines: Mt940Line[];
  /** The content lines joined with "\n". */
  readonly value: string;
}

export interface Mt940Balance {
  readonly field: Mt940Field;
  readonly tag: string;
  /** F (first / final), M (intermediate), or "" for :64: and :65:. */
  readonly kind: 'F' | 'M' | '';
  /** "C", "D", or whatever stands there. */
  readonly mark: string;
  readonly dateRaw: string;
  readonly date: CalendarDate | null;
  /** True when the date is 000000, which some banks send on a first opening balance. */
  readonly zeroDate: boolean;
  readonly currency: string;
  readonly amountRaw: string;
  /** Plain decimal, unsigned; null if unreadable. */
  readonly amount: string | null;
  /** Plain decimal, negative for a D balance; null if the mark or amount is unreadable. */
  readonly signedAmount: string | null;
  readonly spans: Readonly<Record<string, Mt940Span>>;
}

export type Mt940InfoLayout = 'free' | 'german' | 'codewords';

/** One labelled piece of a structured :86: (or of sub-field 9 of :61:). */
export interface Mt940InfoPart {
  /**
   * German layout: gvc, bookingText, primanota, remittance, bankCode, account,
   * name, textKeyExtension, or a SEPA identifier (EREF, MREF, ...).
   * Code-word layout: the code word (EREF, REMI, CNTP, ...).
   */
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export interface Mt940Information {
  /** The :86: field(s). More than one only when a file repeats :86: for the same owner. */
  readonly fields: Mt940Field[];
  readonly line: number;
  /** The text exactly as in the file, one item per line. */
  readonly lines: string[];
  /** Lines joined with "\n". Nothing added, nothing removed. */
  readonly raw: string;
  /** Lines joined with nothing between them: line breaks are transport wrapping. */
  readonly joined: string;
  /** Which documented layout was recognised. "free" means none: the text is left alone. */
  readonly layout: Mt940InfoLayout;
  /** Labelled parts. Empty for free text. */
  readonly parts: Mt940InfoPart[];
  /** German layout only: every "?NN" sub-field as written, in order. */
  readonly subfields: { readonly key: string; readonly value: string }[];
}

export interface Mt940Entry {
  readonly field: Mt940Field;
  readonly line: number;
  /**
   * The sub-field at which reading stopped because the line does not follow
   * the grammar, or null when the whole first line was read.
   */
  readonly failedAt: 'valueDate' | 'mark' | 'amount' | 'typeCode' | null;
  readonly valueDateRaw: string;
  readonly valueDate: CalendarDate | null;
  /** The MMDD digits (or spaces) as written; "" when absent. */
  readonly entryDateRaw: string;
  /** Entry date with an inferred year; null when absent or unreadable. */
  readonly entryDate: CalendarDate | null;
  /** C, D, RC, RD, or "" if unreadable. */
  readonly mark: Mt940Mark | '';
  readonly reversal: boolean;
  /** Effect on the balance: C and RD are credits, D and RC are debits. */
  readonly direction: 'credit' | 'debit' | '';
  readonly fundsCode: string;
  readonly amountRaw: string;
  /** Plain decimal, unsigned; null if unreadable. */
  readonly amount: string | null;
  /** Plain decimal, negative when the entry reduces the balance. */
  readonly signedAmount: string | null;
  readonly typeCode: string;
  readonly customerReference: string;
  /** "" when there is no "//" part. */
  readonly bankReference: string;
  readonly hasBankReference: boolean;
  /** Second and later lines of :61:, joined with "\n". */
  readonly supplementaryDetails: string;
  /** Labelled parts of the supplementary details when they use /CODE/ words. */
  readonly supplementaryParts: Mt940InfoPart[];
  /** The :86: that follows this :61:, if any. */
  information: Mt940Information | null;
  readonly spans: Readonly<Record<string, Mt940Span>>;
}

/** :34F: of an MT942. */
export interface Mt940FloorLimit {
  readonly field: Mt940Field;
  readonly currency: string;
  /** "D", "C" or "". */
  readonly mark: string;
  readonly amountRaw: string;
  readonly amount: string | null;
  readonly valid: boolean;
}

/** :13D: of an MT942. */
export interface Mt940DateTime {
  readonly field: Mt940Field;
  readonly date: CalendarDate | null;
  /** "HH:MM", or "" if unreadable. */
  readonly time: string;
  /** "+HH:MM" / "-HH:MM", or "" if unreadable. */
  readonly offset: string;
  /** ISO 8601, e.g. "2030-01-15T14:30+01:00"; "" if unreadable. */
  readonly iso: string;
  readonly valid: boolean;
}

/** :90D: or :90C: of an MT942. */
export interface Mt940EntryTotal {
  readonly field: Mt940Field;
  readonly countRaw: string;
  readonly count: number | null;
  readonly currency: string;
  readonly amountRaw: string;
  readonly amount: string | null;
  readonly valid: boolean;
}

/** The SWIFT blocks around the text block, when the file has them. Contents are kept as written. */
export interface Mt940Envelope {
  readonly line: number;
  readonly block1: string | null;
  readonly block2: string | null;
  readonly block3: string | null;
  block5: string | null;
}

/** One message: an MT940 statement (or one page of one) or an MT942 report. */
export interface Mt940Statement {
  /** 0-based position in the file. */
  readonly index: number;
  /** First and last physical line of the message's fields. */
  readonly line: number;
  readonly endLine: number;
  readonly messageType: Mt940MessageType;
  /** Where the message type came from: the envelope's block 2, or the tags present. */
  readonly messageTypeSource: 'envelope' | 'tags';
  readonly envelope: Mt940Envelope | null;
  /** How the message ended in the file. */
  readonly closedBy: 'envelope' | 'hyphen' | 'dollar' | 'next-message' | 'end-of-file';
  /** Every field of the message in file order. */
  readonly fields: Mt940Field[];
  readonly reference: string;
  readonly relatedReference: string;
  /** :25: (or the first line of :25P:). */
  readonly account: string;
  readonly statementNumber: string;
  readonly sequenceNumber: string;
  readonly opening: Mt940Balance | null;
  readonly closing: Mt940Balance | null;
  /** :64: */
  readonly available: Mt940Balance | null;
  /** :65:, repeatable. */
  readonly forward: Mt940Balance[];
  readonly floorLimits: Mt940FloorLimit[];
  readonly dateTime: Mt940DateTime | null;
  readonly debitTotal: Mt940EntryTotal | null;
  readonly creditTotal: Mt940EntryTotal | null;
  readonly entries: Mt940Entry[];
  /** Statement-level :86: (not attached to a transaction). */
  readonly information: Mt940Information | null;
}

export interface ParsedMt940File {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones. */
  readonly lineCount: number;
  readonly hadByteOrderMark: boolean;
  /** True when at least one message is wrapped in SWIFT blocks. */
  readonly hasEnvelope: boolean;
  readonly statements: Mt940Statement[];
  /** Lines that belong to no field (text before the first tag or between messages). */
  readonly strayLines: Mt940Line[];
  /** Structural findings discovered while reading the file. */
  readonly findings: Mt940Finding[];
}

export type Mt940CheckOutcome = 'passed' | 'failed' | 'not-checkable';

export interface Mt940BalanceSummary {
  readonly tag: string;
  readonly kind: 'F' | 'M' | '';
  readonly mark: string;
  /** ISO date; "" for a 000000 date; the raw digits if not a valid date. */
  readonly date: string;
  readonly currency: string;
  /** Plain decimal, negative for a debit balance; "" if unreadable. */
  readonly signedAmount: string;
}

export interface Mt940StatementSummary {
  readonly index: number;
  readonly line: number;
  readonly messageType: Mt940MessageType;
  readonly reference: string;
  readonly relatedReference: string;
  readonly account: string;
  readonly statementNumber: string;
  readonly sequenceNumber: string;
  /** Currency of the opening balance, else the closing balance, else the MT942 totals or floor limit; "" if none. */
  readonly currency: string;
  readonly opening: Mt940BalanceSummary | null;
  readonly closing: Mt940BalanceSummary | null;
  readonly available: Mt940BalanceSummary | null;
  readonly forward: readonly Mt940BalanceSummary[];
  /** MT942 :13D: as ISO 8601, or "". */
  readonly dateTime: string;
  readonly entryCount: number;
  /** Entries that increase the balance (C and RD). */
  readonly creditCount: number;
  /** Entries that reduce the balance (D and RC). */
  readonly debitCount: number;
  readonly reversalCount: number;
  /** Entries whose amount or mark could not be read; they are in no total. */
  readonly unreadableCount: number;
  /** Plain decimals, unsigned. */
  readonly totalCredits: string;
  readonly totalDebits: string;
  /** Credits minus debits, signed. */
  readonly netMovement: string;
  /** ISO dates of the earliest and latest value date; "" if there are no readable entries. */
  readonly firstValueDate: string;
  readonly lastValueDate: string;
  /**
   * MT940: opening balance + entries = closing balance.
   * MT942: entry counts and sums against :90D: / :90C:.
   */
  readonly balanceCheck: Mt940CheckOutcome;
  /** Computed closing balance minus the stated one (signed); "" unless the check failed. */
  readonly balanceDifference: string;
  /** Plain-English reason when the check could not be made; "" otherwise. */
  readonly balanceCheckNote: string;
  /** Raw text of the statement-level :86:, or "". */
  readonly information: string;
}

export interface Mt940CurrencyTotals {
  readonly currency: string;
  readonly entryCount: number;
  readonly totalCredits: string;
  readonly totalDebits: string;
}

export interface Mt940FileSummary {
  readonly lineEnding: LineEnding;
  readonly lineCount: number;
  readonly hasEnvelope: boolean;
  /** Number of messages in the file. */
  readonly statementCount: number;
  readonly mt940Count: number;
  readonly mt942Count: number;
  /** Distinct :25: values in file order. */
  readonly accounts: readonly string[];
  readonly currencies: readonly string[];
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly reversalCount: number;
  /** Totals per currency. Amounts in different currencies are never added together. */
  readonly totals: readonly Mt940CurrencyTotals[];
  readonly firstValueDate: string;
  readonly lastValueDate: string;
  readonly balanceChecks: { readonly passed: number; readonly failed: number; readonly notCheckable: number };
  readonly statements: readonly Mt940StatementSummary[];
}

export interface Mt940ValidationResult {
  readonly findings: Mt940Finding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: Mt940FileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims SWIFT compliance or that the statement is complete. */
  readonly verdict: string;
}
