/**
 * Bacs Standard 18 validator.
 *
 * validateBacs never throws on bad input: every problem becomes a finding
 * with a severity, a location and a suggested fix.
 *
 * Severity policy (sources and disagreements: docs/bacs-sources.md)
 * - error:   two or more independent public sources agree on the rule
 *            (basis "bacs-format").
 * - warning: one source states the rule, the sources differ, or the rule is
 *            one bank's own (basis "bank-practice": a common bank
 *            requirement); or the sources agree on a value but not on how
 *            strictly it is enforced.
 * - info:    a note about what was found.
 *
 * Not checked, on purpose: the UK modulus check of sort code and account
 * number, whether a sort code exists, and bank holidays.
 */

import { compareDates, dayOfWeek, toIsoDate, type CalendarDate } from '../nacha/format.js';
import { BACS_BANK_ONLY_CODES, BACS_CONTRA_REFERENCE, getBacsTransactionCode, getBacsWorkCode } from './codes.js';
import { BACS_LAYOUTS_BY_ID, DATA_RECORD, getBacsField, type BacsFieldDef } from './fields.js';
import { bacsFieldFinding, makeBacsFinding, sortBacsFindings, type BacsFindingInput } from './findings.js';
import {
  BACS_ALLOWED_CHARACTERS,
  BACS_COMMON_PAYMENT_LIMIT_PENCE,
  BACS_MAX_DAYS_AHEAD,
  daysBetween,
  firstNonBacsCharacter,
  formatPenceGrouped,
  readBacsDate,
} from './format.js';
import { parseBacs } from './parse.js';
import type {
  BacsFileKind,
  BacsFileSummary,
  BacsFinding,
  BacsGroup,
  BacsGroupSummary,
  BacsRecord,
  BacsValidationResult,
  ParsedBacsFile,
} from './types.js';

export interface BacsValidateOptions {
  /** "Today" for date plausibility checks. Defaults to the local date. */
  readonly today?: CalendarDate;
}

type FieldInput = Omit<BacsFindingInput, 'line' | 'recordType' | 'field' | 'start' | 'end' | 'value'> & { value?: string };

const DIGITS = /^\d+$/;
const TEXT_KEYS = ['freeFormat', 'originatorName', 'reference', 'destinationName'] as const;
const JUSTIFIED_KEYS = ['originatorName', 'reference', 'destinationName'] as const;
const DATA_END: Readonly<Record<string, number>> = Object.fromEntries(DATA_RECORD.fields.map((f) => [f.key, f.end]));
const DATA_DEF: Readonly<Record<string, BacsFieldDef>> = Object.fromEntries(DATA_RECORD.fields.map((f) => [f.key, f]));

function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

function localToday(): CalendarDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

