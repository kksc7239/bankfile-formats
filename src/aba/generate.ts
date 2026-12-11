/**
 * ABA generator.
 *
 * generateAba is strict: it checks the whole specification first and returns
 * a list of errors instead of producing a file that is wrong. It never
 * shortens, rounds or otherwise alters a value to make it fit.
 */

import { getAbaTransactionCode, getAbaIndicator } from './codes.js';
import { ABA_RECORD_LENGTH, DESCRIPTIVE_RECORD, DETAIL_RECORD, FILE_TOTAL_RECORD, type AbaRecordLayout } from './fields.js';
import {
  ABA_MAX_AMOUNT_CENTS,
  ABA_MAX_RECORDS,
  ABA_MAX_TAX_CENTS,
  ABA_MAX_TOTAL_CENTS,
  isAccountNumber,
  isBecsText,
  isBsbFormat,
  parseDDMMYY,
} from './format.js';
import type { ParsedAbaFile } from './types.js';

export interface AbaTransactionSpec {
  /** BSB of the account to credit or debit, "NNN-NNN". */
  bsb: string;
  /** Up to nine digits (hyphens allowed). */
  accountNumber: string;
  /** Position 18: "", " ", "N", "T", "W", "X" or "Y". Defaults to a space. */
  indicator?: string;
  /** "13" for a debit, "50" to "57" for a credit. */
  transactionCode: string;
  /** Amount in integer cents, greater than zero. */
  amountCents: number;
  /** Name of the account to credit or debit (max 32). */
  accountTitle: string;
  /** Reference shown on the account holder's statement (max 18). */
  lodgementReference: string;
  /** BSB of the user's own account, "NNN-NNN". */
  traceBsb: string;
  traceAccountNumber: string;
  /** Name of the remitter (max 16). */
  remitterName: string;
  /** Withholding tax in integer cents. Defaults to 0. */
  withholdingTaxCents?: number;
}

export interface AbaFileSpec {
  /** Three-character abbreviation of the bank the file is lodged with, e.g. "CBA". */
  financialInstitution: string;
  /** Name of the user supplying the file (max 26). */
  userName: string;
  /** Direct Entry User ID: up to six digits, zero-filled on the left. */
  userId: string;
  /** Description of entries (max 12), e.g. "PAYROLL". */
  description: string;
  /** DDMMYY. */
  processingDate: string;
  /** Defaults to "01". */
  reelSequenceNumber?: string;
  transactions: AbaTransactionSpec[];
}

export interface AbaGenerateOptions {
  /** Line ending after each record. Default "CRLF", which is what the bank guides ask for. */
  lineEnding?: 'LF' | 'CRLF';
  /** End the file with a line ending after the file total record. Default true. */
  finalNewline?: boolean;
}

export interface AbaSpecError {
  /** Where the problem is, e.g. "transactions[3].bsb". */
  readonly path: string;
  readonly message: string;
}

export type AbaGenerateResult =
  | { readonly ok: true; readonly text: string; readonly records: string[] }
  | { readonly ok: false; readonly errors: AbaSpecError[] };

function build(layout: AbaRecordLayout, values: Record<string, string>): string {
  let out = '';
  for (const def of layout.fields) {
    const raw = def.literal ?? values[def.key] ?? '';
    if (raw.length > def.length) {
      // validateAbaSpec guarantees this cannot happen; fail loudly if it ever does.
      throw new RangeError(`${layout.name}: value "${raw}" does not fit ${def.name} (${def.length})`);
    }
    if (def.format === 'numeric') out += raw.padStart(def.length, '0');
    else if (def.format === 'account') out += raw.padStart(def.length, ' ');
    else out += raw.padEnd(def.length, ' ');
  }
  if (out.length !== ABA_RECORD_LENGTH) {
    throw new RangeError(`${layout.name}: built ${out.length} characters instead of ${ABA_RECORD_LENGTH}`);
  }
  return out;
}

