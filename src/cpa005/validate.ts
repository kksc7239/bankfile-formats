/**
 * CPA 005 validator.
 *
 * validateCpa005 never throws on bad input: every problem becomes a finding
 * with a severity, a location and a suggested fix.
 *
 * Severity policy (sources and disagreements: docs/cpa005-sources.md)
 * - error:   the national standard and the bank guides agree on the rule.
 * - warning: only one source states the rule, the sources differ, or the
 *            rule is one bank's own (basis "bank-practice"); also things the
 *            format allows that are likely mistakes.
 * - info:    a note about what the file is or what was not checked.
 *
 * C and D records are checked field by field. E, F, I and J records
 * (error corrections and returned items) are recognised and checked for
 * structure only; that is reported in a finding of its own.
 */

import { dayOfWeek, formatCentsGrouped, toIsoDate, type CalendarDate } from '../nacha/format.js';
import {
  getCpa005CodeRange,
  getCpa005DataCentre,
  getCpa005RecordType,
  getCpa005TransactionCode,
} from './codes.js';
import {
  CPA005_RECORD_LENGTH,
  CPA005_TRAILER_RECORD,
  CPA005_TRANSACTION_SEGMENT,
  cpa005FieldName,
  cpa005SegmentPosition,
  getCpa005Field,
  type Cpa005RecordType,
} from './fields.js';
import { cpa005FieldFinding, cpa005RecordTypeLabel, cpa005SegmentFinding, makeCpa005Finding, sortCpa005Findings } from './findings.js';
import { daysBetween, isCpa005InstitutionId, parseCpa005Date } from './format.js';
import { parseCpa005 } from './parse.js';
import type {
  Cpa005FileSummary,
  Cpa005Finding,
  Cpa005Record,
  Cpa005Segment,
  Cpa005Totals,
  Cpa005ValidationResult,
  ParsedCpa005File,
} from './types.js';

export interface Cpa005ValidateOptions {
  /** "Today" for date plausibility checks. Defaults to the local date. */
  readonly today?: CalendarDate;
}

/** A file whose creation date is older than this many days may be rejected. */
export const CPA005_MAX_CREATION_AGE_DAYS = 7;
/** A credit dated more than this many days before the creation date is rejected by the standard. */
export const CPA005_MAX_CREDIT_BACKDATING_DAYS = 30;
/** A debit due more than this many days before the creation date is rejected by the standard. */
export const CPA005_MAX_DEBIT_BACKDATING_DAYS = 173;
/** One institution's guide limits payment dates to this many days after the creation date. */
export const CPA005_FUTURE_DATE_WARNING_DAYS = 45;

const DIGITS = /^\d+$/;

function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

function localToday(): CalendarDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

function isoOrRaw(value: string | undefined): string {
  if (value === undefined) return '';
  const d = parseCpa005Date(value);
  return d ? toIsoDate(d) : value.trim();
}

function money(cents: number): string {
  return Number.isSafeInteger(cents) && cents >= 0 ? formatCentsGrouped(cents) : String(cents);
}

interface MutableTotals {
  count: number;
  valueCents: number;
  valueComputable: boolean;
}

const emptyTotals = (): MutableTotals => ({ count: 0, valueCents: 0, valueComputable: true });

function unsupportedSummary(parsed: ParsedCpa005File): Cpa005FileSummary {
  const zero: Cpa005Totals = { count: 0, valueCents: 0, valueComputable: true };
  return {
    lineEnding: parsed.lineEnding,
    variant: parsed.variant,
    supported: parsed.supported,
    hasRoutingLine: parsed.routingLine !== null,
    recordCount: parsed.recordCount,
    originatorId: '',
    fileCreationNumber: '',
    creationDate: '',
    destinationDataCentre: '',
    destinationDataCentreName: '',
    currency: '',
    transactionCount: 0,
    creditCount: 0,
    debitCount: 0,
    totalCreditCents: 0,
    totalDebitCents: 0,
    computed: { debit: zero, credit: zero, errorCorrectionE: zero, errorCorrectionF: zero },
    recordTypeCounts: { A: 0, C: 0, D: 0, E: 0, F: 0, I: 0, J: 0, Z: 0 },
    otherTransactionCount: 0,
    paymentDates: [],
    transactionTypes: [],
    originatorShortNames: [],
    originatorLongNames: [],
  };
}