function isoOrRaw(value: string | undefined): string {
  if (value === undefined) return '';
  const r = readBacsDate(value);
  return r.ok ? toIsoDate(r.date) : value.trim();
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export function validateBacs(input: string | ParsedBacsFile, options: BacsValidateOptions = {}): BacsValidationResult {
  const parsed = typeof input === 'string' ? parseBacs(input) : input;
  const today = options.today ?? localToday();
  const out: BacsFinding[] = [...parsed.findings];

  const add = (record: BacsRecord, key: string, input2: FieldInput): void => {
    out.push(bacsFieldFinding(record, key, input2));
  };
  /** True if the record is long enough to contain the field. Fields that fall off a short record are not reported again. */
  const has = (record: BacsRecord, key: string): boolean => {
    const end = record.layout === 'data' || record.layout === 'contra' ? DATA_END[key]! : getBacsField(BACS_LAYOUTS_BY_ID[record.layout], key).end;
    return record.text.length >= end;
  };

  /** Checks every label shares: fixed values and reserved areas. */
  const checkLabel = (record: BacsRecord): void => {
    for (const def of BACS_LAYOUTS_BY_ID[record.layout].fields) {
      if (record.text.length < def.end) continue;
      if (def.key === 'labelIdentifier' || def.key === 'labelNumber') continue;
      const value = record.fields[def.key]!;
      if (def.literal !== undefined) {
        if (value !== def.literal) {
          add(record, def.key, {
            code: 'FIXED_VALUE',
            severity: 'warning',
            message: `${def.name} is "${value}". The bank guides give "${def.literal}" here.`,
            fix: `Set position${def.length > 1 ? 's' : ''} ${def.start}${def.length > 1 ? `-${def.end}` : ''} to "${def.literal}" unless your bank’s guide says otherwise.`,
          });
        }
      } else if (def.format === 'blank' && !isBlank(value)) {
        const ownMarker = record.layout === 'vol1' && def.key === 'reserved2';
        add(record, def.key, {
          code: 'RESERVED_NOT_BLANK',
          severity: 'warning',
          basis: ownMarker ? 'bank-practice' : 'bacs-format',
          message: ownMarker
            ? `Positions ${def.start}-${def.end} are blank in most guides but contain "${value.trim()}" here. One bank defines its own marker for these positions.`
            : `Positions ${def.start}-${def.end} are a reserved area that the bank guides leave blank, but they contain data. A field before them may be too long.`,
          fix: ownMarker
            ? 'Keep the value only if your own bank’s guide asks for it. Otherwise fill these positions with spaces.'
            : 'Fill these positions with spaces.',
        });
      } else if (def.key === 'accessibility' && value !== ' ' && value !== '0') {
        add(record, def.key, {
          code: 'ACCESSIBILITY_INDICATOR',
          severity: 'warning',
          message: `${def.name} is "${value}". The bank guides give a space or a zero.`,
          fix: `Set position ${def.start} to a space.`,
        });
      }
    }
  };

  const checkSun = (record: BacsRecord): void => {
    if (!has(record, 'serviceUserNumber')) return;
    const sun = record.fields.serviceUserNumber!;
    if (/^\d{6}$/.test(sun)) return;
    const def = getBacsField(BACS_LAYOUTS_BY_ID[record.layout], 'serviceUserNumber');
    add(record, 'serviceUserNumber', {
      code: isBlank(sun) ? 'SUN_BLANK' : 'SUN_FORMAT',
      severity: 'warning',
      basis: 'bank-practice',
      message: isBlank(sun)
        ? `The Service User Number in positions ${def.start}-${def.end} is blank. Most banks need the six-digit number here; one bank accepts a blank in some cases.`
        : `The Service User Number "${sun}" is not six digits. The public guides give its position but say little about its form; the numbers in use are six digits.`,
      fix: `Enter the six-digit Service User Number your bank gave you in positions ${def.start}-${def.end}. This tool cannot tell whether the number is valid or linked to your account.`,
    });
  };

  /** Date checks for label fields. Returns the date if it is valid. */
  const checkLabelDate = (record: BacsRecord, key: string, blankAllowed: 'no' | 'warn' | 'yes'): CalendarDate | null => {
    if (!has(record, key)) return null;
    const value = record.fields[key]!;
    const def = getBacsField(BACS_LAYOUTS_BY_ID[record.layout], key);
    if (isBlank(value) && blankAllowed !== 'no') {
      if (blankAllowed === 'warn') {
        add(record, key, {
          code: 'LABEL_DATE_BLANK',
          severity: 'warning',
          basis: 'bank-practice',
          message: `${def.name} is blank. The fullest bank guides want a date here; some banks’ own examples leave it blank.`,
          fix: `Enter the date in positions ${def.start}-${def.end} as a space, the two-digit year and the day of the year, unless your bank’s guide leaves it blank.`,
        });
      }
      return null;
    }
    return checkDateValue(record, key, def.name, def);
  };

  const checkDateValue = (record: BacsRecord, key: string, name: string, def: BacsFieldDef): CalendarDate | null => {
    const value = record.fields[key]!;
    const r = readBacsDate(value);
    if (r.ok) return r.date;
    const yymmdd = /^\d{6}$/.test(value);
    add(record, key, {
      code: 'INVALID_DATE',
      severity: 'error',
      message:
        r.reason === 'day'
          ? `${name} "${value}" has day number ${value.slice(3)}, which does not exist in 20${value.slice(1, 3)}. The last three digits are the day of the year: 001 for 1 January to 365 for 31 December, or 366 in a leap year.`
          : `${name} "${value}" is not in the form of a space followed by five digits: the two-digit year and the day of the year.${
              yymmdd ? ' It looks like six digits (perhaps YYMMDD or DDMMYY), which is a different format.' : ''
            }`,
      fix: `Write the date in positions ${def.start}-${def.end} as a space, the two-digit year and the three-digit day of the year: 15 January 2030 is " 30015".`,
    });
    return null;
  };

  const weekendOrPast = (record: BacsRecord, key: string, date: CalendarDate): void => {
    const dow = dayOfWeek(date);
    if (dow === 0 || dow === 6) {
      add(record, key, {
        code: 'PROCESSING_DATE_WEEKEND',
        severity: 'warning',
        message: `The processing date ${toIsoDate(date)} is a ${DAY_NAMES[dow]}. Bacs does not process on Saturdays, Sundays or English bank holidays. Bank holidays are not checked by this tool.`,
        fix: 'Use a Bacs processing day: Monday to Friday, excluding bank holidays. Payments reach the accounts on the working day after it.',
      });
    }
    if (compareDates(date, today) < 0) {
      add(record, key, {
        code: 'PROCESSING_DATE_PAST',
        severity: 'warning',
        basis: 'bank-practice',
        message: `The processing date ${toIsoDate(date)} is in the past. If this file has not been sent yet, the bank is likely to reject it.`,
        fix: 'If the file is still to be sent, set the processing date to the Bacs processing day you want.',
      });
    }
  };

  if (parsed.hasLabels && parsed.groups.length > 1) {
    const second = parsed.groups[1]!;
    out.push(
      makeBacsFinding({
        code: 'MULTIPLE_FILES',
        severity: 'warning',
        basis: 'bank-practice',
        line: second.hdr1?.line ?? second.records[0]?.line ?? second.utl1?.line ?? null,
        message: `The submission contains ${parsed.groups.length} files (HDR1 to UTL1). Some bank guides allow several files after one VOL1 label; others expect exactly one. Each file was checked against its own UTL1 label.`,
        fix: 'Unless your bank’s guide allows several files in one submission, send one file per submission.',
      }),
    );
  }

  /* ------------------------------- VOL1 label ------------------------------- */
  const vol1 = parsed.vol1;
  if (vol1) {
    checkLabel(vol1);
    checkSun(vol1);
    if (has(vol1, 'serialNumber')) {
      const serial = vol1.fields.serialNumber!;
      if (isBlank(serial) || /^[0 ]+$/.test(serial)) {
        add(vol1, 'serialNumber', {
          code: 'SERIAL_NUMBER',
          severity: 'warning',
          basis: 'bank-practice',
          message: `The submission serial number is ${isBlank(serial) ? 'blank' : 'all zeros'}. One bank guide requires a serial number that is not all spaces or zeros and that differs for each submission.`,
          fix: 'Enter a serial number in positions 5-10 that you have not used recently. This tool cannot tell whether a number was used before.',
        });
      }
    }
  }

  const summaries: BacsGroupSummary[] = [];
  const codesUsed = new Set<string>();
  const recordDates = new Set<string>();
  let fileCredit = 0;
  let fileDebit = 0;
  let fileCreditCount = 0;
  let fileDebitCount = 0;
  let filePaymentCount = 0;
  let filePaymentTotal = 0;
  let fileContraCount = 0;
  let fileInstructionCount = 0;
  let filePaymentCredits = 0;
  let filePaymentDebits = 0;
  let freeFormatCount = 0;
  let freeFormatFirst: BacsRecord | null = null;
  let firstPayment: BacsRecord | null = null;

  for (const group of parsed.groups) {
    const sums = checkGroup(group);
    fileCredit += sums.credit;
    fileDebit += sums.debit;
    fileCreditCount += sums.creditCount;
    fileDebitCount += sums.debitCount;
    filePaymentCount += sums.paymentCount;
    filePaymentTotal += sums.paymentTotal;
    fileContraCount += sums.contraCount;
    fileInstructionCount += sums.instructionCount;
    filePaymentCredits += sums.paymentCredits;
    filePaymentDebits += sums.paymentDebits;
    summaries.push({
      line: group.hdr1?.line ?? group.hdr2?.line ?? group.uhl1?.line ?? group.records[0]?.line ?? group.utl1?.line ?? 0,
      serviceUserNumber: (group.hdr1?.fields.serviceUserNumber ?? '').trim(),
      processingDate: isoOrRaw(group.uhl1?.fields.processingDate),
      workCode: (group.uhl1?.fields.workCode ?? '').trim(),
      paymentCount: sums.paymentCount,
      contraCount: sums.contraCount,
      totalCreditPence: sums.credit,
      totalDebitPence: sums.debit,
    });
  }

  function checkGroup(group: BacsGroup): {
    credit: number;
    debit: number;
    creditCount: number;
    debitCount: number;
    paymentCount: number;
    paymentTotal: number;
    contraCount: number;
    instructionCount: number;
    paymentCredits: number;
    paymentDebits: number;
  } {
    /* ----------------------------- Header labels ---------------------------- */
    let creation: CalendarDate | null = null;
    let expiration: CalendarDate | null = null;
    const h1 = group.hdr1;
    if (h1) {
      checkLabel(h1);
      checkSun(h1);
      if (vol1 && has(h1, 'setIdentification') && has(vol1, 'serialNumber') && h1.fields.setIdentification !== vol1.fields.serialNumber) {
        add(h1, 'setIdentification', {
          code: 'SERIAL_MISMATCH',
          severity: 'warning',
          message: `Set Identification is "${h1.fields.setIdentification}", but the submission serial number in the VOL1 label (line ${vol1.line}, positions 5-10) is "${vol1.fields.serialNumber}". The two are meant to be the same.`,
          fix: `Set positions 22-27 to "${vol1.fields.serialNumber}".`,
        });
      }
      creation = checkLabelDate(h1, 'creationDate', 'warn');
      expiration = checkLabelDate(h1, 'expirationDate', 'warn');
      if (has(h1, 'blockCount') && !/^\d{6}$/.test(h1.fields.blockCount!)) {
        add(h1, 'blockCount', {
          code: 'BLOCK_COUNT',
          severity: 'warning',
          basis: 'bank-practice',
          message: `Block Count is "${h1.fields.blockCount}". The bank guides give six zeros in the HDR1 label.`,
          fix: 'Set positions 55-60 to 000000.',
        });
      }
    }

    const h2 = group.hdr2;
    let declaredLength: number | null = null;
    if (h2) {
      checkLabel(h2);
      if (has(h2, 'blockLength')) {
        const block = h2.fields.blockLength!;
        if (block !== '02000') {
          add(h2, 'blockLength', {
            code: 'BLOCK_LENGTH',
            severity: 'warning',
            basis: 'bank-practice',
            message: /^\d{5}$/.test(block)
              ? `Block Length is "${block}". One bank guide requires 02000; another accepts any number.`
              : `Block Length "${block}" is not five digits. One bank guide requires 02000; another accepts any number.`,
            fix: 'Set positions 6-10 to 02000 unless your bank’s guide gives another value.',
          });
        }
      }
      if (has(h2, 'recordLength')) {
        const declared = h2.fields.recordLength!;
        if (declared !== '00100' && declared !== '00106') {
          add(h2, 'recordLength', {
            code: 'DECLARED_RECORD_LENGTH',
            severity: 'error',
            message: `Record Length is "${declared}". It must be 00100 for 100-character data records (single processing day) or 00106 for 106-character records (multi processing day).`,
            fix: `Set positions 11-15 to ${parsed.recordLength === 106 ? '00106' : '00100'}.`,
          });
        } else {
          declaredLength = Number(declared);
          if (parsed.recordLength !== null && declaredLength !== parsed.recordLength) {
            add(h2, 'recordLength', {
              code: 'RECORD_LENGTH_MISMATCH',
              severity: 'error',
              message: `The HDR2 label says the data records are ${declaredLength} characters, but they are ${parsed.recordLength}.`,
              fix: `Set positions 11-15 to ${parsed.recordLength === 106 ? '00106' : '00100'}, or correct the data records.`,
            });
          }
        }
      }
    }

    const u = group.uhl1;
    let uhlDate: CalendarDate | null = null;
    if (u) {
      checkLabel(u);
      const work = has(u, 'workCode') ? u.fields.workCode! : null;
      const workDef = work === null ? undefined : getBacsWorkCode(work);
      if (work !== null) {
        if (!workDef) {
          add(u, 'workCode', {
            code: 'WORK_CODE',
            severity: 'warning',
            basis: 'bank-practice',
            message: `Work Code "${work}" is not one of the values in the public guides. The usual values are "1 DAILY" for a single processing day file and "4 MULTI" for a multi processing day file, each followed by two spaces.`,
            fix: `Set positions 29-37 to "${parsed.recordLength === 106 ? '4 MULTI  ' : '1 DAILY  '}" unless your bank’s guide gives another value.`,
          });
        } else {
          if (!workDef.standard) {
            add(u, 'workCode', {
              code: 'WORK_CODE',
              severity: 'warning',
              basis: 'bank-practice',
              message: `Work Code "${work.trimEnd()}" is a value only one source describes. ${workDef.meaning}`,
              fix: 'Keep it only if your own bank’s guide asks for it. The usual values are "1 DAILY" and "4 MULTI".',
            });
          }
          if (workDef.recordLength !== null && parsed.recordLength !== null && workDef.recordLength !== parsed.recordLength) {
            add(u, 'workCode', {
              code: 'RECORD_LENGTH_MISMATCH',
              severity: 'error',
              message: `Work Code "${work.trimEnd()}" goes with ${workDef.recordLength}-character data records, but the data records are ${parsed.recordLength} characters.`,
              fix: `Set positions 29-37 to "${parsed.recordLength === 106 ? '4 MULTI  ' : '1 DAILY  '}", or correct the data records.`,
            });
          }
        }
      }
      // In a multi-day file one guide wants a date here and another wants six spaces: both are accepted.
      const multi = workDef?.recordLength === 106 || (workDef === undefined && parsed.recordLength === 106);
      uhlDate = checkLabelDate(u, 'processingDate', multi ? 'yes' : 'no');
      if (uhlDate) weekendOrPast(u, 'processingDate', uhlDate);

      if (has(u, 'receivingParty')) {
        const rp = u.fields.receivingParty!.trim();
        const sun = (h1?.fields.serviceUserNumber ?? '').trim();
        const submitter = (vol1?.fields.serviceUserNumber ?? '').trim();
        if (rp !== '999999' && !(rp !== '' && (rp === sun || rp === submitter))) {
          add(u, 'receivingParty', {
            code: 'RECEIVING_PARTY',
            severity: 'warning',
            basis: 'bank-practice',
            message: `Identifying Number of Receiving Party is "${u.fields.receivingParty!.trimEnd()}". The bank guides show 999999 followed by four spaces; one also allows the Service User Number.`,
            fix: 'Set positions 11-20 to 999999 and four spaces unless your bank’s guide gives another value.',
          });
        }
      }
      if (has(u, 'fileNumber') && !/^\d{3}$/.test(u.fields.fileNumber!)) {
        add(u, 'fileNumber', {
          code: 'FILE_NUMBER',
          severity: 'warning',
          basis: 'bank-practice',
          message: `File Number "${u.fields.fileNumber}" is not three digits.`,
          fix: 'Set positions 38-40 to a three-digit number such as 001. One bank guide wants a different number for each file you submit.',
        });
      }
      if (has(u, 'auditPrint') && !isBlank(u.fields.auditPrint) && !/^AUD\d{4}$/.test(u.fields.auditPrint!)) {
        add(u, 'auditPrint', {
          code: 'AUDIT_PRINT',
          severity: 'warning',
          basis: 'bank-practice',
          message: `Audit Print Identifier is "${u.fields.auditPrint}". One bank guide gives spaces, or AUD followed by a four-digit number.`,
          fix: 'Fill positions 48-54 with spaces unless you are asking for an audit report.',
        });
      }
    }

    /* ------------------------------ Data records ----------------------------- */
    let credit = 0;
    let debit = 0;
    let creditCount = 0;
    let debitCount = 0;
    let paymentCount = 0;
    let paymentTotal = 0;
    let contraCount = 0;
    let instructionCount = 0;
    let paymentCredits = 0;
    let paymentDebits = 0;
    let amountsComputable = true;
    let countsComputable = true;
    let firstOriginator: string | null = null;
    let originatorVaries: BacsRecord | null = null;
    let firstCreditPayment: BacsRecord | null = null;
    let firstDebitPayment: BacsRecord | null = null;
    let latestDate: CalendarDate | null = uhlDate;
    const datesSeen = new Set<string>();

    /** One bucket for each direction, originating account and processing date. */
    interface Bucket {
      payments: number;
      contras: number;
      contraCount: number;
      firstContra: BacsRecord | null;
    }
    /**
     * False once a record cannot be attributed to an account, a date and a
     * direction, or has no readable amount: the contra amounts are then not
     * checked, so that one broken record does not produce a second error.
     */
    let contraCheckable = true;
    const buckets = new Map<string, Bucket>();
    const bucket = (key: string): Bucket => {
      let b = buckets.get(key);
      if (!b) {
        b = { payments: 0, contras: 0, contraCount: 0, firstContra: null };
        buckets.set(key, b);
      }
      return b;
    };
    const contras: { record: BacsRecord; balances: 'credit' | 'debit' }[] = [];

    for (const d of group.records) {
      const f = d.fields;
      const isContra = d.layout === 'contra';

      for (const key of ['destinationSortCode', 'originatingSortCode'] as const) {
        if (has(d, key) && !/^\d{6}$/.test(f[key]!)) {
          const def = DATA_DEF[key]!;
          const hyphen = /^\d\d-\d\d-\d$|-/.test(f[key]!);
          add(d, key, {
            code: 'SORT_CODE_FORMAT',
            severity: 'error',
            message: `${def.name} "${f[key]}" is not six digits.${hyphen ? ' Sort codes are written without hyphens in a Standard 18 file.' : ''}`,
            fix: `Put the six digits of the sort code in positions ${def.start}-${def.end}, with no hyphens or spaces. If a leading zero was dropped by a spreadsheet, restore it.`,
          });
        }
      }
      for (const key of ['destinationAccountNumber', 'originatingAccountNumber'] as const) {
        if (has(d, key) && !/^\d{8}$/.test(f[key]!)) {
          const def = DATA_DEF[key]!;
          add(d, key, {
            code: 'ACCOUNT_NUMBER_FORMAT',
            severity: 'error',
            message: `${def.name} "${f[key]}" is not eight digits.${/^[\d ]+$/.test(f[key]!) ? ' The field is filled with zeros on the left, not spaces.' : ''}`,
            fix: `Put eight digits in positions ${def.start}-${def.end}. If the value looks shifted, a field earlier in the record has the wrong length.`,
          });
        }
      }
      if (has(d, 'accountType') && f.accountType !== '0') {
        add(d, 'accountType', {
          code: 'ACCOUNT_TYPE',
          severity: 'warning',
          basis: 'bank-practice',
          message: `Destination Account Type is "${f.accountType}". The bank guides give 0 here; how strictly that is enforced is not published.`,
          fix: 'Set position 15 to 0. If the character looks like part of the account number, the account number is one position too far right.',
        });
      }

      /* Transaction code */
      const code = f.transactionCode!;
      let direction: 'credit' | 'debit' | 'auddis' | null = null;
      if (has(d, 'transactionCode')) {
        const tx = getBacsTransactionCode(code);
        if (tx) {
          direction = tx.direction;
          codesUsed.add(tx.code);
        } else if (isBlank(code) && !parsed.hasLabels) {
          direction = 'credit';
          add(d, 'transactionCode', {
            code: 'BLANK_TRANSACTION_CODE',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'Transaction Code is blank. One bank’s format for files without labels is reported to accept a blank for a credit; other banks need 99. The record was counted as a credit here.',
            fix: 'Set positions 16-17 to 99 for a Direct Credit unless your bank’s guide says a blank is accepted.',
          });
        } else {
          countsComputable = false;
          amountsComputable = false;
          add(d, 'transactionCode', {
            code: 'INVALID_TRANSACTION_CODE',
            severity: 'error',
            message: BACS_BANK_ONLY_CODES.includes(code)
              ? `Transaction Code "${code}" is one that banks use between themselves or in reports. It does not belong in a file made by a business.`
              : `Transaction Code "${code}" is not valid. Use 99 for a Direct Credit (Z4 interest, Z5 dividend), 01, 17, 18 or 19 for a Direct Debit, or 0N, 0C or 0S for a Direct Debit Instruction.`,
            fix: 'Set positions 16-17 to a valid transaction code.',
          });
        }
      } else {
        countsComputable = false;
        amountsComputable = false;
      }

      /* Amount */
      let amount: number | null = null;
      if (has(d, 'amount')) {
        if (/^\d{11}$/.test(f.amount!)) amount = Number(f.amount);
        else {
          const raw = f.amount!;
          add(d, 'amount', {
            code: 'AMOUNT_FORMAT',
            severity: 'error',
            message: /^ *\d+$/.test(raw)
              ? `Amount "${raw}" is filled with spaces. The amount is eleven digits of pence, right-justified and filled with zeros.`
              : /[.,]/.test(raw)
                ? `Amount "${raw}" contains a decimal point or comma. The amount is written in pence with no decimal point: 1,234.56 pounds is 00000123456.`
                : `Amount "${raw}" is not eleven digits. The amount is written in pence with no sign and no decimal point.`,
            fix: 'Put the amount in pence in positions 36-46, right-justified with leading zeros.',
          });
        }
      }
      if (amount === null) amountsComputable = false;

      if (direction === 'credit' || direction === 'debit') {
        if (direction === 'credit') creditCount++;
        else debitCount++;
        if (amount !== null) {
          if (direction === 'credit') credit += amount;
          else debit += amount;
          if (amount === 0) {
            add(d, 'amount', {
              code: 'ZERO_AMOUNT',
              severity: 'warning',
              basis: 'bank-practice',
              message: `The amount of this ${isContra ? 'contra record' : direction} is zero. No public source says whether a zero amount is allowed in a payment record; banks commonly reject it.`,
              fix: 'Enter the amount in pence in positions 36-46, or remove the record and correct the contra record and the UTL1 label.',
            });
          } else if (!isContra && amount > BACS_COMMON_PAYMENT_LIMIT_PENCE) {
            add(d, 'amount', {
              code: 'AMOUNT_OVER_COMMON_LIMIT',
              severity: 'warning',
              basis: 'bank-practice',
              message: `The amount ${formatPenceGrouped(amount)} is above 20,000,000.00 pounds, a limit one bank states for a single Bacs payment. The field itself can hold more.`,
              fix: 'Check your bank’s limit for a single payment. A payment this large may need another payment system.',
            });
          }
        }
      } else if (direction === 'auddis') {
        instructionCount++;
        if (amount !== null && amount !== 0) {
          add(d, 'amount', {
            code: 'AUDDIS_AMOUNT',
            severity: 'warning',
            basis: 'bank-practice',
            message: `This Direct Debit Instruction record (code ${code}) carries an amount of ${formatPenceGrouped(amount)}. Instruction records move no money and the guides give a zero amount.`,
            fix: 'Set positions 36-46 to 00000000000.',
          });
        }
      }

      /* Text fields */
      let lowerCaseKey: string | null = null;
      for (const key of TEXT_KEYS) {
        if (!has(d, key)) continue;
        const value = f[key]!;
        const def = DATA_DEF[key]!;
        const bad = firstNonBacsCharacter(value, true);
        if (bad) {
          const cp = bad.char.codePointAt(0)!;
          const printable = cp >= 0x20 && cp <= 0x7e;
          out.push(
            makeBacsFinding({
              code: 'CHARACTER_NOT_ALLOWED',
              severity: 'error',
              line: d.line,
              recordType: BACS_LAYOUTS_BY_ID[d.layout].name,
              field: isContra ? BACS_LAYOUTS_BY_ID.contra.fields[def.number - 1]!.name : def.name,
              start: def.start + bad.index,
              end: def.start + bad.index,
              value: printable ? bad.char : `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
              message: `${def.name} contains ${printable ? `the character ${bad.char}` : cp === 9 ? 'a tab character' : 'a character outside plain ASCII, such as an accented letter or a typographic quote'}, which is not allowed. Allowed are ${BACS_ALLOWED_CHARACTERS}.`,
              fix: 'Replace or remove the character, keeping the record at the same length.',
            }),
          );
        }
        if (lowerCaseKey === null && /[a-z]/.test(value)) lowerCaseKey = key;
      }
      if (lowerCaseKey !== null) {
        add(d, lowerCaseKey, {
          code: 'LOWER_CASE',
          severity: 'warning',
          basis: 'bank-practice',
          message: 'This record contains lower-case letters. Only upper-case letters are in the allowed character set. One public document says Bacs turns lower-case letters into spaces; one bank says it upper-cases them.',
          fix: 'Write the text in upper case.',
        });
      }
      for (const key of JUSTIFIED_KEYS) {
        if (!has(d, key)) continue;
        const value = f[key]!;
        if (value.startsWith(' ') && !isBlank(value)) {
          const def = DATA_DEF[key]!;
          add(d, key, {
            code: 'NOT_LEFT_JUSTIFIED',
            severity: 'warning',
            message: `${def.name} starts with a space. Text fields are left-justified and filled with spaces on the right.`,
            fix: `Move the value to start at position ${def.start} and pad with spaces on the right.`,
          });
        }
      }

      /* Record date (106-character records) */
      let dateKey = '';
      if (parsed.recordLength === 106 && d.text.length < 106) contraCheckable = false;
      if (parsed.recordLength === 106 && d.text.length >= 106) {
        const date = checkDateValue(d, 'processingDate', 'The record’s Processing Date', DATA_DEF.processingDate!);
        if (date) {
          dateKey = toIsoDate(date);
          recordDates.add(dateKey);
          if (!latestDate || compareDates(date, latestDate) > 0) latestDate = date;
          if (!datesSeen.has(dateKey)) {
            datesSeen.add(dateKey);
            // Reported once for each distinct date, on the first record that carries it.
            if (!uhlDate || compareDates(date, uhlDate) !== 0) weekendOrPast(d, 'processingDate', date);
            if (uhlDate) {
              const ahead = daysBetween(uhlDate, date);
              if (ahead < 0 || ahead > BACS_MAX_DAYS_AHEAD) {
                add(d, 'processingDate', {
                  code: 'RECORD_DATE_RANGE',
                  severity: 'warning',
                  basis: 'bank-practice',
                  message:
                    ahead < 0
                      ? `This record’s processing date ${dateKey} is earlier than the date in the UHL1 label (${toIsoDate(uhlDate)}). One bank guide says a record’s date must not be earlier than the UHL1 date. Other records with the same date are not listed.`
                      : `This record’s processing date ${dateKey} is ${ahead} days after the date in the UHL1 label (${toIsoDate(uhlDate)}). One bank guide allows at most ${BACS_MAX_DAYS_AHEAD} days. Other records with the same date are not listed.`,
                  fix: `Use a date from the UHL1 date to ${BACS_MAX_DAYS_AHEAD} days after it, or check your bank’s own limit.`,
                });
              }
            }
          }
        } else {
          contraCheckable = false;
        }
      }

      /* Originating account, contra bookkeeping */
      const originOk =
        has(d, 'originatingAccountNumber') && /^\d{6}$/.test(f.originatingSortCode!) && /^\d{8}$/.test(f.originatingAccountNumber!);
      const origin = `${f.originatingSortCode}${f.originatingAccountNumber}`;

      if (isContra) {
        contraCount++;
        if (has(d, 'originatingAccountNumber') && (f.destinationSortCode !== f.originatingSortCode || f.destinationAccountNumber !== f.originatingAccountNumber)) {
          out.push(
            makeBacsFinding({
              code: 'CONTRA_ACCOUNT_MISMATCH',
              severity: 'error',
              line: d.line,
              recordType: 'Contra Record',
              field: 'Destination Sort Code and Account Number',
              start: 1,
              end: 14,
              value: d.text.slice(0, 14),
              message: `In a contra record the destination account (positions 1-14, "${d.text.slice(0, 14)}") must be the same as the originating account (positions 18-31, "${d.text.slice(17, 31)}"): both are your own account.`,
              fix: `Set positions 1-14 to "${d.text.slice(17, 31)}", or, if this is not a contra record, change the reference in positions 65-82 from CONTRA.`,
            }),
          );
        }
        if (has(d, 'reference') && f.reference !== BACS_CONTRA_REFERENCE.padEnd(18, ' ')) {
          add(d, 'reference', {
            code: 'CONTRA_REFERENCE',
            severity: 'error',
            message: `The reference of a contra record must be the word CONTRA in positions 65-70, in upper case, followed by twelve spaces. It is "${f.reference}".`,
            fix: 'Set positions 65-82 to CONTRA followed by twelve spaces.',
          });
        }
        if (direction !== null && code !== '17' && code !== '99') {
          add(d, 'transactionCode', {
            code: 'CONTRA_TRANSACTION_CODE',
            severity: 'error',
            message: `A contra record has transaction code 17 (when it balances credits) or 99 (when it balances debits). This one has "${code}".`,
            fix: 'Set positions 16-17 to 17 in a file of credits, or 99 in a file of debits.',
          });
        } else if (code === '17' || code === '99') {
          contras.push({ record: d, balances: code === '17' ? 'credit' : 'debit' });
          const b = bucket(`${code === '17' ? 'credit' : 'debit'}|${origin}|${dateKey}`);
          b.contraCount++;
          b.firstContra ??= d;
          if (amount === null || !originOk) contraCheckable = false;
          else b.contras += amount;
        }
      } else {
        paymentCount++;
        firstPayment ??= d;
        if (amount !== null && direction !== 'auddis') paymentTotal += amount;
        if (direction === 'credit') {
          paymentCredits++;
          firstCreditPayment ??= d;
        } else if (direction === 'debit') {
          paymentDebits++;
          firstDebitPayment ??= d;
        }
        if (direction === 'credit' || direction === 'debit') {
          const b = bucket(`${direction}|${origin}|${dateKey}`);
          if (amount === null || !originOk) contraCheckable = false;
          else b.payments += amount;
        } else if (direction === null) {
          contraCheckable = false;
        }
        if (originOk) {
          if (firstOriginator === null) firstOriginator = origin;
          else if (origin !== firstOriginator && !originatorVaries) originatorVaries = d;
        }
        if (has(d, 'freeFormat') && !isBlank(f.freeFormat) && f.freeFormat !== '0000') {
          freeFormatCount++;
          freeFormatFirst ??= d;
        }

        /* Direct Debit reference */
        if ((direction === 'debit' || direction === 'auddis') && has(d, 'reference')) {
          const ref = f.reference!;
          const alnum = ref.replace(/[^A-Za-z0-9]/g, '');
          if (alnum.length < 6) {
            add(d, 'reference', {
              code: 'DD_REFERENCE_SHORT',
              severity: 'warning',
              basis: 'bank-practice',
              message: `The Direct Debit reference "${ref.trimEnd()}" has ${alnum.length} letters and digits. One bank guide requires at least six; spaces and punctuation do not count.`,
              fix: 'Use the reference from the Direct Debit Instruction, with at least six letters and digits.',
            });
          } else if (/^(.)\1*$/.test(alnum.toUpperCase())) {
            add(d, 'reference', {
              code: 'DD_REFERENCE_REPEATED',
              severity: 'warning',
              message: `The Direct Debit reference "${ref.trimEnd()}" is the same character repeated. A reference must not consist of one character throughout.`,
              fix: 'Use the reference from the Direct Debit Instruction.',
            });
          }
          if (ref.toUpperCase().startsWith('DDIC')) {
            add(d, 'reference', {
              code: 'DD_REFERENCE_DDIC',
              severity: 'warning',
              basis: 'bank-practice',
              message: 'The Direct Debit reference starts with DDIC. One payment provider says a reference must not start with those letters; no bank guide was found that says so.',
              fix: 'If your bank or bureau rejects the reference, change it and tell the payer.',
            });
          }
        }
      }
    }

    /* -------------------------------- Contras -------------------------------- */
    const wrongWay = new Set<BacsRecord>();
    for (const c of contras) {
      const have = c.balances === 'credit' ? paymentCredits : paymentDebits;
      const other = c.balances === 'credit' ? paymentDebits : paymentCredits;
      if (have === 0 && other > 0) {
        wrongWay.add(c.record);
        add(c.record, 'transactionCode', {
          code: 'CONTRA_TRANSACTION_CODE',
          severity: 'error',
          message:
            c.balances === 'credit'
              ? 'This contra record has code 17, which balances credits, but the payment records in the file are all debits. The contra of a file of debits has code 99.'
              : 'This contra record has code 99, which balances debits, but the payment records in the file are all credits. The contra of a file of credits has code 17.',
          fix: `Set positions 16-17 to ${c.balances === 'credit' ? '99' : '17'}.`,
        });
      }
    }
    for (const [key, b] of buckets) {
      if (b.contraCount === 0 || b.firstContra === null) continue;
      const [dir, , dateKey] = key.split('|') as [string, string, string];
      const c = b.firstContra;
      if (b.contraCount > 1) {
        add(c, 'reference', {
          code: 'MULTIPLE_CONTRAS',
          severity: 'warning',
          basis: 'bank-practice',
          message: `There are ${b.contraCount} contra records for the same account${dateKey ? ` and processing date ${dateKey}` : ''} (first on line ${c.line}). Some banks allow one contra per file or per day only; others allow one per payment. Their amounts were added together for the check against the payments.`,
          fix: 'Check your bank’s guide. If it allows one contra only, replace these with a single contra for the total.',
        });
      }
      if (!contraCheckable || wrongWay.has(c)) continue;
      if (b.contras !== b.payments) {
        add(c, 'amount', {
          code: 'CONTRA_AMOUNT',
          severity: 'error',
          value: b.contraCount > 1 ? `${b.contras} in ${b.contraCount} contra records` : c.fields.amount!,
          message: `The contra amount is ${formatPenceGrouped(b.contras)}, but the ${dir} records for the same originating account${dateKey ? ` and processing date ${dateKey}` : ''} add up to ${formatPenceGrouped(b.payments)}. A contra must equal the total of the records it balances. A record was probably added, removed or changed after the contra was written.`,
          fix:
            b.contraCount > 1
              ? `Make the contra records for this account${dateKey ? ' and date' : ''} add up to ${formatPenceGrouped(b.payments)}.`
              : `Set positions 36-46 to ${String(b.payments).padStart(11, '0')}.`,
        });
      }
    }

    if (originatorVaries) {
      const v: BacsRecord = originatorVaries;
      out.push(
        makeBacsFinding({
          code: 'ORIGINATING_ACCOUNT_VARIES',
          severity: 'warning',
          basis: 'bank-practice',
          line: v.line,
          recordType: 'Data Record',
          field: 'Originating Sort Code and Account Number',
          start: 18,
          end: 31,
          value: v.text.slice(17, 31),
          message: `The payment records do not all carry the same originating sort code and account (first difference on line ${v.line}). One bank guide expects every record to use the account of the contra record.`,
          fix: 'Use your own account’s sort code and number in positions 18-31 of every record, or check that your bank allows more than one originating account in a file.',
        }),
      );
    }
    if (firstCreditPayment && firstDebitPayment) {
      const later: BacsRecord = (firstCreditPayment as BacsRecord).line > (firstDebitPayment as BacsRecord).line ? firstCreditPayment : firstDebitPayment;
      add(later, 'transactionCode', {
        code: 'MIXED_CREDITS_DEBITS',
        severity: 'warning',
        basis: 'bank-practice',
        message: `The file contains both credits (${paymentCredits}) and debits (${paymentDebits}), not counting contra records. One public Bacs document says a file holds either credits or debits.`,
        fix: 'Send credits and debits in separate files unless your bank’s guide allows them together.',
      });
    }
    if (instructionCount > 0 && contraCount > 0) {
      const c = group.records.find((r) => r.layout === 'contra')!;
      add(c, 'reference', {
        code: 'CONTRA_IN_AUDDIS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file contains Direct Debit Instruction records (0N, 0C or 0S) and a contra record. One bank guide says contra records are not permitted in an AUDDIS file.',
        fix: 'Send Direct Debit Instructions in a file of their own, without a contra record.',
      });
    }

    /* ------------------------- Dates against each other ------------------------ */
    if (h1 && creation && uhlDate && compareDates(creation, uhlDate) > 0) {
      add(h1, 'creationDate', {
        code: 'CREATION_AFTER_PROCESSING',
        severity: 'warning',
        basis: 'bank-practice',
        message: `Creation Date ${toIsoDate(creation)} is later than the processing date in the UHL1 label (${toIsoDate(uhlDate)}). One bank guide says the creation date must not be later than the processing day.`,
        fix: 'Set the creation date to the day the file was made, and the processing date to a later Bacs processing day.',
      });
    }
    if (h1 && expiration && latestDate && compareDates(expiration, latestDate) <= 0) {
      add(h1, 'expirationDate', {
        code: 'EXPIRATION_NOT_AFTER_PROCESSING',
        severity: 'warning',
        message: `Expiration Date ${toIsoDate(expiration)} is not later than the last processing date in the file (${toIsoDate(latestDate)}). The bank guides say it must be later than every processing date.`,
        fix: 'Set positions 48-53 to a date after the last processing date in the file.',
      });
    }

    /* ------------------------------- EOF labels ------------------------------- */
    const e1 = group.eof1;
    if (e1) {
      if (h1) {
        const a = h1.text.padEnd(80, ' ');
        const b = e1.text.padEnd(80, ' ');
        const diff = [...Array(80).keys()].find((i) => i >= 4 && (i < 54 || i >= 60) && a[i] !== b[i]);
        if (diff !== undefined) {
          out.push(
            makeBacsFinding({
              code: 'EOF1_MISMATCH',
              severity: 'warning',
              line: e1.line,
              recordType: BACS_LAYOUTS_BY_ID.eof1.name,
              start: diff + 1,
              end: diff + 1,
              value: b[diff]!,
              message: `The EOF1 label does not repeat the HDR1 label on line ${h1.line}: the first difference is at position ${diff + 1}. Positions 5-54 and 61-80 are meant to be identical in the two labels (55-60, the block count, is not compared).`,
              fix: 'Copy positions 5-54 and 61-80 of the HDR1 label into the EOF1 label.',
            }),
          );
        }
      } else {
        checkLabel(e1);
      }
    }
    const e2 = group.eof2;
    if (e2) {
      if (h2) {
        const a = h2.text.padEnd(80, ' ');
        const b = e2.text.padEnd(80, ' ');
        const diff = [...Array(80).keys()].find((i) => i >= 4 && a[i] !== b[i]);
        if (diff !== undefined) {
          out.push(
            makeBacsFinding({
              code: 'EOF2_MISMATCH',
              severity: 'warning',
              line: e2.line,
              recordType: BACS_LAYOUTS_BY_ID.eof2.name,
              start: diff + 1,
              end: diff + 1,
              value: b[diff]!,
              message: `The EOF2 label does not repeat the HDR2 label on line ${h2.line}: the first difference is at position ${diff + 1}. Positions 5-80 are meant to be identical in the two labels.`,
              fix: 'Copy positions 5-80 of the HDR2 label into the EOF2 label.',
            }),
          );
        }
      } else {
        checkLabel(e2);
      }
    }

    /* -------------------------------- UTL1 label ------------------------------ */
    const t = group.utl1;
    if (t) {
      checkLabel(t);
      const num = (key: string): number | null => {
        if (!has(t, key)) return null;
        const v = t.fields[key]!;
        if (DIGITS.test(v)) return Number(v);
        const def = getBacsField(BACS_LAYOUTS_BY_ID.utl1, key);
        add(t, key, {
          code: 'FIELD_NOT_NUMERIC',
          severity: 'error',
          message: /^[\d ]+$/.test(v)
            ? `${def.name} contains spaces. It is a numeric field: right-justified and filled with zeros.`
            : `${def.name} contains characters other than digits.`,
          fix: `Fill positions ${def.start}-${def.end} with digits, using leading zeros.`,
        });
        return null;
      };
      const tDebit = num('debitTotal');
      const tCredit = num('creditTotal');
      const tDebitCount = num('debitCount');
      const tCreditCount = num('creditCount');

      // With Direct Debit Instruction records in the file, only one source says how the label is filled.
      const soft = instructionCount > 0;
      const mismatch = (key: string, code: string, message: string, expected: string): void => {
        const def = getBacsField(BACS_LAYOUTS_BY_ID.utl1, key);
        add(t, key, {
          code,
          severity: soft ? 'warning' : 'error',
          basis: soft ? 'bank-practice' : 'bacs-format',
          message: soft ? `${message} This file contains Direct Debit Instruction records, for which only one bank guide describes the totals (all zeros).` : message,
          fix: `Set positions ${def.start}-${def.end} to ${expected}.`,
        });
      };
      if (amountsComputable) {
        if (tDebit !== null && tDebit !== debit) {
          mismatch(
            'debitTotal',
            'DEBIT_TOTAL',
            `Debit Value Total says ${formatPenceGrouped(tDebit)}, but the debit records (codes 01, 17, 18 and 19, a code 17 contra included) add up to ${formatPenceGrouped(debit)}.`,
            String(debit).padStart(13, '0'),
          );
        }
        if (tCredit !== null && tCredit !== credit) {
          mismatch(
            'creditTotal',
            'CREDIT_TOTAL',
            `Credit Value Total says ${formatPenceGrouped(tCredit)}, but the credit records (codes 99, Z4 and Z5, a code 99 contra included) add up to ${formatPenceGrouped(credit)}. A record was probably added, removed or changed after the totals were written.`,
            String(credit).padStart(13, '0'),
          );
        }
      }
      if (countsComputable) {
        if (tDebitCount !== null && tDebitCount !== debitCount) {
          mismatch(
            'debitCount',
            'DEBIT_COUNT',
            `Debit Item Count says ${tDebitCount}, but there are ${debitCount} debit records. Contra records are counted.`,
            String(debitCount).padStart(7, '0'),
          );
        }
        if (tCreditCount !== null && tCreditCount !== creditCount) {
          mismatch(
            'creditCount',
            'CREDIT_COUNT',
            `Credit Item Count says ${tCreditCount}, but there are ${creditCount} credit records. Contra records are counted.`,
            String(creditCount).padStart(7, '0'),
          );
        }
      }
      if (!soft && tDebit !== null && tCredit !== null && tDebit !== tCredit) {
        out.push(
          makeBacsFinding({
            code: 'TOTALS_NOT_BALANCED',
            severity: 'error',
            line: t.line,
            recordType: BACS_LAYOUTS_BY_ID.utl1.name,
            field: 'Debit Value Total and Credit Value Total',
            start: 5,
            end: 30,
            value: t.text.slice(4, 30),
            message: `The UTL1 label gives a debit total of ${formatPenceGrouped(tDebit)} and a credit total of ${formatPenceGrouped(tCredit)}. In a full Standard 18 file the two are equal, because a contra record balances the payments against your own account.${contraCount === 0 ? ' This file has no contra record.' : ''}`,
            fix:
              contraCount === 0
                ? 'Add a contra record for the total of the payments (code 17 in a file of credits, 99 in a file of debits) and include it in the UTL1 totals and counts.'
                : 'Correct the contra amount and the totals so that debits equal credits.',
          }),
        );
      }

      if (has(t, 'ddiCount')) {
        const ddi = t.fields.ddiCount!;
        if (!isBlank(ddi) && !DIGITS.test(ddi)) {
          add(t, 'ddiCount', {
            code: 'DDI_COUNT',
            severity: 'warning',
            basis: 'bank-practice',
            message: `DDI Count "${ddi}" is neither digits nor spaces.`,
            fix: `Set positions 53-59 to ${String(instructionCount).padStart(7, '0')}.`,
          });
        } else if ((isBlank(ddi) ? 0 : Number(ddi)) !== instructionCount) {
          add(t, 'ddiCount', {
            code: 'DDI_COUNT',
            severity: 'warning',
            basis: 'bank-practice',
            message: `DDI Count says ${isBlank(ddi) ? 'nothing (spaces)' : Number(ddi)}, but there are ${instructionCount} Direct Debit Instruction records (codes 0N, 0C and 0S). One bank guide says this field counts those records and nothing else.`,
            fix: `Set positions 53-59 to ${String(instructionCount).padStart(7, '0')}.`,
          });
        }
      }
    }

    if (group.records.length === 0 && parsed.hasLabels) {
      out.push(
        makeBacsFinding({
          code: 'NO_DATA_RECORDS',
          severity: 'info',
          basis: 'tool',
          line: t?.line ?? u?.line ?? h1?.line ?? null,
          message: 'There are no data records between the header labels and the trailer labels, so the file carries no payments.',
          fix: 'Add the data records, or do not send the file.',
        }),
      );
    }

    return { credit, debit, creditCount, debitCount, paymentCount, paymentTotal, contraCount, instructionCount, paymentCredits, paymentDebits };
  }

  if (freeFormatFirst !== null) {
    const r: BacsRecord = freeFormatFirst;
    add(r, 'freeFormat', {
      code: 'FREE_FORMAT_USED',
      severity: 'info',
      basis: 'bank-practice',
      message: `${freeFormatCount} payment record(s) carry data in the free format field, positions 32-35 (first on line ${r.line}). Its use differs between banks: spaces, zeros, a payroll cross-reference or a bank’s own flag.`,
      fix: 'Nothing to fix if your bank or payroll scheme asks for this value. Otherwise fill positions 32-35 with spaces.',
    });
  }

  sortBacsFindings(out);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const kind: BacsFileKind =
    filePaymentCredits > 0 && filePaymentDebits > 0
      ? 'mixed'
      : filePaymentCredits > 0
        ? 'credit'
        : filePaymentDebits > 0
          ? 'debit'
          : fileInstructionCount > 0
            ? 'auddis'
            : 'empty';
  const g0 = parsed.groups[0];
  const fp = firstPayment as BacsRecord | null;
  const summary: BacsFileSummary = {
    lineEnding: parsed.lineEnding,
    recordCount: parsed.recordCount,
    hasLabels: parsed.hasLabels,
    recordLength: parsed.recordLength,
    kind,
    submitterServiceUserNumber: (vol1?.fields.serviceUserNumber ?? '').trim(),
    serviceUserNumber: (g0?.hdr1?.fields.serviceUserNumber ?? '').trim(),
    serialNumber: (vol1?.fields.serialNumber ?? '').trim(),
    originatorName: (fp?.fields.originatorName ?? '').trim(),
    originatingSortCode: (fp?.fields.originatingSortCode ?? '').trim(),
    originatingAccountNumber: (fp?.fields.originatingAccountNumber ?? '').trim(),
    processingDate: isoOrRaw(g0?.uhl1?.fields.processingDate),
    recordDates: [...recordDates].sort(),
    creationDate: isoOrRaw(g0?.hdr1?.fields.creationDate),
    expirationDate: isoOrRaw(g0?.hdr1?.fields.expirationDate),
    paymentCount: filePaymentCount,
    paymentTotalPence: filePaymentTotal,
    contraCount: fileContraCount,
    instructionCount: fileInstructionCount,
    creditCount: fileCreditCount,
    debitCount: fileDebitCount,
    totalCreditPence: fileCredit,
    totalDebitPence: fileDebit,
    balanced: fileCredit === fileDebit && fileCredit > 0,
    transactionCodes: [...codesUsed].sort(),
    groups: summaries,
  };

  return { findings: out, counts, summary, noErrors: counts.error === 0, verdict: bacsVerdictText(counts) };
}

/** What the checks are based on. Shown with every verdict. */
export const BACS_BASIS_CAVEAT =
  'The official Standard 18 specification is not public. These checks follow the layout that published bank guides agree on, and have not been compared with a file produced by a bank. Your bank or bureau applies its own additional rules, so test the file with them before relying on it.';

/** What this library deliberately does not check. */
export const BACS_NOT_CHECKED: readonly string[] = [
  'The UK modulus check of sort code and account number is not performed.',
  'Whether a sort code or an account exists is not checked.',
  'Bank holidays are not checked: only Saturdays and Sundays are flagged.',
  'Whether the Service User Number is valid, or linked to the originating account, cannot be checked.',
  'Whether a submission serial number was used before cannot be checked.',
  'Each bank’s own limits, cut-off times and field conventions are not checked.',
];

/** Overall verdict. Deliberately never says that a bank will accept the file. */
export function bacsVerdictText(counts: { error: number; warning: number; info: number }): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (counts.error > 0) {
    return `${plural(counts.error, 'format error')} found${
      counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''
    }. Fix the errors before sending this file to your bank or bureau.`;
  }
  if (counts.warning > 0) {
    return `No format errors found, with ${plural(counts.warning, 'warning')} to review. ${BACS_BASIS_CAVEAT}`;
  }
  return `No format errors found. ${BACS_BASIS_CAVEAT}`;
}
