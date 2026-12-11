import type { Severity } from '../nacha/types.js';
import type {
  CamtBalanceKey,
  CamtBatchKey,
  CamtEntryKey,
  CamtFormat,
  CamtHeaderKey,
  CamtMessageType,
  CamtStatementKey,
  CamtTransactionKey,
  CamtTransactionListKey,
} from './fields.js';

export type { Severity } from '../nacha/types.js';

/**
 * Why a finding is reported:
 * - camt-format: the ISO 20022 schema of the message requires this
 * - bank-practice: not required by the schema, but a rule of a national banking community
 * - consistency-check: figures in the file do not agree with each other; no source read for this tool states the comparison as a mandatory rule
 * - tool: a note about what this tool did or did not check
 */
export type CamtFindingBasis = 'camt-format' | 'bank-practice' | 'consistency-check' | 'tool';

/**
 * Same shape as the Finding of the NACHA and ABA libraries, plus `path`.
 * An XML file has no fixed columns, so `start` and `end` are the columns of
 * the start tag of the element concerned ("<Name") on `line`.
 */
export interface CamtFinding {
  /** Stable identifier of the rule, e.g. BALANCE_MISMATCH. */
  readonly code: string;
  readonly severity: Severity;
  readonly basis: CamtFindingBasis;
  /** 1-based line in the input, or null for file-level findings. */
  readonly line: number | null;
  /** Where in the message, e.g. "Statement 1, entry 3". */
  readonly recordType: string | null;
  /** Human name of the datum, e.g. "Entry amount". */
  readonly field: string | null;
  /** 1-based inclusive columns of the element's start tag name on `line`. */
  readonly start: number | null;
  readonly end: number | null;
  /** Element path, e.g. "Document/BkToCstmrStmt/Stmt[1]/Ntry[3]/Amt". */
  readonly path: string | null;
  /** The offending value as found in the file. */
  readonly value: string | null;
  /** Plain-English explanation. */
  readonly message: string;
  /** How to fix it. */
  readonly fix: string;
}

/** One value read from the file, with where it was found. */
export interface CamtValue {
  /** Text with surrounding whitespace removed and inner runs collapsed. */
  readonly text: string;
  readonly line: number;
  /** Column of the "<" of the element that holds the value (for an attribute, of its element). */
  readonly column: number;
  /** Column of the last character of that element's name in the start tag. */
  readonly endColumn: number;
  /** Full element path, e.g. "Document/BkToCstmrStmt/Stmt[1]/Ntry[2]/Amt/@Ccy". */
  readonly path: string;
  /** Index of the candidate path (in the field definition) that matched. */
  readonly candidate: number;
  /** Format that applies at the matched path. */
  readonly format: CamtFormat;
}

export type CamtValues<K extends string> = { readonly [P in K]: CamtValue | null };

/** Position of an element in the file. */
export interface CamtLocation {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly endColumn: number;
  /** False if the file ended, or reading stopped, before the element's end tag: its content may be incomplete. */
  readonly closed: boolean;
}

export interface CamtHeader extends CamtLocation {
  /** False if the GrpHdr element is missing. */
  readonly present: boolean;
  readonly f: CamtValues<CamtHeaderKey>;
}

export interface CamtBalance extends CamtLocation {
  /** 1-based position among the balances of the statement. */
  readonly index: number;
  readonly f: CamtValues<CamtBalanceKey>;
}

export interface CamtBatch extends CamtLocation {
  readonly f: CamtValues<CamtBatchKey>;
}

export interface CamtTransaction extends CamtLocation {
  /** 1-based position among all TxDtls of the entry. */
  readonly index: number;
  readonly f: CamtValues<CamtTransactionKey>;
  readonly lists: { readonly [P in CamtTransactionListKey]: readonly CamtValue[] };
}

export interface CamtEntry extends CamtLocation {
  /** 1-based position among the entries of the statement. */
  readonly index: number;
  readonly f: CamtValues<CamtEntryKey>;
  /** True if the BkTxCd element is present (the schema requires it). */
  readonly hasBankTransactionCode: boolean;
  /** Batch information blocks, one per NtryDtls that has a Btch. */
  readonly batches: readonly CamtBatch[];
  /** All TxDtls of all NtryDtls of the entry, in document order. */
  readonly transactions: readonly CamtTransaction[];
}

export interface CamtStatement extends CamtLocation {
  /** 1-based position in the file. */
  readonly index: number;
  readonly f: CamtValues<CamtStatementKey>;
  /** True if the Acct element is present. */
  readonly hasAccount: boolean;
  readonly balances: readonly CamtBalance[];
  readonly entries: readonly CamtEntry[];
}

/**
 * reviewed: the schema of this version was compared element by element.
 * not-reviewed: an ISO version that was not compared; read by the same paths, unverified.
 * unknown: no version could be read, or it is newer than any known when the sources were read.
 */
export type CamtVersionStatus = 'reviewed' | 'not-reviewed' | 'unknown';

