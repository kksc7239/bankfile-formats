/**
 * NACHA validator.
 *
 * validateNacha never throws on bad input: every problem becomes a Finding
 * with a severity, a location and a suggested fix.
 *
 * Severity policy
 * - error:   the NACHA format requires this; an ACH Operator or bank is
 *            expected to reject the entry, batch or file.
 * - warning: either the format allows it but it is likely a mistake, or the
 *            format does not require it but many banks do (basis
 *            "bank-practice").
 * - info:    a note, including what this tool did not check.
 */

import { getSecCode, getServiceClassCode, getTransactionCode, getAddendaTypeCode } from './codes.js';
import { ALL_LAYOUTS, BLOCKING_FACTOR, RECORD_LENGTH } from './fields.js';
import { fieldFinding, makeFinding, sortFindings } from './findings.js';
import {
  compareDates,
  computeBlockCount,
  dayOfWeek,
  ENTRY_HASH_MODULUS,
  formatCentsGrouped,
  isValidHHMM,
  parseYYMMDD,
  toIsoDate,
  type CalendarDate,
} from './format.js';
import { parseNacha } from './parse.js';
import { computeCheckDigit, isValidRoutingNumber } from './routing.js';
import type {
  BatchSummary,
  FileSummary,
  Finding,
  ParsedBatch,
  ParsedFile,
  ParsedRecord,
  ValidationResult,
} from './types.js';

export interface ValidateOptions {
  /** "Today" for date plausibility checks. Defaults to the local date. */
  readonly today?: CalendarDate;
}

const DIGITS = /^\d+$/;

function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

/** Numeric value of a field, or null if it is not all digits. */
function num(record: ParsedRecord, key: string): number | null {
  const v = record.fields[key];
  return v !== undefined && DIGITS.test(v) ? Number(v) : null;
}

function localToday(): CalendarDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

function isoOrRaw(yymmdd: string | undefined): string {
  if (yymmdd === undefined) return '';
  const d = parseYYMMDD(yymmdd);
  return d ? toIsoDate(d) : yymmdd.trim();
}

