/**
 * Generators for pain.001 (credit transfer) and pain.008 (direct debit).
 *
 * A file specification goes in; XML text, or a list of errors, comes out.
 * Every value is XML-escaped, element order is taken from the schema tables,
 * counts and control sums are computed here (in whole cents, never floating
 * point), and the result is meant to pass validateSepa with no errors.
 */

import { parseIsoDate } from '../nacha/format.js';
import { SEPA_MAX_AMOUNT_CENTS, SEPA_NAME_MAX_LENGTH, SEPA_NOT_PROVIDED, getSepaLocalInstrument, getSepaSequenceType } from './codes.js';
import { checkCreditorId, checkIban, formatSepaAmount, isBicFormat, isValidRfReference, looksLikeRfReference, parseXsdDateTime, sepaIdentifierProblems } from './format.js';
import { SEPA_SCHEMAS } from './schemas.generated.js';
import type { SepaSchemaId } from './schemaTypes.js';
import { branch, leaf, orderBySchema, writeXml, type XmlNode, type XmlWriteOptions } from './xmlWrite.js';

export type Pain001Version = 'pain.001.001.03' | 'pain.001.001.09';
export type Pain008Version = 'pain.008.001.02' | 'pain.008.001.08';

export const PAIN001_VERSIONS: readonly Pain001Version[] = ['pain.001.001.09', 'pain.001.001.03'];
export const PAIN008_VERSIONS: readonly Pain008Version[] = ['pain.008.001.08', 'pain.008.001.02'];

export interface SepaAddressSpec {
  readonly streetName?: string | undefined;
  readonly buildingNumber?: string | undefined;
  readonly postCode?: string | undefined;
  readonly townName?: string | undefined;
  /** Two-letter ISO country code. */
  readonly country?: string | undefined;
  /** Free address lines (at most two, 70 characters each). With no town name this makes an unstructured address. */
  readonly addressLines?: readonly string[] | undefined;
}

export interface Pain001TransactionSpec {
  readonly instructionId?: string | undefined;
  /** Max 35. Use "NOTPROVIDED" when there is none. */
  readonly endToEndId: string;
  readonly amountCents: number;
  readonly creditorName: string;
  readonly creditorIban: string;
  /** Left out of the file when empty. */
  readonly creditorBic?: string | undefined;
  readonly creditorAddress?: SepaAddressSpec | undefined;
  /** Unstructured remittance information, max 140. */
  readonly remittance?: string | undefined;
  /** Structured creditor reference (max 35), used instead of `remittance`. */
  readonly structuredReference?: string | undefined;
  /** Purpose code, max 4, e.g. SALA. */
  readonly purposeCode?: string | undefined;
}

export interface Pain001PaymentSpec {
  readonly paymentInfoId: string;
  /** true = one booking for the batch, false = one per transaction, undefined = leave out (bank agreement applies). */
  readonly batchBooking?: boolean | undefined;
  /** YYYY-MM-DD. */
  readonly requestedExecutionDate: string;
  readonly debtorName: string;
  readonly debtorIban: string;
  /** When empty, the debtor agent is written as NOTPROVIDED. */
  readonly debtorBic?: string | undefined;
  readonly debtorAddress?: SepaAddressSpec | undefined;
  /** Category purpose code, max 4, e.g. SALA. */
  readonly categoryPurpose?: string | undefined;
  readonly transactions: readonly Pain001TransactionSpec[];
}

export interface Pain001FileSpec {
  readonly version: Pain001Version;
  readonly messageId: string;
  /** YYYY-MM-DDThh:mm:ss. */
  readonly creationDateTime: string;
  readonly initiatingPartyName: string;
  readonly payments: readonly Pain001PaymentSpec[];
}

export interface Pain008TransactionSpec {
  readonly instructionId?: string | undefined;
  readonly endToEndId: string;
  readonly amountCents: number;
  readonly mandateId: string;
  /** Date the mandate was signed, YYYY-MM-DD. */
  readonly mandateDate: string;
  readonly debtorName: string;
  readonly debtorIban: string;
  /** When empty, the debtor agent is written as NOTPROVIDED. */
  readonly debtorBic?: string | undefined;
  readonly debtorAddress?: SepaAddressSpec | undefined;
  readonly remittance?: string | undefined;
  readonly structuredReference?: string | undefined;
  readonly purposeCode?: string | undefined;
}

