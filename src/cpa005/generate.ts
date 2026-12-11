/**
 * CPA 005 generator.
 *
 * generateCpa005 is strict: it checks the whole specification first and
 * returns a list of errors instead of producing a file that is wrong. It
 * never shortens, rounds or otherwise alters a value to make it fit.
 *
 * It writes one file: the header (A), the transactions packed up to six per
 * 1464-character record (C for credits, D for debits) and the trailer (Z).
 */

import { isPrintableAscii } from '../nacha/format.js';
import {
  CPA005_HEADER_RECORD,
  CPA005_RECORD_LENGTH,
  CPA005_SEGMENTS_PER_RECORD,
  CPA005_SEGMENT_LENGTH,
  CPA005_TRAILER_RECORD,
  CPA005_TRANSACTION_COMMON,
  CPA005_TRANSACTION_SEGMENT,
  type Cpa005RecordLayout,
} from './fields.js';
import {
  CPA005_MAX_AMOUNT_CENTS,
  CPA005_MAX_RECORDS,
  CPA005_MAX_TOTAL_CENTS,
  CPA005_MAX_TRANSACTIONS,
  isCpa005InstitutionId,
  parseCpa005Date,
} from './format.js';

export interface Cpa005TransactionSpec {
  /** "C" for a credit (direct deposit), "D" for a pre-authorized debit. */
  recordType: 'C' | 'D';
  /** Three-digit transaction code, e.g. "200". */
  transactionType: string;
  /** Amount in integer cents, greater than zero. */
  amountCents: number;
  /** Date funds are to be available (credit) or due date (debit), 0YYDDD. */
  date: string;
  /** Institution and transit of the other party's account, 0IIITTTTT. */
  institutionId: string;
  /** Account number of the payee or payor (max 12). */
  accountNumber: string;
  /** Name of the payee or payor (max 30). */
  payeeName: string;
  /** Your own reference for the transaction (max 19). Optional. */
  crossReference?: string;
  /** Extra information for the other party (max 15). Optional. */
  sundryInformation?: string;
  /** Overrides the file's originator short name for this transaction (max 15). */
  originatorShortName?: string;
  /** Overrides the file's originator long name for this transaction (max 30). */
  originatorLongName?: string;
}

export interface Cpa005FileSpec {
  /** Originator's ID assigned by the bank (max 10). */
  originatorId: string;
  /** One to four digits, 1 to 9999; or the word "TEST" where a bank asks for it. */
  fileCreationNumber: string;
  /** Creation date, 0YYDDD. */
  creationDate: string;
  /** Five-digit destination data centre code from the bank. */
  destinationDataCentre: string;
  currency: 'CAD' | 'USD';
  /** Header positions 36-55 (max 20). Blank unless the bank says otherwise. */
  communicationArea?: string;
  /** Originator's short name (max 15), written to every transaction. */
  originatorShortName: string;
  /** Originator's long name (max 30), written to every transaction. */
  originatorLongName: string;
  /** Field 14 of every transaction (max 10). Defaults to the originator ID. */
  userId?: string;
  /** Institution and transit for returns, 0IIITTTTT. Omit (zeros are written) where the bank reserves the field. */
  returnInstitutionId?: string;
  /** Account for returns (max 12). Omit where the bank reserves the field. */
  returnAccountNumber?: string;
  /** Field 20 of every transaction (max 2). Blank unless the bank says otherwise. */
  settlementCode?: string;
  transactions: Cpa005TransactionSpec[];
}

export interface Cpa005GenerateOptions {
  /** Terminator after each record. Default "CRLF". "none" writes an unbroken stream. */
  lineEnding?: 'LF' | 'CRLF' | 'none';
  /** End the file with a line ending after the trailer. Default true (ignored when lineEnding is "none"). */
  finalNewline?: boolean;
  /** Trailer positions 113-1464. Default "spaces" (the standard); one bank guide asks for "zeros". */
  trailerFiller?: 'spaces' | 'zeros';
  /** Field 21 of each transaction. Default "zeros" (the standard); one bank guide asks for "spaces". */
  invalidDataElement?: 'zeros' | 'spaces';
  /** Field 09 of each transaction. Default "zeros". */
  itemTrace?: 'zeros' | 'spaces';
  /** A transmission routing line ("$$...$$") to write before the header, exactly as the bank gives it. */
  routingLine?: string;
}