export interface ParsedCamtFile {
  /** Number of physical lines in the input. */
  readonly lineCount: number;
  /** False if the XML reader reported any problem. */
  readonly wellFormed: boolean;
  /** True if the XML reader stopped before the end; the content below is then partial. */
  readonly truncated: boolean;
  /** encoding="..." of the XML declaration, or null. */
  readonly declaredEncoding: string | null;
  readonly hasBom: boolean;
  /** Name of the document element as written (normally "Document"), or null. */
  readonly rootName: string | null;
  /** Namespace URI of the document element, or null. */
  readonly namespace: string | null;
  /** null when the file could not be recognised as camt.052/053/054. */
  readonly messageType: CamtMessageType | null;
  /** How the message type was found. */
  readonly detectedBy: 'namespace' | 'element' | null;
  /** Two-digit version from the namespace, e.g. "08", or null. */
  readonly version: string | null;
  readonly versionNumber: number | null;
  readonly versionStatus: CamtVersionStatus;
  /** "Statement", "Report" or "Notification". */
  readonly blockLabel: string;
  readonly header: CamtHeader | null;
  readonly statements: readonly CamtStatement[];
  /** Well-formedness and message-recognition findings discovered while reading. */
  readonly findings: CamtFinding[];
}

/* ------------------------------------------------------------------ */
/* Summary                                                              */
/* ------------------------------------------------------------------ */

export interface CamtBalanceSummary {
  /** Balance type code (or the proprietary name if no code is given). */
  readonly code: string;
  /** e.g. "Closing booked", or "" for a code this tool does not know. */
  readonly name: string;
  readonly proprietary: boolean;
  readonly subType: string;
  /** Amount as written (trimmed). */
  readonly amount: string;
  readonly currency: string;
  /** CRDT, DBIT, or the raw value if it is neither. */
  readonly creditDebit: string;
  /** Amount with its sign (negative when DBIT), or null if amount or indicator is not valid. */
  readonly signedAmount: string | null;
  /** ISO date, or the raw value if it is not a valid date. */
  readonly date: string;
  readonly line: number;
}

export type CamtBalanceCheckStatus = 'ok' | 'mismatch' | 'skipped';

export interface CamtBalanceCheck {
  readonly status: CamtBalanceCheckStatus;
  /** Why the check was skipped, in a sentence; "" otherwise. */
  readonly reason: string;
  /** Code of the opening balance used (OPBD or PRCD), or null. */
  readonly openingCode: string | null;
  readonly opening: string | null;
  readonly closing: string | null;
  /** Opening + booked credits - booked debits, or null when skipped. */
  readonly computedClosing: string | null;
  /** computedClosing - closing, or null when skipped. */
  readonly difference: string | null;
  readonly currency: string | null;
}

export interface CamtStatementSummary {
  /** 1-based position in the file. */
  readonly index: number;
  readonly line: number;
  readonly id: string;
  /** IBAN or other account identifier. */
  readonly account: string;
  readonly accountIsIban: boolean;
  readonly accountCurrency: string;
  readonly accountName: string;
  readonly accountOwner: string;
  readonly servicerBic: string;
  /** As written in the file. */
  readonly created: string;
  readonly fromDateTime: string;
  readonly toDateTime: string;
  readonly electronicSequenceNumber: string;
  readonly legalSequenceNumber: string;
  /** Page number of the statement (or of the message), or "". */
  readonly pageNumber: string;
  /** True if the page number is above 1 or the last-page indicator says more pages follow. */
  readonly partial: boolean;
  readonly balances: readonly CamtBalanceSummary[];
  /** The balance used as the opening balance by the check, or null. */
  readonly openingBalance: CamtBalanceSummary | null;
  readonly closingBalance: CamtBalanceSummary | null;
  /** Number of Ntry elements. */
  readonly entryCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  /** Entries whose status is not BOOK. */
  readonly notBookedCount: number;
  /** Number of TxDtls elements. */
  readonly transactionCount: number;
  /** Currency of the sums below, or "" if the entries use several currencies or none is readable. */
  readonly currency: string;
  /** Sum of all credit entries (every status), or null if amounts are unreadable or currencies are mixed. */
  readonly creditSum: string | null;
  readonly debitSum: string | null;
  /** Sums of the entries with status BOOK only. */
  readonly bookedCreditSum: string | null;
  readonly bookedDebitSum: string | null;
  /** Earliest and latest booking date among the entries (ISO), or "". */
  readonly firstBookingDate: string;
  readonly lastBookingDate: string;
  readonly balanceCheck: CamtBalanceCheck;
}

export interface CamtFileSummary {
  readonly messageType: CamtMessageType | null;
  /** e.g. "Bank to Customer Statement", or "". */
  readonly messageName: string;
  readonly version: string | null;
  readonly versionStatus: CamtVersionStatus;
  readonly namespace: string | null;
  readonly messageId: string;
  /** As written in the file. */
  readonly created: string;
  readonly lineCount: number;
  readonly statementCount: number;
  readonly entryCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly transactionCount: number;
  /** Distinct entry currencies, sorted. */
  readonly currencies: readonly string[];
  readonly statements: readonly CamtStatementSummary[];
}

export interface CamtValidationResult {
  readonly findings: CamtFinding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: CamtFileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims the file is schema-valid. */
  readonly verdict: string;
}
