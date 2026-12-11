/**
 * Bacs Standard 18 generator.
 *
 * generateBacs is strict: it checks the whole specification first and
 * returns a list of errors instead of producing a file that is wrong. It
 * never shortens, rounds or otherwise alters a value to make it fit.
 *
 * It writes only fields whose layout two or more public sources agree on.
 * Where the sources differ (labels or none, record length, line terminator,
 * a few label values) there is an option, and the default is the value the
 * most sources support. See docs/bacs-sources.md.
 *
 * A generated file has not been accepted by any bank. It must be tested
 * with the user's own bank or bureau before it is used.
 */

import { compareDates, parseIsoDate, toIsoDate, type CalendarDate } from '../nacha/format.js';
import { BACS_CONTRA_REFERENCE, bacsContraCodeFor, bacsWorkCodeFor, getBacsTransactionCode } from './codes.js';
import {
  CONTRA_RECORD,
  DATA_RECORD,
  EOF1_LABEL,
  EOF2_LABEL,
  HDR1_LABEL,
  HDR2_LABEL,
  UHL1_LABEL,
  UTL1_LABEL,
  VOL1_LABEL,
  type BacsRecordLayout,
  type BacsRecordLength,
} from './fields.js';
import { BACS_MAX_AMOUNT_PENCE, BACS_MAX_COUNT, BACS_MAX_TOTAL_PENCE, addDays, formatBacsDate, isBacsText, parseBacsDate } from './format.js';
import { isBacsContraReference } from './parse.js';
import type { ParsedBacsFile } from './types.js';

export interface BacsTransactionSpec {
  /** Sort code of the account to pay or collect from: six digits. */
  sortCode: string;
  /** Eight digits. */
  accountNumber: string;
  /** "99", "Z4" or "Z5" for a credit; "01", "17", "18" or "19" for a debit. */
  transactionCode: string;
  /** Amount in integer pence, greater than zero. */
  amountPence: number;
  /** Name of the account to pay or collect from (max 18). */
  name: string;
  /** Reference shown on the other party's statement (max 18). May be empty. */
  reference: string;
  /** Positions 32-35 (max 4). Defaults to spaces. Use only if your bank's guide asks for a value. */
  freeFormat?: string;
  /** ISO date. Only with 106-character records: the processing day of this record. Defaults to the file's processing date. */
  processingDate?: string;
}

export interface BacsFileSpec {
  /** Service User Number: six digits. Needed for a file with labels. */
  serviceUserNumber?: string;
  /** Submission serial number: one to six letters or digits, zero-filled on the left, not all zeros. Needed for a file with labels. */
  serialNumber?: string;
  /** Your own account. */
  originatingSortCode: string;
  originatingAccountNumber: string;
  /** Your name as the other party sees it (max 18). */
  originatorName: string;
  /** ISO date of the Bacs processing day. Needed for a file with labels or with 106-character records. */
  processingDate?: string;
  /** ISO date the file is made. Needed for a file with labels. */
  creationDate?: string;
  /** ISO date for HDR1 48-53. Defaults to the day after the last processing date in the file. */
  expirationDate?: string;
  /** UHL1 38-40: three digits. Defaults to "001". */
  fileNumber?: string;
  /** Positions 47-64 of a contra record (max 18). Defaults to the originator name. */
  contraNarrative?: string;
  /** Positions 83-100 of a contra record (max 18). Defaults to the originator name. Pass "" for spaces. */
  contraAccountName?: string;
  transactions: BacsTransactionSpec[];
}