export function validateCpa005(input: string | ParsedCpa005File, options: Cpa005ValidateOptions = {}): Cpa005ValidationResult {
  const parsed = typeof input === 'string' ? parseCpa005(input) : input;
  const out: Cpa005Finding[] = [...parsed.findings];

  if (!parsed.supported) {
    sortCpa005Findings(out);
    const counts = { error: 0, warning: 0, info: 0 };
    for (const f of out) counts[f.severity]++;
    return {
      findings: out,
      counts,
      summary: unsupportedSummary(parsed),
      noErrors: false,
      supported: false,
      verdict: 'This file was not checked: it is not in the 1464-character CPA 005 layout this tool reads. See the note below.',
    };
  }

  const today = options.today ?? localToday();
  const header = parsed.header;
  const trailer = parsed.trailer;

  /** True when the field lies wholly inside the physical record. Fields off the end of a short record are reported once, as RECORD_LENGTH. */
  const present = (record: Cpa005Record, end: number): boolean => record.text.length >= end;

  /* ------------------------------ Record counts ------------------------------ */

  const ordered: Cpa005Record[] = [...(header ? [header] : []), ...parsed.transactions, ...(trailer ? [trailer] : [])].sort(
    (a, b) => a.ordinal - b.ordinal,
  );
  // Values the next record's count may have. The first one is the value to suggest.
  let accept: number[] | null = header && header.ordinal === 1 ? [1] : null;
  let lastOrdinal = 0;
  for (const record of ordered) {
    if (record.ordinal !== lastOrdinal + 1 && lastOrdinal !== 0) accept = [record.ordinal];
    lastOrdinal = record.ordinal;
    if (!present(record, 10)) {
      accept = accept ? [accept[0]! + 1] : null;
      continue;
    }
    const raw = record.fields.recordCount!;
    if (!DIGITS.test(raw)) {
      out.push(
        cpa005FieldFinding(record, 'recordCount', {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: `Logical Record Count is a numeric field but contains ${/^[\d ]+$/.test(raw) ? 'spaces' : 'characters other than digits'}. It is nine digits, right-justified and zero-filled.`,
          fix: accept
            ? `Set positions 2-10 to ${String(accept[0]).padStart(9, '0')}.`
            : 'Set positions 2-10 to the number of this record in the file, with leading zeros.',
        }),
      );
      accept = accept ? [accept[0]! + 1] : null;
      continue;
    }
    const value = Number(raw);
    if (accept === null || accept.includes(value)) {
      accept = [value + 1];
      continue;
    }
    const expected = accept[0]!;
    out.push(
      cpa005FieldFinding(record, 'recordCount', {
        code: 'RECORD_COUNT_SEQUENCE',
        severity: 'error',
        message:
          record.type === 'A'
            ? `Logical Record Count of the header is ${raw}. The header is always record 000000001.`
            : `Logical Record Count is ${raw}, but this is record ${expected} of the file. Each record’s count is one higher than the record before it; the header is 1. It counts records, not transactions.${
                value < expected ? ' A record may have been inserted without renumbering.' : ' A record may be missing before this one.'
              }`,
        fix: `Set positions 2-10 to ${String(expected).padStart(9, '0')}.`,
      }),
    );
    accept = [expected + 1, value + 1];
  }

  /* --------------------------------- Header ---------------------------------- */

  let creationDate: CalendarDate | null = null;
  if (header) {
    const f = header.fields;

    if (present(header, 20)) {
      const id = f.originatorId!;
      if (isBlank(id)) {
        out.push(
          cpa005FieldFinding(header, 'originatorId', {
            code: 'ORIGINATOR_ID_BLANK',
            severity: 'warning',
            message: 'Originator’s ID is blank. It identifies you to the bank, which assigns the value; a file without it cannot be matched to an originator.',
            fix: 'Enter the ten-character originator ID your bank or credit union gave you in positions 11-20.',
          }),
        );
      } else if (/^0{5}/.test(id)) {
        out.push(
          cpa005FieldFinding(header, 'originatorId', {
            code: 'ORIGINATOR_ID_LEADING_ZEROS',
            severity: 'warning',
            message: 'Originator’s ID starts with five or more zeros. In the national standard that pattern is kept for files exchanged between financial institutions; a customer’s ID has at most four leading zeros.',
            fix: 'Check the originator ID against the one your bank assigned. If digits were shifted, a field is the wrong length.',
          }),
        );
      }
    }

    if (present(header, 24)) {
      const fcn = f.fileCreationNumber!;
      if (fcn === 'TEST') {
        out.push(
          cpa005FieldFinding(header, 'fileCreationNumber', {
            code: 'FILE_CREATION_NUMBER_TEST',
            severity: 'info',
            basis: 'bank-practice',
            message: 'File Creation No. is the word TEST. At least one bank uses that to mark a test file; the national standard defines the field as a number from 0001 to 9999.',
            fix: 'Nothing to fix if you are sending a test file to a bank that asks for TEST. For a production file use the next number in your sequence.',
          }),
        );
      } else if (!DIGITS.test(fcn)) {
        out.push(
          cpa005FieldFinding(header, 'fileCreationNumber', {
            code: 'FIELD_NOT_NUMERIC',
            severity: 'error',
            message: 'File Creation No. is a numeric field but contains characters other than digits. It is four digits from 0001 to 9999.',
            fix: 'Set positions 21-24 to the next number in your sequence, with leading zeros (for example 0042).',
          }),
        );
      } else if (fcn === '0000') {
        out.push(
          cpa005FieldFinding(header, 'fileCreationNumber', {
            code: 'FILE_CREATION_NUMBER_ZERO',
            severity: 'warning',
            message: 'File Creation No. is 0000. The sequence runs from 0001 to 9999 and rolls over to 0001, so 0000 is never a valid number.',
            fix: 'Set positions 21-24 to the next number in your sequence. Banks reject a number they have already received.',
          }),
        );
      }
    }

    if (present(header, 30)) {
      const raw = f.creationDate!;
      creationDate = parseCpa005Date(raw);
      if (!DIGITS.test(raw)) {
        out.push(
          cpa005FieldFinding(header, 'creationDate', {
            code: 'FIELD_NOT_NUMERIC',
            severity: 'error',
            message: 'Creation Date is a numeric field but contains characters other than digits. It is written 0YYDDD.',
            fix: 'Set positions 25-30 to a zero, the two-digit year and the three-digit day number within the year: 15 January 2030 is 030015.',
          }),
        );
      } else if (!creationDate) {
        out.push(cpa005FieldFinding(header, 'creationDate', invalidDate('Creation Date', raw, 25, 30)));
      } else if (daysBetween(creationDate, today) > CPA005_MAX_CREATION_AGE_DAYS) {
        out.push(
          cpa005FieldFinding(header, 'creationDate', {
            code: 'CREATION_DATE_OLD',
            severity: 'warning',
            message: `Creation Date ${toIsoDate(creationDate)} is ${daysBetween(creationDate, today)} days ago. A bank may reject a file created more than ${CPA005_MAX_CREATION_AGE_DAYS} calendar days before it is processed.`,
            fix: 'If the file has not been sent yet, create it again with the current date (and the next file creation number).',
          }),
        );
      }
    }

    if (present(header, 35) && !DIGITS.test(f.destinationDataCentre!)) {
      out.push(
        cpa005FieldFinding(header, 'destinationDataCentre', {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: `Destination Data Centre is a numeric field but contains ${isBlank(f.destinationDataCentre) ? 'only spaces' : 'characters other than digits'}. It is the five-digit code of the bank data centre the file goes to.`,
          fix: 'Set positions 31-35 to the data centre code your bank gave you.',
        }),
      );
    }

    if (present(header, 55) && !isBlank(f.communicationArea)) {
      out.push(
        cpa005FieldFinding(header, 'communicationArea', {
          code: 'COMMUNICATION_AREA_USED',
          severity: 'info',
          basis: 'bank-practice',
          message: 'Positions 36-55 of the header contain data. They are reserved for arrangements between a customer and its bank and are normally blank; data here is not a reason for rejection under the standard.',
          fix: 'Keep the data only if your bank told you to put it there. Otherwise fill positions 36-55 with spaces.',
        }),
      );
    }

    if (present(header, 58)) {
      const currency = f.currency!;
      if (isBlank(currency)) {
        out.push(
          cpa005FieldFinding(header, 'currency', {
            code: 'CURRENCY_BLANK',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'Currency Code Identifier is blank. The national standard requires CAD or USD; at least one bank accepts a blank field and applies the currency of the service.',
            fix: 'Set positions 56-58 to CAD or USD unless your bank’s guide says the field may be left blank.',
          }),
        );
      } else if (currency !== 'CAD' && currency !== 'USD') {
        out.push(
          cpa005FieldFinding(header, 'currency', {
            code: 'INVALID_CURRENCY',
            severity: 'error',
            message: `Currency Code Identifier is "${currency}". It must be CAD for a Canadian-dollar file or USD for a U.S.-dollar file${/^(cad|usd)$/i.test(currency) ? ', in upper case' : ''}.`,
            fix: 'Set positions 56-58 to CAD or USD.',
          }),
        );
      }
    }

    if (present(header, CPA005_RECORD_LENGTH) && !isBlank(f.filler)) {
      const at = f.filler!.search(/\S/);
      out.push(
        makeCpa005Finding({
          code: 'RESERVED_NOT_BLANK',
          severity: 'warning',
          line: header.line,
          recordType: cpa005RecordTypeLabel('A'),
          field: 'Filler',
          start: 59 + at,
          end: CPA005_RECORD_LENGTH,
          value: f.filler!.trim().slice(0, 40),
          message: 'Positions 59-1464 of the header are filler and must be spaces, but they contain data. A field before them may be too long, or a transaction may have been written on the header line.',
          fix: 'Fill positions 59-1464 of the header with spaces.',
        }),
      );
    }
  }

  /* ------------------------------- Transactions ------------------------------ */

  const controlData = header && present(header, 24) ? header.text.slice(10, 24) : null;
  const totals = { debit: emptyTotals(), credit: emptyTotals(), errorCorrectionE: emptyTotals(), errorCorrectionF: emptyTotals() };
  const recordTypeCounts: Record<Cpa005RecordType, number> = { A: header ? 1 : 0, C: 0, D: 0, E: 0, F: 0, I: 0, J: 0, Z: trailer ? 1 : 0 };
  let creditCount = 0;
  let debitCount = 0;
  let creditCents = 0;
  let debitCents = 0;
  let otherTransactionCount = 0;
  const paymentDates = new Set<string>();
  const transactionTypes = new Set<string>();
  const shortNames = new Set<string>();
  const longNames = new Set<string>();

  // Notes that apply to many transactions are reported once, at the first place they occur.
  const notes = new Map<string, { count: number; record: Cpa005Record; segment: number }>();
  const note = (code: string, record: Cpa005Record, segment: number): void => {
    const existing = notes.get(code);
    if (existing) existing.count++;
    else notes.set(code, { count: 1, record, segment });
  };

  const checkOriginationControl = (record: Cpa005Record, severity: 'error' | 'warning'): void => {
    if (controlData === null || !present(record, 24)) return;
    const value = record.fields.originationControlData!;
    if (value === controlData) return;
    out.push(
      cpa005FieldFinding(record, 'originationControlData', {
        code: 'ORIGINATION_CONTROL_DATA',
        severity,
        message: `Origination Control Data is "${value}", but positions 11-24 of the header (Originator’s ID and File Creation No.) are "${controlData}". Every record after the header repeats those fourteen characters exactly.${
          severity === 'warning' ? ' Records of this type are not fully validated by this tool.' : ''
        }`,
        fix: `Set positions 11-24 of this record to "${controlData}".`,
      }),
    );
  };

  for (const record of parsed.transactions) {
    recordTypeCounts[record.type]++;
    const typeDef = getCpa005RecordType(record.type)!;
    const full = typeDef.fullyValidated;
    checkOriginationControl(record, full ? 'error' : 'warning');

    const group = totals[typeDef.totals!];
    let gapAt: Cpa005Segment | null = null;
    let used = 0;

    for (const seg of record.segments) {
      if (seg.blank) {
        if (gapAt === null) gapAt = seg;
        continue;
      }
      if (seg.zeroFilled) {
        out.push(
          makeCpa005Finding({
            code: 'UNUSED_SEGMENT_NOT_BLANK',
            severity: 'error',
            line: record.line,
            recordType: cpa005RecordTypeLabel(record.type),
            start: seg.start,
            end: Math.min(seg.end, Math.max(record.text.length, seg.start)),
            segment: seg.index,
            value: seg.text.trim().slice(0, 40),
            message: `Segment ${seg.index} of this record (positions ${seg.start}-${seg.end}) contains only zeros. An unused segment must be all spaces; zeros make it look like a transaction with no amount, account or name. It was not counted as a transaction.`,
            fix: `Fill positions ${seg.start}-${seg.end} with spaces.`,
          }),
        );
        if (gapAt === null) gapAt = seg;
        continue;
      }
      if (gapAt !== null) {
        out.push(
          makeCpa005Finding({
            code: 'SEGMENT_GAP',
            severity: 'error',
            line: record.line,
            recordType: cpa005RecordTypeLabel(record.type),
            start: seg.start,
            end: seg.end,
            segment: seg.index,
            value: seg.text.trim().slice(0, 40),
            message: `Segment ${seg.index} (positions ${seg.start}-${seg.end}) contains data, but segment ${gapAt.index} before it is unused. Segments are filled from the first one without gaps: once a segment is blank, every later segment in that record must be blank too.`,
            fix: `Move the transaction into segment ${gapAt.index} (positions ${gapAt.start}-${gapAt.end}) and blank out segment ${seg.index}. If the data looks shifted, a field earlier in the record has the wrong length.`,
          }),
        );
      }
      used++;

      /* Totals: every used segment counts, valid or not. */
      group.count++;
      const amountPos = cpa005SegmentPosition(getCpa005Field(CPA005_TRANSACTION_SEGMENT, 'amount'), seg.index);
      const amountRaw = seg.fields.amount!;
      const amount = DIGITS.test(amountRaw) ? Number(amountRaw) : null;
      if (amount === null) group.valueComputable = false;
      else group.valueCents += amount;

      if (!full) {
        otherTransactionCount++;
        if (amount === null && present(record, amountPos.end)) {
          out.push(
            cpa005SegmentFinding(record, seg.index, 'amount', {
              code: 'FIELD_NOT_NUMERIC',
              severity: 'warning',
              message: `Amount in this type ${record.type} record is not numeric, so the trailer total it belongs to could not be checked. Records of this type are not fully validated by this tool.`,
              fix: `Put only digits in positions ${amountPos.start}-${amountPos.end}: the amount in cents, right-justified with leading zeros.`,
            }),
          );
        }
        continue;
      }

      if (record.type === 'C') {
        creditCount++;
        if (amount !== null) creditCents += amount;
      } else {
        debitCount++;
        if (amount !== null) debitCents += amount;
      }
      checkSegment(record, seg, amount);
    }

    if (used === 0 && present(record, 24)) {
      out.push(
        makeCpa005Finding({
          code: 'EMPTY_TRANSACTION_RECORD',
          severity: 'warning',
          basis: 'tool',
          line: record.line,
          recordType: cpa005RecordTypeLabel(record.type),
          start: 25,
          end: CPA005_RECORD_LENGTH,
          message: `This type ${record.type} record has no used segments, so it carries no transaction.`,
          fix: 'Remove the record and renumber the Logical Record Count of the records after it, or fill in its first segment.',
        }),
      );
    }
  }

  function invalidDate(name: string, raw: string, start: number, end: number): { code: string; severity: 'error'; message: string; fix: string } {
    const year = 2000 + Number(raw.slice(1, 3));
    const ddd = Number(raw.slice(3, 6));
    let why: string;
    if (raw.charAt(0) !== '0') {
      const mm = Number(raw.slice(2, 4));
      const dd = Number(raw.slice(4, 6));
      const looksYYMMDD = mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
      why = `The first digit must be a zero.${looksYYMMDD ? ' The value would be a date read as YYMMDD, but this format uses the day number within the year, not month and day.' : ''}`;
    } else if (ddd === 0) {
      why = 'The day number is 000; days are numbered from 001.';
    } else if (ddd === 366) {
      why = `Day 366 exists only in a leap year, and ${year} is not one.`;
    } else {
      why = `Day number ${raw.slice(3, 6)} does not exist; a year has 365 days (366 in a leap year).`;
    }
    return {
      code: 'INVALID_DATE',
      severity: 'error',
      message: `${name} "${raw}" is not a valid date in 0YYDDD format. ${why}`,
      fix: `Write positions ${start}-${end} as a zero, the two-digit year and the three-digit day number within the year: 15 January 2030 is 030015, 31 December 2030 is 030365.`,
    };
  }

  /** Field-by-field checks of one used segment of a C or D record. */
  function checkSegment(record: Cpa005Record, seg: Cpa005Segment, amount: number | null): void {
    const f = seg.fields;
    const n = seg.index;
    const credit = record.type === 'C';
    const who = credit ? 'payee' : 'payor';
    const pos = (key: string): { start: number; end: number } => cpa005SegmentPosition(getCpa005Field(CPA005_TRANSACTION_SEGMENT, key), n);
    const has = (key: string): boolean => present(record, pos(key).end);
    const name = (key: string): string => cpa005FieldName(getCpa005Field(CPA005_TRANSACTION_SEGMENT, key), record.type);
    const range = (key: string): string => `${pos(key).start}-${pos(key).end}`;
    const push = (key: string, input: Parameters<typeof cpa005SegmentFinding>[3]): void => {
      out.push(cpa005SegmentFinding(record, n, key, input));
    };

    /* 04 Transaction Type */
    if (has('transactionType')) {
      const code = f.transactionType!;
      if (isBlank(code)) {
        push('transactionType', {
          code: 'TRANSACTION_TYPE_BLANK',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'Transaction Type is blank. The national standard requires a three-digit code; at least one bank accepts a blank field and applies the default from your profile.',
          fix: `Set positions ${range('transactionType')} to a transaction code (for example 200 for payroll, 450 for miscellaneous payments) unless your bank’s guide says the field may be blank.`,
        });
      } else if (!/^\d{3}$/.test(code)) {
        push('transactionType', {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: 'Transaction Type is a numeric field but contains characters other than digits. It is a three-digit code.',
          fix: `Put a three-digit transaction code in positions ${range('transactionType')}. If the value looks shifted, a field earlier in the record has the wrong length.`,
        });
      } else {
        transactionTypes.add(code);
        const known = getCpa005TransactionCode(code);
        const codeRange = getCpa005CodeRange(code);
        if (Number(code) >= 900) {
          push('transactionType', {
            code: 'TRANSACTION_TYPE_RETURN_CODE',
            severity: 'error',
            message: `Transaction Type ${code} is in the 900 series, which holds the reasons for returned items. It is never used on a transaction you originate.`,
            fix: `Set positions ${range('transactionType')} to the code for the kind of payment, for example 200 (payroll), 430 (bill payment) or 450 (miscellaneous payments).`,
          });
        } else if (!known) {
          push('transactionType', {
            code: 'TRANSACTION_TYPE_UNKNOWN',
            severity: 'warning',
            message: `Transaction Type ${code} is not in the list of transaction codes in Payments Canada Standard 007${codeRange ? ` (range ${String(codeRange.from).padStart(3, '0')}-${String(codeRange.to).padStart(3, '0')}: ${codeRange.label.toLowerCase()})` : ''}. A transaction with an invalid code is rejected.`,
            fix: 'Use a listed code. If no specific code fits, the general codes are 450 (miscellaneous payments), 460 (accounts payable) and 200 (payroll).',
          });
        } else {
          if (known.category === 'federal-government' || known.category === 'provincial-government' || known.category === 'inter-institution') {
            push('transactionType', {
              code: 'TRANSACTION_TYPE_RESTRICTED',
              severity: 'warning',
              message: `Transaction Type ${code} (${known.name}) is in a range kept for ${
                known.category === 'federal-government' ? 'the federal government' : known.category === 'provincial-government' ? 'provincial and local governments' : 'transfers between financial institutions'
              }. A business originator is not expected to use it.`,
              fix: 'Unless you are such an originator, use an ordinary code such as 200 (payroll), 430 (bill payment), 450 (miscellaneous payments) or 460 (accounts payable).',
            });
          }
          if (known.debitOnly && credit) {
            push('transactionType', {
              code: 'TRANSACTION_TYPE_DEBIT_ONLY',
              severity: 'warning',
              message: `Transaction Type ${code} (${known.name}) is for debit transactions only, but this is a credit (C) record.`,
              fix: 'Use a code that applies to credits, or put the transaction in a debit (D) record if it is a debit.',
            });
          }
        }
      }
    }

    /* 05 Amount */
    if (has('amount')) {
      if (amount === null) {
        const raw = f.amount!;
        push('amount', {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: /^[\d ]+$/.test(raw)
            ? 'Amount is a numeric field but contains spaces. It is ten digits, right-justified and filled with zeros, not spaces.'
            : `Amount is a numeric field but contains characters other than digits${/[.,]/.test(raw) ? ' (a decimal point or comma). The amount is written in cents with no decimal point' : ''}.`,
          fix: `Put the amount in cents in positions ${range('amount')}, right-justified with leading zeros: 1,500.00 is 0000150000.`,
        });
      } else if (amount === 0) {
        push('amount', {
          code: 'ZERO_AMOUNT',
          severity: 'error',
          message: 'The amount is zero. Every transaction must carry an amount greater than zero.',
          fix: `Enter the amount in cents in positions ${range('amount')}, or remove the transaction (blank out the segment, move later segments up and correct the trailer totals).`,
        });
      }
    }

    /* 06 Date */
    if (has('date')) {
      const raw = f.date!;
      const date = parseCpa005Date(raw);
      if (!DIGITS.test(raw)) {
        push('date', {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: `${name('date')} is a numeric field but contains characters other than digits. It is written 0YYDDD.`,
          fix: `Set positions ${range('date')} to a zero, the two-digit year and the three-digit day number within the year: 15 January 2030 is 030015.`,
        });
      } else if (!date) {
        push('date', invalidDate(name('date'), raw, pos('date').start, pos('date').end));
      } else {
        paymentDates.add(toIsoDate(date));
        const dow = dayOfWeek(date);
        if (dow === 0 || dow === 6) note('PAYMENT_DATE_WEEKEND', record, n);
        if (creationDate) {
          const diff = daysBetween(creationDate, date);
          const limit = credit ? CPA005_MAX_CREDIT_BACKDATING_DAYS : CPA005_MAX_DEBIT_BACKDATING_DAYS;
          if (diff < -limit) {
            push('date', {
              code: 'PAYMENT_DATE_TOO_OLD',
              severity: 'warning',
              message: `${name('date')} ${toIsoDate(date)} is ${-diff} days before the file’s creation date (${toIsoDate(creationDate)}). The national standard rejects a ${credit ? 'credit' : 'debit'} dated more than ${limit} calendar days before the creation date.`,
              fix: `Check the year and the day number in positions ${range('date')}. Day numbers run from 001 (1 January) to 365 or 366 (31 December).`,
            });
          } else if (diff > CPA005_FUTURE_DATE_WARNING_DAYS) {
            push('date', {
              code: 'PAYMENT_DATE_FAR_FUTURE',
              severity: 'warning',
              basis: 'bank-practice',
              message: `${name('date')} ${toIsoDate(date)} is ${diff} days after the file’s creation date (${toIsoDate(creationDate)}). How far ahead a transaction may be dated is set by each institution: one credit-union guide allows 45 days, one bank guide up to 173.`,
              fix: `Check the year and the day number in positions ${range('date')}, and your institution’s limit for future-dated transactions.`,
            });
          }
        }
      }
    }

    /* 07 Institutional Identification No. */
    if (has('institutionId')) {
      const id = f.institutionId!;
      if (!isCpa005InstitutionId(id)) {
        const why = !DIGITS.test(id)
          ? `contains ${/^[\d ]+$/.test(id) ? 'spaces' : 'characters other than digits'}`
          : id.charAt(0) !== '0'
            ? 'does not start with a zero'
            : 'has institution number 000';
        const reversed = DIGITS.test(id) && id.charAt(0) !== '0' && id.charAt(5) === '0';
        push('institutionId', {
          code: 'INSTITUTION_ID_FORMAT',
          severity: 'error',
          message: `${name('institutionId')} "${id}" ${why}. It is nine digits: a zero, the three-digit institution number (001-999) and the five-digit branch transit number.${
            reversed ? ' The digits may be in cheque order (transit first); in this file the institution number comes first.' : ''
          }`,
          fix: `Write positions ${range('institutionId')} as 0, institution, transit. For institution 123 and transit 45678 that is 012345678. If a leading zero was dropped by a spreadsheet, restore it.`,
        });
      }
    }

    /* 08 Account number */
    if (has('accountNumber')) {
      const account = f.accountNumber!;
      if (isBlank(account)) {
        push('accountNumber', {
          code: 'ACCOUNT_NUMBER_BLANK',
          severity: 'error',
          message: `${name('accountNumber')} is blank. The ${who}’s account number is required; the receiving institution relies on it alone to find the account.`,
          fix: `Enter the account number in positions ${range('accountNumber')}, left-justified and padded with spaces.`,
        });
      } else if (/[\s-]/.test(account.trim())) {
        note('ACCOUNT_NUMBER_SPACES_OR_DASHES', record, n);
      }
    }

    /* 09 Item Trace No. */
    if (has('itemTraceNumber')) {
      const trace = f.itemTraceNumber!;
      if (!DIGITS.test(trace) && !isBlank(trace)) {
        push('itemTraceNumber', {
          code: 'ITEM_TRACE_FORMAT',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'Item Trace No. is neither digits nor blank. The bank assigns the trace number; in a file sent by a customer the bank guides ask for zeros (one also accepts spaces).',
          fix: `Fill positions ${range('itemTraceNumber')} with zeros unless your bank tells you otherwise.`,
        });
      }
    }

    /* 10 Stored Transaction Type */
    if (has('storedTransactionType')) {
      const stored = f.storedTransactionType!;
      if (stored !== '000' && !isBlank(stored)) {
        push('storedTransactionType', {
          code: 'STORED_TRANSACTION_TYPE_NOT_ZERO',
          severity: 'warning',
          message: `Stored Transaction Type is "${stored}". It is zeros when a transaction is first presented and is filled in only on returned items; data here can cause the transaction to be rejected.`,
          fix: `Set positions ${range('storedTransactionType')} to 000.`,
        });
      }
    }

    /* 11 and 13 Originator's names */
    if (has('originatorShortName')) {
      const shortName = f.originatorShortName!;
      if (isBlank(shortName)) {
        push('originatorShortName', {
          code: 'ORIGINATOR_SHORT_NAME_BLANK',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'Originator’s Short Name is blank. The national standard requires it; at least one bank accepts a blank field and takes the name from your profile.',
          fix: `Enter your organisation’s name in up to 15 characters in positions ${range('originatorShortName')} unless your bank’s guide says the field may be blank.`,
        });
      } else {
        shortNames.add(shortName.trim());
        if (/^0+$/.test(shortName.trim())) {
          push('originatorShortName', {
            code: 'ORIGINATOR_SHORT_NAME_ZEROS',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'Originator’s Short Name is filled with zeros. It is a text field: unused positions are spaces, and at least one bank states that zeros are not allowed.',
            fix: `Enter your organisation’s name in positions ${range('originatorShortName')}, padded with spaces.`,
          });
        }
      }
    }
    if (has('originatorLongName')) {
      const longName = f.originatorLongName!;
      if (isBlank(longName)) {
        push('originatorLongName', {
          code: 'ORIGINATOR_LONG_NAME_BLANK',
          severity: 'warning',
          message: 'Originator’s Long Name is blank. The national standard treats a missing originator name as a reason to reject the transaction.',
          fix: `Enter your organisation’s name in up to 30 characters in positions ${range('originatorLongName')}.`,
        });
      } else {
        longNames.add(longName.trim());
      }
    }

    /* 12 Payee / Payor Name */
    if (has('payeeName') && isBlank(f.payeeName)) {
      push('payeeName', {
        code: 'PAYEE_NAME_BLANK',
        severity: 'error',
        message: `${name('payeeName')} is blank. The name of the ${who} is required; a transaction without it is rejected.`,
        fix: `Enter the ${who}’s name in up to 30 characters in positions ${range('payeeName')}.`,
      });
    }

    /* 14 User's ID */
    if (has('userId') && header && present(header, 20)) {
      const userId = f.userId!;
      // A file exchanged between institutions (originator ID with five leading zeros) carries each client's own ID here.
      if (!isBlank(userId) && userId !== header.fields.originatorId && !/^0{5}/.test(header.fields.originatorId!)) {
        push('userId', {
          code: 'USER_ID_MISMATCH',
          severity: 'warning',
          basis: 'bank-practice',
          message: `Originating Direct Clearer’s User’s ID is "${userId}", but the Originator’s ID in the header is "${header.fields.originatorId}". In a customer file the bank guides ask for the same value in both.`,
          fix: `Set positions ${range('userId')} to "${header.fields.originatorId}" unless your bank gave you a different user ID for this field.`,
        });
      }
    }

    /* 16-17 Return institution and account */
    if (has('returnAccountNumber')) {
      const returnId = f.returnInstitutionId!;
      const returnIdSet = !isBlank(returnId) && !/^0+$/.test(returnId);
      if (returnIdSet && !isCpa005InstitutionId(returnId)) {
        push('returnInstitutionId', {
          code: 'RETURN_INSTITUTION_ID_FORMAT',
          severity: 'warning',
          basis: 'bank-practice',
          message: `${name('returnInstitutionId')} "${returnId}" is not zeros and not in the form 0IIITTTTT (a zero, the three-digit institution number and the five-digit transit number of your own branch).`,
          fix: `Write positions ${range('returnInstitutionId')} as 0, institution, transit; or fill them with zeros if your bank reserves the field.`,
        });
      }
      if (!returnIdSet || isBlank(f.returnAccountNumber)) note('RETURN_ACCOUNT_NOT_SET', record, n);
    }

    /* 19 Filler */
    if (has('filler') && !isBlank(f.filler)) {
      push('filler', {
        code: 'RESERVED_NOT_BLANK',
        severity: 'warning',
        message: `Positions ${range('filler')} are filler in a ${record.type} record and must be spaces, but they contain data. A field before them may be too long.`,
        fix: `Fill positions ${range('filler')} with spaces.`,
      });
    }

    /* 20 Settlement code */
    if (has('settlementCode') && !isBlank(f.settlementCode)) note('SETTLEMENT_CODE_USED', record, n);

    /* 21 Invalid Data Element I.D. */
    if (has('invalidDataElementId')) {
      const invalid = f.invalidDataElementId!;
      if (!/^0+$/.test(invalid) && !isBlank(invalid)) {
        push('invalidDataElementId', {
          code: 'INVALID_DATA_ELEMENT_NOT_ZERO',
          severity: 'warning',
          message: `Invalid Data Element I.D. is "${invalid}". It is zeros (one bank: spaces) when a transaction is first presented, and is filled in only on rejected items; data here can cause the transaction to be rejected.`,
          fix: `Fill positions ${range('invalidDataElementId')} with zeros. If the value looks like part of another field, the segment is shifted.`,
        });
      }
    }

    /* Lower case in the text fields */
    for (const key of ['originatorShortName', 'payeeName', 'originatorLongName', 'crossReference', 'sundryInformation'] as const) {
      if (has(key) && /[a-z]/.test(f[key]!)) {
        note('LOWERCASE_TEXT', record, n);
        break;
      }
    }
  }

  /* ----------------------------- Notes, reported once ------------------------- */

  const NOTE_TEXT: Readonly<Record<string, { field: string; basis: 'bank-practice' | 'tool' | 'cpa005-format'; message: (count: number) => string; fix: string }>> = {
    RETURN_ACCOUNT_NOT_SET: {
      field: 'returnInstitutionId',
      basis: 'bank-practice',
      message: (count) =>
        `${count} transaction(s) have no return institution, transit or account (fields 16-17). Institutions differ: at least one credit-union guide requires your own branch and account there, while one bank guide reserves the fields (zeros and spaces).`,
      fix: 'Follow your own institution’s guide. If it requires the fields, enter 0 + institution + transit of your branch and your account number.',
    },
    ACCOUNT_NUMBER_SPACES_OR_DASHES: {
      field: 'accountNumber',
      basis: 'bank-practice',
      message: (count) =>
        `${count} account number(s) contain a space or a dash. The national standard allows that, but bank guides ask for the digits only, left-justified.`,
      fix: 'Remove spaces and dashes from account numbers unless your bank’s guide accepts them.',
    },
    SETTLEMENT_CODE_USED: {
      field: 'settlementCode',
      basis: 'bank-practice',
      message: (count) => `${count} transaction(s) have data in the two-character settlement code (field 20). It is blank unless a bank has agreed a use for it with the originator.`,
      fix: 'Keep the code only if your bank told you to use it. Otherwise fill the two positions with spaces.',
    },
    LOWERCASE_TEXT: {
      field: 'payeeName',
      basis: 'bank-practice',
      message: (count) => `${count} transaction(s) have lower-case letters in a name or reference field. The format allows them; some banks convert text to upper case or ask for upper case.`,
      fix: 'Nothing to fix unless your bank’s guide asks for upper case.',
    },
    PAYMENT_DATE_WEEKEND: {
      field: 'date',
      basis: 'cpa005-format',
      message: (count) => `${count} transaction(s) are dated on a Saturday or Sunday. A transaction dated on a non-business day is treated as dated the next business day. Public holidays are not checked here.`,
      fix: 'Nothing to fix if the next business day is what you intend.',
    },
  };
  for (const [code, entry] of notes) {
    const text = NOTE_TEXT[code]!;
    out.push(
      cpa005SegmentFinding(entry.record, entry.segment, text.field, {
        code,
        severity: 'info',
        basis: text.basis,
        message: `${text.message(entry.count)}${entry.count > 1 ? ` The first is on line ${entry.record.line}, segment ${entry.segment}.` : ''}`,
        fix: text.fix,
      }),
    );
  }

  /* ---------------------------------- Trailer --------------------------------- */

  if (trailer) {
    checkOriginationControl(trailer, 'error');
    const hasReturned = { debit: recordTypeCounts.J > 0, credit: recordTypeCounts.I > 0 };

    const compare = (
      key: string,
      label: string,
      kind: 'count' | 'value',
      group: MutableTotals,
      severity: 'error' | 'warning',
      what: string,
      code: string,
    ): void => {
      const def = getCpa005Field(CPA005_TRAILER_RECORD, key);
      if (!present(trailer, def.end)) return;
      const raw = trailer.fields[key]!;
      if (!DIGITS.test(raw)) {
        out.push(
          cpa005FieldFinding(trailer, key, {
            code: 'FIELD_NOT_NUMERIC',
            severity: 'error',
            message: `${label} is a numeric field but contains ${/^[\d ]+$/.test(raw) ? 'spaces' : 'characters other than digits'}. Numeric fields are right-justified and filled with zeros.`,
            fix: `Fill positions ${def.start}-${def.end} with digits, using leading zeros.`,
          }),
        );
        return;
      }
      if (kind === 'value' && !group.valueComputable) return;
      const computed = kind === 'count' ? group.count : group.valueCents;
      const declared = Number(raw);
      if (declared === computed) return;
      const unvalidated = severity === 'warning' ? ' This total involves record types that this tool does not fully validate, so it is reported as a warning.' : '';
      out.push(
        cpa005FieldFinding(trailer, key, {
          code,
          severity,
          message:
            kind === 'count'
              ? `${label} says ${declared}, but the file contains ${computed} ${what}. Every used segment counts as one transaction, so a record can hold up to six; the count is of transactions, not records.${unvalidated}`
              : `${label} says ${money(declared)}, but the Amount fields of the ${what} add up to ${money(computed)}. A transaction was probably added, removed or changed after the totals were written. A file whose totals do not match is rejected.${unvalidated}`,
          fix: `Set positions ${def.start}-${def.end} to ${String(computed).padStart(def.length, '0')}.`,
        }),
      );
    };

    const debitWhat = hasReturned.debit ? 'debit transactions (D and J records)' : 'debit transactions (D records)';
    const creditWhat = hasReturned.credit ? 'credit transactions (C and I records)' : 'credit transactions (C records)';
    compare('debitTotalValue', 'Total Value of Debit Transactions', 'value', totals.debit, hasReturned.debit ? 'warning' : 'error', debitWhat, 'DEBIT_TOTAL_VALUE');
    compare('debitTotalCount', 'Total Number of Debit Transactions', 'count', totals.debit, hasReturned.debit ? 'warning' : 'error', debitWhat, 'DEBIT_TOTAL_COUNT');
    compare('creditTotalValue', 'Total Value of Credit Transactions', 'value', totals.credit, hasReturned.credit ? 'warning' : 'error', creditWhat, 'CREDIT_TOTAL_VALUE');
    compare('creditTotalCount', 'Total Number of Credit Transactions', 'count', totals.credit, hasReturned.credit ? 'warning' : 'error', creditWhat, 'CREDIT_TOTAL_COUNT');
    compare('errorCorrectionETotalValue', 'Total Value of Error Corrections "E"', 'value', totals.errorCorrectionE, 'warning', 'error corrections in E records', 'ERROR_CORRECTION_TOTAL');
    compare('errorCorrectionETotalCount', 'Total Number of Error Corrections "E"', 'count', totals.errorCorrectionE, 'warning', 'error corrections in E records', 'ERROR_CORRECTION_TOTAL');
    compare('errorCorrectionFTotalValue', 'Total Value of Error Corrections "F"', 'value', totals.errorCorrectionF, 'warning', 'error corrections in F records', 'ERROR_CORRECTION_TOTAL');
    compare('errorCorrectionFTotalCount', 'Total Number of Error Corrections "F"', 'count', totals.errorCorrectionF, 'warning', 'error corrections in F records', 'ERROR_CORRECTION_TOTAL');

    if (present(trailer, CPA005_RECORD_LENGTH)) {
      const filler = trailer.fields.filler!;
      if (!isBlank(filler) && !/^0+$/.test(filler)) {
        const at = filler.search(/[^ 0]/);
        out.push(
          makeCpa005Finding({
            code: 'RESERVED_NOT_BLANK',
            severity: 'warning',
            line: trailer.line,
            recordType: cpa005RecordTypeLabel('Z'),
            field: 'Filler',
            start: 113 + Math.max(at, 0),
            end: CPA005_RECORD_LENGTH,
            value: filler.trim().slice(0, 40),
            message: 'Positions 113-1464 of the trailer are filler. The national standard fills them with spaces and one bank guide with zeros; this file has something else, or a mixture of the two.',
            fix: 'Fill positions 113-1464 of the trailer entirely with spaces, or entirely with zeros if your bank’s guide asks for zeros.',
          }),
        );
      }
    }
  }

  /* -------------------------------- File level -------------------------------- */

  const usedCount = totals.debit.count + totals.credit.count + totals.errorCorrectionE.count + totals.errorCorrectionF.count;
  if (usedCount === 0 && (header || trailer)) {
    out.push(
      makeCpa005Finding({
        code: 'NO_TRANSACTIONS',
        severity: 'warning',
        basis: 'tool',
        line: trailer?.line ?? header?.line ?? null,
        message: 'There are no transactions between the header and the trailer, so the file carries no payments.',
        fix: 'Add at least one credit (C) or debit (D) record, or do not send the file.',
      }),
    );
  }

  if (recordTypeCounts.C > 0 && recordTypeCounts.D > 0) {
    const firstDebit = parsed.transactions.find((r) => r.type === 'D');
    const firstCredit = parsed.transactions.find((r) => r.type === 'C');
    out.push(
      makeCpa005Finding({
        code: 'FILE_MIXED',
        severity: 'warning',
        basis: 'bank-practice',
        line: Math.max(firstDebit?.line ?? 0, firstCredit?.line ?? 0) || null,
        message: `This file contains both credit (C) records (${creditCount} transactions) and debit (D) records (${debitCount} transactions). The national standard allows the two in one file, but some bank services accept only one kind per file: at least one bank’s credit file accepts C records only.`,
        fix: 'Check your bank’s guide. If it does not accept mixed files, send credits and debits as separate files, each with its own file creation number.',
      }),
    );
  }

  if (otherTransactionCount > 0 || recordTypeCounts.E + recordTypeCounts.F + recordTypeCounts.I + recordTypeCounts.J > 0) {
    const first = parsed.transactions.find((r) => r.type !== 'C' && r.type !== 'D')!;
    const kinds = (['E', 'F', 'I', 'J'] as const).filter((t) => recordTypeCounts[t] > 0);
    out.push(
      makeCpa005Finding({
        code: 'RECORDS_NOT_FULLY_VALIDATED',
        severity: 'info',
        basis: 'tool',
        line: first.line,
        recordType: cpa005RecordTypeLabel(first.type),
        value: kinds.join(', '),
        message: `This file contains record type(s) ${kinds.join(', ')} (${otherTransactionCount} transaction(s)): error corrections (E, F) or returned items (I, J). They were recognised, not fully validated: their length, record count, segment order and amounts were checked and they are included in the trailer totals, but their fields were not checked one by one and they cannot be compared with the original transactions.`,
        fix: 'Nothing to fix. Check these records against your bank’s specification for reversals and returns.',
      }),
    );
  }

  if (creditCount + debitCount > 0) {
    out.push(
      makeCpa005Finding({
        code: 'INSTITUTION_NOT_VERIFIED',
        severity: 'info',
        basis: 'tool',
        message: 'Institution and transit numbers were checked for their format only. The 0IIITTTTT number has no check digit, and whether a branch exists or an account number has the right length for its institution cannot be checked without the Payments Canada branch directory.',
        fix: 'Nothing to fix. Confirm new or changed account details with the account holder, for example from a void cheque or a pre-authorized debit form.',
      }),
    );
  }

  if (ordered.length > 0) {
    const ending = parsed.lineEnding;
    if (ending === 'CRLF' || ending === 'LF' || ending === 'none') {
      out.push(
        makeCpa005Finding({
          code: 'LINE_ENDING',
          severity: 'info',
          basis: 'bank-practice',
          value: ending,
          message:
            ending === 'none'
              ? `The records are not separated by line endings${parsed.recordCount > 1 ? '; the file was read as a continuous stream of 1464-character records, and line numbers refer to those records' : ''}. Institutions differ: at least one asks for a carriage return and line feed (CRLF) after every record.`
              : `The records end with ${ending === 'CRLF' ? 'CRLF (carriage return and line feed)' : 'LF (line feed only)'}. Institutions differ on the record terminator: at least one asks for CRLF. Text pasted into a web page always arrives with LF, whatever the original file used.`,
          fix: 'Nothing to fix if this is what your institution’s guide asks for.',
        }),
      );
    }
  }

  /* ---------------------------------- Result ---------------------------------- */

  sortCpa005Findings(out);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const dataCentre = (header?.fields.destinationDataCentre ?? '').trim();
  const centreDef = getCpa005DataCentre(dataCentre);
  const summary: Cpa005FileSummary = {
    lineEnding: parsed.lineEnding,
    variant: parsed.variant,
    supported: true,
    hasRoutingLine: parsed.routingLine !== null,
    recordCount: parsed.recordCount,
    originatorId: (header?.fields.originatorId ?? '').trim(),
    fileCreationNumber: (header?.fields.fileCreationNumber ?? '').trim(),
    creationDate: isoOrRaw(header?.fields.creationDate),
    destinationDataCentre: dataCentre,
    destinationDataCentreName: centreDef ? `${centreDef.institution}, ${centreDef.location}` : '',
    currency: (header?.fields.currency ?? '').trim(),
    transactionCount: creditCount + debitCount,
    creditCount,
    debitCount,
    totalCreditCents: creditCents,
    totalDebitCents: debitCents,
    computed: {
      debit: { ...totals.debit },
      credit: { ...totals.credit },
      errorCorrectionE: { ...totals.errorCorrectionE },
      errorCorrectionF: { ...totals.errorCorrectionF },
    },
    recordTypeCounts,
    otherTransactionCount,
    paymentDates: [...paymentDates].sort(),
    transactionTypes: [...transactionTypes].sort(),
    originatorShortNames: [...shortNames].sort(),
    originatorLongNames: [...longNames].sort(),
  };

  return { findings: out, counts, summary, noErrors: counts.error === 0, supported: true, verdict: cpa005VerdictText(counts) };
}

const BANK_CAVEAT =
  'This checks the CPA 005 file format only. Your bank or credit union applies its own additional requirements, so confirm with it before relying on the file.';

/** Overall verdict. Deliberately never says that a bank will accept the file. */
export function cpa005VerdictText(counts: { error: number; warning: number; info: number }): string {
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
