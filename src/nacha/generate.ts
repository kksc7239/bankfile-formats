/**
 * NACHA generator for PPD, CCD, WEB and TEL files.
 *
 * generateNacha is strict: it checks the whole specification first and
 * returns a list of errors instead of producing a file that is wrong. It
 * never shortens, rounds or otherwise alters a value to make it fit.
 */

import { getTransactionCode, isGeneratableSecCode } from './codes.js';
import {
  ADDENDA,
  BATCH_CONTROL,
  BATCH_HEADER,
  ENTRY_DETAIL,
  FILE_CONTROL,
  FILE_HEADER,
  RECORD_LENGTH,
  type RecordLayout,
} from './fields.js';
import {
  computeBlockCount,
  computePaddingCount,
  ENTRY_HASH_MODULUS,
  isPrintableAscii,
  isValidHHMM,
  MAX_ENTRY_AMOUNT_CENTS,
  MAX_TOTAL_AMOUNT_CENTS,
  parseYYMMDD,
} from './format.js';
import { isValidRoutingNumber } from './routing.js';
import type { ParsedFile } from './types.js';

export interface NachaEntrySpec {
  /** Two-digit transaction code, e.g. "22". */
  transactionCode: string;
  /** Receiver's nine-digit routing number, including the check digit. */
  routingNumber: string;
  accountNumber: string;
  /** Amount in integer cents. */
  amountCents: number;
  identificationNumber?: string;
  name: string;
  /** Positions 77-78. Payment Type Code for WEB and TEL. */
  discretionaryData?: string;
  /** Payment-related information for one type 05 addenda record (max 80 characters). */
  addenda?: string;
  /** Full 15-digit trace number. If omitted, ODFI identification + running sequence is used. */
  traceNumber?: string;
}

export interface NachaBatchSpec {
  /** If omitted, derived from the entries: 220 credits only, 225 debits only, 200 mixed. */
  serviceClassCode?: '200' | '220' | '225';
  companyName: string;
  companyDiscretionaryData?: string;
  /** Up to ten characters; banks normally assign exactly ten. */
  companyIdentification: string;
  secCode: string;
  companyEntryDescription: string;
  companyDescriptiveDate?: string;
  /** YYMMDD. */
  effectiveEntryDate: string;
  /** Normally left blank; kept so that parsed files can be reproduced. */
  settlementDate?: string;
  originatorStatusCode?: string;
  /** First eight digits of the ODFI routing number. */
  odfiIdentification: string;
  /** If omitted, batches are numbered 1, 2, 3... */
  batchNumber?: number;
  entries: NachaEntrySpec[];
}

export interface NachaFileSpec {
  /** Nine-digit routing number (a leading blank is added) or the full ten characters. */
  immediateDestination: string;
  /** Nine digits (a leading blank is added) or the full ten characters. */
  immediateOrigin: string;
  immediateDestinationName?: string;
  immediateOriginName?: string;
  referenceCode?: string;
  /** YYMMDD. */
  fileCreationDate: string;
  /** HHMM, or omitted for blank. */
  fileCreationTime?: string;
  /** A-Z or 0-9. Defaults to "A". */
  fileIdModifier?: string;
  batches: NachaBatchSpec[];
}

export interface GenerateOptions {
  /** Line ending between records. Default "LF". */
  lineEnding?: 'LF' | 'CRLF';
  /** Fill the last block with records of 94 nines. Default true. */
  padBlocks?: boolean;
  /** End the file with a line ending. Default true. */
  finalNewline?: boolean;
}

export interface SpecError {
  /** Where the problem is, e.g. "batches[0].entries[3].routingNumber". */
  readonly path: string;
  readonly message: string;
}

export type GenerateResult =
  | { readonly ok: true; readonly text: string; readonly records: string[] }
  | { readonly ok: false; readonly errors: SpecError[] };

/** Expand a 9-character value to the 10-character header form with a leading blank. */
function tenCharacter(value: string): string {
  return value.length === 9 ? ` ${value}` : value;
}