export function validateNacha(input: string | ParsedFile, options: ValidateOptions = {}): ValidationResult {
  const parsed = typeof input === 'string' ? parseNacha(input) : input;
  const today = options.today ?? localToday();
  const out: Finding[] = [...parsed.findings];

  /** Format checks driven by the field definitions. */
  const checkFormats = (record: ParsedRecord, skip?: string): void => {
    for (const def of ALL_LAYOUTS[record.layout].fields) {
      if (def.key === skip) continue;
      // A record that is too short is reported once, as RECORD_LENGTH. The
      // fields that fall off its end are not reported again as badly formatted.
      if (record.text.length < def.end) continue;
      const value = record.fields[def.key]!;
      if (def.literal !== undefined) {
        if (value !== def.literal && def.key !== 'recordTypeCode') {
          out.push(
            fieldFinding(record, def.key, {
              code: 'FIXED_VALUE',
              severity: 'error',
              message: `${def.name} must be "${def.literal}" but is "${value}".`,
              fix: `Set positions ${def.start}-${def.end} to "${def.literal}".`,
            }),
          );
        }
        continue;
      }
      if (def.format === 'numeric' && !DIGITS.test(value)) {
        const hasSpaces = /^[\d ]+$/.test(value);
        out.push(
          fieldFinding(record, def.key, {
            code: 'FIELD_NOT_NUMERIC',
            severity: 'error',
            message: hasSpaces
              ? `${def.name} is a numeric field but contains spaces. Numeric fields are right-justified and filled with zeros, not spaces.`
              : `${def.name} is a numeric field but contains characters other than digits.`,
            fix: hasSpaces
              ? `Fill positions ${def.start}-${def.end} with digits, using leading zeros (for example "${'0'.repeat(Math.max(def.length - 2, 0))}${def.length >= 2 ? '42' : '4'}").`
              : `Put only digits in positions ${def.start}-${def.end}. If the value looks shifted, a field earlier in the record has the wrong length.`,
          }),
        );
      } else if (def.format === 'blank' && !isBlank(value)) {
        out.push(
          fieldFinding(record, def.key, {
            code: 'RESERVED_NOT_BLANK',
            severity: 'warning',
            message: `Positions ${def.start}-${def.end} are reserved and should be blank.`,
            fix: 'Fill the reserved positions with spaces.',
          }),
        );
      }
    }
  };

  const notLeftJustified = (record: ParsedRecord, key: string): void => {
    const value = record.fields[key]!;
    if (value.startsWith(' ') && !isBlank(value)) {
      const def = ALL_LAYOUTS[record.layout].fields.find((f) => f.key === key)!;
      out.push(
        fieldFinding(record, key, {
          code: 'NOT_LEFT_JUSTIFIED',
          severity: 'warning',
          message: `${def.name} starts with a space. Alphanumeric fields are left-justified and filled with spaces on the right.`,
          fix: `Move the value to start at position ${def.start} and pad with spaces on the right.`,
        }),
      );
    }
  };

  /* ------------------------------ File header ------------------------------ */

  const fh = parsed.fileHeader;
  let creationDate: CalendarDate | null = null;
  if (fh) {
    checkFormats(fh);

    const dest = fh.fields.immediateDestination!;
    if (!/^[ \d]\d{9}$/.test(dest)) {
      out.push(
        fieldFinding(fh, 'immediateDestination', {
          code: 'IMMEDIATE_DESTINATION_FORMAT',
          severity: 'error',
          message:
            'Immediate Destination must be a blank followed by the nine-digit routing number of the bank or ACH Operator receiving the file (or ten digits where a bank asks for a leading zero).',
          fix: 'Put a space in position 4 and the nine-digit routing number in positions 5-13. Use the value from your bank’s file specification.',
        }),
      );
    } else {
      if (!isValidRoutingNumber(dest.slice(1))) {
        out.push(
          fieldFinding(fh, 'immediateDestination', {
            code: 'IMMEDIATE_DESTINATION_CHECK_DIGIT',
            severity: 'warning',
            message: `The routing number in Immediate Destination ("${dest.slice(1)}") fails the routing number check digit test, so it is probably mistyped.`,
            fix: 'Compare the value with the Immediate Destination given in your bank’s file specification.',
          }),
        );
      }
      if (dest.charAt(0) !== ' ') {
        out.push(
          fieldFinding(fh, 'immediateDestination', {
            code: 'IMMEDIATE_DESTINATION_LEADING_DIGIT',
            severity: 'warning',
            basis: 'bank-practice',
            message: `Position 4 is "${dest.charAt(0)}" rather than a blank. The NACHA format specifies a blank before the routing number; some banks ask for a zero instead, and others reject anything but a blank.`,
            fix: 'Use exactly what your bank’s file specification shows for Immediate Destination.',
          }),
        );
      }
    }

    const origin = fh.fields.immediateOrigin!;
    if (isBlank(origin)) {
      out.push(
        fieldFinding(fh, 'immediateOrigin', {
          code: 'IMMEDIATE_ORIGIN_MISSING',
          severity: 'error',
          message: 'Immediate Origin is blank. It identifies the sender of the file and is mandatory.',
          fix: 'Enter the ten-character value your bank assigned: usually a space followed by a nine-digit routing number, or a ten-digit company ID.',
        }),
      );
    } else if (/^0{10}$/.test(origin) || /^ 0{9}$/.test(origin)) {
      out.push(
        fieldFinding(fh, 'immediateOrigin', {
          code: 'IMMEDIATE_ORIGIN_ZEROS',
          severity: 'warning',
          basis: 'bank-practice',
          message:
            'Immediate Origin is all zeros. A few banks ask for this and fill in the real value themselves; most reject it.',
          fix: 'Confirm with your bank’s file specification that zeros are expected, otherwise enter the assigned value.',
        }),
      );
    } else if (!/^[ \d]\d{9}$/.test(origin) && (origin.endsWith(' ') || /\s/.test(origin.trim()))) {
      out.push(
        fieldFinding(fh, 'immediateOrigin', {
          code: 'IMMEDIATE_ORIGIN_FORMAT',
          severity: 'warning',
          message:
            'Immediate Origin does not fill its ten positions in the usual way: a blank followed by nine digits, or a ten-character identifier.',
          fix: 'If your value has nine digits, put a space in position 14 and the digits in positions 15-23. Use the value from your bank’s file specification.',
        }),
      );
    }

    creationDate = parseYYMMDD(fh.fields.fileCreationDate!);
    if (!creationDate && DIGITS.test(fh.fields.fileCreationDate!)) {
      out.push(
        fieldFinding(fh, 'fileCreationDate', {
          code: 'INVALID_DATE',
          severity: 'error',
          message: `File Creation Date "${fh.fields.fileCreationDate}" is not a valid date in YYMMDD format.`,
          fix: 'Write the date as two-digit year, month, day: 15 January 2027 is 270115.',
        }),
      );
    }

    const time = fh.fields.fileCreationTime!;
    if (!isBlank(time) && !isValidHHMM(time)) {
      out.push(
        fieldFinding(fh, 'fileCreationTime', {
          code: 'INVALID_TIME',
          severity: 'error',
          message: `File Creation Time "${time}" is not a valid 24-hour time in HHMM format.`,
          fix: 'Write the time as HHMM (for example 0930 or 1745), or leave the field blank.',
        }),
      );
    }

    const modifier = fh.fields.fileIdModifier!;
    if (!/^[A-Z0-9]$/.test(modifier)) {
      out.push(
        fieldFinding(fh, 'fileIdModifier', {
          code: 'FILE_ID_MODIFIER',
          severity: 'error',
          message: `File ID Modifier must be an upper-case letter A-Z or a digit 0-9, but is "${modifier}".`,
          fix: 'Use "A" for the first file of the day, "B" for the second, and so on.',
        }),
      );
    }

    if (isBlank(fh.fields.immediateDestinationName)) {
      out.push(
        fieldFinding(fh, 'immediateDestinationName', {
          code: 'DESTINATION_NAME_BLANK',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'Immediate Destination Name is blank. The format lists it as optional, but most banks require a specific value, usually the bank’s name.',
          fix: 'Enter the name given in your bank’s file specification.',
        }),
      );
    } else {
      notLeftJustified(fh, 'immediateDestinationName');
    }
    if (isBlank(fh.fields.immediateOriginName)) {
      out.push(
        fieldFinding(fh, 'immediateOriginName', {
          code: 'ORIGIN_NAME_BLANK',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'Immediate Origin Name is blank. The format lists it as optional, but most banks expect your company name here.',
          fix: 'Enter your company name, or the value given in your bank’s file specification.',
        }),
      );
    } else {
      notLeftJustified(fh, 'immediateOriginName');
    }
  }

  /* -------------------------------- Batches -------------------------------- */

  const seenTraces = new Set<string>();
  const batchSummaries: BatchSummary[] = [];
  let fileEntryAddendaCount = 0;
  let fileEntryCount = 0;
  let fileAddendaCount = 0;
  let fileHash = 0;
  let fileDebit = 0;
  let fileCredit = 0;
  let fileTotalsComputable = true;
  let fileHasAdv = false;
  let previousBatchNumber: number | null = null;
  let duplicateTraceCount = 0;
  let duplicateTraceFirst: ParsedRecord | null = null as ParsedRecord | null;

  parsed.batches.forEach((batch: ParsedBatch, batchIndex: number) => {
    const h = batch.header;
    const isIat = h.layout === 'iatBatchHeader';
    const sec = batch.secCode;
    const secDef = getSecCode(sec);
    const isAdv = sec === 'ADV';
    if (isAdv) fileHasAdv = true;

    // Returns, notifications of change and other non-monetary batches carry
    // no settlement intent, so their Effective Entry Date may be blank or zeros.
    const effRaw = h.fields.effectiveEntryDate!;
    const isReturnBatch =
      sec === 'COR' ||
      batch.entries.some((e) =>
        e.addenda.some((a) => a.fields.addendaTypeCode === '98' || a.fields.addendaTypeCode === '99'),
      );
    const fullyValidated = secDef?.support === 'generate' && !isReturnBatch;
    const effectiveDateOptional = !fullyValidated && (isBlank(effRaw) || /^0+$/.test(effRaw));
    checkFormats(h, effectiveDateOptional ? 'effectiveEntryDate' : undefined);

    if (!secDef) {
      const upper = getSecCode(sec.toUpperCase());
      out.push(
        fieldFinding(h, 'standardEntryClassCode', {
          code: 'UNKNOWN_SEC_CODE',
          severity: 'error',
          message: upper
            ? `Standard Entry Class Code "${sec}" must be upper case ("${upper.code}").`
            : `"${sec}" is not a Standard Entry Class Code. Common codes are PPD, CCD, WEB and TEL.`,
          fix: 'Enter the three-letter SEC code in upper case in positions 51-53.',
        }),
      );
    } else if (secDef.support === 'recognised') {
      out.push(
        fieldFinding(h, 'standardEntryClassCode', {
          code: 'SEC_NOT_FULLY_VALIDATED',
          severity: 'info',
          basis: 'tool',
          message:
            sec === 'IAT'
              ? 'This is an IAT (International ACH Transaction) batch. IAT is recognised but not fully validated: record order, counts, entry hash, totals, routing check digits and trace numbers are checked, but the IAT-specific fields and the seven mandatory IAT addenda records are not.'
              : 'This is an ADV (Automated Accounting Advice) batch. ADV is recognised but not validated: its entry and control records use a different layout, so their contents and totals are not checked.',
          fix: 'Have this batch checked by your bank or by software that fully supports this SEC code.',
        }),
      );
    } else if (secDef.support === 'structure') {
      out.push(
        fieldFinding(h, 'standardEntryClassCode', {
          code: 'SEC_NOT_FULLY_VALIDATED',
          severity: 'info',
          basis: 'tool',
          message: `This is a ${sec} (${secDef.name}) batch. ${sec} is recognised but not fully validated: record order, counts, entry hash, totals, routing check digits and trace numbers are checked, but rules specific to ${sec} entries are not.`,
          fix: 'Nothing to fix. Have SEC-specific fields checked by your bank or by software that fully supports this SEC code.',
        }),
      );
    }

    const scc = h.fields.serviceClassCode!;
    const sccDef = getServiceClassCode(scc);
    if (DIGITS.test(scc) && !sccDef) {
      out.push(
        fieldFinding(h, 'serviceClassCode', {
          code: 'INVALID_SERVICE_CLASS_CODE',
          severity: 'error',
          message: `Service Class Code "${scc}" is not valid. Use 200 (mixed debits and credits), 220 (credits only) or 225 (debits only).`,
          fix: 'Set positions 2-4 to 200, 220 or 225, and use the same value in the Batch Control record.',
        }),
      );
    }

    if (!isIat) {
      if (isBlank(h.fields.companyName)) {
        out.push(
          fieldFinding(h, 'companyName', {
            code: 'COMPANY_NAME_BLANK',
            severity: 'error',
            message: 'Company Name is blank. It is mandatory and is what receivers see on their statements.',
            fix: 'Enter the originating company’s name (up to 16 characters) starting at position 5.',
          }),
        );
      } else {
        notLeftJustified(h, 'companyName');
      }
    }

    const companyId = h.fields.companyIdentification!;
    if (isBlank(companyId)) {
      out.push(
        fieldFinding(h, 'companyIdentification', {
          code: 'COMPANY_ID_BLANK',
          severity: 'error',
          message: 'Company Identification is blank. It is mandatory.',
          fix: 'Enter the ten-character company ID assigned by your bank, commonly "1" followed by your nine-digit tax ID.',
        }),
      );
    } else if (/^0+$/.test(companyId.trim())) {
      out.push(
        fieldFinding(h, 'companyIdentification', {
          code: 'COMPANY_ID_ZEROS',
          severity: 'warning',
          basis: 'bank-practice',
          message:
            'Company Identification is all zeros. A few banks ask for this and fill in the real value themselves; ACH Operators reject a batch whose company ID is all zeros.',
          fix: 'Confirm with your bank’s file specification that zeros are expected, otherwise enter the assigned company ID.',
        }),
      );
    } else if (!isIat && companyId.trim().length !== 10) {
      out.push(
        fieldFinding(h, 'companyIdentification', {
          code: 'COMPANY_ID_LENGTH',
          severity: 'warning',
          basis: 'bank-practice',
          message: `Company Identification has ${companyId.trim().length} characters. Banks normally assign a ten-character ID, commonly "1" followed by the nine-digit tax ID.`,
          fix: 'Check the company ID in your bank’s file specification. A leading "1" or a leading digit may be missing.',
        }),
      );
    }

    if (isBlank(h.fields.companyEntryDescription)) {
      out.push(
        fieldFinding(h, 'companyEntryDescription', {
          code: 'ENTRY_DESCRIPTION_BLANK',
          severity: 'error',
          message: 'Company Entry Description is blank. It is mandatory and tells the receiver what the payment is for.',
          fix: 'Enter a short description such as PAYROLL or VENDOR PMT (up to 10 characters) starting at position 54.',
        }),
      );
    } else {
      notLeftJustified(h, 'companyEntryDescription');
    }

    const eff = parseYYMMDD(effRaw);
    if (!eff) {
      if (DIGITS.test(effRaw) && !effectiveDateOptional) {
        out.push(
          fieldFinding(h, 'effectiveEntryDate', {
            code: 'INVALID_DATE',
            severity: 'error',
            message: `Effective Entry Date "${effRaw}" is not a valid date in YYMMDD format.`,
            fix: 'Write the date as two-digit year, month, day: 15 January 2027 is 270115.',
          }),
        );
      }
    } else {
      const dow = dayOfWeek(eff);
      if (dow === 0 || dow === 6) {
        out.push(
          fieldFinding(h, 'effectiveEntryDate', {
            code: 'EFFECTIVE_DATE_WEEKEND',
            severity: 'warning',
            message: `Effective Entry Date ${toIsoDate(eff)} is a ${dow === 6 ? 'Saturday' : 'Sunday'}. ACH entries settle only on banking days, so the entries would settle on the next banking day or the bank may reject the batch.`,
            fix: 'Use a banking day (Monday to Friday, excluding Federal Reserve holidays).',
          }),
        );
      }
      if (creationDate && compareDates(eff, creationDate) < 0) {
        out.push(
          fieldFinding(h, 'effectiveEntryDate', {
            code: 'EFFECTIVE_DATE_BEFORE_CREATION',
            severity: 'warning',
            message: `Effective Entry Date ${toIsoDate(eff)} is earlier than the File Creation Date ${toIsoDate(creationDate)}. Entries cannot settle before the file exists; the ACH Operator would settle them on the next available banking day, and many banks reject the batch.`,
            fix: 'Set the Effective Entry Date to the banking day on which you want the entries to settle.',
          }),
        );
      } else if (compareDates(eff, today) < 0) {
        out.push(
          fieldFinding(h, 'effectiveEntryDate', {
            code: 'EFFECTIVE_DATE_PAST',
            severity: 'warning',
            message: `Effective Entry Date ${toIsoDate(eff)} is in the past. If this file has not been sent yet, the entries would settle on the next available banking day, and many banks reject a stale date.`,
            fix: 'If the file is still to be sent, set the Effective Entry Date to a future banking day.',
          }),
        );
      }
    }

    if (!isBlank(h.fields.settlementDate)) {
      out.push(
        fieldFinding(h, 'settlementDate', {
          code: 'SETTLEMENT_DATE_PRESENT',
          severity: 'info',
          message:
            'Settlement Date is filled in. This field is inserted by the ACH Operator, so the file looks like one received from a bank rather than one prepared for sending.',
          fix: 'If you are preparing this file for origination, leave positions 76-78 blank.',
        }),
      );
    }

    const osc = h.fields.originatorStatusCode!;
    if (!/^[012]$/.test(osc)) {
      out.push(
        fieldFinding(h, 'originatorStatusCode', {
          code: 'ORIGINATOR_STATUS_CODE',
          severity: 'error',
          message: `Originator Status Code "${osc}" is not valid. Files prepared by an originator use "1".`,
          fix: 'Set position 79 to "1".',
        }),
      );
    }

    const batchNumber = num(h, 'batchNumber');
    if (batchNumber !== null) {
      if (previousBatchNumber !== null && batchNumber <= previousBatchNumber) {
        out.push(
          fieldFinding(h, 'batchNumber', {
            code: 'BATCH_NUMBER_NOT_ASCENDING',
            severity: 'error',
            message: `Batch Number ${batchNumber} is not higher than the previous batch’s number (${previousBatchNumber}). Batch numbers must ascend through the file.`,
            fix: 'Number the batches 0000001, 0000002, 0000003 and so on, and use the same number in each Batch Control record.',
          }),
        );
      } else if (batchNumber !== batchIndex + 1) {
        out.push(
          fieldFinding(h, 'batchNumber', {
            code: 'BATCH_NUMBER_NOT_SEQUENTIAL',
            severity: 'warning',
            basis: 'bank-practice',
            message: `This is batch ${batchIndex + 1} in the file but its Batch Number is ${batchNumber}. The format only requires ascending numbers; many banks expect 1, 2, 3 with no gaps.`,
            fix: 'Number the batches 0000001, 0000002, 0000003 and so on.',
          }),
        );
      }
      previousBatchNumber = batchNumber;
    }

    if (batch.entries.length === 0) {
      out.push(
        makeFinding({
          code: 'EMPTY_BATCH',
          severity: 'error',
          line: h.line,
          recordType: 'Batch Header (5)',
          message: 'This batch contains no Entry Detail (6) records.',
          fix: 'Remove the empty batch (its header and control record) or add its entries.',
        }),
      );
    }

    /* ------------------------------- Entries ------------------------------- */

    if (isReturnBatch && sec !== 'COR') {
      out.push(
        makeFinding({
          code: 'RETURN_BATCH_NOT_FULLY_VALIDATED',
          severity: 'info',
          basis: 'tool',
          line: h.line,
          recordType: 'Batch Header (5)',
          message:
            'This batch contains return or notification-of-change addenda (type 98 or 99). Returns are recognised but not fully validated: counts, entry hash and totals are checked, but the return addenda and trace number rules are not.',
          fix: 'Nothing to fix. This looks like a file received from your bank rather than one prepared for sending.',
        }),
      );
    }

    let entryAddendaCount = 0;
    let addendaCount = 0;
    let hash = 0;
    let debit = 0;
    let credit = 0;
    let totalsComputable = !isAdv;
    let hasCredit = false;
    let hasDebit = false;
    let previousTrace: string | null = null;
    const odfi = h.fields.odfiIdentification!;

    for (const e of batch.entries) {
      entryAddendaCount += 1 + e.addenda.length;
      addendaCount += e.addenda.length;
      if (isAdv) continue;

      checkFormats(e);

      const txCode = e.fields.transactionCode!;
      const txDef = getTransactionCode(txCode);
      const amount = num(e, 'amount');
      if (!txDef) {
        if (DIGITS.test(txCode)) {
          out.push(
            fieldFinding(e, 'transactionCode', {
              code: 'INVALID_TRANSACTION_CODE',
              severity: 'error',
              message: `Transaction Code "${txCode}" is not valid. Common codes: 22 checking credit, 27 checking debit, 32 savings credit, 37 savings debit.`,
              fix: 'Set positions 2-3 to a valid transaction code for the account type and direction of this entry.',
            }),
          );
        }
        totalsComputable = false;
      } else {
        if (txDef.direction === 'credit') hasCredit = true;
        else hasDebit = true;
        if (amount !== null) {
          if (txDef.direction === 'credit') credit += amount;
          else debit += amount;
        } else {
          totalsComputable = false;
        }

        if (sccDef && !isReturnBatch && !sccDef.allows.includes(txDef.direction)) {
          out.push(
            fieldFinding(e, 'transactionCode', {
              code: 'SERVICE_CLASS_MISMATCH',
              severity: 'error',
              message: `Transaction Code ${txCode} is a ${txDef.direction}, but the batch’s Service Class Code ${scc} allows ${sccDef.allows[0]}s only.`,
              fix: `Change the Service Class Code to 200 (mixed) in both the Batch Header and the Batch Control, or move this entry to a ${txDef.direction === 'credit' ? 'credit' : 'debit'} batch.`,
            }),
          );
        }

        if (amount !== null && !isReturnBatch) {
          if ((txDef.kind === 'prenote' || txDef.kind === 'zero-dollar') && amount !== 0) {
            out.push(
              fieldFinding(e, 'amount', {
                code: 'PRENOTE_AMOUNT',
                severity: 'error',
                message: `Transaction Code ${txCode} is a ${txDef.kind === 'prenote' ? 'prenotification' : 'zero-dollar entry'}, which must have an amount of zero, but the amount is ${formatCentsGrouped(amount)}.`,
                fix: 'Set the amount to 0000000000, or change the transaction code to a live code (for example 22 or 27) if this is a real payment.',
              }),
            );
          } else if (txDef.kind === 'live' && amount === 0 && fullyValidated) {
            out.push(
              fieldFinding(e, 'amount', {
                code: 'ZERO_AMOUNT',
                severity: 'error',
                message: `The amount is zero but Transaction Code ${txCode} is a live ${txDef.direction}. Only prenotifications and zero-dollar remittance entries may have a zero amount.`,
                fix: 'Enter the amount in cents, right-justified with leading zeros, or remove the entry. For a prenote use the prenote transaction code (for example 23 or 28).',
              }),
            );
          }
        }

        const isReversal = h.fields.companyEntryDescription!.trim().toUpperCase() === 'REVERSAL';
        if (sec === 'TEL' && txDef.direction === 'credit' && !isReturnBatch && !isReversal) {
          out.push(
            fieldFinding(e, 'transactionCode', {
              code: 'SEC_DIRECTION',
              severity: 'error',
              message: `Transaction Code ${txCode} is a credit, but TEL batches may contain debits only.`,
              fix: 'Use a debit transaction code (27 or 37), or use a different SEC code for credits (PPD for consumers, CCD for businesses).',
            }),
          );
        }
      }

      const rdfi = e.fields.rdfiIdentification!;
      const checkDigit = e.fields.checkDigit!;
      if (DIGITS.test(rdfi)) {
        hash = (hash + Number(rdfi)) % ENTRY_HASH_MODULUS;
        if (DIGITS.test(checkDigit)) {
          const expected = computeCheckDigit(rdfi);
          if (String(expected) !== checkDigit) {
            out.push(
              makeFinding({
                code: 'ROUTING_CHECK_DIGIT',
                severity: 'error',
                line: e.line,
                recordType: 'Entry Detail (6)',
                field: 'Receiving DFI Identification and Check Digit',
                start: 4,
                end: 12,
                value: rdfi + checkDigit,
                message: `Routing number ${rdfi}${checkDigit} fails the check digit test: for the first eight digits ${rdfi} the ninth digit should be ${expected}, not ${checkDigit}. At least one digit is wrong.`,
                fix: 'Re-check the receiver’s nine-digit routing number against the source document. Do not simply replace the last digit: the error may be in any position.',
              }),
            );
          }
        }
      } else {
        totalsComputable = false;
      }

      if (fullyValidated || e.layout === 'ctxEntryDetail') {
        if (isBlank(e.fields.dfiAccountNumber)) {
          out.push(
            fieldFinding(e, 'dfiAccountNumber', {
              code: 'ACCOUNT_NUMBER_BLANK',
              severity: 'error',
              message: 'DFI Account Number is blank. Without it the receiving bank cannot post the entry and will return it.',
              fix: 'Enter the receiver’s account number starting at position 13, padded with spaces on the right.',
            }),
          );
        } else {
          notLeftJustified(e, 'dfiAccountNumber');
        }
        if (isBlank(e.fields.individualName)) {
          out.push(
            fieldFinding(e, 'individualName', {
              code: 'NAME_BLANK',
              severity: 'error',
              message: 'The receiver’s name is blank. It is required for this type of entry.',
              fix: `Enter the receiver’s name starting at position ${e.layout === 'ctxEntryDetail' ? 59 : 55}.`,
            }),
          );
        } else {
          notLeftJustified(e, 'individualName');
        }
      }

      /* Addenda */
      const indicator = e.fields.addendaRecordIndicator!;
      if (DIGITS.test(indicator) && indicator !== '0' && indicator !== '1') {
        out.push(
          fieldFinding(e, 'addendaRecordIndicator', {
            code: 'ADDENDA_INDICATOR_VALUE',
            severity: 'error',
            message: `Addenda Record Indicator must be 0 or 1, but is "${indicator}".`,
            fix: 'Set position 79 to 1 if an addenda record follows this entry, otherwise 0.',
          }),
        );
      } else if (indicator === '1' && e.addenda.length === 0) {
        out.push(
          fieldFinding(e, 'addendaRecordIndicator', {
            code: 'ADDENDA_INDICATOR_MISMATCH',
            severity: 'error',
            message: 'Addenda Record Indicator is 1, but no Addenda (7) record follows this entry.',
            fix: 'Set position 79 to 0, or add the missing addenda record directly after this entry.',
          }),
        );
      } else if (indicator === '0' && e.addenda.length > 0) {
        out.push(
          fieldFinding(e, 'addendaRecordIndicator', {
            code: 'ADDENDA_INDICATOR_MISMATCH',
            severity: 'error',
            message: `Addenda Record Indicator is 0, but ${e.addenda.length} Addenda (7) record(s) follow this entry.`,
            fix: 'Set position 79 to 1, or remove the addenda record(s).',
          }),
        );
      }

      if (fullyValidated && e.addenda.length > 0) {
        if (sec === 'TEL') {
          out.push(
            makeFinding({
              code: 'ADDENDA_NOT_ALLOWED',
              severity: 'error',
              line: e.addenda[0]!.line,
              recordType: 'Addenda (7)',
              message: 'TEL entries may not have addenda records.',
              fix: 'Remove the addenda record and set the entry’s Addenda Record Indicator (position 79) to 0.',
            }),
          );
        } else if (e.addenda.length > 1) {
          out.push(
            makeFinding({
              code: 'TOO_MANY_ADDENDA',
              severity: 'error',
              line: e.addenda[1]!.line,
              recordType: 'Addenda (7)',
              message: `This entry has ${e.addenda.length} addenda records. ${sec} entries may have at most one.`,
              fix: 'Keep one addenda record (80 characters of payment information) per entry. For longer remittance data, businesses use CTX.',
            }),
          );
        }
      }

      const declaredAddenda = num(e, 'numberOfAddendaRecords');
      if (e.layout === 'ctxEntryDetail' && declaredAddenda !== null && declaredAddenda !== e.addenda.length) {
        out.push(
          fieldFinding(e, 'numberOfAddendaRecords', {
            code: 'ADDENDA_COUNT_MISMATCH',
            severity: 'error',
            message: `Number of Addenda Records says ${declaredAddenda}, but ${e.addenda.length} addenda record(s) follow this entry.`,
            fix: 'Correct the count, or add or remove addenda records so that they agree.',
          }),
        );
      }

      const trace = e.fields.traceNumber!;
      e.addenda.forEach((a, addendaIndex) => {
        checkFormats(a);
        const typeCode = a.fields.addendaTypeCode!;
        if (a.layout === 'addenda') {
          const seq = num(a, 'addendaSequenceNumber');
          if (seq !== null && seq !== addendaIndex + 1) {
            out.push(
              fieldFinding(a, 'addendaSequenceNumber', {
                code: 'ADDENDA_SEQUENCE',
                severity: 'error',
                message: `Addenda Sequence Number is ${seq}, but this is addenda record ${addendaIndex + 1} of its entry.`,
                fix: `Set positions 84-87 to ${String(addendaIndex + 1).padStart(4, '0')}.`,
              }),
            );
          }
          const entrySeq = a.fields.entryDetailSequenceNumber!;
          if (DIGITS.test(entrySeq) && DIGITS.test(trace) && entrySeq !== trace.slice(8)) {
            out.push(
              fieldFinding(a, 'entryDetailSequenceNumber', {
                code: 'ADDENDA_ENTRY_SEQUENCE',
                severity: 'error',
                message: `Entry Detail Sequence Number "${entrySeq}" does not match the last seven digits of the trace number of the entry above ("${trace.slice(8)}").`,
                fix: `Set positions 88-94 to ${trace.slice(8)}.`,
              }),
            );
          }
        } else if (DIGITS.test(typeCode)) {
          if (!getAddendaTypeCode(typeCode)) {
            out.push(
              fieldFinding(a, 'addendaTypeCode', {
                code: 'INVALID_ADDENDA_TYPE',
                severity: 'error',
                message: `Addenda Type Code "${typeCode}" is not valid. Payment-related addenda use 05.`,
                fix: 'Set positions 2-3 to 05 for a payment-related addenda record.',
              }),
            );
          } else if (fullyValidated) {
            out.push(
              fieldFinding(a, 'addendaTypeCode', {
                code: 'INVALID_ADDENDA_TYPE',
                severity: 'error',
                message: `Addenda Type Code "${typeCode}" is not used with ${sec} entries. ${sec} addenda use type 05.`,
                fix: 'Set positions 2-3 to 05.',
              }),
            );
          }
        }
      });

      /* Trace number */
      if (DIGITS.test(trace)) {
        if (!isReturnBatch) {
          const prefixMismatch = DIGITS.test(odfi) && trace.slice(0, 8) !== odfi;
          if (prefixMismatch) {
            out.push(
              makeFinding({
                code: 'TRACE_ODFI_MISMATCH',
                severity: 'error',
                line: e.line,
                recordType: 'Entry Detail (6)',
                field: 'Trace Number',
                start: 80,
                end: 87,
                value: trace.slice(0, 8),
                message: `The first eight digits of the Trace Number (${trace.slice(0, 8)}) must equal the Originating DFI Identification in the Batch Header (${odfi}).`,
                fix: `Set positions 80-87 to ${odfi}.`,
              }),
            );
          }
          // An entry with the wrong ODFI prefix is reported once above, not again as out of order.
          if (prefixMismatch) {
            continue;
          }
          if (previousTrace !== null && trace <= previousTrace) {
            out.push(
              fieldFinding(e, 'traceNumber', {
                code: 'TRACE_NOT_ASCENDING',
                severity: 'error',
                message: `Trace Number ${trace} is not higher than the trace number of the previous entry (${previousTrace}). Trace numbers must ascend within a batch.`,
                fix: 'Number the entries in ascending order in positions 88-94, for example 0000001, 0000002, 0000003.',
              }),
            );
          } else if (seenTraces.has(trace)) {
            duplicateTraceCount++;
            duplicateTraceFirst ??= e;
          }
          previousTrace = trace;
        }
        seenTraces.add(trace);
      }
    }

    if (sccDef && scc === '200' && fullyValidated && batch.entries.length > 0 && hasCredit !== hasDebit) {
      out.push(
        fieldFinding(h, 'serviceClassCode', {
          code: 'SERVICE_CLASS_BROADER_THAN_NEEDED',
          severity: 'info',
          basis: 'bank-practice',
          message: `Service Class Code is 200 (mixed), but the batch contains only ${hasCredit ? 'credits' : 'debits'}. This is allowed; some banks prefer ${hasCredit ? '220' : '225'} for such a batch.`,
          fix: `Nothing to fix unless your bank asks for ${hasCredit ? '220 (credits only)' : '225 (debits only)'}.`,
        }),
      );
    }

    /* ---------------------------- Batch control ---------------------------- */

    const c = batch.control;
    if (c && !isAdv) {
      checkFormats(c);

      if (DIGITS.test(c.fields.serviceClassCode!) && DIGITS.test(scc) && c.fields.serviceClassCode !== scc) {
        out.push(
          fieldFinding(c, 'serviceClassCode', {
            code: 'CONTROL_MISMATCH',
            severity: 'error',
            message: `Service Class Code in the Batch Control (${c.fields.serviceClassCode}) does not match the Batch Header on line ${h.line} (${scc}).`,
            fix: `Set positions 2-4 to ${scc}.`,
          }),
        );
      }

      const cCount = num(c, 'entryAddendaCount');
      if (cCount !== null && cCount !== entryAddendaCount) {
        out.push(
          fieldFinding(c, 'entryAddendaCount', {
            code: 'ENTRY_ADDENDA_COUNT',
            severity: 'error',
            message: `Entry/Addenda Count says ${cCount}, but the batch contains ${entryAddendaCount} entry and addenda records (${batch.entries.length} entries, ${addendaCount} addenda).`,
            fix: `Set positions 5-10 to ${String(entryAddendaCount).padStart(6, '0')}.`,
          }),
        );
      }

      if (totalsComputable) {
        const cHash = num(c, 'entryHash');
        if (cHash !== null && cHash !== hash) {
          out.push(
            fieldFinding(c, 'entryHash', {
              code: 'ENTRY_HASH',
              severity: 'error',
              message: `Entry Hash says ${c.fields.entryHash}, but the sum of the Receiving DFI Identification fields (positions 4-11) of the ${batch.entries.length} entries in this batch is ${String(hash).padStart(10, '0')} (rightmost ten digits). An entry was probably added, removed or changed after the control record was written.`,
              fix: `Set positions 11-20 to ${String(hash).padStart(10, '0')}.`,
            }),
          );
        }
        const cDebit = num(c, 'totalDebitAmount');
        if (cDebit !== null && cDebit !== debit) {
          out.push(
            fieldFinding(c, 'totalDebitAmount', {
              code: 'BATCH_DEBIT_TOTAL',
              severity: 'error',
              message: `Total Debit Entry Dollar Amount says ${formatCentsGrouped(cDebit)}, but the debit entries in this batch add up to ${formatCentsGrouped(debit)}.`,
              fix: `Set positions 21-32 to ${String(debit).padStart(12, '0')}.`,
            }),
          );
        }
        const cCredit = num(c, 'totalCreditAmount');
        if (cCredit !== null && cCredit !== credit) {
          out.push(
            fieldFinding(c, 'totalCreditAmount', {
              code: 'BATCH_CREDIT_TOTAL',
              severity: 'error',
              message: `Total Credit Entry Dollar Amount says ${formatCentsGrouped(cCredit)}, but the credit entries in this batch add up to ${formatCentsGrouped(credit)}.`,
              fix: `Set positions 33-44 to ${String(credit).padStart(12, '0')}.`,
            }),
          );
        }
      }

      if (!isIat && c.fields.companyIdentification!.trim() !== companyId.trim()) {
        out.push(
          fieldFinding(c, 'companyIdentification', {
            code: 'CONTROL_MISMATCH',
            severity: 'error',
            message: `Company Identification in the Batch Control ("${c.fields.companyIdentification}") does not match the Batch Header on line ${h.line} ("${companyId}").`,
            fix: `Set positions 45-54 to "${companyId}".`,
          }),
        );
      }
      if (DIGITS.test(c.fields.odfiIdentification!) && DIGITS.test(odfi) && c.fields.odfiIdentification !== odfi) {
        out.push(
          fieldFinding(c, 'odfiIdentification', {
            code: 'CONTROL_MISMATCH',
            severity: 'error',
            message: `Originating DFI Identification in the Batch Control (${c.fields.odfiIdentification}) does not match the Batch Header on line ${h.line} (${odfi}).`,
            fix: `Set positions 80-87 to ${odfi}.`,
          }),
        );
      }
      const cBatchNumber = num(c, 'batchNumber');
      if (cBatchNumber !== null && batchNumber !== null && cBatchNumber !== batchNumber) {
        out.push(
          fieldFinding(c, 'batchNumber', {
            code: 'CONTROL_MISMATCH',
            severity: 'error',
            message: `Batch Number in the Batch Control (${cBatchNumber}) does not match the Batch Header on line ${h.line} (${batchNumber}).`,
            fix: `Set positions 88-94 to ${h.fields.batchNumber}.`,
          }),
        );
      }
    }

    fileEntryAddendaCount += entryAddendaCount;
    fileEntryCount += batch.entries.length;
    fileAddendaCount += addendaCount;
    fileHash = (fileHash + hash) % ENTRY_HASH_MODULUS;
    fileDebit += debit;
    fileCredit += credit;
    if (!totalsComputable) fileTotalsComputable = false;

    batchSummaries.push({
      line: h.line,
      batchNumber: h.fields.batchNumber!.trim(),
      secCode: sec.trim(),
      serviceClassCode: scc,
      companyName: (h.fields.companyName ?? '').trim(),
      companyIdentification: companyId.trim(),
      companyEntryDescription: h.fields.companyEntryDescription!.trim(),
      effectiveEntryDate: isoOrRaw(effRaw),
      entryCount: batch.entries.length,
      addendaCount,
      totalDebitCents: debit,
      totalCreditCents: credit,
    });
  });

  if (duplicateTraceFirst) {
    out.push(
      fieldFinding(duplicateTraceFirst, 'traceNumber', {
        code: 'DUPLICATE_TRACE_NUMBER',
        severity: 'warning',
        message: `${duplicateTraceCount} entr${duplicateTraceCount === 1 ? 'y reuses a Trace Number' : 'ies reuse Trace Numbers'} already used in an earlier batch of this file (first on line ${duplicateTraceFirst.line}). Nacha describes the trace number as unique within the file; ACH Operators check only that it ascends within each batch, and software that restarts the sequence in every batch is common.`,
        fix: 'Continue the sequence in positions 88-94 across batches instead of restarting it, so that every entry can be identified by its trace number alone.',
      }),
    );
  }

  /* ------------------------------ File control ----------------------------- */

  const fc = parsed.fileControl;
  if (parsed.batches.length === 0 && (fh || fc)) {
    out.push(
      makeFinding({
        code: 'NO_BATCHES',
        severity: 'warning',
        line: fc?.line ?? fh?.line ?? null,
        message: 'The file contains no batches, so it carries no payments. Banks normally reject an empty file.',
        fix: 'Add at least one batch with a Batch Header (5), entries (6) and a Batch Control (8).',
      }),
    );
  }

  if (fc && !fileHasAdv) {
    checkFormats(fc);

    const batchCount = num(fc, 'batchCount');
    if (batchCount !== null && batchCount !== parsed.batches.length) {
      out.push(
        fieldFinding(fc, 'batchCount', {
          code: 'BATCH_COUNT',
          severity: 'error',
          message: `Batch Count says ${batchCount}, but the file contains ${parsed.batches.length} batch(es).`,
          fix: `Set positions 2-7 to ${String(parsed.batches.length).padStart(6, '0')}.`,
        }),
      );
    }

    const expectedBlocks = computeBlockCount(parsed.recordCount);
    const blockCount = num(fc, 'blockCount');
    if (blockCount !== null && blockCount !== expectedBlocks) {
      out.push(
        fieldFinding(fc, 'blockCount', {
          code: 'BLOCK_COUNT',
          severity: 'error',
          message: `Block Count says ${blockCount}, but the file has ${parsed.recordCount} records, which is ${expectedBlocks} block(s) of ten (counting every record, including padding, and rounding up).`,
          fix: `Set positions 8-13 to ${String(expectedBlocks).padStart(6, '0')}.`,
        }),
      );
    }

    const count = num(fc, 'entryAddendaCount');
    if (count !== null && count !== fileEntryAddendaCount) {
      out.push(
        fieldFinding(fc, 'entryAddendaCount', {
          code: 'ENTRY_ADDENDA_COUNT',
          severity: 'error',
          message: `Entry/Addenda Count says ${count}, but the file contains ${fileEntryAddendaCount} entry and addenda records.`,
          fix: `Set positions 14-21 to ${String(fileEntryAddendaCount).padStart(8, '0')}.`,
        }),
      );
    }

    if (fileTotalsComputable) {
      const fcHash = num(fc, 'entryHash');
      if (fcHash !== null && fcHash !== fileHash) {
        out.push(
          fieldFinding(fc, 'entryHash', {
            code: 'ENTRY_HASH',
            severity: 'error',
            message: `Entry Hash says ${fc.fields.entryHash}, but the sum of the Receiving DFI Identification fields of all ${fileEntryCount} entries in the file is ${String(fileHash).padStart(10, '0')} (rightmost ten digits).`,
            fix: `Set positions 22-31 to ${String(fileHash).padStart(10, '0')}. If a Batch Control record has the same problem, fix it too.`,
          }),
        );
      }
      const fcDebit = num(fc, 'totalDebitAmount');
      if (fcDebit !== null && fcDebit !== fileDebit) {
        out.push(
          fieldFinding(fc, 'totalDebitAmount', {
            code: 'FILE_DEBIT_TOTAL',
            severity: 'error',
            message: `Total Debit Entry Dollar Amount in File says ${formatCentsGrouped(fcDebit)}, but the debit entries in the file add up to ${formatCentsGrouped(fileDebit)}.`,
            fix: `Set positions 32-43 to ${String(fileDebit).padStart(12, '0')}.`,
          }),
        );
      }
      const fcCredit = num(fc, 'totalCreditAmount');
      if (fcCredit !== null && fcCredit !== fileCredit) {
        out.push(
          fieldFinding(fc, 'totalCreditAmount', {
            code: 'FILE_CREDIT_TOTAL',
            severity: 'error',
            message: `Total Credit Entry Dollar Amount in File says ${formatCentsGrouped(fcCredit)}, but the credit entries in the file add up to ${formatCentsGrouped(fileCredit)}.`,
            fix: `Set positions 44-55 to ${String(fileCredit).padStart(12, '0')}.`,
          }),
        );
      }
    }
  }

  /* ------------------------------- Blocking -------------------------------- */

  if (fc) {
    const early = parsed.paddingLines.filter((l) => l < fc.line);
    if (early.length > 0) {
      out.push(
        makeFinding({
          code: 'RECORD_ORDER',
          severity: 'error',
          line: early[0]!,
          recordType: 'Padding (all 9s)',
          message: 'An all-9 padding record appears before the File Control (9) record. Padding may only follow the file control.',
          fix: 'Move the padding records to the end of the file.',
        }),
      );
    }
    const remainder = parsed.recordCount % BLOCKING_FACTOR;
    if (remainder !== 0) {
      const missing = BLOCKING_FACTOR - remainder;
      out.push(
        makeFinding({
          code: 'NOT_BLOCKED',
          severity: 'warning',
          basis: 'bank-practice',
          line: parsed.paddingLines[parsed.paddingLines.length - 1] ?? fc.line,
          message: `The file has ${parsed.recordCount} records, which is not a multiple of ${BLOCKING_FACTOR}. NACHA files are written in blocks of ten records, with the last block filled by records of 94 nines. Some banks accept an unpadded file; many reject it.`,
          fix: `Add ${missing} line(s) of 94 nines after the File Control record (unless your bank’s specification says not to pad).`,
        }),
      );
    } else if (parsed.paddingLines.length >= BLOCKING_FACTOR) {
      out.push(
        makeFinding({
          code: 'EXCESS_PADDING',
          severity: 'warning',
          line: parsed.paddingLines[0]!,
          recordType: 'Padding (all 9s)',
          message: `The file ends with ${parsed.paddingLines.length} padding records. Padding only completes the last block, so there should never be more than nine.`,
          fix: 'Remove whole blocks of ten padding records and correct the Block Count in the File Control record.',
        }),
      );
    }
  }

  /* -------------------------------- Balance -------------------------------- */

  if (fc && fileTotalsComputable && !fileHasAdv && fileEntryCount > 0 && (fileDebit > 0 || fileCredit > 0)) {
    const balanced = fileDebit === fileCredit;
    out.push(
      makeFinding({
        code: balanced ? 'FILE_BALANCED' : 'FILE_UNBALANCED',
        severity: 'info',
        basis: 'bank-practice',
        message: balanced
          ? `This is a balanced file: total debits equal total credits (${formatCentsGrouped(fileDebit)}). It contains its own offsetting entries.`
          : `This is an unbalanced file: debits total ${formatCentsGrouped(fileDebit)} and credits total ${formatCentsGrouped(fileCredit)}. That is what most banks expect; the bank creates the offsetting entry to your account itself.`,
        fix: balanced
          ? 'Nothing to fix if your bank requires balanced files. If it expects unbalanced files, remove the offsetting entries.'
          : 'Nothing to fix if your bank expects unbalanced files. If it requires balanced files, add an offsetting entry to your own account in each batch.',
      }),
    );
  }

  sortFindings(out);

  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const effectiveEntryDates = [...new Set(batchSummaries.map((b) => b.effectiveEntryDate))].sort();
  const secCodes = [...new Set(batchSummaries.map((b) => b.secCode))];
  const summary: FileSummary = {
    lineEnding: parsed.lineEnding,
    recordCount: parsed.recordCount,
    paddingCount: parsed.paddingLines.length,
    immediateDestination: (fh?.fields.immediateDestination ?? '').trim(),
    immediateDestinationName: (fh?.fields.immediateDestinationName ?? '').trim(),
    immediateOrigin: (fh?.fields.immediateOrigin ?? '').trim(),
    immediateOriginName: (fh?.fields.immediateOriginName ?? '').trim(),
    fileCreationDate: isoOrRaw(fh?.fields.fileCreationDate),
    fileIdModifier: fh?.fields.fileIdModifier ?? '',
    batchCount: parsed.batches.length,
    entryCount: fileEntryCount,
    addendaCount: fileAddendaCount,
    totalDebitCents: fileDebit,
    totalCreditCents: fileCredit,
    balanced: fileDebit === fileCredit && fileDebit > 0,
    effectiveEntryDates,
    secCodes,
    batches: batchSummaries,
  };

  return {
    findings: out,
    counts,
    summary,
    noErrors: counts.error === 0,
    verdict: verdictText(counts),
  };
}

const BANK_CAVEAT =
  'This checks the NACHA file format only. Your bank applies its own additional requirements, so confirm with your bank before relying on the file.';

/** Overall verdict. Deliberately never says that a bank will accept the file. */
export function verdictText(counts: { error: number; warning: number; info: number }): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (counts.error > 0) {
    return `${plural(counts.error, 'format error')} found${
      counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''
    }. Fix the errors before sending this file to your bank.`;
  }
  if (counts.warning > 0) {
    return `No format errors found, with ${plural(counts.warning, 'warning')} to review. ${BANK_CAVEAT}`;
  }
  return `No format errors found. ${BANK_CAVEAT}`;
}

export { RECORD_LENGTH };
