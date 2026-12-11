/**
 * ABA validator.
 *
 * validateAba never throws on bad input: every problem becomes a Finding with
 * a severity, a location and a suggested fix.
 *
 * Severity policy (sources and disagreements: docs/aba-sources.md)
 * - error:   the industry procedures and the bank guides agree on the rule.
 * - warning: the format allows it but it is likely a mistake, or the sources
 *            disagree / the rule is one bank's own (basis "bank-practice").
 * - info:    a note, including what kind of file this is.
 */

import { compareDates, dayOfWeek, formatCentsGrouped, toIsoDate, type CalendarDate } from '../nacha/format.js';
import { sortFindings } from '../nacha/findings.js';
import type { Finding } from '../nacha/types.js';
import { ABA_INDICATORS, getAbaIndicator, getAbaTransactionCode } from './codes.js';
import { ABA_LAYOUTS_BY_ID } from './fields.js';
import { abaFieldFinding, abaLayoutLabel, makeAbaFinding } from './findings.js';
import { firstNonBecsCharacter, isBsbFormat, parseDDMMYY } from './format.js';
import { parseAba } from './parse.js';
import type { AbaBatchSummary, AbaFileSummary, AbaRecord, AbaValidationResult, ParsedAbaFile } from './types.js';

export interface AbaValidateOptions {
  /** "Today" for date plausibility checks. Defaults to the local date. */
  readonly today?: CalendarDate;
}

const DIGITS = /^\d+$/;

function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

function num(record: AbaRecord, key: string): number | null {
  const v = record.fields[key];
  return v !== undefined && DIGITS.test(v) ? Number(v) : null;
}

function localToday(): CalendarDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

function isoOrRaw(ddmmyy: string | undefined): string {
  if (ddmmyy === undefined) return '';
  const d = parseDDMMYY(ddmmyy);
  return d ? toIsoDate(d) : ddmmyy.trim();
}

const pad10 = (n: number): string => String(n).padStart(10, '0');