export interface Cpa005SpecError {
  /** Where the problem is, e.g. "transactions[3].institutionId". */
  readonly path: string;
  readonly message: string;
}

export type Cpa005GenerateResult =
  | { readonly ok: true; readonly text: string; readonly records: string[] }
  | { readonly ok: false; readonly errors: Cpa005SpecError[] };

/** Build the fields of one layout into a string covering exactly the layout's positions. */
function build(layout: Cpa005RecordLayout, values: Record<string, string>): string {
  let out = '';
  for (const def of layout.fields) {
    const raw = def.literal ?? values[def.key] ?? '';
    if (raw.length > def.length) {
      // validateCpa005Spec guarantees this cannot happen; fail loudly if it ever does.
      throw new RangeError(`${layout.name}: value "${raw}" does not fit ${def.name} (${def.length})`);
    }
    if (def.format === 'numeric' || def.format === 'date' || def.format === 'institution') {
      // An all-space value is kept as spaces: some banks want blank trace and reserved numeric fields.
      out += raw !== '' && raw.trim() === '' ? raw.padEnd(def.length, ' ') : raw.padStart(def.length, '0');
    } else {
      out += raw.padEnd(def.length, ' ');
    }
  }
  const expected = layout.end - layout.start + 1;
  if (out.length !== expected) throw new RangeError(`${layout.name}: built ${out.length} characters instead of ${expected}`);
  return out;
}

