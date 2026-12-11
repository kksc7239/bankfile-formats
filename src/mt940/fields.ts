/**
 * MT940 / MT942 grammar: the single source of truth for tags and sub-fields.
 *
 * MT940 is the SWIFT "customer statement message"; MT942 is the "interim
 * transaction report". Both are tag-based text: each field starts on its own
 * line with ":NN:" or ":NNa:".
 *
 * The official SWIFT text was not available when this was written. Every
 * definition here restates what public bank guides and the German banking
 * rulebook say (see docs/mt940-sources.md). `status` records how well each
 * item is corroborated, and the validator uses it to decide severity.
 */

export type Mt940MessageType = '940' | '942';

/**
 * How well a definition is corroborated:
 * - confirmed: two or more independent sources agree
 * - single-source: one bank guide or national rulebook states it
 */
export type Mt940SourceStatus = 'confirmed' | 'single-source';

/** M = mandatory, O = optional, ? = the sources read do not say. */
export type Mt940Requirement = 'M' | 'O' | '?';

export interface Mt940NotationDef {
  readonly symbol: string;
  readonly meaning: string;
}

/** The SWIFT format notation used in the `format` strings below. */
export const MT940_NOTATION: readonly Mt940NotationDef[] = [
  { symbol: 'n', meaning: 'Digits' },
  { symbol: 'a', meaning: 'Upper-case letters' },
  { symbol: 'c', meaning: 'Upper-case letters and digits' },
  { symbol: 'x', meaning: 'Any character of the SWIFT character set' },
  { symbol: 'd', meaning: 'Amount: digits with a mandatory decimal comma; the comma counts towards the length' },
  { symbol: '!', meaning: 'Fixed length, e.g. 6!n is exactly six digits' },
  { symbol: '[ ]', meaning: 'Optional sub-field' },
  { symbol: '6*65x', meaning: 'Up to 6 lines of up to 65 characters' },
];

export interface Mt940TagDef {
  /** Tag without colons, e.g. "60F". */
  readonly tag: string;
  /** Tags that share this position, e.g. 60F and 60M. */
  readonly group: string;
  readonly name: string;
  /** SWIFT format notation. */
  readonly format: string;
  readonly requirement: Mt940Requirement;
  readonly repeatable: boolean;
  /** Largest number of occurrences in one message, where the sources give one. */
  readonly maxOccurs: number | null;
  /** Position in the expected tag order (shared by MT940 and MT942). */
  readonly order: number;
  readonly messages: readonly Mt940MessageType[];
  readonly status: Mt940SourceStatus;
  readonly notes: string;
}

type TagRow = [
  tag: string,
  group: string,
  name: string,
  format: string,
  requirement: Mt940Requirement,
  maxOccurs: number | null,
  order: number,
  messages: readonly Mt940MessageType[],
  status: Mt940SourceStatus,
  notes: string,
];

const BOTH: readonly Mt940MessageType[] = ['940', '942'];
const ONLY_940: readonly Mt940MessageType[] = ['940'];
const ONLY_942: readonly Mt940MessageType[] = ['942'];

const BALANCE_FORMAT = '1!a6!n3!a15d';