export interface Pain008PaymentSpec {
  readonly paymentInfoId: string;
  readonly batchBooking?: boolean | undefined;
  /** FRST, RCUR, FNAL or OOFF. */
  readonly sequenceType: string;
  /** YYYY-MM-DD. */
  readonly collectionDate: string;
  readonly creditorName: string;
  readonly creditorIban: string;
  /** When empty, the creditor agent is written as NOTPROVIDED. */
  readonly creditorBic?: string | undefined;
  readonly creditorAddress?: SepaAddressSpec | undefined;
  readonly categoryPurpose?: string | undefined;
  readonly transactions: readonly Pain008TransactionSpec[];
}

export interface Pain008FileSpec {
  readonly version: Pain008Version;
  readonly messageId: string;
  readonly creationDateTime: string;
  readonly initiatingPartyName: string;
  /** CORE or B2B; one scheme per file. */
  readonly localInstrument: string;
  /** SEPA creditor identifier, written once per payment information block. */
  readonly creditorId: string;
  readonly payments: readonly Pain008PaymentSpec[];
}

export interface SepaSpecError {
  /** e.g. "payments[0].transactions[3].creditorIban". */
  readonly path: string;
  readonly message: string;
}

export type SepaGenerateResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly errors: SepaSpecError[] };

export type SepaGenerateOptions = XmlWriteOptions;

/* -------------------------------- Validation -------------------------------- */

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;

class Checker {
  readonly errors: SepaSpecError[] = [];
  /** The 2009 schemas require the first six characters of a BIC to be letters. */
  strictBic = false;
  add(path: string, message: string): void {
    this.errors.push({ path, message });
  }
  text(path: string, value: string | undefined, max: number, what: string, required: boolean): void {
    const v = value ?? '';
    if (v.trim() === '') {
      if (required) this.add(path, `${what} is required.`);
      return;
    }
    if (v !== v.trim()) this.add(path, `${what} must not start or end with a space.`);
    if (CONTROL.test(v) || /[\r\n\t]/.test(v)) this.add(path, `${what} contains a line break, tab or control character.`);
    if ([...v].length > max) this.add(path, `${what} is ${[...v].length} characters long; the maximum is ${max}.`);
  }
  identifier(path: string, value: string | undefined, what: string, required: boolean): void {
    this.text(path, value, 35, what, required);
    const v = value ?? '';
    if (v.trim() === '') return;
    const problems = sepaIdentifierProblems(v);
    if (problems.includes('characters')) this.add(path, `${what} may contain only letters, digits, spaces and / - ? : ( ) . , ' +`);
    if (problems.some((p) => p !== 'characters')) this.add(path, `${what} must not start or end with "/" or contain "//".`);
  }
  iban(path: string, value: string, what: string): void {
    if (value === '') {
      this.add(path, `${what} is required.`);
      return;
    }
    const c = checkIban(value);
    if (c.problem === 'format') this.add(path, `${what} is not written as an IBAN (capital letters and digits, no spaces).`);
    else if (c.problem === 'length') this.add(path, `${what} has ${value.length} characters; an IBAN of country ${c.country} has ${c.expectedLength}.`);
    else if (c.problem === 'checksum') this.add(path, `${what} has wrong check digits.`);
    else if (c.problem === 'unknown-country') this.add(path, `${what} starts with "${c.country}", which is not an IBAN country code.`);
  }
  bic(path: string, value: string | undefined, what: string): void {
    if (value === undefined || value === '') return;
    if (!isBicFormat(value)) this.add(path, `${what} is not a BIC (8 or 11 capital letters and digits).`);
    else if (this.strictBic && !/^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/.test(value)) this.add(path, `${what} is not a BIC the 2009 schema accepts (its first six characters must be letters).`);
  }
  date(path: string, value: string, what: string): void {
    if (!parseIsoDate(value)) this.add(path, `${what} must be a real date written as YYYY-MM-DD.`);
  }
  code(path: string, value: string | undefined, what: string): void {
    if (value === undefined || value === '') return;
    if (!/^[A-Za-z0-9]{1,4}$/.test(value)) this.add(path, `${what} must be 1 to 4 letters or digits.`);
  }
  amount(path: string, cents: number): void {
    if (!Number.isSafeInteger(cents)) this.add(path, 'Amount must be a whole number of cents.');
    else if (cents < 1) this.add(path, 'Amount must be at least 0.01.');
    else if (cents > SEPA_MAX_AMOUNT_CENTS) this.add(path, 'Amount is larger than 999,999,999.99, the most one SEPA transaction can carry.');
  }
  address(path: string, a: SepaAddressSpec | undefined): void {
    if (!a) return;
    this.text(`${path}.streetName`, a.streetName, 70, 'Street name', false);
    this.text(`${path}.buildingNumber`, a.buildingNumber, 16, 'Building number', false);
    this.text(`${path}.postCode`, a.postCode, 16, 'Post code', false);
    this.text(`${path}.townName`, a.townName, 35, 'Town name', false);
    if (a.country !== undefined && a.country !== '' && !/^[A-Z]{2}$/.test(a.country)) this.add(`${path}.country`, 'Country must be a two-letter code in capitals, e.g. DE.');
    const lines = a.addressLines ?? [];
    if (lines.length > 2) this.add(`${path}.addressLines`, 'At most two address lines are allowed.');
    lines.forEach((l, i) => this.text(`${path}.addressLines[${i}]`, l, 70, 'Address line', false));
    const structured = [a.streetName, a.buildingNumber, a.postCode, a.townName].some((v) => v !== undefined && v !== '');
    if (structured && (!a.townName || !a.country)) this.add(path, 'An address with structured parts needs both a town name and a country.');
  }
  remittance(path: string, t: { remittance?: string | undefined; structuredReference?: string | undefined }): void {
    this.text(`${path}.remittance`, t.remittance, 140, 'Remittance information', false);
    this.text(`${path}.structuredReference`, t.structuredReference, 35, 'Structured reference', false);
    if (t.remittance && t.structuredReference) this.add(`${path}.structuredReference`, 'Give either remittance text or a structured reference, not both.');
  }
  header(spec: { messageId: string; creationDateTime: string; initiatingPartyName: string; payments: readonly unknown[] }): void {
    this.identifier('messageId', spec.messageId, 'Message identification', true);
    if (!parseXsdDateTime(spec.creationDateTime)) this.add('creationDateTime', 'Creation date and time must be written as YYYY-MM-DDThh:mm:ss.');
    this.text('initiatingPartyName', spec.initiatingPartyName, SEPA_NAME_MAX_LENGTH, 'Initiating party name', true);
    if (spec.payments.length === 0) this.add('payments', 'A file needs at least one payment information block.');
  }
}

