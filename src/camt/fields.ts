/**
 * CAMT grammar: the single source of truth for which messages and versions are
 * read, and for where each piece of data sits in the XML.
 *
 * "CAMT" here means the three ISO 20022 bank-to-customer cash management
 * messages: camt.052 (intraday account report), camt.053 (end-of-day
 * statement) and camt.054 (debit/credit notification). They share one
 * structure below the message element.
 *
 * The parser, the validator, the transactions table and the reference tables
 * on the website all read these definitions. Each datum has a list of
 * candidate paths, tried in order, because the schema moved elements between
 * versions (a party name is `Dbtr/Nm` in version 02 and `Dbtr/Pty/Nm` in
 * version 08). Reading by candidate list instead of by version number is what
 * lets versions that were not compared in detail still be read.
 *
 * Cardinalities and version differences were read from the official XSD files
 * for camt.053.001.02, .04, .08 and .13, camt.052.001.02 and .08, and
 * camt.054.001.02 and .08. Sources: docs/camt-sources.md.
 */

export type CamtMessageType = 'camt.052' | 'camt.053' | 'camt.054';

export interface CamtMessageDef {
  readonly type: CamtMessageType;
  readonly name: string;
  /** What a file of this type is for, in a sentence. */
  readonly description: string;
  /** Element directly under Document. */
  readonly rootElement: string;
  /** The repeating block under the root: one per account and period. */
  readonly blockElement: string;
  /** What one block is called in messages to the user. */
  readonly blockLabel: string;
  /** False for camt.054, whose schema has no balance element. */
  readonly hasBalances: boolean;
  /** True where the schema requires at least one balance per block (camt.053 only). */
  readonly balanceRequired: boolean;
  /** Versions whose schema was compared element by element for this library. */
  readonly reviewedVersions: readonly number[];
}

export const CAMT_MESSAGES: readonly CamtMessageDef[] = [
  {
    type: 'camt.052',
    name: 'Bank to Customer Account Report',
    description: 'Intraday account report: movements and, optionally, balances during the day. Entries may still be pending.',
    rootElement: 'BkToCstmrAcctRpt',
    blockElement: 'Rpt',
    blockLabel: 'Report',
    hasBalances: true,
    balanceRequired: false,
    reviewedVersions: [2, 8],
  },
  {
    type: 'camt.053',
    name: 'Bank to Customer Statement',
    description: 'End-of-day account statement: booked entries with an opening and a closing balance.',
    rootElement: 'BkToCstmrStmt',
    blockElement: 'Stmt',
    blockLabel: 'Statement',
    hasBalances: true,
    balanceRequired: true,
    reviewedVersions: [2, 4, 8, 13],
  },
  {
    type: 'camt.054',
    name: 'Bank to Customer Debit Credit Notification',
    description: 'Notification of single debits and credits, also used to deliver the breakdown of a batch booking. It carries no balances.',
    rootElement: 'BkToCstmrDbtCdtNtfctn',
    blockElement: 'Ntfctn',
    blockLabel: 'Notification',
    hasBalances: false,
    balanceRequired: false,
    reviewedVersions: [2, 8],
  },
];

export function getCamtMessage(type: string): CamtMessageDef | null {
  return CAMT_MESSAGES.find((m) => m.type === type) ?? null;
}

/**
 * The message a root element belongs to. Version 01 of these messages put the
 * version in the element name (BkToCstmrStmtV01); that suffix is ignored.
 */
export function getCamtMessageByRoot(rootElement: string): CamtMessageDef | null {
  const name = rootElement.replace(/V\d{2}$/, '');
  return CAMT_MESSAGES.find((m) => m.rootElement === name) ?? null;
}

/** The namespace of an ISO 20022 camt.052/053/054 message, e.g. urn:iso:std:iso:20022:tech:xsd:camt.053.001.08. */
export const CAMT_NAMESPACE_PATTERN = /^urn:iso:std:iso:20022:tech:xsd:camt\.(05[234])\.001\.(\d{2})$/;

/** Any ISO 20022 message namespace, used to say what another file is. */
export const ISO20022_NAMESPACE_PATTERN = /^urn:iso:std:iso:20022:tech:xsd:([a-z]{4}\.\d{3}\.\d{3}\.\d{2})$/;