/** Check a specification without generating anything. */
export function validateCpa005Spec(spec: Cpa005FileSpec, options: Cpa005GenerateOptions = {}): Cpa005SpecError[] {
  const errors: Cpa005SpecError[] = [];
  const err = (path: string, message: string): void => {
    errors.push({ path, message });
  };
  const text = (path: string, value: string | undefined, max: number, label: string, required: boolean): void => {
    const v = value ?? '';
    if (v.trim() === '') {
      if (required) err(path, `${label} is required.`);
      return;
    }
    if (v.length > max) err(path, `${label} is ${v.length} characters; the maximum is ${max}.`);
    if (!isPrintableAscii(v)) err(path, `${label} contains characters outside plain ASCII. An accented letter takes two bytes in UTF-8 and makes the record longer than 1464 bytes.`);
    if (v.startsWith(' ')) err(path, `${label} must not start with a space.`);
  };

  text('originatorId', spec.originatorId, 10, 'Originator ID', true);
  if (/^0{5}/.test(spec.originatorId ?? '')) err('originatorId', 'Originator ID must not start with more than four zeros.');
  const fcn = spec.fileCreationNumber ?? '';
  if (fcn !== 'TEST' && (!/^\d{1,4}$/.test(fcn) || Number(fcn) === 0)) {
    err('fileCreationNumber', 'File creation number must be a number from 1 to 9999.');
  }
  if (!parseCpa005Date(spec.creationDate ?? '')) err('creationDate', 'Creation date must be a valid date in 0YYDDD format.');
  if (!/^\d{5}$/.test(spec.destinationDataCentre ?? '')) err('destinationDataCentre', 'Destination data centre must be five digits.');
  if (spec.currency !== 'CAD' && spec.currency !== 'USD') err('currency', 'Currency must be CAD or USD.');
  text('communicationArea', spec.communicationArea, 20, 'Communication area', false);
  text('originatorShortName', spec.originatorShortName, 15, 'Originator short name', true);
  text('originatorLongName', spec.originatorLongName, 30, 'Originator long name', true);
  text('userId', spec.userId, 10, 'User ID', false);
  text('settlementCode', spec.settlementCode, 2, 'Settlement code', false);

  const returnId = spec.returnInstitutionId ?? '';
  const returnAccount = spec.returnAccountNumber ?? '';
  if (returnId !== '' && !isCpa005InstitutionId(returnId)) {
    err('returnInstitutionId', `Return institution ID "${returnId}" is not in the form 0IIITTTTT (a zero, three-digit institution, five-digit transit).`);
  }
  text('returnAccountNumber', returnAccount, 12, 'Return account number', false);
  if ((returnId === '') !== (returnAccount.trim() === '')) {
    err(returnId === '' ? 'returnInstitutionId' : 'returnAccountNumber', 'Give both the return institution ID and the return account number, or neither.');
  }

  if (options.routingLine !== undefined && options.routingLine !== '') {
    const r = options.routingLine;
    if (!/^\$\$.*\$\$$/.test(r) || r.length < 5 || !isPrintableAscii(r)) {
      err('routingLine', 'A routing line starts and ends with $$ and contains plain ASCII only. Copy it exactly from your bank’s instructions.');
    }
    if (options.lineEnding === 'none') err('routingLine', 'A routing line cannot be written to a file without line endings.');
  }

  if (!Array.isArray(spec.transactions) || spec.transactions.length === 0) {
    err('transactions', 'A file needs at least one transaction.');
    return errors;
  }
  if (spec.transactions.length > CPA005_MAX_TRANSACTIONS) err('transactions', 'A file can hold at most 99,999,999 transactions.');

  let credit = 0;
  let debit = 0;
  spec.transactions.forEach((t, i) => {
    const p = `transactions[${i}]`;
    if (t.recordType !== 'C' && t.recordType !== 'D') err(`${p}.recordType`, 'Record type must be C (credit) or D (debit).');
    if (!/^\d{3}$/.test(t.transactionType ?? '')) err(`${p}.transactionType`, `Transaction type "${t.transactionType}" is not a three-digit code.`);
    else if (Number(t.transactionType) >= 900) err(`${p}.transactionType`, `Transaction type ${t.transactionType} is a return reason code and cannot be used on an originated transaction.`);

    const amount = t.amountCents;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      err(`${p}.amountCents`, 'Amount must be a whole number of cents greater than zero.');
    } else if (amount > CPA005_MAX_AMOUNT_CENTS) {
      err(`${p}.amountCents`, 'Amount exceeds 99,999,999.99, the largest value one transaction can carry.');
    } else if (t.recordType === 'D') debit += amount;
    else credit += amount;

    if (!parseCpa005Date(t.date ?? '')) err(`${p}.date`, `Date "${t.date}" is not a valid date in 0YYDDD format.`);
    if (!isCpa005InstitutionId(t.institutionId ?? '')) {
      err(`${p}.institutionId`, `Institution ID "${t.institutionId}" is not in the form 0IIITTTTT (a zero, three-digit institution from 001 to 999, five-digit transit).`);
    }
    text(`${p}.accountNumber`, t.accountNumber, 12, 'Account number', true);
    text(`${p}.payeeName`, t.payeeName, 30, t.recordType === 'D' ? 'Payor name' : 'Payee name', true);
    text(`${p}.crossReference`, t.crossReference, 19, 'Cross reference', false);
    text(`${p}.sundryInformation`, t.sundryInformation, 15, 'Sundry information', false);
    text(`${p}.originatorShortName`, t.originatorShortName, 15, 'Originator short name', false);
    text(`${p}.originatorLongName`, t.originatorLongName, 30, 'Originator long name', false);
  });

  if (credit > CPA005_MAX_TOTAL_CENTS || debit > CPA005_MAX_TOTAL_CENTS) {
    err('transactions', 'The file total exceeds 999,999,999,999.99, the largest value the trailer can carry. Split the payments into several files.');
  }
  // Header + trailer + one record per six transactions always fits the nine-digit record count.
  if (Math.ceil(spec.transactions.length / CPA005_SEGMENTS_PER_RECORD) + 2 > CPA005_MAX_RECORDS) {
    err('transactions', 'The file has more records than the nine-digit record count can express.');
  }
  return errors;
}