export interface BacsGenerateOptions {
  /** Write the VOL1, HDR1, HDR2, UHL1, EOF1, EOF2 and UTL1 labels. Default true. False writes data records only. */
  labels?: boolean;
  /** 100 (single processing day, the default) or 106 (multi processing day, a date on every record). */
  recordLength?: BacsRecordLength;
  /** After each record. Default "CRLF". "none" writes one unbroken stream. No source specifies this. */
  lineEnding?: 'CRLF' | 'LF' | 'none';
  /** End the file with a line terminator after the last record. Default true. Ignored with "none". */
  finalNewline?: boolean;
  /** Add a contra record for each direction and processing date. Default true. A file with labels does not balance without one. */
  contra?: boolean;
  /** HDR2 and EOF2 6-10. Default "02000" (one guide requires it; another accepts any number). */
  blockLength?: string;
  /** UHL1 11-20. Default "999999". */
  receivingParty?: string;
  /** EOF1 55-60, on which the guides disagree. Default "zeros", as in HDR1; "blank" writes spaces. */
  eof1BlockCount?: 'zeros' | 'blank';
  /** HDR1 15, a space or a digit in the guides. Default "1". */
  fileIdNumber?: string;
  /** Repeat the SUN in HDR1 16-21 (the guides allow the SUN or spaces). Default true. */
  repeatSunInFileId?: boolean;
}

export interface BacsSpecError {
  /** Where the problem is, e.g. "transactions[3].sortCode" or "options.blockLength". */
  readonly path: string;
  readonly message: string;
}

export type BacsGenerateResult =
  | { readonly ok: true; readonly text: string; readonly records: string[] }
  | { readonly ok: false; readonly errors: BacsSpecError[] };

/** Shown wherever a generated file is offered. */
export const BACS_GENERATED_FILE_CAUTION =
  'Test this file with your bank or bureau before you use it. The official Standard 18 specification is not public: the file follows the layout that published bank guides agree on, and it has not been checked against a file produced by a bank. Sort codes and account numbers are not modulus-checked, and each bank adds its own rules.';

function build(layout: BacsRecordLayout, values: Record<string, string>, length: number = layout.length): string {
  let out = '';
  for (const def of layout.fields) {
    if (def.start > length) break;
    const raw = values[def.key] ?? def.literal ?? '';
    if (raw.length > def.length) {
      // validateBacsSpec guarantees this cannot happen; fail loudly if it ever does.
      throw new RangeError(`${layout.name}: value "${raw}" does not fit ${def.name} (${def.length})`);
    }
    if (def.format === 'numeric') out += raw.padStart(def.length, '0');
    else out += raw.padEnd(def.length, ' ');
  }
  if (out.length !== length) throw new RangeError(`${layout.name}: built ${out.length} characters instead of ${length}`);
  return out;
}

function isoDate(value: string | undefined): CalendarDate | null {
  const d = parseIsoDate(value ?? '');
  return d && d.year >= 2000 && d.year <= 2099 ? d : null;
}

interface Resolved {
  readonly labels: boolean;
  readonly recordLength: BacsRecordLength;
  readonly contra: boolean;
  readonly processing: CalendarDate | null;
  readonly dates: (CalendarDate | null)[];
}

function resolve(spec: BacsFileSpec, options: BacsGenerateOptions): Resolved {
  const recordLength = options.recordLength ?? 100;
  const processing = isoDate(spec.processingDate);
  const dates = (Array.isArray(spec.transactions) ? spec.transactions : []).map((t) =>
    recordLength === 106 ? (t.processingDate === undefined || t.processingDate === '' ? processing : isoDate(t.processingDate)) : processing,
  );
  return { labels: options.labels ?? true, recordLength, contra: options.contra ?? true, processing, dates };
}