const TAG_ROWS: readonly TagRow[] = [
  ['20', '20', 'Transaction reference number', '16x', 'M', 1, 1, BOTH, 'confirmed', 'The sender’s reference for this message.'],
  ['21', '21', 'Related reference', '16x', 'O', 1, 2, BOTH, 'confirmed', 'Optional. Some banks write NONREF when it is unused.'],
  ['25', '25', 'Account identification', '35x', 'M', 1, 3, BOTH, 'confirmed', 'The account the statement is for. Banks write it as an IBAN, an IBAN plus currency, a bank code and account number, or a BIC and account number.'],
  ['25P', '25', 'Account identification with BIC', '35x', 'O', 1, 3, BOTH, 'single-source', 'A variant some banks send in place of :25:, with the account holder’s BIC on a second line.'],
  ['28C', '28C', 'Statement number / sequence number', '5n[/5n]', 'M', 1, 4, BOTH, 'confirmed', 'Statement number, then optionally a slash and the number of this page (message) within the statement.'],
  ['60F', '60', 'Opening balance (first)', BALANCE_FORMAT, 'M', 1, 5, ONLY_940, 'confirmed', 'Opening balance of a statement, on its first page.'],
  ['60M', '60', 'Opening balance (intermediate)', BALANCE_FORMAT, 'M', 1, 5, ONLY_940, 'confirmed', 'Opening balance of a later page of the same statement. Equals the closing balance of the page before.'],
  ['34F', '34F', 'Floor limit indicator', '3!a[1!a]15d', '?', 2, 5, ONLY_942, 'confirmed', 'Currency, optional D or C, and the amount above which entries are reported. May appear twice (debit limit and credit limit).'],
  ['13D', '13D', 'Date and time indication', '6!n4!n1!x4!n', '?', 1, 6, ONLY_942, 'confirmed', 'YYMMDD, HHMM, then the offset from UTC as a sign and HHMM.'],
  ['61', '61', 'Statement line', '6!n[4!n]2a[1!a]15d1!a3!c16x[//16x] [34x]', 'O', null, 7, BOTH, 'confirmed', 'One booked transaction. See the sub-field table.'],
  ['86', '86', 'Information to account owner', '6*65x', 'O', null, 7, BOTH, 'confirmed', 'Free-form details. After a :61: it describes that transaction; after the closing balances it describes the whole statement. Its inner layout is a national or bank convention, not part of the message format.'],
  ['62F', '62', 'Closing balance (final)', BALANCE_FORMAT, 'M', 1, 8, ONLY_940, 'confirmed', 'Closing balance of a statement, on its last page.'],
  ['62M', '62', 'Closing balance (intermediate)', BALANCE_FORMAT, 'M', 1, 8, ONLY_940, 'confirmed', 'Closing balance of a page that is not the last page of the statement.'],
  ['64', '64', 'Closing available balance', BALANCE_FORMAT, 'O', 1, 9, ONLY_940, 'confirmed', 'Funds available at the end of the statement.'],
  ['65', '65', 'Forward available balance', BALANCE_FORMAT, 'O', null, 10, ONLY_940, 'confirmed', 'Funds available on a later value date. May repeat, one per date.'],
  ['90D', '90D', 'Number and sum of debit entries', '5n3!a15d', '?', 1, 11, ONLY_942, 'confirmed', 'Count of debit entries, currency, and their total.'],
  ['90C', '90C', 'Number and sum of credit entries', '5n3!a15d', '?', 1, 12, ONLY_942, 'confirmed', 'Count of credit entries, currency, and their total.'],
];

export const MT940_TAG_DEFS: readonly Mt940TagDef[] = TAG_ROWS.map(
  ([tag, group, name, format, requirement, maxOccurs, order, messages, status, notes]) => ({
    tag,
    group,
    name,
    format,
    requirement,
    repeatable: maxOccurs !== 1,
    maxOccurs,
    order,
    messages,
    status,
    notes,
  }),
);

export const MT940_TAGS_BY_TAG: Readonly<Record<string, Mt940TagDef>> = Object.fromEntries(
  MT940_TAG_DEFS.map((t) => [t.tag, t]),
);

/** Tag definitions that apply to one message type, in expected order. */
export function mt940TagsFor(messageType: Mt940MessageType): Mt940TagDef[] {
  return MT940_TAG_DEFS.filter((t) => t.messages.includes(messageType));
}

export function getMt940Tag(tag: string): Mt940TagDef | null {
  return MT940_TAGS_BY_TAG[tag] ?? null;
}

/** e.g. ":61: Statement line". Unknown tags give ":NN:". */
export function mt940TagLabel(tag: string): string {
  const def = MT940_TAGS_BY_TAG[tag];
  return def ? `:${tag}: ${def.name}` : `:${tag}:`;
}

/** Tag groups a message must contain. Missing ones are reported as warnings, because dialects omit tags. */
export const MT940_REQUIRED_GROUPS: Readonly<Record<Mt940MessageType, readonly string[]>> = {
  '940': ['20', '25', '28C', '60', '62'],
  '942': ['20', '25', '28C'],
};

export interface Mt940SubfieldDef {
  readonly number: number;
  /** Stable machine key; also the key of the column span recorded by the parser. */
  readonly key: string;
  readonly name: string;
  readonly format: string;
  readonly optional: boolean;
  readonly notes: string;
}

/** Sub-fields of the :61: statement line, in order. */
export const MT940_STATEMENT_LINE_SUBFIELDS: readonly Mt940SubfieldDef[] = [
  { number: 1, key: 'valueDate', name: 'Value date', format: '6!n', optional: false, notes: 'YYMMDD.' },
  { number: 2, key: 'entryDate', name: 'Entry date', format: '[4!n]', optional: true, notes: 'MMDD with no year. The year shown by this tool is inferred from the value date.' },
  { number: 3, key: 'mark', name: 'Debit/credit mark', format: '2a', optional: false, notes: 'C credit, D debit, RC reversal of a credit (reduces the balance), RD reversal of a debit (increases the balance).' },
  { number: 4, key: 'fundsCode', name: 'Funds code', format: '[1!a]', optional: true, notes: 'Third letter of the currency code, when the bank sends it. "CR" is a credit with funds code R, not a reversal.' },
  { number: 5, key: 'amount', name: 'Amount', format: '15d', optional: false, notes: 'In the account currency, with a decimal comma. Never signed.' },
  { number: 6, key: 'typeCode', name: 'Transaction type identification code', format: '1!a3!c', optional: false, notes: 'S plus a SWIFT message type, N plus a three-character code, or F plus a code.' },
  { number: 7, key: 'customerReference', name: 'Reference for the account owner', format: '16x', optional: false, notes: 'NONREF when there is none.' },
  { number: 8, key: 'bankReference', name: 'Account servicing institution’s reference', format: '[//16x]', optional: true, notes: 'Introduced by two slashes.' },
  { number: 9, key: 'supplementaryDetails', name: 'Supplementary details', format: '[34x]', optional: true, notes: 'On a second line. Content is bank-specific.' },
];