/** Check a specification without generating anything. */
export function validateAbaSpec(spec: AbaFileSpec): AbaSpecError[] {
  const errors: AbaSpecError[] = [];
  const err = (path: string, message: string): void => {
    errors.push({ path, message });
  };
  const text = (path: string, value: string | undefined, max: number, label: string): void => {
    const v = value ?? '';
    if (v.trim() === '') err(path, `${label} is required.`);
    if (v.length > max) err(path, `${label} is ${v.length} characters; the maximum is ${max}.`);
    if (!isBecsText(v)) err(path, `${label} contains characters that are not allowed in an ABA file.`);
    if (v.startsWith(' ')) err(path, `${label} must not start with a space.`);
  };
  const account = (path: string, value: string | undefined, label: string): void => {
    const v = value ?? '';
    if (!isAccountNumber(v)) err(path, `${label} must contain only letters, digits and hyphens, and must not be blank or all zeros.`);
    else if (v.length > 9) err(path, `${label} is ${v.length} characters; the maximum is 9.`);
  };

  if (!/^[A-Z]{3}$/.test(spec.financialInstitution ?? '')) {
    err('financialInstitution', 'Financial institution must be the bank’s three-letter abbreviation in upper case, for example CBA.');
  }
  text('userName', spec.userName, 26, 'User name');
  if (!/^\d{1,6}$/.test(spec.userId ?? '')) err('userId', 'User identification number must be one to six digits.');
  text('description', spec.description, 12, 'Description of entries');
  if (!parseDDMMYY(spec.processingDate ?? '')) err('processingDate', 'Processing date must be a valid date in DDMMYY format.');
  if (!/^\d{2}$/.test(spec.reelSequenceNumber ?? '01')) err('reelSequenceNumber', 'Reel sequence number must be two digits.');

  if (!Array.isArray(spec.transactions) || spec.transactions.length === 0) {
    err('transactions', 'A file needs at least one transaction.');
    return errors;
  }
  if (spec.transactions.length > ABA_MAX_RECORDS) err('transactions', 'A file can hold at most 999,999 detail records.');

  let credit = 0;
  let debit = 0;
  spec.transactions.forEach((t, i) => {
    const p = `transactions[${i}]`;
    if (!isBsbFormat(t.bsb ?? '')) err(`${p}.bsb`, `BSB "${t.bsb}" is not in the form NNN-NNN.`);
    account(`${p}.accountNumber`, t.accountNumber, 'Account number');
    if (!getAbaIndicator(t.indicator === undefined || t.indicator === '' ? ' ' : t.indicator)) {
      err(`${p}.indicator`, `Indicator "${t.indicator}" is not valid. Use a space, N, T, W, X or Y.`);
    }
    const tx = getAbaTransactionCode(t.transactionCode);
    if (!tx) err(`${p}.transactionCode`, `Transaction code "${t.transactionCode}" is not valid. Use 13 for a debit or 50 to 57 for a credit.`);

    const amount = t.amountCents;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      err(`${p}.amountCents`, 'Amount must be a whole number of cents greater than zero.');
    } else if (amount > ABA_MAX_AMOUNT_CENTS) {
      err(`${p}.amountCents`, 'Amount exceeds 99,999,999.99, the largest value a detail record can carry.');
    } else if (tx) {
      if (tx.direction === 'credit') credit += amount;
      else debit += amount;
    }

    text(`${p}.accountTitle`, t.accountTitle, 32, 'Title of account');
    text(`${p}.lodgementReference`, t.lodgementReference, 18, 'Lodgement reference');
    if (!isBsbFormat(t.traceBsb ?? '')) err(`${p}.traceBsb`, `Trace BSB "${t.traceBsb}" is not in the form NNN-NNN.`);
    account(`${p}.traceAccountNumber`, t.traceAccountNumber, 'Trace account number');
    text(`${p}.remitterName`, t.remitterName, 16, 'Name of remitter');

    const tax = t.withholdingTaxCents ?? 0;
    if (!Number.isSafeInteger(tax) || tax < 0) err(`${p}.withholdingTaxCents`, 'Withholding tax must be a non-negative whole number of cents.');
    else if (tax > ABA_MAX_TAX_CENTS) err(`${p}.withholdingTaxCents`, 'Withholding tax exceeds 999,999.99, the largest value the field can carry.');
  });

  if (credit > ABA_MAX_TOTAL_CENTS || debit > ABA_MAX_TOTAL_CENTS) {
    err('transactions', 'The file total exceeds 99,999,999.99, the largest value the file total record can carry. Split the payments into several files.');
  }
  return errors;
}