/** Check a specification and options without generating anything. */
export function validateBacsSpec(spec: BacsFileSpec, options: BacsGenerateOptions = {}): BacsSpecError[] {
  const errors: BacsSpecError[] = [];
  const err = (path: string, message: string): void => {
    errors.push({ path, message });
  };
  const r = resolve(spec, options);
  const text = (path: string, value: string | undefined, max: number, label: string, required: boolean): void => {
    const v = value ?? '';
    if (required && v.trim() === '') err(path, `${label} is required.`);
    if (v.length > max) err(path, `${label} is ${v.length} characters; the maximum is ${max}.`);
    if (!isBacsText(v)) err(path, `${label} contains characters that are not allowed. Use upper-case letters, digits, full stop, ampersand, slash, hyphen and space.`);
    if (v.startsWith(' ')) err(path, `${label} must not start with a space.`);
  };

  if (options.recordLength !== undefined && options.recordLength !== 100 && options.recordLength !== 106) {
    err('options.recordLength', 'Record length must be 100 or 106.');
  }
  if (options.lineEnding !== undefined && !['CRLF', 'LF', 'none'].includes(options.lineEnding)) {
    err('options.lineEnding', 'Line ending must be CRLF, LF or none.');
  }
  if (!/^\d{5}$/.test(options.blockLength ?? '02000')) err('options.blockLength', 'Block length must be five digits.');
  if (!/^[A-Z0-9]{1,10}$/.test(options.receivingParty ?? '999999')) err('options.receivingParty', 'Receiving party number must be one to ten digits or upper-case letters.');
  if (!/^[ 0-9]$/.test(options.fileIdNumber ?? '1')) err('options.fileIdNumber', 'The file identifier number must be a space or one digit.');

  if (r.labels) {
    if (!/^\d{6}$/.test(spec.serviceUserNumber ?? '')) err('serviceUserNumber', 'Service User Number must be six digits.');
    const serial = spec.serialNumber ?? '';
    if (!/^[A-Z0-9]{1,6}$/.test(serial)) err('serialNumber', 'Submission serial number must be one to six digits or upper-case letters.');
    else if (/^0+$/.test(serial)) err('serialNumber', 'Submission serial number must not be all zeros.');
    if (!isoDate(spec.creationDate)) err('creationDate', 'Creation date must be a valid date (YYYY-MM-DD) between 2000 and 2099.');
    if (!/^\d{3}$/.test(spec.fileNumber ?? '001')) err('fileNumber', 'File number must be three digits.');
  }
  if ((r.labels || r.recordLength === 106) && !r.processing) {
    err('processingDate', 'Processing date must be a valid date (YYYY-MM-DD) between 2000 and 2099.');
  }
  if (!/^\d{6}$/.test(spec.originatingSortCode ?? '')) err('originatingSortCode', 'Originating sort code must be six digits, without hyphens.');
  if (!/^\d{8}$/.test(spec.originatingAccountNumber ?? '')) err('originatingAccountNumber', 'Originating account number must be eight digits.');
  text('originatorName', spec.originatorName, 18, 'Originator name', true);
  if (r.contra) {
    // When these are left out the originator name is used, which is checked above.
    if (spec.contraNarrative !== undefined) text('contraNarrative', spec.contraNarrative, 18, 'Contra narrative', false);
    if (spec.contraAccountName !== undefined) text('contraAccountName', spec.contraAccountName, 18, 'Contra account name', false);
  }

  if (!Array.isArray(spec.transactions) || spec.transactions.length === 0) {
    err('transactions', 'A file needs at least one transaction.');
    return errors;
  }

  const sums = new Map<string, number>();
  let credit = 0;
  let debit = 0;
  let latest: CalendarDate | null = r.processing;
  spec.transactions.forEach((t, i) => {
    const p = `transactions[${i}]`;
    if (!/^\d{6}$/.test(t.sortCode ?? '')) err(`${p}.sortCode`, `Sort code "${t.sortCode}" must be six digits, without hyphens.`);
    if (!/^\d{8}$/.test(t.accountNumber ?? '')) err(`${p}.accountNumber`, `Account number "${t.accountNumber}" must be eight digits.`);
    const tx = getBacsTransactionCode(t.transactionCode);
    if (!tx) err(`${p}.transactionCode`, `Transaction code "${t.transactionCode}" is not valid. Use 99, Z4 or Z5 for a credit, or 01, 17, 18 or 19 for a debit.`);
    else if (tx.direction === 'auddis') err(`${p}.transactionCode`, `Transaction code "${t.transactionCode}" is a Direct Debit Instruction (AUDDIS) code. This generator writes payment files only.`);

    const amount = t.amountPence;
    let amountOk = false;
    if (!Number.isSafeInteger(amount) || amount <= 0) err(`${p}.amountPence`, 'Amount must be a whole number of pence greater than zero.');
    else if (amount > BACS_MAX_AMOUNT_PENCE) err(`${p}.amountPence`, 'Amount exceeds 999,999,999.99, the largest value a data record can carry.');
    else amountOk = true;

    text(`${p}.name`, t.name, 18, 'Destination account name', true);
    text(`${p}.reference`, t.reference, 18, 'Reference', false);
    if (isBacsContraReference(t.reference ?? '')) err(`${p}.reference`, 'The reference CONTRA is reserved: it marks a contra record.');
    text(`${p}.freeFormat`, t.freeFormat ?? '', 4, 'Free format field', false);

    const date = r.dates[i] ?? null;
    if (r.recordLength === 106) {
      if (!date) err(`${p}.processingDate`, 'Processing date must be a valid date (YYYY-MM-DD) between 2000 and 2099.');
      else if (!latest || compareDates(date, latest) > 0) latest = date;
    } else if (t.processingDate !== undefined && t.processingDate !== '' && t.processingDate !== spec.processingDate) {
      err(`${p}.processingDate`, 'A 100-character record has no date of its own. Use 106-character records for payments on different days.');
    }

    if (tx && tx.direction !== 'auddis' && amountOk) {
      if (tx.direction === 'credit') credit += amount;
      else debit += amount;
      const key = `${tx.direction}|${date ? toIsoDate(date) : ''}`;
      sums.set(key, (sums.get(key) ?? 0) + amount);
    }
  });

  if (r.contra) {
    for (const total of sums.values()) {
      if (total > BACS_MAX_AMOUNT_PENCE) {
        err('transactions', 'The payments for one processing day add up to more than 999,999,999.99, the most a single contra record can carry. Split them into several files.');
        break;
      }
    }
  }
  if (credit + debit > BACS_MAX_TOTAL_PENCE) err('transactions', 'The file total exceeds the largest value the UTL1 label can carry. Split the payments into several files.');
  if (spec.transactions.length + sums.size > BACS_MAX_COUNT) err('transactions', 'A file can hold at most 9,999,999 records.');

  if (r.labels && spec.expirationDate !== undefined) {
    const exp = isoDate(spec.expirationDate);
    if (!exp) err('expirationDate', 'Expiration date must be a valid date (YYYY-MM-DD) between 2000 and 2099.');
    else if (latest && compareDates(exp, latest) <= 0) err('expirationDate', 'Expiration date must be later than every processing date in the file.');
  }
  return errors;
}