/** Sub-fields of the balance tags :60F: :60M: :62F: :62M: :64: :65:. */
export const MT940_BALANCE_SUBFIELDS: readonly Mt940SubfieldDef[] = [
  { number: 1, key: 'mark', name: 'Debit/credit mark', format: '1!a', optional: false, notes: 'C for a credit balance, D for a debit (overdrawn) balance.' },
  { number: 2, key: 'date', name: 'Date', format: '6!n', optional: false, notes: 'YYMMDD.' },
  { number: 3, key: 'currency', name: 'Currency', format: '3!a', optional: false, notes: 'Three-letter currency code.' },
  { number: 4, key: 'amount', name: 'Amount', format: '15d', optional: false, notes: 'With a decimal comma. At least one digit before the comma.' },
];

/** Sub-fields of :34F: (MT942 floor limit). */
export const MT942_FLOOR_LIMIT_SUBFIELDS: readonly Mt940SubfieldDef[] = [
  { number: 1, key: 'currency', name: 'Currency', format: '3!a', optional: false, notes: 'Three-letter currency code.' },
  { number: 2, key: 'mark', name: 'Debit/credit mark', format: '[1!a]', optional: true, notes: 'D or C when separate limits are given for debits and credits.' },
  { number: 3, key: 'amount', name: 'Amount', format: '15d', optional: false, notes: 'With a decimal comma.' },
];

/** Sub-fields of :13D: (MT942 date and time). */
export const MT942_DATE_TIME_SUBFIELDS: readonly Mt940SubfieldDef[] = [
  { number: 1, key: 'date', name: 'Date', format: '6!n', optional: false, notes: 'YYMMDD.' },
  { number: 2, key: 'time', name: 'Time', format: '4!n', optional: false, notes: 'HHMM.' },
  { number: 3, key: 'offset', name: 'UTC offset', format: '1!x4!n', optional: false, notes: 'A plus or minus sign and HHMM.' },
];

/** Sub-fields of :90D: and :90C: (MT942 entry totals). */
export const MT942_ENTRY_TOTAL_SUBFIELDS: readonly Mt940SubfieldDef[] = [
  { number: 1, key: 'count', name: 'Number of entries', format: '5n', optional: false, notes: 'Up to five digits.' },
  { number: 2, key: 'currency', name: 'Currency', format: '3!a', optional: false, notes: 'Three-letter currency code.' },
  { number: 3, key: 'amount', name: 'Sum', format: '15d', optional: false, notes: 'With a decimal comma.' },
];

/** Nominal limits of :86:. Banks exceed them, so they are reported as notes only. */
export const MT940_INFO_MAX_LINES = 6;
export const MT940_INFO_MAX_LINE_LENGTH = 65;

/** Nominal lengths (in characters) used for "longer than the format allows" notes. */
export const MT940_NOMINAL_LENGTHS = {
  reference: 16,
  account: 35,
  statementNumberPart: 5,
  amount: 15,
  customerReference: 16,
  bankReference: 16,
  supplementaryDetails: 34,
} as const;

export interface Mt940GermanSubfieldDef {
  /** First two-digit key of the range. */
  readonly from: string;
  /** Last two-digit key of the range (same as `from` for a single key). */
  readonly to: string;
  /** Machine key of the part this sub-field contributes to. */
  readonly part: 'bookingText' | 'primanota' | 'remittance' | 'bankCode' | 'account' | 'name' | 'textKeyExtension';
  readonly name: string;
  readonly maxLength: number;
}

/**
 * The German structured :86: layout: a three-digit business transaction code
 * (GVC) and then sub-fields introduced by "?" and a two-digit key.
 * Source: the German banking industry's data format rulebook (one source).
 */