function build(layout: RecordLayout, values: Record<string, string>): string {
  let out = '';
  for (const def of layout.fields) {
    const raw = def.literal ?? values[def.key] ?? '';
    if (raw.length > def.length) {
      // validateSpec guarantees this cannot happen; fail loudly if it ever does.
      throw new RangeError(`${layout.name}: value "${raw}" does not fit ${def.name} (${def.length})`);
    }
    out += def.format === 'numeric' ? raw.padStart(def.length, '0') : raw.padEnd(def.length, ' ');
  }
  if (out.length !== RECORD_LENGTH) {
    throw new RangeError(`${layout.name}: built ${out.length} characters instead of ${RECORD_LENGTH}`);
  }
  return out;
}

/** Check a specification without generating anything. */
export function validateSpec(spec: NachaFileSpec): SpecError[] {
  const errors: SpecError[] = [];
  const err = (path: string, message: string): void => {
    errors.push({ path, message });
  };
  const text = (path: string, value: string | undefined, max: number, required: boolean, label: string): void => {
    const v = value ?? '';
    if (required && v.trim() === '') err(path, `${label} is required.`);
    if (v.length > max) err(path, `${label} is ${v.length} characters; the maximum is ${max}.`);
    if (!isPrintableAscii(v)) err(path, `${label} contains characters outside printable ASCII.`);
  };

  const dest = tenCharacter(spec.immediateDestination ?? '');
  if (!/^[ \d]\d{9}$/.test(dest)) {
    err('immediateDestination', 'Immediate Destination must be a nine-digit routing number.');
  } else if (!isValidRoutingNumber(dest.slice(1))) {
    err('immediateDestination', `Immediate Destination ${dest.slice(1)} fails the routing number check digit test.`);
  }
  const origin = tenCharacter(spec.immediateOrigin ?? '');
  if (origin.length !== 10 || origin.trim() === '' || !isPrintableAscii(origin) || /\s/.test(origin.slice(1))) {
    err('immediateOrigin', 'Immediate Origin must be nine digits or a ten-character identifier with no spaces.');
  }
  text('immediateDestinationName', spec.immediateDestinationName, 23, false, 'Immediate Destination Name');
  text('immediateOriginName', spec.immediateOriginName, 23, false, 'Immediate Origin Name');
  text('referenceCode', spec.referenceCode, 8, false, 'Reference Code');
  if (!parseYYMMDD(spec.fileCreationDate ?? '')) {
    err('fileCreationDate', 'File Creation Date must be a valid date in YYMMDD format.');
  }
  if (spec.fileCreationTime !== undefined && spec.fileCreationTime.trim() !== '' && !isValidHHMM(spec.fileCreationTime)) {
    err('fileCreationTime', 'File Creation Time must be a valid time in HHMM format.');
  }
  if (!/^[A-Z0-9]$/.test(spec.fileIdModifier ?? 'A')) {
    err('fileIdModifier', 'File ID Modifier must be one upper-case letter A-Z or digit 0-9.');
  }
  if (!Array.isArray(spec.batches) || spec.batches.length === 0) {
    err('batches', 'A file needs at least one batch.');
    return errors;
  }
  if (spec.batches.length > 999_999) err('batches', 'A file can hold at most 999,999 batches.');

  const traces = new Set<string>();
  let fileDebit = 0;
  let fileCredit = 0;
  let fileEntryAddenda = 0;
  let previousBatchNumber = 0;

  spec.batches.forEach((batch, b) => {
    const p = `batches[${b}]`;
    text(`${p}.companyName`, batch.companyName, 16, true, 'Company Name');
    text(`${p}.companyDiscretionaryData`, batch.companyDiscretionaryData, 20, false, 'Company Discretionary Data');
    const companyId = batch.companyIdentification ?? '';
    if (companyId.trim() === '' || companyId.length > 10 || companyId.startsWith(' ') || !isPrintableAscii(companyId)) {
      err(`${p}.companyIdentification`, 'Company Identification is required, at most ten characters, and must not start with a space.');
    }
    if (!isGeneratableSecCode(batch.secCode)) {
      err(`${p}.secCode`, `SEC code "${batch.secCode}" cannot be generated. Supported: PPD, CCD, WEB, TEL.`);
    }
    text(`${p}.companyEntryDescription`, batch.companyEntryDescription, 10, true, 'Company Entry Description');
    text(`${p}.companyDescriptiveDate`, batch.companyDescriptiveDate, 6, false, 'Company Descriptive Date');
    if (!parseYYMMDD(batch.effectiveEntryDate ?? '')) {
      err(`${p}.effectiveEntryDate`, 'Effective Entry Date must be a valid date in YYMMDD format.');
    }
    if (batch.settlementDate !== undefined && !/^(\d{3}| {3}|)$/.test(batch.settlementDate)) {
      err(`${p}.settlementDate`, 'Settlement Date must be three digits or blank.');
    }
    if (!/^[012]$/.test(batch.originatorStatusCode ?? '1')) {
      err(`${p}.originatorStatusCode`, 'Originator Status Code must be 0, 1 or 2.');
    }
    const odfi = batch.odfiIdentification ?? '';
    if (!/^\d{8}$/.test(odfi)) {
      err(`${p}.odfiIdentification`, 'Originating DFI Identification must be the first eight digits of the ODFI routing number.');
    }
    const batchNumber = batch.batchNumber ?? b + 1;
    if (!Number.isInteger(batchNumber) || batchNumber < 1 || batchNumber > 9_999_999) {
      err(`${p}.batchNumber`, 'Batch Number must be between 1 and 9999999.');
    } else if (batchNumber <= previousBatchNumber) {
      err(`${p}.batchNumber`, 'Batch Numbers must ascend through the file.');
    } else {
      previousBatchNumber = batchNumber;
    }
    if (!Array.isArray(batch.entries) || batch.entries.length === 0) {
      err(`${p}.entries`, 'A batch needs at least one entry.');
      return;
    }

    let debit = 0;
    let credit = 0;
    let hasCredit = false;
    let hasDebit = false;
    let entryAddenda = 0;
    let previousTrace = '';

    batch.entries.forEach((entry, i) => {
      const q = `${p}.entries[${i}]`;
      const tx = getTransactionCode(entry.transactionCode);
      if (!tx || tx.kind === 'return-noc') {
        err(`${q}.transactionCode`, `Transaction Code "${entry.transactionCode}" is not a valid code for originating an entry.`);
      }
      if (!isValidRoutingNumber(entry.routingNumber ?? '')) {
        err(`${q}.routingNumber`, `Routing number "${entry.routingNumber}" is not nine digits with a correct check digit.`);
      }
      const account = entry.accountNumber ?? '';
      if (account.trim() === '' || account !== account.trim()) {
        err(`${q}.accountNumber`, 'Account number is required and must not start or end with spaces.');
      }
      if (account.length > 17) err(`${q}.accountNumber`, `Account number is ${account.length} characters; the maximum is 17.`);
      if (!isPrintableAscii(account)) err(`${q}.accountNumber`, 'Account number contains characters outside printable ASCII.');

      const amount = entry.amountCents;
      if (!Number.isSafeInteger(amount) || amount < 0) {
        err(`${q}.amountCents`, 'Amount must be a non-negative whole number of cents.');
      } else if (amount > MAX_ENTRY_AMOUNT_CENTS) {
        err(`${q}.amountCents`, 'Amount exceeds 99,999,999.99, the largest value an entry can carry.');
      } else if (tx) {
        if (tx.kind === 'live' && amount === 0) {
          err(`${q}.amountCents`, 'Amount is zero. Only prenotes and zero-dollar entries may have a zero amount.');
        }
        if ((tx.kind === 'prenote' || tx.kind === 'zero-dollar') && amount !== 0) {
          err(`${q}.amountCents`, `Transaction Code ${tx.code} requires an amount of zero.`);
        }
        if (tx.direction === 'credit') {
          credit += amount;
          hasCredit = true;
        } else {
          debit += amount;
          hasDebit = true;
        }
      }
      if (tx && batch.secCode === 'TEL' && tx.direction === 'credit') {
        err(`${q}.transactionCode`, 'TEL batches may contain debits only.');
      }

      text(`${q}.identificationNumber`, entry.identificationNumber, 15, false, 'Identification Number');
      text(`${q}.name`, entry.name, 22, true, 'Name');
      if ((entry.name ?? '').startsWith(' ')) err(`${q}.name`, 'Name must not start with a space.');
      text(`${q}.discretionaryData`, entry.discretionaryData, 2, false, 'Discretionary Data');

      if (entry.addenda !== undefined && entry.addenda !== '') {
        text(`${q}.addenda`, entry.addenda, 80, false, 'Addenda payment information');
        if (batch.secCode === 'TEL') err(`${q}.addenda`, 'TEL entries may not have addenda records.');
        entryAddenda++;
      }
      entryAddenda++;

      if (entry.traceNumber !== undefined) {
        if (!/^\d{15}$/.test(entry.traceNumber)) {
          err(`${q}.traceNumber`, 'Trace Number must be 15 digits.');
        } else {
          if (entry.traceNumber.slice(0, 8) !== odfi) {
            err(`${q}.traceNumber`, 'The first eight digits of the Trace Number must equal the Originating DFI Identification.');
          }
          if (entry.traceNumber <= previousTrace) err(`${q}.traceNumber`, 'Trace Numbers must ascend within a batch.');
          if (traces.has(entry.traceNumber)) err(`${q}.traceNumber`, 'Trace Number is used more than once in the file.');
          traces.add(entry.traceNumber);
          previousTrace = entry.traceNumber;
        }
      } else if (previousTrace !== '') {
        err(`${q}.traceNumber`, 'Give every entry in a batch a Trace Number, or none of them.');
      }
    });

    if (batch.entries.some((e) => e.traceNumber !== undefined) && batch.entries.some((e) => e.traceNumber === undefined)) {
      if (!errors.some((e) => e.path.startsWith(`${p}.entries`) && e.message.startsWith('Give every entry'))) {
        err(`${p}.entries`, 'Give every entry in a batch a Trace Number, or none of them.');
      }
    }
    if (batch.entries.length > 9_999_999) err(`${p}.entries`, 'A batch can hold at most 9,999,999 entries.');
    if (entryAddenda > 999_999) {
      err(`${p}.entries`, 'A batch can hold at most 999,999 entry and addenda records. Split the entries across several batches.');
    }
    if (debit > MAX_TOTAL_AMOUNT_CENTS || credit > MAX_TOTAL_AMOUNT_CENTS) {
      err(`${p}.entries`, 'The batch total exceeds 9,999,999,999.99, the largest value a control record can carry.');
    }
    if (batch.serviceClassCode !== undefined) {
      if (!['200', '220', '225'].includes(batch.serviceClassCode)) {
        err(`${p}.serviceClassCode`, 'Service Class Code must be 200, 220 or 225.');
      } else if (batch.serviceClassCode === '220' && hasDebit) {
        err(`${p}.serviceClassCode`, 'Service Class Code 220 (credits only) cannot be used: the batch contains debits.');
      } else if (batch.serviceClassCode === '225' && hasCredit) {
        err(`${p}.serviceClassCode`, 'Service Class Code 225 (debits only) cannot be used: the batch contains credits.');
      }
    }
    fileDebit += debit;
    fileCredit += credit;
    fileEntryAddenda += entryAddenda;
  });

  if (fileDebit > MAX_TOTAL_AMOUNT_CENTS || fileCredit > MAX_TOTAL_AMOUNT_CENTS) {
    err('batches', 'The file total exceeds 9,999,999,999.99, the largest value the file control record can carry.');
  }
  if (fileEntryAddenda > 99_999_999) err('batches', 'A file can hold at most 99,999,999 entry and addenda records.');
  return errors;
}