export function validatePain001Spec(spec: Pain001FileSpec): SepaSpecError[] {
  const c = new Checker();
  if (!PAIN001_VERSIONS.includes(spec.version)) c.add('version', `Version must be one of ${PAIN001_VERSIONS.join(', ')}.`);
  c.strictBic = spec.version === 'pain.001.001.03';
  c.header(spec);
  const ids = new Set<string>();
  spec.payments.forEach((p, pi) => {
    const pp = `payments[${pi}]`;
    c.identifier(`${pp}.paymentInfoId`, p.paymentInfoId, 'Payment information identification', true);
    if (ids.has(p.paymentInfoId)) c.add(`${pp}.paymentInfoId`, 'Payment information identification is used twice.');
    ids.add(p.paymentInfoId);
    c.date(`${pp}.requestedExecutionDate`, p.requestedExecutionDate, 'Requested execution date');
    c.text(`${pp}.debtorName`, p.debtorName, SEPA_NAME_MAX_LENGTH, 'Debtor name', true);
    c.iban(`${pp}.debtorIban`, p.debtorIban, 'Debtor IBAN');
    c.bic(`${pp}.debtorBic`, p.debtorBic, 'Debtor BIC');
    c.address(`${pp}.debtorAddress`, p.debtorAddress);
    c.code(`${pp}.categoryPurpose`, p.categoryPurpose, 'Category purpose');
    if (p.transactions.length === 0) c.add(`${pp}.transactions`, 'A payment information block needs at least one transaction.');
    p.transactions.forEach((t, ti) => {
      const tp = `${pp}.transactions[${ti}]`;
      c.identifier(`${tp}.instructionId`, t.instructionId, 'Instruction identification', false);
      c.identifier(`${tp}.endToEndId`, t.endToEndId, 'End-to-end identification', true);
      c.amount(`${tp}.amountCents`, t.amountCents);
      c.text(`${tp}.creditorName`, t.creditorName, SEPA_NAME_MAX_LENGTH, 'Creditor name', true);
      c.iban(`${tp}.creditorIban`, t.creditorIban, 'Creditor IBAN');
      c.bic(`${tp}.creditorBic`, t.creditorBic, 'Creditor BIC');
      c.address(`${tp}.creditorAddress`, t.creditorAddress);
      c.remittance(tp, t);
      c.code(`${tp}.purposeCode`, t.purposeCode, 'Purpose code');
    });
  });
  return c.errors;
}