export function generateBacs(spec: BacsFileSpec, options: BacsGenerateOptions = {}): BacsGenerateResult {
  const errors = validateBacsSpec(spec, options);
  if (errors.length > 0) return { ok: false, errors };

  const r = resolve(spec, options);
  const length = r.recordLength;
  const records: string[] = [];
  const data: string[] = [];

  let credit = 0;
  let debit = 0;
  let creditCount = 0;
  let debitCount = 0;
  let latest: CalendarDate | null = r.processing;
  /** direction|date -> total, in order of first appearance. */
  const sums = new Map<string, { direction: 'credit' | 'debit'; date: CalendarDate | null; total: number }>();

  const origin = { originatingSortCode: spec.originatingSortCode, originatingAccountNumber: spec.originatingAccountNumber };

  spec.transactions.forEach((t, i) => {
    const direction = getBacsTransactionCode(t.transactionCode)!.direction as 'credit' | 'debit';
    const date = length === 106 ? r.dates[i]! : null;
    if (date && (!latest || compareDates(date, latest) > 0)) latest = date;
    if (direction === 'credit') {
      credit += t.amountPence;
      creditCount++;
    } else {
      debit += t.amountPence;
      debitCount++;
    }
    const key = `${direction}|${date ? toIsoDate(date) : ''}`;
    const sum = sums.get(key);
    if (sum) sum.total += t.amountPence;
    else sums.set(key, { direction, date, total: t.amountPence });
    data.push(
      build(
        DATA_RECORD,
        {
          ...origin,
          destinationSortCode: t.sortCode,
          destinationAccountNumber: t.accountNumber,
          transactionCode: t.transactionCode,
          freeFormat: t.freeFormat ?? '',
          amount: String(t.amountPence),
          originatorName: spec.originatorName,
          reference: t.reference,
          destinationName: t.name,
          ...(date ? { processingDate: formatBacsDate(date) } : {}),
        },
        length,
      ),
    );
  });

  if (r.contra) {
    const ordered = [...sums.values()].sort(
      (a, b) => (a.date && b.date ? compareDates(a.date, b.date) : 0) || (a.direction === b.direction ? 0 : a.direction === 'credit' ? -1 : 1),
    );
    for (const s of ordered) {
      // A contra for credits is itself a debit (17) to your account, and the reverse.
      if (s.direction === 'credit') {
        debit += s.total;
        debitCount++;
      } else {
        credit += s.total;
        creditCount++;
      }
      data.push(
        build(
          CONTRA_RECORD,
          {
            ...origin,
            destinationSortCode: spec.originatingSortCode,
            destinationAccountNumber: spec.originatingAccountNumber,
            transactionCode: bacsContraCodeFor(s.direction),
            amount: String(s.total),
            originatorName: spec.contraNarrative ?? spec.originatorName,
            reference: BACS_CONTRA_REFERENCE,
            destinationName: spec.contraAccountName ?? spec.originatorName,
            ...(s.date ? { processingDate: formatBacsDate(s.date) } : {}),
          },
          length,
        ),
      );
    }
  }

  if (r.labels) {
    const sun = spec.serviceUserNumber!;
    const serial = spec.serialNumber!.padStart(6, '0');
    const expiration = isoDate(spec.expirationDate) ?? addDays(latest ?? r.processing!, 1);
    const hdr1 = {
      serviceUserNumber: sun,
      fileIdNumber: options.fileIdNumber ?? '1',
      fileIdSuffix: (options.repeatSunInFileId ?? true) ? sun : '',
      setIdentification: serial,
      fileSequenceNumber: '0001',
      creationDate: formatBacsDate(isoDate(spec.creationDate)!),
      expirationDate: formatBacsDate(expiration),
      blockCount: '000000',
    };
    const hdr2 = { blockLength: options.blockLength ?? '02000', recordLength: String(length) };
    records.push(build(VOL1_LABEL, { serialNumber: serial, serviceUserNumber: sun }));
    records.push(build(HDR1_LABEL, hdr1));
    records.push(build(HDR2_LABEL, hdr2));
    records.push(
      build(UHL1_LABEL, {
        processingDate: formatBacsDate(r.processing!),
        receivingParty: options.receivingParty ?? '999999',
        workCode: bacsWorkCodeFor(length),
        fileNumber: spec.fileNumber ?? '001',
      }),
    );
    records.push(...data);
    records.push(build(EOF1_LABEL, { ...hdr1, blockCount: options.eof1BlockCount === 'blank' ? '' : '000000' }));
    records.push(build(EOF2_LABEL, hdr2));
    records.push(
      build(UTL1_LABEL, {
        debitTotal: String(debit),
        creditTotal: String(credit),
        debitCount: String(debitCount),
        creditCount: String(creditCount),
        ddiCount: '0000000',
      }),
    );
  } else {
    records.push(...data);
  }

  const lineEnding = options.lineEnding ?? 'CRLF';
  const eol = lineEnding === 'none' ? '' : lineEnding === 'LF' ? '\n' : '\r\n';
  const text = records.join(eol) + ((options.finalNewline ?? true) ? eol : '');
  return { ok: true, text, records };
}