export function generateNacha(spec: NachaFileSpec, options: GenerateOptions = {}): GenerateResult {
  const errors = validateSpec(spec);
  if (errors.length > 0) return { ok: false, errors };

  const eol = options.lineEnding === 'CRLF' ? '\r\n' : '\n';
  const records: string[] = [];

  records.push(
    build(FILE_HEADER, {
      immediateDestination: tenCharacter(spec.immediateDestination),
      immediateOrigin: tenCharacter(spec.immediateOrigin),
      fileCreationDate: spec.fileCreationDate,
      fileCreationTime: spec.fileCreationTime ?? '',
      fileIdModifier: spec.fileIdModifier ?? 'A',
      immediateDestinationName: spec.immediateDestinationName ?? '',
      immediateOriginName: spec.immediateOriginName ?? '',
      referenceCode: spec.referenceCode ?? '',
    }),
  );

  let fileHash = 0;
  let fileDebit = 0;
  let fileCredit = 0;
  let fileEntryAddenda = 0;
  let sequence = 0;

  spec.batches.forEach((batch, b) => {
    let hash = 0;
    let debit = 0;
    let credit = 0;
    let entryAddenda = 0;
    const lines: string[] = [];

    for (const entry of batch.entries) {
      sequence++;
      const tx = getTransactionCode(entry.transactionCode)!;
      if (tx.direction === 'credit') credit += entry.amountCents;
      else debit += entry.amountCents;
      const rdfi = entry.routingNumber.slice(0, 8);
      hash = (hash + Number(rdfi)) % ENTRY_HASH_MODULUS;
      const trace = entry.traceNumber ?? batch.odfiIdentification + String(sequence).padStart(7, '0');
      const hasAddenda = entry.addenda !== undefined && entry.addenda !== '';
      lines.push(
        build(ENTRY_DETAIL, {
          transactionCode: entry.transactionCode,
          rdfiIdentification: rdfi,
          checkDigit: entry.routingNumber.slice(8),
          dfiAccountNumber: entry.accountNumber,
          amount: String(entry.amountCents),
          identificationNumber: entry.identificationNumber ?? '',
          individualName: entry.name,
          discretionaryData: entry.discretionaryData ?? '',
          addendaRecordIndicator: hasAddenda ? '1' : '0',
          traceNumber: trace,
        }),
      );
      entryAddenda++;
      if (hasAddenda) {
        lines.push(
          build(ADDENDA, {
            paymentRelatedInformation: entry.addenda!,
            addendaSequenceNumber: '1',
            entryDetailSequenceNumber: trace.slice(8),
          }),
        );
        entryAddenda++;
      }
    }

    const serviceClassCode =
      batch.serviceClassCode ?? (!hasDirection(batch, 'debit') ? '220' : !hasDirection(batch, 'credit') ? '225' : '200');
    const batchNumber = String(batch.batchNumber ?? b + 1);

    records.push(
      build(BATCH_HEADER, {
        serviceClassCode,
        companyName: batch.companyName,
        companyDiscretionaryData: batch.companyDiscretionaryData ?? '',
        companyIdentification: batch.companyIdentification,
        standardEntryClassCode: batch.secCode,
        companyEntryDescription: batch.companyEntryDescription,
        companyDescriptiveDate: batch.companyDescriptiveDate ?? '',
        effectiveEntryDate: batch.effectiveEntryDate,
        settlementDate: batch.settlementDate ?? '',
        originatorStatusCode: batch.originatorStatusCode ?? '1',
        odfiIdentification: batch.odfiIdentification,
        batchNumber,
      }),
    );
    for (const line of lines) records.push(line);
    records.push(
      build(BATCH_CONTROL, {
        serviceClassCode,
        entryAddendaCount: String(entryAddenda),
        entryHash: String(hash),
        totalDebitAmount: String(debit),
        totalCreditAmount: String(credit),
        companyIdentification: batch.companyIdentification,
        messageAuthenticationCode: '',
        reserved: '',
        odfiIdentification: batch.odfiIdentification,
        batchNumber,
      }),
    );

    fileHash = (fileHash + hash) % ENTRY_HASH_MODULUS;
    fileDebit += debit;
    fileCredit += credit;
    fileEntryAddenda += entryAddenda;
  });

  const padBlocks = options.padBlocks ?? true;
  const recordCountBeforePadding = records.length + 1;
  const padding = padBlocks ? computePaddingCount(recordCountBeforePadding) : 0;

  records.push(
    build(FILE_CONTROL, {
      batchCount: String(spec.batches.length),
      blockCount: String(computeBlockCount(recordCountBeforePadding + padding)),
      entryAddendaCount: String(fileEntryAddenda),
      entryHash: String(fileHash),
      totalDebitAmount: String(fileDebit),
      totalCreditAmount: String(fileCredit),
      reserved: '',
    }),
  );
  const nines = '9'.repeat(RECORD_LENGTH);
  for (let i = 0; i < padding; i++) records.push(nines);

  const text = records.join(eol) + ((options.finalNewline ?? true) ? eol : '');
  return { ok: true, text, records };
}