export function validatePain008Spec(spec: Pain008FileSpec): SepaSpecError[] {
  const c = new Checker();
  if (!PAIN008_VERSIONS.includes(spec.version)) c.add('version', `Version must be one of ${PAIN008_VERSIONS.join(', ')}.`);
  c.strictBic = spec.version === 'pain.008.001.02';
  c.header(spec);
  if (!getSepaLocalInstrument(spec.localInstrument)) c.add('localInstrument', 'Scheme must be CORE or B2B.');
  const cid = checkCreditorId(spec.creditorId);
  if (spec.creditorId.trim() === '') c.add('creditorId', 'Creditor identifier is required.');
  else if (cid.problem === 'format' || spec.creditorId.length > 35 || /\s/.test(spec.creditorId)) c.add('creditorId', 'Creditor identifier is not in the SEPA format (country code, two check digits, business code, national identifier; no spaces).');
  else if (cid.problem === 'checksum') c.add('creditorId', `Creditor identifier has wrong check digits (the EPC method gives ${cid.expectedCheckDigits}).`);
  const ids = new Set<string>();
  spec.payments.forEach((p, pi) => {
    const pp = `payments[${pi}]`;
    c.identifier(`${pp}.paymentInfoId`, p.paymentInfoId, 'Payment information identification', true);
    if (ids.has(p.paymentInfoId)) c.add(`${pp}.paymentInfoId`, 'Payment information identification is used twice.');
    ids.add(p.paymentInfoId);
    if (!getSepaSequenceType(p.sequenceType)) c.add(`${pp}.sequenceType`, 'Sequence type must be FRST, RCUR, FNAL or OOFF.');
    c.date(`${pp}.collectionDate`, p.collectionDate, 'Requested collection date');
    c.text(`${pp}.creditorName`, p.creditorName, SEPA_NAME_MAX_LENGTH, 'Creditor name', true);
    c.iban(`${pp}.creditorIban`, p.creditorIban, 'Creditor IBAN');
    c.bic(`${pp}.creditorBic`, p.creditorBic, 'Creditor BIC');
    c.address(`${pp}.creditorAddress`, p.creditorAddress);
    c.code(`${pp}.categoryPurpose`, p.categoryPurpose, 'Category purpose');
    if (p.transactions.length === 0) c.add(`${pp}.transactions`, 'A payment information block needs at least one transaction.');
    p.transactions.forEach((t, ti) => {
      const tp = `${pp}.transactions[${ti}]`;
      c.identifier(`${tp}.instructionId`, t.instructionId, 'Instruction identification', false);
      c.identifier(`${tp}.endToEndId`, t.endToEndId, 'End-to-end identification', true);
      c.amount(`${tp}.amountCents`, t.amountCents);
      c.identifier(`${tp}.mandateId`, t.mandateId, 'Mandate identification', true);
      c.date(`${tp}.mandateDate`, t.mandateDate, 'Mandate signature date');
      c.text(`${tp}.debtorName`, t.debtorName, SEPA_NAME_MAX_LENGTH, 'Debtor name', true);
      c.iban(`${tp}.debtorIban`, t.debtorIban, 'Debtor IBAN');
      c.bic(`${tp}.debtorBic`, t.debtorBic, 'Debtor BIC');
      c.address(`${tp}.debtorAddress`, t.debtorAddress);
      c.remittance(tp, t);
      c.code(`${tp}.purposeCode`, t.purposeCode, 'Purpose code');
    });
  });
  return c.errors;
}

/* --------------------------------- Building -------------------------------- */

