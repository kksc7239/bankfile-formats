import type { Severity } from '../nacha/types.js';
import type { SepaMessageKind } from './codes.js';
import type { SepaSchemaId } from './schemaTypes.js';
import type { XmlDocument, XmlElement } from './xml.js';

export type { Severity } from '../nacha/types.js';
export type { CalendarDate } from '../nacha/format.js';

/**
 * Why a finding is reported:
 * - iso-schema: the official ISO 20022 schema (XSD) of this message version requires it
 * - sepa-rule: a SEPA usage rule that two or more independent sources agree on
 * - bank-practice: a common bank requirement (a rule from one source, a rule banks apply differently, or something likely to be a mistake)
 * - tool: a note about what this tool did or did not check
 */
export type SepaFindingBasis = 'iso-schema' | 'sepa-rule' | 'bank-practice' | 'tool';

/**
 * Same shape as the Finding of the NACHA and ABA libraries, plus the element
 * path. `basis` has its own values because the shared union only knows the
 * fixed-width formats.
 */
export interface SepaFinding {
  /** Stable identifier of the rule, e.g. CTRL_SUM_MISMATCH. */
  readonly code: string;
  readonly severity: Severity;
  readonly basis: SepaFindingBasis;
  /** 1-based line of the element (or of its value) in the input, or null for file-level findings. */
  readonly line: number | null;
  /** Where in the message, e.g. "Payment Information 2, transaction 5". */
  readonly recordType: string | null;
  /** Human element name, e.g. "Creditor Account / IBAN". */
  readonly field: string | null;
  /** 1-based inclusive columns on that line, when the value sits on one line. */
  readonly start: number | null;
  readonly end: number | null;
  /** The offending value as found in the file. */
  readonly value: string | null;
  /** Plain-English explanation. */
  readonly message: string;
  /** How to fix it. */
  readonly fix: string;
  /** Element path, e.g. "Document/CstmrCdtTrfInitn/PmtInf[2]/CdtTrfTxInf[5]/CdtrAcct/Id/IBAN". */
  readonly path: string | null;
}

/** One party of a payment as far as it could be read. Missing elements are null. */
export interface SepaPartyView {
  readonly name: string | null;
  readonly iban: string | null;
  /** BIC or BICFI of the party's agent. */
  readonly bic: string | null;
  readonly country: string | null;
}

export interface SepaMandateView {
  readonly mandateId: string | null;
  /** Text of DtOfSgntr. */
  readonly dateOfSignature: string | null;
  readonly amendmentIndicator: string | null;
  readonly hasAmendmentDetails: boolean;
}

export interface SepaCreditorSchemeIdView {
  readonly el: XmlElement;
  readonly path: string;
  /** CdtrSchmeId/Id/PrvtId/Othr/Id. */
  readonly id: string | null;
  /** CdtrSchmeId/Id/PrvtId/Othr/SchmeNm/Prtry. */
  readonly schemeName: string | null;
}

export interface SepaPaymentTypeView {
  readonly el: XmlElement;
  readonly serviceLevel: string | null;
  readonly localInstrument: string | null;
  readonly sequenceType: string | null;
  readonly categoryPurpose: string | null;
}

export interface SepaTransaction {
  readonly el: XmlElement;
  readonly path: string;
  /** 1-based position within its payment information block. */
  readonly index: number;
  readonly line: number;
  readonly instructionId: string | null;
  readonly endToEndId: string | null;
  /** The InstdAmt element, if present. */
  readonly amountEl: XmlElement | null;
  /** Text of InstdAmt. */
  readonly amountText: string | null;
  readonly currency: string | null;
  /** Whole cents, or null if the amount is missing, malformed or has more than two decimals. */
  readonly amountCents: number | null;
  /** The other side: creditor in a credit transfer, debtor in a direct debit. */
  readonly counterparty: SepaPartyView;
  /** Unstructured remittance lines joined with a space, or null. */
  readonly remittance: string | null;
  /** RmtInf/Strd/CdtrRefInf/Ref, or null. */
  readonly structuredReference: string | null;
  readonly purpose: string | null;
  readonly paymentType: SepaPaymentTypeView | null;
  /** pain.008 only. */
  readonly mandate: SepaMandateView | null;
  /** pain.008 only: creditor identifier given at transaction level. */
  readonly creditorSchemeId: SepaCreditorSchemeIdView | null;
}

