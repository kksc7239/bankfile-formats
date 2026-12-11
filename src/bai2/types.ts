import type { Finding, LineEnding, Severity } from '../nacha/types.js';
import type { Bai2Direction, Bai2TypeCategory } from './codes.js';
import type { Bai2RecordCode } from './fields.js';
import type { Bai2DecimalsSource } from './format.js';

export type { LineEnding, Severity } from '../nacha/types.js';

/**
 * Why a finding is reported:
 * - bai2-format: the BAI2 specification itself requires this
 * - bank-practice: not settled by the format, but a common bank requirement or a known bank variation
 * - tool: a note about what this tool did or did not check
 */
export type Bai2FindingBasis = 'bai2-format' | 'bank-practice' | 'tool';

/**
 * Same shape as the shared Finding, with BAI2's own basis label.
 * `start` and `end` are 1-based inclusive character positions in the physical line.
 */
export interface Bai2Finding extends Omit<Finding, 'basis'> {
  readonly basis: Bai2FindingBasis;
}

export type Bai2LineKind = Bai2RecordCode | 'btrs' | 'blank' | 'unknown';

/** One field of a record, with where it was found. */
export interface Bai2Field {
  /** The value exactly as found between its delimiters. */
  readonly value: string;
  /** 1-based physical line number. */
  readonly line: number;
  /** 1-based position of the first character. For an empty field, where it would begin. */
  readonly start: number;
  /** 1-based position of the last character. For an empty field, the same as start. */
  readonly end: number;
}

/** One logical record: a physical record plus the continuation (88) records after it. */
export interface Bai2Record {
  readonly code: Exclude<Bai2RecordCode, '88'>;
  /** Physical line number of the record itself. */
  readonly line: number;
  /** Line numbers of the record and of its continuation records. */
  readonly lines: readonly number[];
  /** The physical lines, as found (trailing blanks removed). For showing beside a parsed row. */
  readonly raw: readonly string[];
  /**
   * Fields in order; index 0 is the record code. For a 03 record only the code, account number and
   * currency (the repeating fields are in Bai2Account.items); for a 16 record only the code, type code
   * and amount (the rest is on the Bai2Transaction).
   */
  readonly fields: readonly Bai2Field[];
  /** True if every physical line that should end with a slash does. */
  readonly terminated: boolean;
}

/** A funds type and the fields it brought with it. */
export interface Bai2FundsType {
  /** The funds type code as found. May be empty. */
  readonly code: Bai2Field;
  /** True if the code is empty or one of Z, 0, 1, 2, V, S, D. */
  readonly known: boolean;
  /** True if every field the code calls for was present in the record. */
  readonly complete: boolean;
  /** V: value date (YYMMDD). */
  readonly valueDate: Bai2Field | null;
  /** V: value time (HHMM), may be empty. */
  readonly valueTime: Bai2Field | null;
  /** S: immediate, one-day and two-or-more-day amounts. */
  readonly amounts: readonly Bai2Field[];
  /** D: number of distributions. */
  readonly distributionCount: Bai2Field | null;
  /** D: the distributions. */
  readonly distributions: readonly { readonly days: Bai2Field; readonly amount: Bai2Field | null }[];
}

/** One status or summary amount of a 03 record. */
export interface Bai2SummaryItem {
  readonly typeCode: Bai2Field;
  readonly amount: Bai2Field | null;
  readonly itemCount: Bai2Field | null;
  readonly funds: Bai2FundsType | null;
}

/** One 16 record. */
export interface Bai2Transaction {
  readonly record: Bai2Record;
  readonly typeCode: Bai2Field | null;
  readonly amount: Bai2Field | null;
  readonly funds: Bai2FundsType | null;
  readonly bankReference: Bai2Field | null;
  readonly customerReference: Bai2Field | null;
  /**
   * The text, one entry per physical record it was spread over. Empty if there is no text.
   * Not trimmed; a slash that ends a line is left out.
   */
  readonly textLines: readonly string[];
  /** Where each piece of text was found, exactly as found (a closing slash is still there). */
  readonly textFields: readonly Bai2Field[];
  /** Number of text lines that ended with a slash, which was taken as a terminator and dropped from textLines. */
  readonly textSlashCount: number;
}

export interface Bai2Account {
  /** The 03 record, or null if transactions appeared with no 03 before them. */
  header: Bai2Record | null;
  /** Status and summary amounts of the 03 record and its continuations. */
  items: Bai2SummaryItem[];
  readonly transactions: Bai2Transaction[];
  trailer: Bai2Record | null;
  /** Physical records from the 03 to the 49, both included. */
  physicalRecordCount: number;
  /** Physical records inside the account that are not BAI2 records (BTRS 89/90, unknown codes). */
  foreignRecordCount: number;
}