function is2019(version: SepaSchemaId): boolean {
  return version === 'pain.001.001.09' || version === 'pain.008.001.08';
}

function addressNode(a: SepaAddressSpec | undefined): XmlNode | null {
  if (!a) return null;
  return branch('PstlAdr', [
    leaf('StrtNm', a.streetName),
    leaf('BldgNb', a.buildingNumber),
    leaf('PstCd', a.postCode),
    leaf('TwnNm', a.townName),
    leaf('Ctry', a.country),
    ...(a.addressLines ?? []).map((l) => leaf('AdrLine', l)),
  ]);
}

function agentNode(name: string, bic: string | undefined, version: SepaSchemaId, notProvidedWhenEmpty: boolean): XmlNode | null {
  if (bic) return branch(name, [branch('FinInstnId', [leaf(is2019(version) ? 'BICFI' : 'BIC', bic)])]);
  if (!notProvidedWhenEmpty) return null;
  return branch(name, [branch('FinInstnId', [branch('Othr', [leaf('Id', SEPA_NOT_PROVIDED)])])]);
}

function accountNode(name: string, iban: string): XmlNode | null {
  return branch(name, [branch('Id', [leaf('IBAN', iban)])]);
}

function remittanceNode(t: { remittance?: string | undefined; structuredReference?: string | undefined }): XmlNode | null {
  if (t.structuredReference) {
    const rf = looksLikeRfReference(t.structuredReference) && isValidRfReference(t.structuredReference);
    return branch('RmtInf', [
      branch('Strd', [branch('CdtrRefInf', [branch('Tp', [branch('CdOrPrtry', [leaf('Cd', 'SCOR')]), rf ? leaf('Issr', 'ISO') : null]), leaf('Ref', t.structuredReference)])]),
    ]);
  }
  return branch('RmtInf', [leaf('Ustrd', t.remittance)]);
}

function sumCents(transactions: readonly { amountCents: number }[]): bigint {
  let total = 0n;
  for (const t of transactions) total += BigInt(t.amountCents);
  return total;
}

function finish(document: XmlNode, version: SepaSchemaId, options: SepaGenerateOptions): SepaGenerateResult {
  const ordered = orderBySchema(document, version);
  if (ordered.unknown.length > 0) {
    return { ok: false, errors: ordered.unknown.map((u) => ({ path: u, message: `Internal error: ${u} is not part of ${version}.` })) };
  }
  return { ok: true, text: writeXml(ordered.node, options) };
}

export function generatePain001(spec: Pain001FileSpec, options: SepaGenerateOptions = {}): SepaGenerateResult {
  const errors = validatePain001Spec(spec);
  if (errors.length > 0) return { ok: false, errors };
  const v = spec.version;
  const all = spec.payments.flatMap((p) => p.transactions);
  const payments = spec.payments.map((p) =>
    branch('PmtInf', [
      leaf('PmtInfId', p.paymentInfoId),
      leaf('PmtMtd', 'TRF'),
      p.batchBooking === undefined ? null : leaf('BtchBookg', p.batchBooking ? 'true' : 'false'),
      leaf('NbOfTxs', String(p.transactions.length)),
      leaf('CtrlSum', formatSepaAmount(sumCents(p.transactions))),
      branch('PmtTpInf', [branch('SvcLvl', [leaf('Cd', 'SEPA')]), p.categoryPurpose ? branch('CtgyPurp', [leaf('Cd', p.categoryPurpose)]) : null]),
      is2019(v) ? branch('ReqdExctnDt', [leaf('Dt', p.requestedExecutionDate)]) : leaf('ReqdExctnDt', p.requestedExecutionDate),
      branch('Dbtr', [leaf('Nm', p.debtorName), addressNode(p.debtorAddress)]),
      accountNode('DbtrAcct', p.debtorIban),
      agentNode('DbtrAgt', p.debtorBic, v, true),
      leaf('ChrgBr', 'SLEV'),
      ...p.transactions.map((t) =>
        branch('CdtTrfTxInf', [
          branch('PmtId', [leaf('InstrId', t.instructionId), leaf('EndToEndId', t.endToEndId)]),
          branch('Amt', [leaf('InstdAmt', formatSepaAmount(t.amountCents), [['Ccy', 'EUR']])]),
          agentNode('CdtrAgt', t.creditorBic, v, false),
          branch('Cdtr', [leaf('Nm', t.creditorName), addressNode(t.creditorAddress)]),
          accountNode('CdtrAcct', t.creditorIban),
          t.purposeCode ? branch('Purp', [leaf('Cd', t.purposeCode)]) : null,
          remittanceNode(t),
        ]),
      ),
    ]),
  );
  const document: XmlNode = {
    name: 'Document',
    attrs: [['xmlns', SEPA_SCHEMAS[v].namespace]],
    children: [
      branch('CstmrCdtTrfInitn', [
        branch('GrpHdr', [
          leaf('MsgId', spec.messageId),
          leaf('CreDtTm', spec.creationDateTime),
          leaf('NbOfTxs', String(all.length)),
          leaf('CtrlSum', formatSepaAmount(sumCents(all))),
          branch('InitgPty', [leaf('Nm', spec.initiatingPartyName)]),
        ]),
        ...payments,
      ])!,
    ],
  };
  return finish(document, v, options);
}