export interface SepaPaymentInfo {
  readonly el: XmlElement;
  readonly path: string;
  /** 1-based position in the message. */
  readonly index: number;
  readonly line: number;
  readonly id: string | null;
  readonly method: string | null;
  readonly batchBooking: string | null;
  readonly nbOfTxs: string | null;
  readonly ctrlSum: string | null;
  /** Requested execution date (pain.001) or collection date (pain.008), as written; for a date-time, its date part. */
  readonly requestedDate: string | null;
  /** True when the 2019 version carries a date and time (ReqdExctnDt/DtTm) instead of a date. */
  readonly requestedDateHasTime: boolean;
  /** Your side: debtor in a credit transfer, creditor in a direct debit. */
  readonly ownParty: SepaPartyView;
  readonly paymentType: SepaPaymentTypeView | null;
  readonly chargeBearer: string | null;
  /** pain.008 only: creditor identifier given at payment information level. */
  readonly creditorSchemeId: SepaCreditorSchemeIdView | null;
  readonly transactions: SepaTransaction[];
}

export interface SepaGroupHeader {
  readonly el: XmlElement;
  readonly path: string;
  readonly msgId: string | null;
  readonly creDtTm: string | null;
  readonly nbOfTxs: string | null;
  readonly ctrlSum: string | null;
  readonly initiatingPartyName: string | null;
}

export interface ParsedSepaFile {
  /** The XML tree and what went wrong while reading it. */
  readonly xml: XmlDocument;
  /** Which message this is, from the namespace (or, failing that, from the element names). Null if neither. */
  readonly message: SepaMessageKind | null;
  /** The supported schema version, or null if the version is not one of the four supported ones. */
  readonly schemaId: SepaSchemaId | null;
  /** Message identifier taken from the namespace, e.g. "pain.001.001.09" or "pain.001.003.03"; null if the namespace is not an ISO 20022 one. */
  readonly messageIdentifier: string | null;
  readonly namespace: string | null;
  /** CstmrCdtTrfInitn or CstmrDrctDbtInitn. */
  readonly body: XmlElement | null;
  readonly groupHeader: SepaGroupHeader | null;
  readonly payments: SepaPaymentInfo[];
  readonly transactionCount: number;
  readonly lineCount: number;
  /** Problems found while reading (XML syntax, unknown document type). */
  readonly findings: SepaFinding[];
}

export interface SepaPaymentSummary {
  readonly index: number;
  readonly line: number;
  readonly id: string;
  readonly requestedDate: string;
  readonly ownName: string;
  readonly ownIban: string;
  readonly sequenceType: string;
  readonly transactionCount: number;
  /** Sum of the amounts as a decimal string, e.g. "1234.56". */
  readonly total: string;
  /** Sum in whole cents, or null if an amount is not in whole cents or the sum is too large for a number. */
  readonly totalCents: number | null;
}

export interface SepaFileSummary {
  readonly message: SepaMessageKind | null;
  /** e.g. "pain.001.001.09". */
  readonly version: string;
  /** "Credit transfer" or "Direct debit". */
  readonly kind: string;
  readonly messageId: string;
  /** CreDtTm as written. */
  readonly created: string;
  readonly initiatingParty: string;
  readonly paymentCount: number;
  readonly transactionCount: number;
  /** Sum of all amounts as a decimal string. */
  readonly total: string;
  readonly totalCents: number | null;
  /** Distinct currencies found, in order of first appearance. */
  readonly currencies: readonly string[];
  /** Distinct requested execution / collection dates, ascending. */
  readonly requestedDates: readonly string[];
  /** Distinct own-side parties (name and IBAN). */
  readonly ownParties: readonly { readonly name: string; readonly iban: string }[];
  /** pain.008: CORE or B2B (or whatever is in the file); "" otherwise. */
  readonly localInstrument: string;
  /** pain.008: distinct creditor identifiers. */
  readonly creditorIds: readonly string[];
  readonly payments: readonly SepaPaymentSummary[];
}

export interface SepaValidationResult {
  readonly findings: SepaFinding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly summary: SepaFileSummary;
  /** True when there are no error-severity findings. */
  readonly noErrors: boolean;
  /** Overall verdict sentence. Never claims a bank will accept the file. */
  readonly verdict: string;
}