export interface Bai2Group {
  /** The 02 record, or null if accounts appeared with no 02 before them. */
  header: Bai2Record | null;
  readonly accounts: Bai2Account[];
  trailer: Bai2Record | null;
  /** Physical records from the 02 to the 98, both included. */
  physicalRecordCount: number;
  foreignRecordCount: number;
}

export interface ParsedBai2File {
  readonly lineEnding: LineEnding;
  /** Number of physical lines, including blank ones. */
  readonly lineCount: number;
  /** Number of physical records (non-blank lines) from the first record to the 99, both included. */
  readonly recordCount: number;
  /** Kind of each physical line; index 0 is line 1. */
  readonly lineKinds: readonly Bai2LineKind[];
  /** The 01 record. */
  readonly header: Bai2Record | null;
  readonly groups: Bai2Group[];
  /** The 99 record. */
  readonly trailer: Bai2Record | null;
  /** Physical records that are not BAI2 records (BTRS 89/90, unknown codes), with their continuations. */
  readonly foreignRecordCount: number;
  /** Line numbers of BTRS-only records (89, 90), which are shown raw and not interpreted. */
  readonly btrsLines: readonly number[];
  /** Structural findings discovered while reading the file. */
  readonly findings: Bai2Finding[];
}

/* ----------------------------------- output ----------------------------------- */

/** Every check has three outcomes: not checkable means the data needed is not in the file. */
export type Bai2CheckOutcome = 'passed' | 'failed' | 'notCheckable';

export type Bai2CheckId =
  | 'ACCOUNT_CONTROL_TOTAL'
  | 'ACCOUNT_RECORD_COUNT'
  | 'GROUP_CONTROL_TOTAL'
  | 'GROUP_ACCOUNT_COUNT'
  | 'GROUP_RECORD_COUNT'
  | 'FILE_CONTROL_TOTAL'
  | 'FILE_GROUP_COUNT'
  | 'FILE_RECORD_COUNT'
  | 'LEDGER_BALANCE'
  | 'CREDIT_DETAIL_SUM'
  | 'DEBIT_DETAIL_SUM';

export interface Bai2Check {
  readonly id: Bai2CheckId;
  readonly scope: 'file' | 'group' | 'account';
  /** 0-based index of the group in the file, or null for a file-level check. */
  readonly groupIndex: number | null;
  /** 0-based index of the account in its group, or null. */
  readonly accountIndex: number | null;
  /** Account number, for account-level checks. */
  readonly accountNumber: string | null;
  /** What was checked, in words. */
  readonly label: string;
  readonly outcome: Bai2CheckOutcome;
  /** The value in the file, as found. */
  readonly stated: string | null;
  /** The value this tool worked out from the records. */
  readonly computed: string | null;
  /** Line of the record that carries the stated value. */
  readonly line: number | null;
  /** Why it failed or could not be checked; "" when it passed. */
  readonly detail: string;
}

/** One status or summary amount of an account, for the account summary table. */
export interface Bai2SummaryRow {
  /** Line on which the type code was found. */
  readonly line: number;
  readonly groupIndex: number;
  readonly accountIndex: number;
  readonly accountNumber: string;
  /** Resolved currency: the account's, else the group's, else USD. */
  readonly currency: string;
  /** ISO as-of date of the group, or the raw field if it is not a valid date. */
  readonly asOfDate: string;
  readonly typeCode: string;
  /** Description of the type code, or null when this tool does not name the code. */
  readonly typeDescription: string | null;
  /** The description, or "Type code NNN". */
  readonly typeLabel: string;
  readonly category: Bai2TypeCategory;
  /** "status" for a balance, "summary" for a total, "" when the code is in no known range. */
  readonly kind: 'status' | 'summary' | '';
  readonly direction: Bai2Direction;
  /** Signed amount in minor units as a digit string, or null if empty or not a number. */
  readonly amountMinor: string | null;
  /** Signed decimal amount, e.g. "-1500.00", or "" if empty or not a number. */
  readonly amount: string;
  /** The amount field exactly as found. */
  readonly amountRaw: string;
  readonly decimals: number;
  readonly itemCount: string;
  readonly fundsType: string;
  /** Funds type in words, with its date or amounts. "" when there is none. */
  readonly fundsDetail: string;
}