export const MT940_GERMAN_INFO_SUBFIELDS: readonly Mt940GermanSubfieldDef[] = [
  { from: '00', to: '00', part: 'bookingText', name: 'Booking text', maxLength: 27 },
  { from: '10', to: '10', part: 'primanota', name: 'Primanota number', maxLength: 10 },
  { from: '20', to: '29', part: 'remittance', name: 'Remittance information', maxLength: 27 },
  { from: '30', to: '30', part: 'bankCode', name: 'Counterparty bank code or BIC', maxLength: 12 },
  { from: '31', to: '31', part: 'account', name: 'Counterparty account number or IBAN', maxLength: 34 },
  { from: '32', to: '33', part: 'name', name: 'Counterparty name', maxLength: 27 },
  { from: '34', to: '34', part: 'textKeyExtension', name: 'Text key extension', maxLength: 3 },
  { from: '60', to: '63', part: 'remittance', name: 'Remittance information (continued)', maxLength: 27 },
];

export function getGermanInfoSubfield(key: string): Mt940GermanSubfieldDef | null {
  if (!/^\d{2}$/.test(key)) return null;
  return MT940_GERMAN_INFO_SUBFIELDS.find((d) => key >= d.from && key <= d.to) ?? null;
}

export interface Mt940CodeDef {
  readonly code: string;
  readonly name: string;
}

/**
 * Identifiers that may start a remittance sub-field (?20-?29, ?60-?63) in the
 * German structured layout, in the order the rulebook lists them.
 */
export const MT940_SEPA_IDENTIFIERS: readonly Mt940CodeDef[] = [
  { code: 'EREF', name: 'End-to-end reference' },
  { code: 'KREF', name: 'Customer reference' },
  { code: 'MREF', name: 'Mandate reference' },
  { code: 'CRED', name: 'Creditor identifier' },
  { code: 'DEBT', name: 'Originator’s identification code' },
  { code: 'COAM', name: 'Compensation amount' },
  { code: 'OAMT', name: 'Original amount' },
  { code: 'SVWZ', name: 'SEPA remittance information' },
  { code: 'ABWA', name: 'Deviating originator (ultimate debtor)' },
  { code: 'ABWE', name: 'Deviating beneficiary (ultimate creditor)' },
];

/**
 * Code words of the "/CODE/value" convention used in :86: and in sub-field 9
 * of :61: by Dutch, Nordic and multinational banks. The set of code words is
 * shared across the bank guides read; the exact grammar is not, so values are
 * kept as written and never split further.
 *
 * `name` is a plain description. Where the guides only list the code word, the
 * description is the usual meaning and is shown as a label, not relied on.
 */
export const MT940_INFO_CODE_WORDS: readonly Mt940CodeDef[] = [
  { code: 'EREF', name: 'End-to-end reference' },
  { code: 'PREF', name: 'Payment batch reference' },
  { code: 'IREF', name: 'Instruction reference' },
  { code: 'CREF', name: 'Customer reference' },
  { code: 'MARF', name: 'Mandate reference' },
  { code: 'CSID', name: 'Creditor identifier' },
  { code: 'CNTP', name: 'Counterparty details (bank-specific layout)' },
  { code: 'REMI', name: 'Remittance information' },
  { code: 'PURP', name: 'Purpose code' },
  { code: 'ULTC', name: 'Ultimate creditor' },
  { code: 'ULTD', name: 'Ultimate debtor' },
  { code: 'RTRN', name: 'Return reason' },
  { code: 'EXCH', name: 'Exchange rate' },
  { code: 'CHGS', name: 'Charges' },
  { code: 'OCMT', name: 'Original amount' },
  { code: 'ORDP', name: 'Ordering party' },
  { code: 'BENM', name: 'Beneficiary' },
  { code: 'ORDB', name: 'Ordering bank' },
  { code: 'BENB', name: 'Beneficiary bank' },
  { code: 'IBAN', name: 'IBAN' },
  { code: 'NAME', name: 'Name' },
  { code: 'BIC', name: 'BIC' },
  { code: 'CRED', name: 'Creditor identifier' },
  { code: 'DEBT', name: 'Debtor identifier' },
  { code: 'TRTP', name: 'Transaction type' },
  { code: 'TRCD', name: 'Bank transaction code' },
  { code: 'CODE', name: 'Code' },
  { code: 'INFO', name: 'Information' },
  { code: 'TYPE', name: 'Type' },
  { code: 'BBK', name: 'BBK' },
  { code: 'URGP', name: 'URGP' },
  { code: 'SUM', name: 'Statement totals (debit count, credit count, debit total, credit total)' },
];

const CODE_WORDS_BY_CODE: Readonly<Record<string, Mt940CodeDef>> = Object.fromEntries(
  MT940_INFO_CODE_WORDS.map((c) => [c.code, c]),
);

export function getInfoCodeWord(code: string): Mt940CodeDef | null {
  return CODE_WORDS_BY_CODE[code] ?? null;
}