export function generateCpa005(spec: Cpa005FileSpec, options: Cpa005GenerateOptions = {}): Cpa005GenerateResult {
  const errors = validateCpa005Spec(spec, options);
  if (errors.length > 0) return { ok: false, errors };

  const records: string[] = [];
  const fileCreationNumber = spec.fileCreationNumber === 'TEST' ? 'TEST' : spec.fileCreationNumber.padStart(4, '0');
  const originatorId = spec.originatorId.padEnd(10, ' ');
  const controlData = originatorId + fileCreationNumber;
  const count = (): string => String(records.length + 1);

  records.push(
    build(CPA005_HEADER_RECORD, {
      recordCount: count(),
      originatorId: spec.originatorId,
      fileCreationNumber,
      creationDate: spec.creationDate,
      destinationDataCentre: spec.destinationDataCentre,
      communicationArea: spec.communicationArea ?? '',
      currency: spec.currency,
    }),
  );

  const itemTrace = options.itemTrace === 'spaces' ? ' ' : '';
  const invalidDataElement = options.invalidDataElement === 'spaces' ? ' ' : '';
  const blankSegment = ' '.repeat(CPA005_SEGMENT_LENGTH);

  const segment = (t: Cpa005TransactionSpec): string =>
    build(CPA005_TRANSACTION_SEGMENT, {
      transactionType: t.transactionType,
      amount: String(t.amountCents),
      date: t.date,
      institutionId: t.institutionId,
      accountNumber: t.accountNumber,
      itemTraceNumber: itemTrace,
      storedTransactionType: '',
      originatorShortName: t.originatorShortName ?? spec.originatorShortName,
      payeeName: t.payeeName,
      originatorLongName: t.originatorLongName ?? spec.originatorLongName,
      userId: spec.userId ?? spec.originatorId,
      crossReference: t.crossReference ?? '',
      returnInstitutionId: spec.returnInstitutionId ?? '',
      returnAccountNumber: spec.returnAccountNumber ?? '',
      sundryInformation: t.sundryInformation ?? '',
      settlementCode: spec.settlementCode ?? '',
      invalidDataElementId: invalidDataElement,
    });

  let credit = 0;
  let debit = 0;
  let creditCount = 0;
  let debitCount = 0;
  let pending: string[] = [];
  let pendingType: 'C' | 'D' | null = null;
  const flush = (): void => {
    if (pendingType === null || pending.length === 0) return;
    const common = build(CPA005_TRANSACTION_COMMON, { recordType: pendingType, recordCount: count(), originationControlData: controlData });
    let record = common + pending.join('');
    for (let i = pending.length; i < CPA005_SEGMENTS_PER_RECORD; i++) record += blankSegment;
    records.push(record);
    pending = [];
  };
  for (const t of spec.transactions) {
    // A record holds one type; start a new record when the type changes or six segments are full.
    if (pendingType !== t.recordType || pending.length === CPA005_SEGMENTS_PER_RECORD) flush();
    pendingType = t.recordType;
    pending.push(segment(t));
    if (t.recordType === 'D') {
      debit += t.amountCents;
      debitCount++;
    } else {
      credit += t.amountCents;
      creditCount++;
    }
  }
  flush();

  let trailer = build(CPA005_TRAILER_RECORD, {
    recordCount: count(),
    originationControlData: controlData,
    debitTotalValue: String(debit),
    debitTotalCount: String(debitCount),
    creditTotalValue: String(credit),
    creditTotalCount: String(creditCount),
  });
  if (options.trailerFiller === 'zeros') trailer = trailer.slice(0, 112) + '0'.repeat(CPA005_RECORD_LENGTH - 112);
  records.push(trailer);

  for (const r of records) {
    if (r.length !== CPA005_RECORD_LENGTH) throw new RangeError(`Built a record of ${r.length} characters instead of ${CPA005_RECORD_LENGTH}`);
  }

  const eol = options.lineEnding === 'none' ? '' : options.lineEnding === 'LF' ? '\n' : '\r\n';
  const routing = options.routingLine !== undefined && options.routingLine !== '' ? options.routingLine + eol : '';
  const text = routing + records.join(eol) + ((options.finalNewline ?? true) ? eol : '');
  return { ok: true, text, records };
}