/** One transaction (16 record), for the transactions table. */
export interface Bai2TransactionRow {
  /** Line number of the 16 record. */
  readonly line: number;
  readonly groupIndex: number;
  readonly accountIndex: number;
  readonly accountNumber: string;
  readonly currency: string;
  /** ISO as-of date of the group, or the raw field if it is not a valid date. */
  readonly date: string;
  readonly typeCode: string;
  readonly typeDescription: string | null;
  readonly typeLabel: string;
  readonly category: Bai2TypeCategory;
  /** From the range of the type code. "" when the range does not say (loan, non-monetary, unknown). */
  readonly direction: Bai2Direction;
  /** Unsigned amount in minor units as a digit string, or null if empty or not a number. */
  readonly amountMinor: string | null;
  /** Decimal amount, e.g. "15000.00", or "" if empty or not a number. */
  readonly amount: string;
  readonly amountRaw: string;
  readonly decimals: number;
  readonly fundsType: string;
  readonly fundsDetail: string;
  /** ISO value date for funds type V, otherwise "". */
  readonly valueDate: string;
  readonly bankReference: string;
  readonly customerReference: string;
  /** Text with the pieces from continuation records joined by a line break. */
  readonly text: string;
  /** The pieces of text, one per physical record. */
  readonly textLines: readonly string[];
  /** The physical lines of the record, as found. */
  readonly raw: readonly string[];
}

export interface Bai2AccountSummary {
  /** 0-based index of the account in its group. */
  readonly index: number;
  readonly groupIndex: number;
  /** Line of the 03 record, or of the first record of the account. */
  readonly line: number;
  readonly accountNumber: string;
  readonly currency: string;
  /** Where the currency came from: the 03 record, the 02 record, or the USD default. */
  readonly currencySource: 'account' | 'group' | 'default';
  readonly decimals: number;
  readonly decimalsSource: Bai2DecimalsSource;
  readonly asOfDate: string;
  /** Status and summary amounts, in file order. */
  readonly items: readonly Bai2SummaryRow[];
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  /** Transactions whose type code range does not say credit or debit. */
  readonly otherCount: number;
  /** Sum of credit transactions, in minor units (digit string) and as a decimal string. */
  readonly creditTotalMinor: string;
  readonly creditTotal: string;
  readonly debitTotalMinor: string;
  readonly debitTotal: string;
  /** The control total in the 49 record, as found. A checking total, not a balance. */
  readonly statedControlTotal: string | null;
  /** The control total worked out from the records, or null if an amount is not a number. */
  readonly computedControlTotal: string | null;
  /** Opening ledger + total credits - total debits = closing ledger, when the file carries all four. */
  readonly ledgerCheck: Bai2CheckOutcome;
}

export interface Bai2GroupSummary {
  /** 0-based index of the group in the file. */
  readonly index: number;
  readonly line: number;
  readonly ultimateReceiverId: string;
  readonly originatorId: string;
  readonly groupStatus: string;
  /** e.g. "Update", or "" if the status is not a known value. */
  readonly groupStatusName: string;
  readonly asOfDate: string;
  /** e.g. "23:59", or "" if absent. */
  readonly asOfTime: string;
  /** The group's currency: the 02 field, else USD. */
  readonly currency: string;
  readonly asOfDateModifier: string;
  readonly asOfDateModifierName: string;
  readonly accountCount: number;
  readonly transactionCount: number;
  readonly accounts: readonly Bai2AccountSummary[];
}

export interface Bai2CurrencyTotals {
  readonly currency: string;
  readonly decimals: number;
  readonly decimalsSource: Bai2DecimalsSource;
  readonly accountCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly creditTotalMinor: string;
  readonly creditTotal: string;
  readonly debitTotalMinor: string;
  readonly debitTotal: string;
}

export interface Bai2FileSummary {
  readonly lineEnding: LineEnding;
  /** Number of physical records. */
  readonly recordCount: number;
  readonly senderId: string;
  readonly receiverId: string;
  /** ISO date, or the raw field if it is not a valid date. */
  readonly creationDate: string;
  /** e.g. "02:00", or the raw field. */
  readonly creationTime: string;
  readonly fileId: string;
  readonly versionNumber: string;
  /** "" for variable-length records. */
  readonly physicalRecordLength: string;
  readonly groupCount: number;
  readonly accountCount: number;
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly otherCount: number;
  /** Distinct as-of dates of the groups, in file order. */
  readonly asOfDates: readonly string[];
  /** Transaction totals per currency. Amounts in different currencies are never added together. */
  readonly currencies: readonly Bai2CurrencyTotals[];
  /** Distinct type codes used in 16 records, ascending. */
  readonly typeCodes: readonly string[];
  readonly groups: readonly Bai2GroupSummary[];
}

export interface Bai2ValidationResult {
  readonly findings: Bai2Finding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: Bai2FileSummary;
  /** Every arithmetic check with its outcome: passed, failed or not checkable. */
  readonly checks: readonly Bai2Check[];
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims the statement is correct or complete. */
  readonly verdict: string;
}

export type { Finding };
export type Bai2Severity = Severity;