function hasDirection(batch: NachaBatchSpec, direction: 'credit' | 'debit'): boolean {
  return batch.entries.some((e) => getTransactionCode(e.transactionCode)?.direction === direction);
}

/**
 * Convert a parsed file back into a specification, so that
 * parse -> toFileSpec -> generate reproduces the original records.
 * Returns null if the file is structurally incomplete or uses an SEC code or
 * addenda type the generator does not support.
 */
export function toFileSpec(parsed: ParsedFile): NachaFileSpec | null {
  const fh = parsed.fileHeader;
  if (!fh || !parsed.fileControl || parsed.batches.length === 0) return null;
  const batches: NachaBatchSpec[] = [];
  for (const batch of parsed.batches) {
    const h = batch.header;
    if (h.layout !== 'batchHeader' || !batch.control || !isGeneratableSecCode(batch.secCode)) return null;
    const scc = h.fields.serviceClassCode!;
    if (scc !== '200' && scc !== '220' && scc !== '225') return null;
    const entries: NachaEntrySpec[] = [];
    for (const e of batch.entries) {
      if (e.layout !== 'entryDetail' || e.addenda.length > 1) return null;
      const a = e.addenda[0];
      if (a && a.layout !== 'addenda') return null;
      if (!/^\d+$/.test(e.fields.amount!)) return null;
      const entry: NachaEntrySpec = {
        transactionCode: e.fields.transactionCode!,
        routingNumber: e.fields.rdfiIdentification! + e.fields.checkDigit!,
        accountNumber: e.fields.dfiAccountNumber!.trimEnd(),
        amountCents: Number(e.fields.amount),
        identificationNumber: e.fields.identificationNumber!.trimEnd(),
        name: e.fields.individualName!.trimEnd(),
        discretionaryData: e.fields.discretionaryData!.trimEnd(),
        traceNumber: e.fields.traceNumber!,
      };
      if (a) entry.addenda = a.fields.paymentRelatedInformation!.trimEnd();
      entries.push(entry);
    }
    batches.push({
      serviceClassCode: scc,
      companyName: h.fields.companyName!.trimEnd(),
      companyDiscretionaryData: h.fields.companyDiscretionaryData!.trimEnd(),
      companyIdentification: h.fields.companyIdentification!,
      secCode: batch.secCode,
      companyEntryDescription: h.fields.companyEntryDescription!.trimEnd(),
      companyDescriptiveDate: h.fields.companyDescriptiveDate!.trimEnd(),
      effectiveEntryDate: h.fields.effectiveEntryDate!,
      settlementDate: h.fields.settlementDate!,
      originatorStatusCode: h.fields.originatorStatusCode!,
      odfiIdentification: h.fields.odfiIdentification!,
      batchNumber: Number(h.fields.batchNumber),
      entries,
    });
  }
  return {
    immediateDestination: fh.fields.immediateDestination!,
    immediateOrigin: fh.fields.immediateOrigin!,
    immediateDestinationName: fh.fields.immediateDestinationName!.trimEnd(),
    immediateOriginName: fh.fields.immediateOriginName!.trimEnd(),
    referenceCode: fh.fields.referenceCode!.trimEnd(),
    fileCreationDate: fh.fields.fileCreationDate!,
    fileCreationTime: fh.fields.fileCreationTime!.trim(),
    fileIdModifier: fh.fields.fileIdModifier!,
    batches,
  };
}