/**
 * Convert a parsed file back into a specification and options, so that
 * parse -> toBacsFileSpec -> generate reproduces a file this generator
 * wrote. Contra records are left out of the specification and regenerated.
 * Returns null if the file is not one complete group or a field cannot be read.
 */
export function toBacsFileSpec(parsed: ParsedBacsFile): { spec: BacsFileSpec; options: BacsGenerateOptions } | null {
  if (parsed.groups.length !== 1 || parsed.recordLength === null) return null;
  const g = parsed.groups[0]!;
  const payments = g.records.filter((x) => x.layout === 'data');
  const contras = g.records.filter((x) => x.layout === 'contra');
  const first = payments[0];
  if (!first) return null;
  const length = parsed.recordLength;
  const iso = (value: string | undefined): string | null => {
    const d = parseBacsDate(value ?? '');
    return d ? toIsoDate(d) : null;
  };

  const transactions: BacsTransactionSpec[] = [];
  for (const d of payments) {
    const f = d.fields;
    if (!/^\d{11}$/.test(f.amount!)) return null;
    const date = length === 106 ? iso(f.processingDate) : null;
    if (length === 106 && date === null) return null;
    transactions.push({
      sortCode: f.destinationSortCode!,
      accountNumber: f.destinationAccountNumber!,
      transactionCode: f.transactionCode!,
      amountPence: Number(f.amount),
      name: f.destinationName!.trimEnd(),
      reference: f.reference!.trimEnd(),
      ...(isBlankField(f.freeFormat!) ? {} : { freeFormat: f.freeFormat!.trimEnd() }),
      ...(date !== null ? { processingDate: date } : {}),
    });
  }

  const spec: BacsFileSpec = {
    originatingSortCode: first.fields.originatingSortCode!,
    originatingAccountNumber: first.fields.originatingAccountNumber!,
    originatorName: first.fields.originatorName!.trimEnd(),
    transactions,
  };
  const options: BacsGenerateOptions = {
    labels: parsed.hasLabels,
    recordLength: length,
    contra: contras.length > 0,
    lineEnding: parsed.lineEnding === 'LF' ? 'LF' : parsed.lineEnding === 'none' ? 'none' : 'CRLF',
  };
  const contra = contras[0];
  if (contra) {
    spec.contraNarrative = contra.fields.originatorName!.trimEnd();
    spec.contraAccountName = contra.fields.destinationName!.trimEnd();
  }

  if (parsed.hasLabels) {
    const { vol1 } = parsed;
    if (!vol1 || !g.hdr1 || !g.hdr2 || !g.uhl1 || !g.eof1 || !g.eof2 || !g.utl1) return null;
    const processing = iso(g.uhl1.fields.processingDate);
    const creation = iso(g.hdr1.fields.creationDate);
    const expiration = iso(g.hdr1.fields.expirationDate);
    if (processing === null || creation === null || expiration === null) return null;
    spec.serviceUserNumber = g.hdr1.fields.serviceUserNumber!;
    spec.serialNumber = vol1.fields.serialNumber!;
    spec.processingDate = processing;
    spec.creationDate = creation;
    spec.expirationDate = expiration;
    spec.fileNumber = g.uhl1.fields.fileNumber!;
    options.blockLength = g.hdr2.fields.blockLength!;
    options.receivingParty = g.uhl1.fields.receivingParty!.trimEnd();
    options.eof1BlockCount = isBlankField(g.eof1.fields.blockCount!) ? 'blank' : 'zeros';
    options.fileIdNumber = g.hdr1.fields.fileIdNumber!;
    options.repeatSunInFileId = !isBlankField(g.hdr1.fields.fileIdSuffix!);
  } else if (length === 106) {
    const earliest = transactions.map((t) => t.processingDate!).sort()[0];
    if (earliest !== undefined) spec.processingDate = earliest;
  }
  return { spec, options };
}

function isBlankField(value: string): boolean {
  return value.trim() === '';
}