/** Highest camt.053 version that existed on iso20022.org when the sources were read. */
export const CAMT_053_HIGHEST_KNOWN_VERSION = 14;

export function camtNamespace(type: CamtMessageType, version: number): string {
  return `urn:iso:std:iso:20022:tech:xsd:${type}.001.${String(version).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Field definitions                                                    */
/* ------------------------------------------------------------------ */

export type CamtLevel = 'header' | 'statement' | 'balance' | 'entry' | 'batch' | 'transaction';

export type CamtFormat =
  /** Free text. */
  | 'text'
  /** A code from a list. */
  | 'code'
  /** Non-negative decimal with a point, at most 18 digits of which at most 5 after the point. */
  | 'amount'
  /** Any decimal number (xs:decimal). */
  | 'decimal'
  /** Three capital letters. */
  | 'currency'
  /** CRDT or DBIT. */
  | 'creditDebit'
  /** ISO date, YYYY-MM-DD. */
  | 'date'
  /** ISO date and time, YYYY-MM-DDThh:mm:ss, optionally with fractions and an offset. */
  | 'dateTime'
  /** true, false, 1 or 0. */
  | 'boolean'
  /** Digits only. */
  | 'numericText'
  /** International bank account number. */
  | 'iban';

export interface CamtPathDef {
  /**
   * Path relative to the level's element, steps separated by "/". A last step
   * starting with "@" is an attribute.
   */
  readonly path: string;
  /** Format of the value at this path, when it differs from the field's. */
  readonly format?: CamtFormat;
  /** The schemas up to and including this version do not have the element at this path. */
  readonly absentThrough?: number;
  /** The schemas from this version on do not have the element at this path. */
  readonly absentSince?: number;
}

/**
 * M = the schema requires it, O = optional.
 * { from, through } = required only in that range of versions (both inclusive;
 * versions outside the range, and versions that were not compared, are treated
 * as optional).
 */
export type CamtRequirement = 'M' | 'O' | { readonly from: number; readonly through: number };

export interface CamtFieldDef<K extends string = string> {
  readonly key: K;
  /** Human name used in findings and tables. */
  readonly name: string;
  readonly level: CamtLevel;
  /** Candidate paths, tried in order; the first one that holds a value wins. */
  readonly paths: readonly CamtPathDef[];
  readonly format: CamtFormat;
  readonly requirement: CamtRequirement;
  /** Cardinality in the version 02 schema, for the reference table ("absent" if the element does not exist there). */
  readonly card02: string;
  /** Cardinality in the version 08 schema. */
  readonly card08: string;
  readonly notes: string;
}

type PathInput = string | CamtPathDef;

function def<K extends string>(
  level: CamtLevel,
  key: K,
  name: string,
  paths: readonly PathInput[],
  format: CamtFormat,
  requirement: CamtRequirement,
  card02: string,
  card08: string,
  notes = '',
): CamtFieldDef<K> {
  return {
    key,
    name,
    level,
    paths: paths.map((p) => (typeof p === 'string' ? { path: p } : p)),
    format,
    requirement,
    card02,
    card08,
    notes,
  };
}

/** First version in which the party, status and BICFI shapes of version 08 are confirmed. */
const V08 = 8;
/** Last version in which the version 02 shapes of party and status are confirmed. */
const V04 = 4;

/** Paths relative to the message element (BkToCstmrStmt, BkToCstmrAcctRpt, BkToCstmrDbtCdtNtfctn). */
export const CAMT_HEADER_FIELDS = [
  def('header', 'messageId', 'Message identification', ['GrpHdr/MsgId'], 'text', 'M', '1..1', '1..1', 'Assigned by the bank to this file.'),
  def('header', 'created', 'Message creation date and time', ['GrpHdr/CreDtTm'], 'dateTime', 'M', '1..1', '1..1'),
  def('header', 'pageNumber', 'Message page number', ['GrpHdr/MsgPgntn/PgNb'], 'numericText', 'O', '0..1', '0..1', 'Present when a message is split over several files.'),
  def('header', 'lastPage', 'Last page indicator', ['GrpHdr/MsgPgntn/LastPgInd'], 'boolean', 'O', '0..1', '0..1', 'false means more pages follow in other files.'),
] as const;

/** Paths relative to the block element (Stmt, Rpt, Ntfctn). */
export const CAMT_STATEMENT_FIELDS = [
  def('statement', 'id', 'Statement identification', ['Id'], 'text', 'M', '1..1', '1..1'),
  def(
    'statement',
    'pageNumber',
    'Statement page number',
    [
      { path: 'StmtPgntn/PgNb', absentThrough: 2 },
      { path: 'RptPgntn/PgNb', absentThrough: 2 },
      { path: 'NtfctnPgntn/PgNb', absentThrough: 2 },
    ],
    'numericText',
    'O',
    'absent',
    '0..1',
    'Added in version 04. The element is StmtPgntn in camt.053, RptPgntn in camt.052 and NtfctnPgntn in camt.054.',
  ),
  def(
    'statement',
    'lastPage',
    'Statement last page indicator',
    [
      { path: 'StmtPgntn/LastPgInd', absentThrough: 2 },
      { path: 'RptPgntn/LastPgInd', absentThrough: 2 },
      { path: 'NtfctnPgntn/LastPgInd', absentThrough: 2 },
    ],
    'boolean',
    'O',
    'absent',
    '0..1',
  ),
  def('statement', 'electronicSequenceNumber', 'Electronic sequence number', ['ElctrncSeqNb'], 'decimal', 'O', '0..1', '0..1'),
  def('statement', 'legalSequenceNumber', 'Legal sequence number', ['LglSeqNb'], 'decimal', 'O', '0..1', '0..1'),
  def('statement', 'created', 'Statement creation date and time', ['CreDtTm'], 'dateTime', { from: 2, through: V04 }, '1..1', '0..1', 'Mandatory in versions 02 and 04, optional from version 08.'),
  def('statement', 'fromDateTime', 'Period from', ['FrToDt/FrDtTm'], 'dateTime', 'O', '0..1', '0..1'),
  def('statement', 'toDateTime', 'Period to', ['FrToDt/ToDtTm'], 'dateTime', 'O', '0..1', '0..1'),
  def(
    'statement',
    'accountId',
    'Account identification',
    [{ path: 'Acct/Id/IBAN', format: 'iban' }, 'Acct/Id/Othr/Id'],
    'text',
    'M',
    '1..1 (choice)',
    '1..1 (choice)',
    'Either an IBAN or, for accounts without one, another identifier.',
  ),
  def('statement', 'accountCurrency', 'Account currency', ['Acct/Ccy'], 'currency', 'O', '0..1', '0..1'),
  def('statement', 'accountName', 'Account name', ['Acct/Nm'], 'text', 'O', '0..1', '0..1'),
  def('statement', 'accountOwner', 'Account owner', ['Acct/Ownr/Nm'], 'text', 'O', '0..1', '0..1'),
  def(
    'statement',
    'servicerBic',
    'Account servicer BIC',
    [
      { path: 'Acct/Svcr/FinInstnId/BICFI', absentThrough: 2 },
      { path: 'Acct/Svcr/FinInstnId/BIC', absentSince: V04 },
    ],
    'text',
    'O',
    '0..1 (BIC)',
    '0..1 (BICFI)',
    'The element is BIC in version 02 and BICFI from version 04.',
  ),
  def('statement', 'summaryEntryCount', 'Summary: number of entries', ['TxsSummry/TtlNtries/NbOfNtries'], 'numericText', 'O', '0..1', '0..1'),
  def('statement', 'summaryEntrySum', 'Summary: sum of entries', ['TxsSummry/TtlNtries/Sum'], 'decimal', 'O', '0..1', '0..1'),
  def('statement', 'summaryCreditCount', 'Summary: number of credit entries', ['TxsSummry/TtlCdtNtries/NbOfNtries'], 'numericText', 'O', '0..1', '0..1'),
  def('statement', 'summaryCreditSum', 'Summary: sum of credit entries', ['TxsSummry/TtlCdtNtries/Sum'], 'decimal', 'O', '0..1', '0..1'),
  def('statement', 'summaryDebitCount', 'Summary: number of debit entries', ['TxsSummry/TtlDbtNtries/NbOfNtries'], 'numericText', 'O', '0..1', '0..1'),
  def('statement', 'summaryDebitSum', 'Summary: sum of debit entries', ['TxsSummry/TtlDbtNtries/Sum'], 'decimal', 'O', '0..1', '0..1'),
] as const;

/** Paths relative to a Bal element. */
export const CAMT_BALANCE_FIELDS = [
  def(
    'balance',
    'type',
    'Balance type',
    ['Tp/CdOrPrtry/Cd', 'Tp/CdOrPrtry/Prtry'],
    'code',
    'M',
    '1..1 (choice)',
    '1..1 (choice)',
    'A code such as OPBD, PRCD or CLBD, or a proprietary name. A closed list in versions 02 and 04; an external code list from version 08.',
  ),
  def('balance', 'subType', 'Balance sub-type', ['Tp/SubTp/Cd', 'Tp/SubTp/Prtry'], 'code', 'O', '0..1', '0..1'),
  def('balance', 'amount', 'Balance amount', ['Amt'], 'amount', 'M', '1..1', '1..1', 'Never negative: the sign is given by the credit/debit indicator.'),
  def('balance', 'currency', 'Balance currency', ['Amt/@Ccy'], 'currency', 'M', 'required', 'required', 'The Ccy attribute of Amt.'),
  def('balance', 'creditDebit', 'Balance credit/debit indicator', ['CdtDbtInd'], 'creditDebit', 'M', '1..1', '1..1', 'CRDT = the account is in credit, DBIT = overdrawn.'),
  def('balance', 'date', 'Balance date', ['Dt/Dt', { path: 'Dt/DtTm', format: 'dateTime' }], 'date', 'M', '1..1 (choice)', '1..1 (choice)', 'A date or a date and time.'),
] as const;

/** Paths relative to an Ntry element. */
export const CAMT_ENTRY_FIELDS = [
  def('entry', 'reference', 'Entry reference', ['NtryRef'], 'text', 'O', '0..1', '0..1'),
  def('entry', 'amount', 'Entry amount', ['Amt'], 'amount', 'M', '1..1', '1..1', 'The amount booked on the account. For a batch booking this is the batch total.'),
  def('entry', 'currency', 'Entry currency', ['Amt/@Ccy'], 'currency', 'M', 'required', 'required', 'The Ccy attribute of Amt.'),
  def('entry', 'creditDebit', 'Credit/debit indicator', ['CdtDbtInd'], 'creditDebit', 'M', '1..1', '1..1', 'CRDT or DBIT. A reversal does not flip it.'),
  def('entry', 'reversal', 'Reversal indicator', ['RvslInd'], 'boolean', 'O', '0..1', '0..1'),
  def(
    'entry',
    'status',
    'Entry status',
    [
      { path: 'Sts/Cd', absentThrough: V04 },
      { path: 'Sts/Prtry', absentThrough: V04 },
      { path: 'Sts', absentSince: V08 },
    ],
    'code',
    'M',
    '1..1 (text)',
    '1..1 (Cd or Prtry)',
    'BOOK, PDNG or INFO. Plain text inside Sts in versions 02 and 04; inside Sts/Cd from version 08.',
  ),
  def('entry', 'bookingDate', 'Booking date', ['BookgDt/Dt', { path: 'BookgDt/DtTm', format: 'dateTime' }], 'date', 'O', '0..1', '0..1'),
  def('entry', 'valueDate', 'Value date', ['ValDt/Dt', { path: 'ValDt/DtTm', format: 'dateTime' }], 'date', 'O', '0..1', '0..1'),
  def('entry', 'servicerReference', 'Account servicer reference', ['AcctSvcrRef'], 'text', 'O', '0..1', '0..1', "The bank's own reference for the booking."),
  def('entry', 'domainCode', 'Bank transaction code: domain', ['BkTxCd/Domn/Cd'], 'code', 'O', '0..1', '0..1'),
  def('entry', 'familyCode', 'Bank transaction code: family', ['BkTxCd/Domn/Fmly/Cd'], 'code', 'O', '0..1', '0..1'),
  def('entry', 'subFamilyCode', 'Bank transaction code: sub-family', ['BkTxCd/Domn/Fmly/SubFmlyCd'], 'code', 'O', '0..1', '0..1'),
  def('entry', 'proprietaryCode', 'Bank transaction code: proprietary', ['BkTxCd/Prtry/Cd'], 'text', 'O', '0..1', '0..1', "The bank's own code. German banks put the SWIFT-style code and business transaction code here, such as NTRF+116."),
  def('entry', 'proprietaryIssuer', 'Bank transaction code: issuer', ['BkTxCd/Prtry/Issr'], 'text', 'O', '0..1', '0..1'),
  def('entry', 'additionalInfo', 'Additional entry information', ['AddtlNtryInf'], 'text', 'O', '0..1', '0..1', 'Free text about the booking, up to 500 characters.'),
] as const;

/** Paths relative to an NtryDtls/Btch element. */
export const CAMT_BATCH_FIELDS = [
  def('batch', 'messageId', 'Batch: original message identification', ['MsgId'], 'text', 'O', '0..1', '0..1'),
  def('batch', 'paymentInfoId', 'Batch: payment information identification', ['PmtInfId'], 'text', 'O', '0..1', '0..1'),
  def('batch', 'transactionCount', 'Batch: number of transactions', ['NbOfTxs'], 'numericText', 'O', '0..1', '0..1'),
  def('batch', 'totalAmount', 'Batch: total amount', ['TtlAmt'], 'amount', 'O', '0..1', '0..1'),
  def('batch', 'totalCurrency', 'Batch: total currency', ['TtlAmt/@Ccy'], 'currency', 'O', 'required', 'required'),
  def('batch', 'creditDebit', 'Batch: credit/debit indicator', ['CdtDbtInd'], 'creditDebit', 'O', '0..1', '0..1'),
] as const;

const party = (element: string): readonly CamtPathDef[] => [
  { path: `RltdPties/${element}/Pty/Nm`, absentThrough: V04 },
  { path: `RltdPties/${element}/Nm`, absentSince: V08 },
  { path: `RltdPties/${element}/Agt/FinInstnId/Nm`, absentThrough: V04 },
];

const agentBic = (element: string): readonly CamtPathDef[] => [
  { path: `RltdAgts/${element}/FinInstnId/BICFI`, absentThrough: 2 },
  { path: `RltdAgts/${element}/FinInstnId/BIC`, absentSince: V04 },
];

/** Paths relative to an NtryDtls/TxDtls element. */
export const CAMT_TRANSACTION_FIELDS = [
  def('transaction', 'endToEndId', 'End-to-end identification', ['Refs/EndToEndId'], 'text', 'O', '0..1', '0..1', 'The reference the payer gave the payment. NOTPROVIDED means none was given.'),
  def('transaction', 'messageId', 'Original message identification', ['Refs/MsgId'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'servicerReference', 'Account servicer reference', ['Refs/AcctSvcrRef'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'paymentInfoId', 'Payment information identification', ['Refs/PmtInfId'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'instructionId', 'Instruction identification', ['Refs/InstrId'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'transactionId', 'Transaction identification', ['Refs/TxId'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'mandateId', 'Mandate identification', ['Refs/MndtId'], 'text', 'O', '0..1', '0..1', 'Direct debit mandate reference.'),
  def('transaction', 'chequeNumber', 'Cheque number', ['Refs/ChqNb'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'clearingSystemReference', 'Clearing system reference', ['Refs/ClrSysRef'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'uetr', 'UETR', [{ path: 'Refs/UETR', absentThrough: V04 }], 'text', 'O', 'absent', '0..1', 'Unique end-to-end transaction reference. New in version 08.'),
  def(
    'transaction',
    'amount',
    'Transaction amount',
    [{ path: 'Amt', absentThrough: 2 }, 'AmtDtls/TxAmt/Amt'],
    'amount',
    { from: 4, through: 4 },
    'absent (AmtDtls only)',
    '0..1',
    'TxDtls/Amt was added in version 04 (mandatory there) and is optional from version 08. In version 02 the amount of one transaction is only in AmtDtls/TxAmt/Amt, if it is given at all.',
  ),
  def('transaction', 'currency', 'Transaction currency', [{ path: 'Amt/@Ccy', absentThrough: 2 }, 'AmtDtls/TxAmt/Amt/@Ccy'], 'currency', 'O', 'absent', 'required', 'The Ccy attribute of the amount.'),
  def(
    'transaction',
    'creditDebit',
    'Transaction credit/debit indicator',
    [{ path: 'CdtDbtInd', absentThrough: 2 }],
    'creditDebit',
    { from: 4, through: 4 },
    'absent',
    '0..1',
    'Added in version 04 (mandatory there), optional from version 08.',
  ),
  def('transaction', 'instructedAmount', 'Instructed amount', ['AmtDtls/InstdAmt/Amt'], 'amount', 'O', '0..1', '0..1', 'The amount the payer instructed, before conversion or charges.'),
  def('transaction', 'instructedCurrency', 'Instructed currency', ['AmtDtls/InstdAmt/Amt/@Ccy'], 'currency', 'O', 'required', 'required'),
  def('transaction', 'domainCode', 'Bank transaction code: domain', ['BkTxCd/Domn/Cd'], 'code', 'O', '0..1', '0..1'),
  def('transaction', 'familyCode', 'Bank transaction code: family', ['BkTxCd/Domn/Fmly/Cd'], 'code', 'O', '0..1', '0..1'),
  def('transaction', 'subFamilyCode', 'Bank transaction code: sub-family', ['BkTxCd/Domn/Fmly/SubFmlyCd'], 'code', 'O', '0..1', '0..1'),
  def('transaction', 'proprietaryCode', 'Bank transaction code: proprietary', ['BkTxCd/Prtry/Cd'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'debtorName', 'Debtor name', party('Dbtr'), 'text', 'O', '0..1 (Dbtr/Nm)', '0..1 (Dbtr/Pty/Nm)', 'The payer. Dbtr/Nm in versions 02 and 04; Dbtr/Pty/Nm (or Dbtr/Agt) from version 08.'),
  def('transaction', 'debtorAccount', 'Debtor account', [{ path: 'RltdPties/DbtrAcct/Id/IBAN', format: 'iban' }, 'RltdPties/DbtrAcct/Id/Othr/Id'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'ultimateDebtorName', 'Ultimate debtor name', party('UltmtDbtr'), 'text', 'O', '0..1', '0..1'),
  def('transaction', 'creditorName', 'Creditor name', party('Cdtr'), 'text', 'O', '0..1 (Cdtr/Nm)', '0..1 (Cdtr/Pty/Nm)', 'The payee. Same version difference as the debtor.'),
  def('transaction', 'creditorAccount', 'Creditor account', [{ path: 'RltdPties/CdtrAcct/Id/IBAN', format: 'iban' }, 'RltdPties/CdtrAcct/Id/Othr/Id'], 'text', 'O', '0..1', '0..1'),
  def('transaction', 'ultimateCreditorName', 'Ultimate creditor name', party('UltmtCdtr'), 'text', 'O', '0..1', '0..1'),
  def('transaction', 'debtorAgentBic', 'Debtor bank BIC', agentBic('DbtrAgt'), 'text', 'O', '0..1 (BIC)', '0..1 (BICFI)'),
  def('transaction', 'creditorAgentBic', 'Creditor bank BIC', agentBic('CdtrAgt'), 'text', 'O', '0..1 (BIC)', '0..1 (BICFI)'),
  def('transaction', 'purposeCode', 'Purpose code', ['Purp/Cd', 'Purp/Prtry'], 'code', 'O', '0..1', '0..1'),
  def('transaction', 'returnReason', 'Return reason', ['RtrInf/Rsn/Cd', 'RtrInf/Rsn/Prtry'], 'code', 'O', '0..1', '0..1', 'Why a payment was returned, for example AC04.'),
  def('transaction', 'additionalInfo', 'Additional transaction information', ['AddtlTxInf'], 'text', 'O', '0..1', '0..1'),
] as const;

/** Repeating data of a TxDtls element. Every match of the path is collected, in document order. */
export const CAMT_TRANSACTION_LIST_FIELDS = [
  def('transaction', 'unstructured', 'Remittance information, unstructured', ['RmtInf/Ustrd'], 'text', 'O', '0..n', '0..n', 'Free text, up to 140 characters per element. How several elements join into one text is not defined.'),
  def('transaction', 'creditorReference', 'Creditor reference', ['RmtInf/Strd/CdtrRefInf/Ref'], 'text', 'O', '0..1 per Strd', '0..1 per Strd', 'A structured payment reference, for example an RF reference or a Swiss QR reference.'),
  def('transaction', 'referredDocument', 'Referred document number', ['RmtInf/Strd/RfrdDocInf/Nb'], 'text', 'O', '0..1', '0..1', 'For example an invoice number.'),
  def('transaction', 'additionalRemittance', 'Additional remittance information', ['RmtInf/Strd/AddtlRmtInf'], 'text', 'O', '0..3', '0..3'),
] as const;

export type CamtHeaderKey = (typeof CAMT_HEADER_FIELDS)[number]['key'];
export type CamtStatementKey = (typeof CAMT_STATEMENT_FIELDS)[number]['key'];
export type CamtBalanceKey = (typeof CAMT_BALANCE_FIELDS)[number]['key'];
export type CamtEntryKey = (typeof CAMT_ENTRY_FIELDS)[number]['key'];
export type CamtBatchKey = (typeof CAMT_BATCH_FIELDS)[number]['key'];
export type CamtTransactionKey = (typeof CAMT_TRANSACTION_FIELDS)[number]['key'];
export type CamtTransactionListKey = (typeof CAMT_TRANSACTION_LIST_FIELDS)[number]['key'];

/** Every definition, in reference-table order. */
export const CAMT_FIELDS: readonly CamtFieldDef[] = [
  ...CAMT_HEADER_FIELDS,
  ...CAMT_STATEMENT_FIELDS,
  ...CAMT_BALANCE_FIELDS,
  ...CAMT_ENTRY_FIELDS,
  ...CAMT_BATCH_FIELDS,
  ...CAMT_TRANSACTION_FIELDS,
  ...CAMT_TRANSACTION_LIST_FIELDS,
];

export const CAMT_FIELDS_BY_LEVEL: Readonly<Record<CamtLevel, readonly CamtFieldDef[]>> = {
  header: CAMT_HEADER_FIELDS,
  statement: CAMT_STATEMENT_FIELDS,
  balance: CAMT_BALANCE_FIELDS,
  entry: CAMT_ENTRY_FIELDS,
  batch: CAMT_BATCH_FIELDS,
  transaction: [...CAMT_TRANSACTION_FIELDS, ...CAMT_TRANSACTION_LIST_FIELDS],
};

/** Where each level's element sits, relative to the level above. */
export const CAMT_LEVEL_ELEMENTS: Readonly<Record<CamtLevel, string>> = {
  header: 'the message element (for example Document/BkToCstmrStmt)',
  statement: 'Stmt (camt.053), Rpt (camt.052) or Ntfctn (camt.054)',
  balance: 'Stmt/Bal',
  entry: 'Stmt/Ntry',
  batch: 'Stmt/Ntry/NtryDtls/Btch',
  transaction: 'Stmt/Ntry/NtryDtls/TxDtls',
};

export function getCamtField(level: CamtLevel, key: string): CamtFieldDef | null {
  return CAMT_FIELDS_BY_LEVEL[level].find((f) => f.key === key) ?? null;
}

/** True if the schema of this version requires the field. Unknown versions are treated as "not required". */
export function isCamtFieldRequired(field: CamtFieldDef, version: number | null): boolean {
  if (field.requirement === 'M') return true;
  if (field.requirement === 'O') return false;
  return version !== null && version >= field.requirement.from && version <= field.requirement.through;
}

/** True if the schema of this version is known not to have the element at this path. */
export function isCamtPathAbsentInVersion(path: CamtPathDef, version: number | null): boolean {
  if (version === null) return false;
  if (path.absentThrough !== undefined && version <= path.absentThrough) return true;
  if (path.absentSince !== undefined && version >= path.absentSince) return true;
  return false;
}