export function generateAba(spec: AbaFileSpec, options: AbaGenerateOptions = {}): AbaGenerateResult {
  const errors = validateAbaSpec(spec);
  if (errors.length > 0) return { ok: false, errors };

  const eol = options.lineEnding === 'LF' ? '\n' : '\r\n';
  const records: string[] = [];

  records.push(
    build(DESCRIPTIVE_RECORD, {
      reelSequenceNumber: spec.reelSequenceNumber ?? '01',
      financialInstitution: spec.financialInstitution,
      userName: spec.userName,
      userId: spec.userId,
      description: spec.description,
      processingDate: spec.processingDate,
    }),
  );

  let credit = 0;
  let debit = 0;
  for (const t of spec.transactions) {
    const tx = getAbaTransactionCode(t.transactionCode)!;
    if (tx.direction === 'credit') credit += t.amountCents;
    else debit += t.amountCents;
    records.push(
      build(DETAIL_RECORD, {
        bsb: t.bsb,
        accountNumber: t.accountNumber,
        indicator: t.indicator === undefined || t.indicator === '' ? ' ' : t.indicator,
        transactionCode: t.transactionCode,
        amount: String(t.amountCents),
        accountTitle: t.accountTitle,
        lodgementReference: t.lodgementReference,
        traceBsb: t.traceBsb,
        traceAccountNumber: t.traceAccountNumber,
        remitterName: t.remitterName,
        withholdingTax: String(t.withholdingTaxCents ?? 0),
      }),
    );
  }

  records.push(
    build(FILE_TOTAL_RECORD, {
      netTotal: String(Math.abs(credit - debit)),
      creditTotal: String(credit),
      debitTotal: String(debit),
      recordCount: String(spec.transactions.length),
    }),
  );

  const text = records.join(eol) + ((options.finalNewline ?? true) ? eol : '');
  return { ok: true, text, records };
}

/**
 * Convert a parsed file back into a specification, so that
 * parse -> toAbaFileSpec -> generate reproduces the original records.
 * Returns null if the file is not one complete header/detail/trailer group
 * or a numeric field is not numeric.
 */
export function toAbaFileSpec(parsed: ParsedAbaFile): AbaFileSpec | null {
  if (parsed.batches.length !== 1) return null;
  const batch = parsed.batches[0]!;
  const h = batch.header;
  if (!h || !batch.total || batch.details.length === 0) return null;
  const transactions: AbaTransactionSpec[] = [];
  for (const d of batch.details) {
    const f = d.fields;
    if (!/^\d+$/.test(f.amount!) || !/^\d+$/.test(f.withholdingTax!)) return null;
    transactions.push({
      bsb: f.bsb!,
      accountNumber: f.accountNumber!.trim(),
      indicator: f.indicator!,
      transactionCode: f.transactionCode!,
      amountCents: Number(f.amount),
      accountTitle: f.accountTitle!.trimEnd(),
      lodgementReference: f.lodgementReference!.trimEnd(),
      traceBsb: f.traceBsb!,
      traceAccountNumber: f.traceAccountNumber!.trim(),
      remitterName: f.remitterName!.trimEnd(),
      withholdingTaxCents: Number(f.withholdingTax),
    });
  }
  return {
    financialInstitution: h.fields.financialInstitution!,
    userName: h.fields.userName!.trimEnd(),
    userId: h.fields.userId!,
    description: h.fields.description!.trimEnd(),
    processingDate: h.fields.processingDate!,
    reelSequenceNumber: h.fields.reelSequenceNumber!,
    transactions,
  };
}