export function validateAba(input: string | ParsedAbaFile, options: AbaValidateOptions = {}): AbaValidationResult {
  const parsed = typeof input === 'string' ? parseAba(input) : input;
  const today = options.today ?? localToday();
  const out: Finding[] = [...parsed.findings];

  /** Format checks driven by the field definitions. Returns the keys that were reported. */
  const checkFormats = (record: AbaRecord): Set<string> => {
    const reported = new Set<string>();
    for (const def of ABA_LAYOUTS_BY_ID[record.layout].fields) {
      // A record that is too short is reported once, as RECORD_LENGTH.
      // The fields that fall off its end are not reported again.
      if (record.text.length < def.end) continue;
      const value = record.fields[def.key]!;
      if (def.key === 'recordType') continue;
      if (def.literal !== undefined) {
        if (value !== def.literal) {
          reported.add(def.key);
          out.push(
            abaFieldFinding(record, def.key, {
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
        reported.add(def.key);
        const hasSpaces = /^[\d ]+$/.test(value);
        out.push(
          abaFieldFinding(record, def.key, {
            code: 'FIELD_NOT_NUMERIC',
            severity: 'error',
            message: hasSpaces
              ? `${def.name} is a numeric field but contains spaces. Numeric fields are right-justified and filled with zeros, not spaces.`
              : `${def.name} is a numeric field but contains characters other than digits.`,
            fix: hasSpaces
              ? `Fill positions ${def.start}-${def.end} with digits, using leading zeros.`
              : `Put only digits in positions ${def.start}-${def.end}. If the value looks shifted, a field earlier in the record has the wrong length.`,
          }),
        );
      } else if (def.format === 'bsb' && !isBsbFormat(value)) {
        reported.add(def.key);
        const sixDigits = /^\d{6} ?$|^ ?\d{6}$/.test(value);
        out.push(
          abaFieldFinding(record, def.key, {
            code: 'BSB_FORMAT',
            severity: 'error',
            message: sixDigits
              ? `${def.name} "${value}" has no hyphen. In an ABA file a BSB is written as three digits, a hyphen, three digits.`
              : `${def.name} "${value}" is not a BSB in the form NNN-NNN (three digits, a hyphen in position ${def.start + 3}, three digits).`,
            fix: `Write the BSB in positions ${def.start}-${def.end} as NNN-NNN, for example 123-456. If a leading zero was dropped by a spreadsheet, restore it.`,
          }),
        );
      } else if (def.format === 'account') {
        const body = value.trim();
        if (body === '' || /^[0 -]+$/.test(value)) {
          reported.add(def.key);
          out.push(
            abaFieldFinding(record, def.key, {
              code: 'ACCOUNT_NUMBER_BLANK',
              severity: 'error',
              message: `${def.name} is ${body === '' ? 'blank' : 'all zeros'}. It must contain an account number.`,
              fix: `Enter the account number in positions ${def.start}-${def.end}, right-justified with spaces on the left.`,
            }),
          );
        } else if (!/^[A-Za-z0-9 -]+$/.test(value)) {
          reported.add(def.key);
          out.push(
            abaFieldFinding(record, def.key, {
              code: 'ACCOUNT_NUMBER_CHARACTERS',
              severity: 'error',
              message: `${def.name} contains characters that are not allowed. Only digits, hyphens and (in the industry procedures) letters may appear, with spaces on the left.`,
              fix: 'Remove punctuation other than hyphens from the account number.',
            }),
          );
        } else {
          if (/[A-Za-z]/.test(body)) {
            out.push(
              abaFieldFinding(record, def.key, {
                code: 'ACCOUNT_NUMBER_LETTERS',
                severity: 'warning',
                basis: 'bank-practice',
                message: `${def.name} contains letters. The industry procedures allow letters, but some bank guides accept digits and hyphens only.`,
                fix: 'Check the account number against its source. If it really contains letters, confirm with your bank that it accepts them.',
              }),
            );
          }
          if (value.endsWith(' ') || /\S\s+\S/.test(value)) {
            out.push(
              abaFieldFinding(record, def.key, {
                code: 'ACCOUNT_NOT_RIGHT_JUSTIFIED',
                severity: 'warning',
                message: `${def.name} is not right-justified${/\S\s+\S/.test(value) ? ' or has a space inside it' : ''}. The account number ends at position ${def.end} and is filled with spaces on the left.`,
                fix: `Move the account number so that its last character is in position ${def.end}: "${body.replace(/\s+/g, '').padStart(def.length, ' ')}".`,
              }),
            );
          }
        }
      } else if (def.format === 'blank' && !isBlank(value)) {
        reported.add(def.key);
        const headerVariant = record.layout === 'descriptive' && (def.key === 'blank1' || def.key === 'blank3');
        out.push(
          abaFieldFinding(record, def.key, {
            code: 'RESERVED_NOT_BLANK',
            severity: 'warning',
            basis: headerVariant ? 'bank-practice' : 'aba-format',
            message: headerVariant
              ? `Positions ${def.start}-${def.end} of the descriptive record are blank in the standard layout but contain data here. Some banks define their own use for these positions (${def.key === 'blank1' ? 'a funding BSB and account number' : 'a processing time'}); banks that follow the standard layout reject anything but spaces.`
              : `Positions ${def.start}-${def.end} must be blank but contain data. A field before them may be too long.`,
            fix: headerVariant
              ? 'Keep the data only if your own bank’s file specification asks for it. Otherwise fill these positions with spaces.'
              : 'Fill these positions with spaces.',
          }),
        );
      } else if (def.format === 'alphanumeric') {
        const bad = firstNonBecsCharacter(value);
        // Characters outside printable ASCII are already reported by the parser.
        if (bad && /[\x20-\x7E]/.test(bad.char)) {
          out.push(
            makeAbaFinding({
              code: 'CHARACTER_NOT_ALLOWED',
              severity: 'error',
              line: record.line,
              recordType: abaLayoutLabel(record.layout),
              field: def.name,
              start: def.start + bad.index,
              end: def.start + bad.index,
              value: bad.char,
              message: `${def.name} contains the character ${bad.char} which is not in the Direct Entry character set. Allowed are letters, digits, spaces and + - @ $ ! % & ( ) * . / # = : ; ? , ' [ ] _ ^`,
              fix: 'Replace or remove the character, keeping the record at 120 characters.',
            }),
          );
        }
      }
    }
    return reported;
  };

  const notLeftJustified = (record: AbaRecord, key: string): void => {
    const value = record.fields[key]!;
    if (value.startsWith(' ') && !isBlank(value)) {
      const def = ABA_LAYOUTS_BY_ID[record.layout].fields.find((f) => f.key === key)!;
      out.push(
        abaFieldFinding(record, key, {
          code: 'NOT_LEFT_JUSTIFIED',
          severity: 'warning',
          message: `${def.name} starts with a space. Text fields are left-justified and filled with spaces on the right.`,
          fix: `Move the value to start at position ${def.start} and pad with spaces on the right.`,
        }),
      );
    }
  };

  const mustNotBeBlank = (record: AbaRecord, key: string, why: string, fix: string): void => {
    const def = ABA_LAYOUTS_BY_ID[record.layout].fields.find((f) => f.key === key)!;
    if (isBlank(record.fields[key])) {
      out.push(abaFieldFinding(record, key, { code: 'FIELD_BLANK', severity: 'error', message: `${def.name} is blank. ${why}`, fix }));
    } else {
      notLeftJustified(record, key);
    }
  };

  if (parsed.batches.length > 1) {
    const second = parsed.batches[1]!;
    out.push(
      makeAbaFinding({
        code: 'MULTIPLE_BATCHES',
        severity: 'warning',
        basis: 'bank-practice',
        line: second.header?.line ?? second.details[0]?.line ?? second.total?.line ?? null,
        message: `The file contains ${parsed.batches.length} sets of descriptive, detail and file total records. A few bank channels accept several sets in one file; most accept only one descriptive record and one file total record. Each set was checked against its own totals.`,
        fix: 'Unless your bank’s specification allows multi-batch files, split this into one file per descriptive record.',
      }),
    );
  }

  const summaries: AbaBatchSummary[] = [];
  let fileCredit = 0;
  let fileDebit = 0;
  let fileCreditCount = 0;
  let fileDebitCount = 0;
  let fileCount = 0;
  let totalsComputable = true;
  const codesUsed = new Set<string>();

  for (const batch of parsed.batches) {
    /* --------------------------- Descriptive record -------------------------- */
    const h = batch.header;
    if (h) {
      const reported = checkFormats(h);

      const reel = h.fields.reelSequenceNumber!;
      if (!reported.has('reelSequenceNumber') && reel !== '01') {
        out.push(
          abaFieldFinding(h, 'reelSequenceNumber', {
            code: 'REEL_SEQUENCE',
            severity: 'warning',
            basis: 'bank-practice',
            message: `Reel Sequence Number is "${reel}". The industry procedures number reels from 01, and the bank guides require 01 for a file sent electronically.`,
            fix: 'Set positions 19-20 to 01.',
          }),
        );
      }

      const fi = h.fields.financialInstitution!;
      if (isBlank(fi)) {
        out.push(
          abaFieldFinding(h, 'financialInstitution', {
            code: 'FIELD_BLANK',
            severity: 'error',
            message: 'User’s Financial Institution is blank. It must be the approved three-character abbreviation of the bank the file is lodged with.',
            fix: 'Enter your bank’s abbreviation in positions 21-23, for example ANZ, CBA, NAB or WBC. Your bank’s file specification gives the exact value.',
          }),
        );
      } else if (!/^[A-Z]{3}$/.test(fi)) {
        out.push(
          abaFieldFinding(h, 'financialInstitution', {
            code: 'FINANCIAL_INSTITUTION_FORMAT',
            severity: 'warning',
            message: `User’s Financial Institution "${fi}" is not three upper-case letters. Approved abbreviations look like ANZ, CBA, NAB or WBC.`,
            fix: 'Enter the three-letter abbreviation from your bank’s file specification in positions 21-23.',
          }),
        );
      }

      mustNotBeBlank(h, 'userName', 'It identifies who is supplying the file and must not be all spaces.', 'Enter your organisation’s name, as registered with your bank for Direct Entry, starting at position 31.');

      if (!reported.has('userId') && /^0+$/.test(h.fields.userId!)) {
        out.push(
          abaFieldFinding(h, 'userId', {
            code: 'USER_ID_ZEROS',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'User Identification Number is 000000. Some online banking channels ask for zeros and apply your real Direct Entry User ID themselves; others require the real number and reject zeros.',
            fix: 'Confirm with your bank’s file specification that zeros are expected, otherwise enter your six-digit Direct Entry User ID.',
          }),
        );
      }

      if (isBlank(h.fields.description)) {
        out.push(
          abaFieldFinding(h, 'description', {
            code: 'DESCRIPTION_BLANK',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'Description of Entries is blank. The industry procedures say it should describe the contents of the file; several bank guides reject a blank description.',
            fix: 'Enter a short description such as PAYROLL or CREDITORS (up to 12 characters) starting at position 63.',
          }),
        );
      } else {
        notLeftJustified(h, 'description');
      }

      const rawDate = h.fields.processingDate!;
      const date = parseDDMMYY(rawDate);
      if (!date) {
        if (DIGITS.test(rawDate)) {
          const looksReversed = parseDDMMYY(rawDate.slice(4, 6) + rawDate.slice(2, 4) + rawDate.slice(0, 2)) !== null;
          out.push(
            abaFieldFinding(h, 'processingDate', {
              code: 'INVALID_DATE',
              severity: 'error',
              message: `Date to be Processed "${rawDate}" is not a valid date in DDMMYY format.${looksReversed ? ' It would be valid read as YYMMDD, so the day and year may be the wrong way round.' : ''}`,
              fix: 'Write the date as day, month, two-digit year: 15 January 2030 is 150130.',
            }),
          );
        }
      } else {
        const dow = dayOfWeek(date);
        if (dow === 0 || dow === 6) {
          out.push(
            abaFieldFinding(h, 'processingDate', {
              code: 'PROCESSING_DATE_WEEKEND',
              severity: 'warning',
              message: `Date to be Processed ${toIsoDate(date)} is a ${dow === 6 ? 'Saturday' : 'Sunday'}. Direct Entry files are processed on banking days, so the bank may move the payments to the next banking day or reject the file.`,
              fix: 'Use a banking day (Monday to Friday, excluding public holidays).',
            }),
          );
        }
        if (compareDates(date, today) < 0) {
          // 300115 is 30 January 2015 as DDMMYY, but was probably meant as 15 January 2030 (YYMMDD).
          const reversed = parseDDMMYY(rawDate.slice(4, 6) + rawDate.slice(2, 4) + rawDate.slice(0, 2));
          const reversedHint =
            reversed && compareDates(reversed, today) >= 0
              ? ` Read as YYMMDD it would be ${toIsoDate(reversed)}; if that is the date you meant, the day and year are the wrong way round.`
              : '';
          out.push(
            abaFieldFinding(h, 'processingDate', {
              code: 'PROCESSING_DATE_PAST',
              severity: 'warning',
              basis: 'bank-practice',
              message: `Date to be Processed ${toIsoDate(date)} is in the past. If this file has not been sent yet, the bank may process it immediately or reject it; how far back a date may be is set by each bank’s channel.${reversedHint}`,
              fix: 'If the file is still to be sent, set the date to the banking day on which you want it processed.',
            }),
          );
        }
      }
    }

    /* ----------------------------- Detail records ---------------------------- */
    let credit = 0;
    let debit = 0;
    let creditCount = 0;
    let debitCount = 0;
    let computable = true;
    let firstTrace: string | null = null;
    let traceVaries: AbaRecord | null = null;

    for (const d of batch.details) {
      const reported = checkFormats(d);

      const indicator = d.fields.indicator!;
      const indicatorDef = getAbaIndicator(indicator);
      if (!indicatorDef) {
        out.push(
          abaFieldFinding(d, 'indicator', {
            code: 'INVALID_INDICATOR',
            severity: 'error',
            message: `Indicator "${indicator}" is not valid. It must be a space or one of ${ABA_INDICATORS.filter((i) => i.value !== ' ').map((i) => i.value).join(', ')}.`,
            fix: 'Set position 18 to a space unless the transaction needs one of the indicator letters. If the value looks like part of the account number, the account number is one position too far right.',
          }),
        );
      }

      const txCode = d.fields.transactionCode!;
      const tx = getAbaTransactionCode(txCode);
      const amount = num(d, 'amount');
      if (!tx) {
        computable = false;
        if (!reported.has('transactionCode')) {
          out.push(
            abaFieldFinding(d, 'transactionCode', {
              code: 'INVALID_TRANSACTION_CODE',
              severity: 'error',
              message: `Transaction Code "${txCode}" is not valid. Use 13 for a debit, 50 for a general credit, or 51 to 57 for the specific kinds of credit (53 is pay).`,
              fix: 'Set positions 19-20 to a valid transaction code.',
            }),
          );
        }
      } else {
        codesUsed.add(tx.code);
        if (tx.direction === 'credit') creditCount++;
        else debitCount++;
        if (amount !== null) {
          if (tx.direction === 'credit') credit += amount;
          else debit += amount;
        } else {
          computable = false;
        }
      }
      if (amount === 0) {
        out.push(
          abaFieldFinding(d, 'amount', {
            code: 'ZERO_AMOUNT',
            severity: 'error',
            message: 'The amount is zero. Every detail record must carry an amount greater than zero.',
            fix: 'Enter the amount in cents in positions 21-30, right-justified with leading zeros, or remove the record and correct the totals and count in the file total record.',
          }),
        );
      }

      mustNotBeBlank(d, 'accountTitle', 'The name of the account to be credited or debited is mandatory.', 'Enter the account name starting at position 31, padded with spaces on the right.');
      if (isBlank(d.fields.lodgementReference)) {
        out.push(
          abaFieldFinding(d, 'lodgementReference', {
            code: 'LODGEMENT_REFERENCE_BLANK',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'Lodgement Reference is blank. It is the text the account holder sees on their statement; several bank guides reject a blank reference.',
            fix: 'Enter a reference such as a pay period or invoice number (up to 18 characters) starting at position 63.',
          }),
        );
      } else {
        notLeftJustified(d, 'lodgementReference');
      }
      mustNotBeBlank(d, 'remitterName', 'The name of the remitter is mandatory; it is what the other party sees against the transaction.', 'Enter your organisation’s name (up to 16 characters) starting at position 97.');

      const tax = num(d, 'withholdingTax');
      if (tax !== null && tax > 0 && indicatorDef && !indicatorDef.withholdingTax) {
        out.push(
          abaFieldFinding(d, 'withholdingTax', {
            code: 'WITHHOLDING_TAX_WITHOUT_INDICATOR',
            severity: 'warning',
            message: `Amount of Withholding Tax is ${formatCentsGrouped(tax)}, but the Indicator in position 18 is ${indicator === ' ' ? 'a space' : `"${indicator}"`}. A withholding tax amount goes with indicator W, X or Y; otherwise the field is all zeros.`,
            fix: 'If no withholding tax was deducted, set positions 113-120 to 00000000 (a non-zero value here often means the record is shifted). Otherwise set position 18 to W, X or Y.',
          }),
        );
      }

      if (!reported.has('traceBsb') && !reported.has('traceAccountNumber')) {
        const trace = `${d.fields.traceBsb} ${d.fields.traceAccountNumber!.trim()}`;
        if (firstTrace === null) firstTrace = trace;
        else if (trace !== firstTrace && !traceVaries) traceVaries = d;
      }
    }

    if (traceVaries) {
      out.push(
        makeAbaFinding({
          code: 'TRACE_ACCOUNT_VARIES',
          severity: 'info',
          basis: 'bank-practice',
          line: traceVaries.line,
          recordType: 'Detail Record (1)',
          field: 'Trace Record BSB and Account Number',
          start: 81,
          end: 96,
          value: traceVaries.text.padEnd(96, ' ').slice(80, 96),
          message: `The detail records do not all carry the same trace BSB and account (first difference on line ${traceVaries.line}). The format allows this, but some bank channels accept only one trace account per file.`,
          fix: 'Nothing to fix if this is intended and your bank allows it. Otherwise use your own account’s BSB and number in positions 81-96 of every detail record.',
        }),
      );
    }

    if (batch.details.length === 0 && (h || batch.total)) {
      out.push(
        makeAbaFinding({
          code: 'NO_DETAIL_RECORDS',
          severity: 'warning',
          line: batch.total?.line ?? h?.line ?? null,
          message: 'There are no Detail Records (1) between the descriptive record and the file total record, so the file carries no transactions. Banks reject an empty file.',
          fix: 'Add at least one detail record, or do not send the file.',
        }),
      );
    }

    /* ---------------------------- File total record --------------------------- */
    const t = batch.total;
    if (t) {
      checkFormats(t);
      const count = num(t, 'recordCount');
      if (count !== null && count !== batch.details.length) {
        out.push(
          abaFieldFinding(t, 'recordCount', {
            code: 'RECORD_COUNT',
            severity: 'error',
            message: `Count of Records Type 1 says ${count}, but there are ${batch.details.length} detail records. The count covers every type 1 record, including a balancing entry, and not the header or trailer.`,
            fix: `Set positions 75-80 to ${String(batch.details.length).padStart(6, '0')}.`,
          }),
        );
      }
      if (computable) {
        const tCredit = num(t, 'creditTotal');
        if (tCredit !== null && tCredit !== credit) {
          out.push(
            abaFieldFinding(t, 'creditTotal', {
              code: 'CREDIT_TOTAL',
              severity: 'error',
              message: `Credit Total Amount says ${formatCentsGrouped(tCredit)}, but the credit detail records (codes 50-57) add up to ${formatCentsGrouped(credit)}. A record was probably added, removed or changed after the totals were written.`,
              fix: `Set positions 31-40 to ${pad10(credit)}.`,
            }),
          );
        }
        const tDebit = num(t, 'debitTotal');
        if (tDebit !== null && tDebit !== debit) {
          out.push(
            abaFieldFinding(t, 'debitTotal', {
              code: 'DEBIT_TOTAL',
              severity: 'error',
              message: `Debit Total Amount says ${formatCentsGrouped(tDebit)}, but the debit detail records (code 13) add up to ${formatCentsGrouped(debit)}.`,
              fix: `Set positions 41-50 to ${pad10(debit)}.`,
            }),
          );
        }
        const net = Math.abs(credit - debit);
        const tNet = num(t, 'netTotal');
        if (tNet !== null && tNet !== net) {
          out.push(
            abaFieldFinding(t, 'netTotal', {
              code: 'NET_TOTAL',
              severity: 'error',
              message: `Net Total Amount says ${formatCentsGrouped(tNet)}, but the difference between the credits (${formatCentsGrouped(credit)}) and the debits (${formatCentsGrouped(debit)}) in the detail records is ${formatCentsGrouped(net)}.`,
              fix: `Set positions 21-30 to ${pad10(net)}.`,
            }),
          );
        }
      }
    }

    fileCredit += credit;
    fileDebit += debit;
    fileCreditCount += creditCount;
    fileDebitCount += debitCount;
    fileCount += batch.details.length;
    if (!computable) totalsComputable = false;
    summaries.push({
      line: h?.line ?? batch.details[0]?.line ?? t?.line ?? 0,
      financialInstitution: (h?.fields.financialInstitution ?? '').trim(),
      userName: (h?.fields.userName ?? '').trim(),
      userId: (h?.fields.userId ?? '').trim(),
      description: (h?.fields.description ?? '').trim(),
      processingDate: isoOrRaw(h?.fields.processingDate),
      transactionCount: batch.details.length,
      totalCreditCents: credit,
      totalDebitCents: debit,
    });
  }

  /* --------------------------------- Balance -------------------------------- */
  if (totalsComputable && fileCount > 0 && (fileCredit > 0 || fileDebit > 0)) {
    const balanced = fileCredit === fileDebit;
    const mixed = !balanced && fileCreditCount > 0 && fileDebitCount > 0;
    out.push(
      makeAbaFinding({
        code: balanced ? 'FILE_BALANCED' : mixed ? 'FILE_MIXED' : 'FILE_UNBALANCED',
        severity: 'info',
        basis: 'bank-practice',
        message: balanced
          ? `This is a self-balanced file: total debits equal total credits (${formatCentsGrouped(fileCredit)}), so it contains its own balancing entry or entries.`
          : mixed
            ? `This file contains both credits (${fileCreditCount}, totalling ${formatCentsGrouped(fileCredit)}) and debits (${fileDebitCount}, totalling ${formatCentsGrouped(fileDebit)}) that do not balance. The format allows it, but some banks do not accept mixed files, and a balancing entry would have to equal the whole of the other side.`
            : `This is an unbalanced file: ${fileCreditCount > 0 ? `credits total ${formatCentsGrouped(fileCredit)} and there are no debits` : `debits total ${formatCentsGrouped(fileDebit)} and there are no credits`}. The bank settles the total against your account itself.`,
        fix: balanced
          ? 'Nothing to fix if your bank requires self-balanced files. If it expects unbalanced files, remove the balancing entry and correct the file total record.'
          : mixed
            ? 'If your bank requires a self-balanced file, check the amount of the balancing entry. If it does not accept mixed files, send credits and debits separately.'
            : 'Nothing to fix if your bank expects unbalanced files. If it requires self-balanced files, add a balancing entry to your own account as the last detail record and update the file total record.',
      }),
    );
  }

  if (parsed.lineEnding === 'LF') {
    out.push(
      makeAbaFinding({
        code: 'LF_LINE_ENDINGS',
        severity: 'info',
        basis: 'bank-practice',
        message: 'The records end with LF (Unix) line endings. Several bank guides require CRLF (carriage return and line feed) after each record; at least one accepts either. Text pasted into this page always arrives with LF, whatever the original file used.',
        fix: 'If this is how the file is saved on disk, save it with CRLF (Windows) line endings unless your bank accepts LF.',
      }),
    );
  }

  sortFindings(out);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const first = summaries[0];
  const summary: AbaFileSummary = {
    lineEnding: parsed.lineEnding,
    recordCount: parsed.recordCount,
    financialInstitution: first?.financialInstitution ?? '',
    userName: first?.userName ?? '',
    userId: first?.userId ?? '',
    description: first?.description ?? '',
    processingDate: first?.processingDate ?? '',
    transactionCount: fileCount,
    creditCount: fileCreditCount,
    debitCount: fileDebitCount,
    totalCreditCents: fileCredit,
    totalDebitCents: fileDebit,
    netTotalCents: Math.abs(fileCredit - fileDebit),
    balanced: fileCredit === fileDebit && fileCredit > 0,
    transactionCodes: [...codesUsed].sort(),
    batches: summaries,
  };

  return { findings: out, counts, summary, noErrors: counts.error === 0, verdict: abaVerdictText(counts) };
}

const BANK_CAVEAT =
  'This checks the ABA file format only. Your bank applies its own additional requirements, so confirm with your bank before relying on the file.';

/** Overall verdict. Deliberately never says that a bank will accept the file. */
export function abaVerdictText(counts: { error: number; warning: number; info: number }): string {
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