export function generatePain008(spec: Pain008FileSpec, options: SepaGenerateOptions = {}): SepaGenerateResult {
  const errors = validatePain008Spec(spec);
  if (errors.length > 0) return { ok: false, errors };
  const v = spec.version;
  const all = spec.payments.flatMap((p) => p.transactions);
  const payments = spec.payments.map((p) =>
    branch('PmtInf', [
      leaf('PmtInfId', p.paymentInfoId),
      leaf('PmtMtd', 'DD'),
      p.batchBooking === undefined ? null : leaf('BtchBookg', p.batchBooking ? 'true' : 'false'),
      leaf('NbOfTxs', String(p.transactions.length)),
      leaf('CtrlSum', formatSepaAmount(sumCents(p.transactions))),
      branch('PmtTpInf', [
        branch('SvcLvl', [leaf('Cd', 'SEPA')]),
        branch('LclInstrm', [leaf('Cd', spec.localInstrument)]),
        leaf('SeqTp', p.sequenceType),
        p.categoryPurpose ? branch('CtgyPurp', [leaf('Cd', p.categoryPurpose)]) : null,
      ]),
      leaf('ReqdColltnDt', p.collectionDate),
      branch('Cdtr', [leaf('Nm', p.creditorName), addressNode(p.creditorAddress)]),
      accountNode('CdtrAcct', p.creditorIban),
      agentNode('CdtrAgt', p.creditorBic, v, true),
      leaf('ChrgBr', 'SLEV'),
      branch('CdtrSchmeId', [branch('Id', [branch('PrvtId', [branch('Othr', [leaf('Id', spec.creditorId), branch('SchmeNm', [leaf('Prtry', 'SEPA')])])])])]),
      ...p.transactions.map((t) =>
        branch('DrctDbtTxInf', [
          branch('PmtId', [leaf('InstrId', t.instructionId), leaf('EndToEndId', t.endToEndId)]),
          leaf('InstdAmt', formatSepaAmount(t.amountCents), [['Ccy', 'EUR']]),
          branch('DrctDbtTx', [branch('MndtRltdInf', [leaf('MndtId', t.mandateId), leaf('DtOfSgntr', t.mandateDate)])]),
          agentNode('DbtrAgt', t.debtorBic, v, true),
          branch('Dbtr', [leaf('Nm', t.debtorName), addressNode(t.debtorAddress)]),
          accountNode('DbtrAcct', t.debtorIban),
          t.purposeCode ? branch('Purp', [leaf('Cd', t.purposeCode)]) : null,
          remittanceNode(t),
        ]),
      ),
    ]),
  );
  const document: XmlNode = {
    name: 'Document',
    attrs: [['xmlns', SEPA_SCHEMAS[v].namespace]],
    children: [
      branch('CstmrDrctDbtInitn', [
        branch('GrpHdr', [
          leaf('MsgId', spec.messageId),
          leaf('CreDtTm', spec.creationDateTime),
          leaf('NbOfTxs', String(all.length)),
          leaf('CtrlSum', formatSepaAmount(sumCents(all))),
          branch('InitgPty', [leaf('Nm', spec.initiatingPartyName)]),
        ]),
        ...payments,
      ])!,
    ],
  };
  return finish(document, v, options);
}
