/**
 * MT940 / MT942 checker.
 *
 * validateMt940 never throws on bad input: every problem becomes a finding
 * with a severity, a location and advice.
 *
 * This is a best-effort reader, not validation against the SWIFT standard:
 * the official text was not available and the rules are restated from bank
 * guides (docs/mt940-sources.md).
 *
 * Severity policy
 * - error:   a format rule on which several sources agree is broken in a way
 *            that makes a value unreadable, or the file's own arithmetic does
 *            not add up.
 * - warning: tag order and presence (dialects omit and reorder tags), rules
 *            that only one bank guide or rulebook states (basis
 *            "bank-practice"), and things that are probably a damaged file.
 * - info:    notes: what was assumed, what could not be checked, and values
 *            longer than the nominal field lengths (banks exceed them).
 */

import { compareDates, toIsoDate, type CalendarDate } from '../nacha/format.js';
import {
  MT940_INFO_MAX_LINES,
  MT940_INFO_MAX_LINE_LENGTH,
  MT940_NOMINAL_LENGTHS,
  MT940_REQUIRED_GROUPS,
  getMt940Tag,
  mt940TagLabel,
} from './fields.js';
import { makeMt940Finding, mt940FieldFinding, sortMt940Findings } from './findings.js';
import {
  compareDecimals,
  firstNonSwiftCharacter,
  negateDecimal,
  parseMt940Amount,
  subtractDecimals,
  sumDecimals,
} from './format.js';
import { parseMt940 } from './parse.js';
import type {
  Mt940Balance,
  Mt940BalanceSummary,
  Mt940CheckOutcome,
  Mt940CurrencyTotals,
  Mt940Entry,
  Mt940EntryTotal,
  Mt940Field,
  Mt940FileSummary,
  Mt940Finding,
  Mt940Span,
  Mt940Statement,
  Mt940StatementSummary,
  Mt940ValidationResult,
  ParsedMt940File,
} from './types.js';

export interface Mt940ValidateOptions {
  /** Reserved for future options; the checks do not depend on today's date. */
  readonly today?: CalendarDate;
}

const ASK_BANK = 'The file comes from the bank’s system, so this cannot be fixed by editing it: export the statement again, or ask the bank.';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function balanceName(tag: string): string {
  return getMt940Tag(tag)?.name.toLowerCase() ?? 'balance';
}

/** Collects findings that would otherwise repeat on every line, and reports each kind once. */
class Aggregate {
  private readonly items = new Map<string, { first: Mt940Finding; count: number }>();

  add(finding: Mt940Finding): void {
    const item = this.items.get(finding.code + '\u0000' + (finding.field ?? ''));
    if (item) item.count++;
    else this.items.set(finding.code + '\u0000' + (finding.field ?? ''), { first: finding, count: 1 });
  }

  flush(out: Mt940Finding[]): void {
    for (const { first, count } of this.items.values()) {
      out.push(
        count === 1
          ? first
          : { ...first, message: `${first.message} The same applies in ${plural(count - 1, 'other place')}; the first is shown.` },
      );
    }
  }
}

interface StatementCheck {
  outcome: Mt940CheckOutcome;
  difference: string;
  note: string;
}

export function validateMt940(input: string | ParsedMt940File, _options: Mt940ValidateOptions = {}): Mt940ValidationResult {
  const parsed = typeof input === 'string' ? parseMt940(input) : input;
  const out: Mt940Finding[] = [...parsed.findings];
  const aggregate = new Aggregate();
  const checks = new Map<Mt940Statement, StatementCheck>();

  const withFields = parsed.statements.filter((s) => s.fields.length > 0);

  if (parsed.lineCount === 0 || (withFields.length === 0 && parsed.strayLines.length === 0 && !parsed.hasEnvelope)) {
    out.push(
      makeMt940Finding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: 'The file is empty: it contains no text to read.',
        fix: 'Choose an MT940 or MT942 file. They usually end in .sta, .mt940, .940 or .txt.',
      }),
    );
  } else if (withFields.length === 0) {
    out.push(
      makeMt940Finding({
        code: 'NO_TAGS_FOUND',
        severity: 'error',
        message: 'No field tags were found. In an MT940 or MT942 file each field starts on a new line with a tag such as :20: or :61:.',
        fix: 'Check that this is an MT940 or MT942 file and not another statement format such as CAMT.053 (XML), BAI2 or CSV.',
      }),
    );
  }

  // ---------------------------------------------------------------- amounts
  const checkAmount = (field: Mt940Field, raw: string, where: Mt940Span | undefined, name: string): void => {
    const { problem } = parseMt940Amount(raw);
    if (problem !== null) {
      const text: Record<NonNullable<typeof problem>, string> = {
        empty: `${name} is missing.`,
        'not-numeric': `${name} "${raw}" is not a number. An amount is digits with a decimal comma.`,
        'no-comma': `${name} "${raw}" has no decimal comma. The comma is mandatory even when there are no decimals (for example "100,").`,
        point: `${name} "${raw}" uses a decimal point. MT940 amounts use a decimal comma.`,
        'no-integer-digit': `${name} "${raw}" has no digit before the comma. At least one is required (for example "0,50").`,
      };
      const readAs = parseMt940Amount(raw).value;
      out.push(
        mt940FieldFinding(field, {
          code: 'AMOUNT_FORMAT',
          severity: 'error',
          field: name,
          span: where,
          value: raw,
          message: text[problem] + (readAs !== null ? ` It was read as ${readAs}.` : ' It was left out of all totals.'),
          fix: ASK_BANK,
        }),
      );
    } else if (raw.length > MT940_NOMINAL_LENGTHS.amount) {
      lengthNote(field, name, raw, MT940_NOMINAL_LENGTHS.amount, where);
    }
  };

  const lengthNote = (field: Mt940Field, name: string, value: string, max: number, where?: Mt940Span): void => {
    aggregate.add(
      mt940FieldFinding(field, {
        code: 'LONGER_THAN_NOMINAL',
        severity: 'info',
        basis: 'tool',
        field: name,
        span: where,
        value,
        message: `${name} is ${value.length} characters long; the format nominally allows ${max}. Banks do exceed the nominal lengths, and the full value was kept.`,
        fix: 'Nothing to do. If you load this file into other software, check that it does not cut the value off.',
      }),
    );
  };

  // ---------------------------------------------------------------- balances
  const checkBalance = (b: Mt940Balance): void => {
    const name = getMt940Tag(b.tag)?.name ?? 'Balance';
    if (b.mark !== 'C' && b.mark !== 'D') {
      out.push(
        mt940FieldFinding(b.field, {
          code: 'BALANCE_MARK',
          severity: 'error',
          field: 'Debit/credit mark',
          span: b.spans.mark,
          value: b.mark,
          message: `${name}: the first character must be C (credit) or D (debit) but is "${b.mark}". The balance could not be read.`,
          fix: ASK_BANK,
        }),
      );
    }
    if (b.zeroDate && b.tag === '60F') {
      out.push(
        mt940FieldFinding(b.field, {
          code: 'BALANCE_DATE_ZERO',
          severity: 'info',
          basis: 'bank-practice',
          field: 'Date',
          span: b.spans.date,
          value: b.dateRaw,
          message: 'The opening balance is dated 000000. Some banks send this on the first statement of an account. The date is shown as empty.',
          fix: 'Nothing to do.',
        }),
      );
    } else if (b.date === null) {
      out.push(
        mt940FieldFinding(b.field, {
          code: 'BALANCE_DATE',
          severity: 'error',
          field: 'Date',
          span: b.spans.date,
          value: b.dateRaw,
          message: `${name}: "${b.dateRaw}" is not a date in the form YYMMDD.`,
          fix: ASK_BANK,
        }),
      );
    }
    if (!/^[A-Z]{3}$/.test(b.currency)) {
      out.push(
        mt940FieldFinding(b.field, {
          code: 'BALANCE_CURRENCY',
          severity: 'error',
          field: 'Currency',
          span: b.spans.currency,
          value: b.currency,
          message: `${name}: "${b.currency}" is not a three-letter currency code.`,
          fix: ASK_BANK,
        }),
      );
    }
    checkAmount(b.field, b.amountRaw, b.spans.amount, `${name} amount`);
  };

  // ---------------------------------------------------------------- entries
  const SUBFIELD_NAMES: Readonly<Record<NonNullable<Mt940Entry['failedAt']>, [code: string, text: string]>> = {
    valueDate: ['ENTRY_VALUE_DATE', 'It must start with the value date as six digits (YYMMDD).'],
    mark: ['ENTRY_MARK', 'After the dates there must be a debit/credit mark: C, D, RC or RD.'],
    amount: ['ENTRY_AMOUNT', 'After the debit/credit mark there must be an amount with a decimal comma.'],
    typeCode: ['ENTRY_TYPE_CODE', 'After the amount there must be a four-character transaction type code: a letter and three letters or digits (for example NTRF).'],
  };

  const checkEntry = (s: Mt940Statement, e: Mt940Entry, currency: string): void => {
    if (e.failedAt !== null) {
      const [code, text] = SUBFIELD_NAMES[e.failedAt];
      out.push(
        mt940FieldFinding(e.field, {
          code,
          severity: 'error',
          field: 'Statement line',
          span: e.spans[e.failedAt],
          value: e.field.lines[0]?.text ?? '',
          message: `This statement line could not be read. ${text} The transaction is listed with the parts that were read${e.signedAmount === null ? ', and it is left out of the totals, so the balance of this message is not checked' : '; its amount was read and is included in the totals'}.`,
          fix: ASK_BANK,
        }),
      );
      return;
    }
    if (e.valueDate === null) {
      out.push(
        mt940FieldFinding(e.field, {
          code: 'ENTRY_VALUE_DATE',
          severity: 'error',
          field: 'Value date',
          span: e.spans.valueDate,
          value: e.valueDateRaw,
          message: `Value date "${e.valueDateRaw}" is not a real date in the form YYMMDD.`,
          fix: ASK_BANK,
        }),
      );
    }
    if (/^\d{4}$/.test(e.entryDateRaw)) {
      if (e.valueDate !== null && e.entryDate === null) {
        out.push(
          mt940FieldFinding(e.field, {
            code: 'ENTRY_DATE',
            severity: 'error',
            field: 'Entry date',
            span: e.spans.entryDate,
            value: e.entryDateRaw,
            message: `Entry date "${e.entryDateRaw}" is not a real month and day in the form MMDD.`,
            fix: ASK_BANK,
          }),
        );
      } else if (e.valueDate !== null && e.entryDate !== null && e.entryDate.year !== e.valueDate.year) {
        aggregate.add(
          mt940FieldFinding(e.field, {
            code: 'ENTRY_DATE_YEAR_INFERRED',
            severity: 'info',
            basis: 'tool',
            field: 'Entry date',
            span: e.spans.entryDate,
            value: e.entryDateRaw,
            message: `The entry date is written as month and day only (${e.entryDateRaw}). Next to value date ${toIsoDate(e.valueDate)} it was read as ${toIsoDate(e.entryDate)}, in a different year, because that is the closest such day. The year is a guess.`,
            fix: 'Check entry dates around the turn of the year against your bank’s own records.',
          }),
        );
      }
    } else if (e.entryDateRaw !== '') {
      aggregate.add(
        mt940FieldFinding(e.field, {
          code: 'ENTRY_DATE_BLANK',
          severity: 'info',
          basis: 'tool',
          field: 'Entry date',
          span: e.spans.entryDate,
          value: e.entryDateRaw,
          message: 'Spaces stand where the entry date would be. The entry date was read as absent.',
          fix: 'Nothing to do.',
        }),
      );
    }
    checkAmount(e.field, e.amountRaw, e.spans.amount, 'Amount');

    if (!/^[A-Z][A-Z0-9]{3}$/.test(e.typeCode)) {
      out.push(
        mt940FieldFinding(e.field, {
          code: 'ENTRY_TYPE_CODE',
          severity: 'error',
          field: 'Transaction type identification code',
          span: e.spans.typeCode,
          value: e.typeCode,
          message: `Transaction type code "${e.typeCode}" is not a capital letter followed by three capital letters or digits. The references after it may have been read from the wrong position.`,
          fix: ASK_BANK,
        }),
      );
    } else if (!'SNF'.includes(e.typeCode.charAt(0))) {
      aggregate.add(
        mt940FieldFinding(e.field, {
          code: 'TYPE_CODE_LETTER',
          severity: 'warning',
          field: 'Transaction type identification code',
          span: e.spans.typeCode,
          value: e.typeCode,
          message: `Transaction type code "${e.typeCode}" starts with "${e.typeCode.charAt(0)}". The bank guides describe S (SWIFT message), N (other) and F.`,
          fix: 'The transaction was read normally. Ask the bank what the code means if you need it.',
        }),
      );
    } else if (e.typeCode.startsWith('S') && !/^S\d{3}$/.test(e.typeCode)) {
      aggregate.add(
        mt940FieldFinding(e.field, {
          code: 'TYPE_CODE_SWIFT',
          severity: 'warning',
          field: 'Transaction type identification code',
          span: e.spans.typeCode,
          value: e.typeCode,
          message: `Transaction type code "${e.typeCode}" starts with S, which is followed by the three digits of a SWIFT message type (for example S103), but the rest is not three digits.`,
          fix: 'The transaction was read normally. Ask the bank what the code means if you need it.',
        }),
      );
    }

    if (e.customerReference.trim() === '') {
      aggregate.add(
        mt940FieldFinding(e.field, {
          code: 'ENTRY_REFERENCE_MISSING',
          severity: 'warning',
          field: 'Reference for the account owner',
          span: e.spans.customerReference,
          value: '',
          message: 'The reference for the account owner is empty. The format expects a reference here, or the word NONREF when there is none.',
          fix: 'The transaction was read normally; its customer reference is shown as empty.',
        }),
      );
    } else if (e.customerReference.length > MT940_NOMINAL_LENGTHS.customerReference) {
      lengthNote(e.field, 'Reference for the account owner', e.customerReference, MT940_NOMINAL_LENGTHS.customerReference, e.spans.customerReference);
    }
    if (e.bankReference.length > MT940_NOMINAL_LENGTHS.bankReference) {
      lengthNote(e.field, 'Account servicing institution’s reference', e.bankReference, MT940_NOMINAL_LENGTHS.bankReference, e.spans.bankReference);
    }
    if (e.field.lines.length > 2 || e.supplementaryDetails.length > MT940_NOMINAL_LENGTHS.supplementaryDetails) {
      if (e.field.lines.length > 2) {
        aggregate.add(
          mt940FieldFinding(e.field, {
            code: 'SUPPLEMENTARY_DETAILS_LINES',
            severity: 'info',
            basis: 'tool',
            field: 'Supplementary details',
            span: e.spans.supplementaryDetails,
            value: e.supplementaryDetails,
            message: `The statement line is followed by ${e.field.lines.length - 1} lines of supplementary details; the format nominally allows one. All of them were kept.`,
            fix: 'Nothing to do.',
          }),
        );
      } else {
        lengthNote(e.field, 'Supplementary details', e.supplementaryDetails, MT940_NOMINAL_LENGTHS.supplementaryDetails, e.spans.supplementaryDetails);
      }
    }

    if (e.fundsCode !== '' && /^[A-Z]{3}$/.test(currency) && e.fundsCode !== currency.charAt(2)) {
      aggregate.add(
        mt940FieldFinding(e.field, {
          code: 'FUNDS_CODE_MISMATCH',
          severity: 'warning',
          field: 'Funds code',
          span: e.spans.fundsCode,
          value: e.fundsCode,
          message: `The letter "${e.fundsCode}" after the debit/credit mark was read as the funds code, which is the third letter of the currency code. The ${s.messageType === '940' ? 'balances are' : 'message is'} in ${currency}, whose third letter is "${currency.charAt(2)}".`,
          fix: 'Check this transaction’s mark and amount against the bank’s own records.',
        }),
      );
    }
  };

  // ---------------------------------------------------------------- per message
  const checkTags = (s: Mt940Statement): void => {
    if (s.fields.length === 0) {
      out.push(
        makeMt940Finding({
          code: 'EMPTY_MESSAGE',
          severity: 'warning',
          line: s.line || null,
          message: 'A SWIFT envelope opens a text block here, but the block contains no fields.',
          fix: 'If a statement is missing, the file may have been cut off. Ask the bank for the file again.',
        }),
      );
      return;
    }
    const groupCounts = new Map<string, number>();
    let rank = 0;
    let rankTag = '';
    let closingSeen = false;
    let previousTag = '';
    for (const f of s.fields) {
      const def = getMt940Tag(f.tag);
      if (!def) {
        out.push(
          mt940FieldFinding(f, {
            code: 'UNKNOWN_TAG',
            severity: 'warning',
            basis: 'tool',
            field: 'Tag',
            message: `Tag :${f.tag}: is not one of the MT940 or MT942 tags this tool knows. Its content is not shown in the tables.`,
            fix: 'If the line is really part of a text field that happens to start with a colon and digits, the field before it was cut short. Compare with the bank’s own view of the statement.',
          }),
        );
        previousTag = f.tag;
        continue;
      }
      if (!def.messages.includes(s.messageType)) {
        out.push(
          mt940FieldFinding(f, {
            code: 'TAG_NOT_EXPECTED',
            severity: 'warning',
            field: 'Tag',
            message: `${mt940TagLabel(f.tag)} belongs to MT${def.messages.join('/MT')}, but this message was read as an MT${s.messageType} (${s.messageTypeSource === 'envelope' ? 'according to its SWIFT header' : 'judging by its other tags'}).`,
            fix: 'The field was still read. Check that the message type is what you expect.',
          }),
        );
      }
      const count = (groupCounts.get(def.group) ?? 0) + 1;
      groupCounts.set(def.group, count);
      if (def.maxOccurs !== null && count === def.maxOccurs + 1) {
        out.push(
          mt940FieldFinding(f, {
            code: 'DUPLICATE_TAG',
            severity: 'warning',
            field: 'Tag',
            message: `${mt940TagLabel(f.tag)} appears more often than expected in one message (at most ${def.maxOccurs === 1 ? 'once' : `${def.maxOccurs} times`}). Only the first is used.`,
            fix: 'Two messages may have run together without a :20: between them. Compare with the bank’s own view of the statement.',
          }),
        );
      }
      if (f.tag === '86') {
        if (previousTag !== '61' && previousTag !== '86' && !closingSeen) {
          out.push(
            mt940FieldFinding(f, {
              code: 'INFORMATION_POSITION',
              severity: 'warning',
              field: 'Tag',
              message: 'This :86: does not follow a :61: statement line and does not come after the closing balance. It was kept as statement-level information and not attached to a transaction.',
              fix: 'Nothing to do unless the text belongs to a transaction, in which case the file is out of order.',
            }),
          );
        } else if (previousTag === '86') {
          aggregate.add(
            mt940FieldFinding(f, {
              code: 'INFORMATION_REPEATED',
              severity: 'info',
              basis: 'tool',
              field: 'Tag',
              message: 'Two :86: fields follow each other. Their lines were joined into one block of information.',
              fix: 'Nothing to do.',
            }),
          );
        }
      } else {
        if (def.order < rank) {
          out.push(
            mt940FieldFinding(f, {
              code: 'TAG_ORDER',
              severity: 'warning',
              field: 'Tag',
              message: `${mt940TagLabel(f.tag)} comes after ${mt940TagLabel(rankTag)}, but is expected before it.`,
              fix: 'The fields were read where they stand. If transactions or balances look wrong, two messages may have run together.',
            }),
          );
        } else {
          rank = def.order;
          rankTag = f.tag;
        }
        if (['62', '64', '65', '90D', '90C'].includes(def.group)) closingSeen = true;
      }
      previousTag = f.tag;
    }
    for (const group of MT940_REQUIRED_GROUPS[s.messageType]) {
      if (groupCounts.has(group)) continue;
      const names: Readonly<Record<string, string>> = {
        '20': ':20: (transaction reference number)',
        '25': ':25: (account identification)',
        '28C': ':28C: (statement number)',
        '60': ':60F: or :60M: (opening balance)',
        '62': ':62F: or :62M: (closing balance)',
      };
      out.push(
        makeMt940Finding({
          code: 'MISSING_TAG',
          severity: 'warning',
          line: s.line,
          recordType: `MT${s.messageType}`,
          field: 'Tag',
          message: `The message that starts on line ${s.line} has no ${names[group]}.`,
          fix: 'Some bank dialects leave tags out. The rest of the message was read; what depends on the missing tag is shown as empty or not checked.',
        }),
      );
    }
    if (s.envelope && s.closedBy !== 'envelope') {
      out.push(
        makeMt940Finding({
          code: 'ENVELOPE_UNCLOSED',
          severity: 'warning',
          basis: 'tool',
          line: s.endLine || s.line,
          message: 'This message opens with a SWIFT text block "{4:" but the closing "-}" was not found before the next message or the end of the file.',
          fix: 'If transactions are missing, the file may have been cut off. Ask the bank for the file again.',
        }),
      );
    }
  };

  const checkHeader = (s: Mt940Statement): void => {
    for (const f of s.fields) {
      const first = f.lines[0]?.text.trimEnd() ?? '';
      if (f.tag === '20' || f.tag === '21') {
        const name = getMt940Tag(f.tag)!.name;
        if (f.tag === '20' && first.trim() === '') {
          out.push(
            mt940FieldFinding(f, {
              code: 'FIELD_EMPTY',
              severity: 'warning',
              field: name,
              message: ':20: is empty. It should carry the reference of the message.',
              fix: 'The message was read; its reference is shown as empty.',
            }),
          );
        } else if (f.tag === '20' && (first.startsWith('/') || first.endsWith('/') || first.includes('//'))) {
          out.push(
            mt940FieldFinding(f, {
              code: 'REFERENCE_SLASHES',
              severity: 'warning',
              basis: 'bank-practice',
              field: name,
              message: `Reference "${first}" starts or ends with a slash, or contains two slashes in a row. One national rulebook forbids this.`,
              fix: 'The reference was read as written. Nothing to do unless other software rejects the file.',
            }),
          );
        }
        if (first.length > MT940_NOMINAL_LENGTHS.reference) lengthNote(f, name, first, MT940_NOMINAL_LENGTHS.reference);
      } else if (f.tag === '25' || f.tag === '25P') {
        if (first.trim() === '') {
          out.push(
            mt940FieldFinding(f, {
              code: 'FIELD_EMPTY',
              severity: 'warning',
              field: 'Account identification',
              message: `:${f.tag}: is empty. It should carry the account the statement is for.`,
              fix: 'The message was read; its account is shown as empty.',
            }),
          );
        } else if (first.length > MT940_NOMINAL_LENGTHS.account) {
          lengthNote(f, 'Account identification', first, MT940_NOMINAL_LENGTHS.account);
        }
      } else if (f.tag === '28C') {
        if (!/^\d+(\/\d+)?$/.test(first)) {
          out.push(
            mt940FieldFinding(f, {
              code: 'STATEMENT_NUMBER_FORMAT',
              severity: 'error',
              field: 'Statement number / sequence number',
              message: `"${first}" is not a statement number in the form digits, optionally followed by a slash and the page number (for example 235/1).`,
              fix: ASK_BANK,
            }),
          );
        } else if (first.split('/').some((part) => part.length > MT940_NOMINAL_LENGTHS.statementNumberPart)) {
          lengthNote(f, 'Statement number / sequence number', first, MT940_NOMINAL_LENGTHS.statementNumberPart);
        }
      }
      // Continuation lines and characters, for every field.
      f.lines.forEach((l, i) => {
        if (i > 0 && (l.text.startsWith(':') || l.text.startsWith('-'))) {
          aggregate.add(
            makeMt940Finding({
              code: 'LINE_STARTS_WITH_RESERVED',
              severity: 'warning',
              line: l.line,
              recordType: mt940TagLabel(f.tag),
              field: 'Continuation line',
              start: l.col,
              end: l.col,
              value: l.text.length > 60 ? `${l.text.slice(0, 60)}…` : l.text,
              message: `A continuation line starts with "${l.text.charAt(0)}". Lines inside a field must not start with a colon or a hyphen, because those mark a new tag and the end of the message. The line was read as part of ${mt940TagLabel(f.tag)}.`,
              fix: 'Check that the text of this field is complete and that the next field starts where it should.',
            }),
          );
        }
        if (l.text.includes('�')) {
          aggregate.add(
            makeMt940Finding({
              code: 'ENCODING_DAMAGED',
              severity: 'warning',
              basis: 'tool',
              line: l.line,
              recordType: mt940TagLabel(f.tag),
              field: 'Text',
              start: l.col + l.text.indexOf('�'),
              end: l.col + l.text.indexOf('�'),
              value: '�',
              message: 'The text contains the replacement character �, which means the file was decoded with the wrong character encoding (or was damaged before).',
              fix: 'Open the file again with another encoding: Windows-1252 or ISO-8859-1 if it was read as UTF-8, or the other way round.',
            }),
          );
        } else {
          const bad = firstNonSwiftCharacter(l.text);
          if (bad) {
            aggregate.add(
              makeMt940Finding({
                code: 'NON_SWIFT_CHARACTER',
                severity: 'info',
                basis: 'tool',
                line: l.line,
                recordType: mt940TagLabel(f.tag),
                field: 'Text',
                start: l.col + bad.index,
                end: l.col + bad.index,
                value: bad.char,
                message: `The character "${bad.char}" is outside the SWIFT character set (letters, digits, space and / - ? : ( ) . , ' +). Banks do send such characters, for example accented letters, and they were kept.`,
                fix: 'If accented letters look wrong, open the file again with another encoding.',
              }),
            );
          }
        }
      });
      if (f.tag === '86') {
        const longest = f.lines.reduce((m, l) => Math.max(m, l.text.trimEnd().length), 0);
        if (f.lines.length > MT940_INFO_MAX_LINES || longest > MT940_INFO_MAX_LINE_LENGTH) {
          aggregate.add(
            mt940FieldFinding(f, {
              code: 'INFORMATION_LENGTH',
              severity: 'info',
              basis: 'tool',
              field: 'Information to account owner',
              message: `This :86: has ${plural(f.lines.length, 'line')}, the longest ${longest} characters; the format nominally allows ${MT940_INFO_MAX_LINES} lines of ${MT940_INFO_MAX_LINE_LENGTH}. Banks do exceed this, and the full text was kept.`,
              fix: 'Nothing to do.',
            }),
          );
        }
      }
    }
    for (const limit of s.floorLimits) {
      if (!limit.valid) {
        out.push(
          mt940FieldFinding(limit.field, {
            code: 'FLOOR_LIMIT_FORMAT',
            severity: 'error',
            field: 'Floor limit indicator',
            message: `"${limit.field.lines[0]?.text ?? ''}" is not a floor limit in the form currency code, optional D or C, amount with a decimal comma (for example EURD1000,).`,
            fix: ASK_BANK,
          }),
        );
      }
    }
    if (s.dateTime && !s.dateTime.valid) {
      out.push(
        mt940FieldFinding(s.dateTime.field, {
          code: 'DATE_TIME_FORMAT',
          severity: 'error',
          field: 'Date and time indication',
          message: `"${s.dateTime.field.lines[0]?.text ?? ''}" is not a date and time in the form YYMMDDHHMM followed by the UTC offset as a sign and HHMM (for example 3001151430+0100).`,
          fix: ASK_BANK,
        }),
      );
    }
    for (const total of [s.debitTotal, s.creditTotal]) {
      if (total && !total.valid) {
        out.push(
          mt940FieldFinding(total.field, {
            code: 'ENTRY_TOTAL_FORMAT',
            severity: 'error',
            field: getMt940Tag(total.field.tag)!.name,
            message: `"${total.field.lines[0]?.text ?? ''}" is not in the form number of entries, currency code, sum with a decimal comma (for example 3EUR150,00).`,
            fix: ASK_BANK,
          }),
        );
      }
    }
  };

  const statementCurrency = (s: Mt940Statement): string =>
    [s.opening?.currency, s.closing?.currency, s.debitTotal?.currency, s.creditTotal?.currency, s.floorLimits[0]?.currency].find(
      (c) => c !== undefined && /^[A-Z]{3}$/.test(c),
    ) ?? '';

  const unreadable = (s: Mt940Statement): number => s.entries.filter((e) => e.signedAmount === null).length;

  const notCheckable = (s: Mt940Statement, note: string, report: boolean = true): StatementCheck => {
    if (report) {
      out.push(
        makeMt940Finding({
          code: 'BALANCE_NOT_CHECKED',
          severity: 'info',
          basis: 'tool',
          line: s.line || null,
          recordType: `MT${s.messageType}`,
          message: `The arithmetic of the message that starts on line ${s.line} could not be checked: ${note}`,
          fix: 'Compare the totals with the bank’s own view of the statement.',
        }),
      );
    }
    return { outcome: 'not-checkable', difference: '', note };
  };

  const checkArithmetic940 = (s: Mt940Statement): StatementCheck => {
    const { opening, closing } = s;
    if (!opening || !closing) {
      return notCheckable(s, `it has no ${!opening ? 'opening' : 'closing'} balance.`);
    }
    if (opening.signedAmount === null || closing.signedAmount === null) {
      return notCheckable(s, 'a balance could not be read.');
    }
    if (opening.currency !== closing.currency) {
      out.push(
        mt940FieldFinding(closing.field, {
          code: 'BALANCE_CURRENCY_MISMATCH',
          severity: 'error',
          field: 'Currency',
          span: closing.spans.currency,
          value: closing.currency,
          message: `The closing balance is in ${closing.currency} but the opening balance is in ${opening.currency}. A statement is in one currency, so the balances cannot be compared.`,
          fix: ASK_BANK,
        }),
      );
      return notCheckable(s, 'the opening and closing balances are in different currencies.', false);
    }
    const bad = unreadable(s);
    if (bad > 0) {
      return notCheckable(s, `${plural(bad, 'statement line')} could not be read, so the sum of the entries is not known.`);
    }
    const computed = sumDecimals([opening.signedAmount, ...s.entries.map((e) => e.signedAmount!)]);
    if (compareDecimals(computed, closing.signedAmount) === 0) return { outcome: 'passed', difference: '', note: '' };
    const difference = subtractDecimals(computed, closing.signedAmount);
    const credits = sumDecimals(s.entries.filter((e) => e.direction === 'credit').map((e) => e.amount!));
    const debits = sumDecimals(s.entries.filter((e) => e.direction === 'debit').map((e) => e.amount!));
    out.push(
      mt940FieldFinding(closing.field, {
        code: 'BALANCE_MISMATCH',
        severity: 'error',
        field: getMt940Tag(closing.tag)!.name,
        span: closing.spans.amount,
        value: closing.amountRaw,
        message: `The balances do not add up. Opening balance ${opening.signedAmount} plus credits ${credits} minus debits ${debits} gives ${computed} ${closing.currency}, but the ${balanceName(closing.tag)} says ${closing.signedAmount}. The difference is ${difference}. (Credits include reversals of debits; debits include reversals of credits.)`,
        fix: 'A transaction may be missing from the file, or a line was changed after the bank produced it. Export the statement again and compare.',
      }),
    );
    return { outcome: 'failed', difference, note: '' };
  };

  const checkArithmetic942 = (s: Mt940Statement): StatementCheck => {
    const totals: [Mt940EntryTotal, 'debit' | 'credit'][] = [];
    if (s.debitTotal) totals.push([s.debitTotal, 'debit']);
    if (s.creditTotal) totals.push([s.creditTotal, 'credit']);
    if (totals.length === 0) {
      return notCheckable(s, 'an MT942 carries no balances, and this one has no :90D: or :90C: totals either.');
    }
    if (totals.some(([t]) => !t.valid || t.amount === null)) return notCheckable(s, 'a :90D: or :90C: total could not be read.', false);
    const bad = unreadable(s);
    if (bad > 0) return notCheckable(s, `${plural(bad, 'statement line')} could not be read, so the sum of the entries is not known.`);
    const hasReversals = s.entries.some((e) => e.reversal);
    let failed = false;
    let difference = '';
    for (const [total, direction] of totals) {
      const mine = s.entries.filter((e) => e.direction === direction);
      const sum = sumDecimals(mine.map((e) => e.amount!));
      const countOk = total.count === mine.length;
      const sumOk = compareDecimals(sum, total.amount!) === 0;
      if (countOk && sumOk) continue;
      failed = true;
      difference = subtractDecimals(sum, total.amount!);
      out.push(
        mt940FieldFinding(total.field, {
          code: 'ENTRY_TOTAL_MISMATCH',
          severity: hasReversals ? 'warning' : 'error',
          basis: hasReversals ? 'tool' : 'mt940-format',
          field: getMt940Tag(total.field.tag)!.name,
          message:
            `:${total.field.tag}: says ${total.count ?? 0} ${direction} ${total.count === 1 ? 'entry' : 'entries'} totalling ${total.amount} ${total.currency}, but the message contains ${mine.length} totalling ${sum}.` +
            (hasReversals
              ? ' The message contains reversals (RC or RD), and the sources do not say how a bank counts those here, so this is reported as a warning. This tool counts RC with the debits and RD with the credits.'
              : ''),
          fix: 'A transaction may be missing from the file, or a line was changed after the bank produced it. Export the report again and compare.',
        }),
      );
    }
    return failed ? { outcome: 'failed', difference, note: '' } : { outcome: 'passed', difference: '', note: '' };
  };

  /** One bank's statement-level :86: carries /SUM/debit count/credit count/debit total/credit total/. */
  const checkSumCodeWord = (s: Mt940Statement): void => {
    const part = s.information?.parts.find((p) => p.key === 'SUM');
    if (!part || !s.information) return;
    const items = part.value.split('/');
    if (items.length !== 4 || !/^\d+$/.test(items[0]!) || !/^\d+$/.test(items[1]!)) return;
    const debitTotal = parseMt940Amount(items[2]!);
    const creditTotal = parseMt940Amount(items[3]!);
    if (debitTotal.value === null || debitTotal.problem || creditTotal.value === null || creditTotal.problem) return;
    if (unreadable(s) > 0 || s.entries.some((e) => e.reversal)) return;
    const debits = s.entries.filter((e) => e.direction === 'debit');
    const credits = s.entries.filter((e) => e.direction === 'credit');
    const debitSum = sumDecimals(debits.map((e) => e.amount!));
    const creditSum = sumDecimals(credits.map((e) => e.amount!));
    if (
      Number(items[0]) === debits.length &&
      Number(items[1]) === credits.length &&
      compareDecimals(debitSum, debitTotal.value) === 0 &&
      compareDecimals(creditSum, creditTotal.value) === 0
    ) {
      return;
    }
    out.push(
      mt940FieldFinding(s.information.fields[0]!, {
        code: 'STATEMENT_SUM_MISMATCH',
        severity: 'warning',
        basis: 'bank-practice',
        field: 'Statement totals (/SUM/)',
        value: part.value,
        message: `The statement-level information carries /SUM/ with ${items[0]} debits totalling ${debitTotal.value} and ${items[1]} credits totalling ${creditTotal.value}, but the message contains ${debits.length} debits totalling ${debitSum} and ${credits.length} credits totalling ${creditSum}. /SUM/ is one bank’s convention, so this is a warning.`,
        fix: 'Compare the totals with the bank’s own view of the statement.',
      }),
    );
  };

  for (const s of parsed.statements) {
    checkTags(s);
    if (s.fields.length === 0) {
      checks.set(s, { outcome: 'not-checkable', difference: '', note: 'the message has no fields.' });
      continue;
    }
    checkHeader(s);
    const balances = [s.opening, s.closing, s.available, ...s.forward].filter((b): b is Mt940Balance => b !== null);
    for (const b of balances) checkBalance(b);
    const currency = statementCurrency(s);
    for (const b of [s.available, ...s.forward]) {
      if (b && currency !== '' && /^[A-Z]{3}$/.test(b.currency) && b.currency !== currency) {
        out.push(
          mt940FieldFinding(b.field, {
            code: 'CURRENCY_MISMATCH',
            severity: 'warning',
            field: 'Currency',
            span: b.spans.currency,
            value: b.currency,
            message: `The ${balanceName(b.tag)} is in ${b.currency} but the statement’s balances are in ${currency}.`,
            fix: 'Check this balance against the bank’s own view of the statement.',
          }),
        );
      }
    }
    for (const e of s.entries) checkEntry(s, e, currency);
    checks.set(s, s.messageType === '940' ? checkArithmetic940(s) : checkArithmetic942(s));
    checkSumCodeWord(s);
  }

  // ---------------------------------------------------------------- chains between messages
  const same = (a: Mt940Balance, b: Mt940Balance): boolean | null => {
    if (a.signedAmount === null || b.signedAmount === null) return null;
    return a.currency === b.currency && compareDecimals(a.signedAmount, b.signedAmount) === 0;
  };
  const lastByAccount = new Map<string, Mt940Statement>();
  for (const s of parsed.statements) {
    if (s.messageType !== '940' || s.account === '' || !s.opening) continue;
    const key = `${s.account}\u0000${s.opening.currency}`;
    const prev = lastByAccount.get(key);
    const page = `${s.statementNumber}${s.sequenceNumber ? `/${s.sequenceNumber}` : ''}`;
    if (!prev || !prev.closing) {
      if (s.opening.kind === 'M') {
        out.push(
          mt940FieldFinding(s.opening.field, {
            code: 'PAGES_INCOMPLETE',
            severity: 'info',
            basis: 'tool',
            field: 'Tag',
            message: `Message ${page || `on line ${s.line}`} opens with an intermediate balance (:60M:), so it is a later page of a statement whose earlier pages are not in this file. This page’s own arithmetic was checked; the statement as a whole could not be.`,
            fix: 'Load the file that contains the earlier pages if you need the whole statement.',
          }),
        );
      }
    } else {
      const prevKind = prev.closing.kind;
      const kind = s.opening.kind;
      const equal = same(prev.closing, s.opening);
      if (prevKind === 'M' && kind === 'M') {
        if (equal === false) {
          out.push(
            mt940FieldFinding(s.opening.field, {
              code: 'PAGE_CHAIN_MISMATCH',
              severity: 'warning',
              field: getMt940Tag(s.opening.tag)!.name,
              span: s.opening.spans.amount,
              value: s.opening.amountRaw,
              message: `This page opens with ${s.opening.signedAmount} ${s.opening.currency}, but the page before it (line ${prev.line}) closes with ${prev.closing.signedAmount} ${prev.closing.currency}. Consecutive pages of one statement should carry the same intermediate balance.`,
              fix: 'A page may be missing or the pages may be out of order. Compare with the bank’s own view of the statement.',
            }),
          );
        }
      } else if (prevKind !== kind && (prevKind === 'M' || kind === 'M')) {
        out.push(
          mt940FieldFinding(s.opening.field, {
            code: 'PAGE_SEQUENCE_BROKEN',
            severity: 'warning',
            field: 'Tag',
            message:
              prevKind === 'M'
                ? `The message before this one for the same account (line ${prev.line}) closes with an intermediate balance (:62M:), so another page should follow, but this message opens with a first opening balance (:60F:).`
                : `This message opens with an intermediate balance (:60M:), so it continues a statement, but the message before it for the same account (line ${prev.line}) closes with a final balance (:62F:).`,
            fix: 'A page may be missing or the messages may be out of order. Compare with the bank’s own view of the statement.',
          }),
        );
      } else if (equal === false) {
        out.push(
          mt940FieldFinding(s.opening.field, {
            code: 'STATEMENT_CHAIN_GAP',
            severity: 'info',
            basis: 'tool',
            field: getMt940Tag(s.opening.tag)!.name,
            span: s.opening.spans.amount,
            value: s.opening.amountRaw,
            message: `This statement opens with ${s.opening.signedAmount} ${s.opening.currency}, but the statement before it for the same account (line ${prev.line}) closes with ${prev.closing.signedAmount} ${prev.closing.currency}. A statement in between may not be in this file, or the statements are not in date order.`,
            fix: 'Nothing to do if the file is meant to hold only some statements.',
          }),
        );
      }
    }
    lastByAccount.set(key, s);
  }
  for (const s of lastByAccount.values()) {
    if (s.closing?.kind === 'M') {
      out.push(
        mt940FieldFinding(s.closing.field, {
          code: 'PAGES_INCOMPLETE',
          severity: 'info',
          basis: 'tool',
          field: 'Tag',
          message: 'This message closes with an intermediate balance (:62M:), so more pages of the statement should follow, but none is in this file. This page’s own arithmetic was checked; the statement as a whole could not be.',
          fix: 'Load the file that contains the later pages if you need the whole statement.',
        }),
      );
    }
  }

  // ---------------------------------------------------------------- file-level notes
  if (parsed.hasEnvelope) {
    out.push(
      makeMt940Finding({
        code: 'ENVELOPE_NOT_CHECKED',
        severity: 'info',
        basis: 'tool',
        line: parsed.statements.find((s) => s.envelope)?.envelope?.line ?? null,
        message: 'The file has SWIFT envelope blocks ({1:}, {2:}, ...) around the statements. Their contents (bank identifiers, checksums) are not checked.',
        fix: 'Nothing to do.',
      }),
    );
  }

  aggregate.flush(out);
  sortMt940Findings(out);

  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const summary = summariseMt940(parsed, checks);
  return { findings: out, counts, summary, noErrors: counts.error === 0, verdict: mt940VerdictText(counts, summary) };
}

function balanceSummary(b: Mt940Balance | null): Mt940BalanceSummary | null {
  if (!b) return null;
  return {
    tag: b.tag,
    kind: b.kind,
    mark: b.mark,
    date: b.date ? toIsoDate(b.date) : b.zeroDate ? '' : b.dateRaw,
    currency: b.currency,
    signedAmount: b.signedAmount ?? '',
  };
}

function summariseMt940(parsed: ParsedMt940File, checks: Map<Mt940Statement, StatementCheck>): Mt940FileSummary {
  const statements: Mt940StatementSummary[] = [];
  const accounts: string[] = [];
  const currencies: string[] = [];
  const perCurrency = new Map<string, { count: number; credits: string[]; debits: string[] }>();
  let first: CalendarDate | null = null;
  let last: CalendarDate | null = null;
  let creditCount = 0;
  let debitCount = 0;
  let reversalCount = 0;
  let transactionCount = 0;
  const balanceChecks = { passed: 0, failed: 0, notCheckable: 0 };

  for (const s of parsed.statements) {
    const currency =
      [s.opening?.currency, s.closing?.currency, s.debitTotal?.currency, s.creditTotal?.currency, s.floorLimits[0]?.currency].find(
        (c) => c !== undefined && /^[A-Z]{3}$/.test(c),
      ) ?? '';
    const readable = s.entries.filter((e) => e.signedAmount !== null);
    const credits = readable.filter((e) => e.direction === 'credit');
    const debits = readable.filter((e) => e.direction === 'debit');
    const totalCredits = sumDecimals(credits.map((e) => e.amount!));
    const totalDebits = sumDecimals(debits.map((e) => e.amount!));
    let sFirst: CalendarDate | null = null;
    let sLast: CalendarDate | null = null;
    for (const e of s.entries) {
      if (!e.valueDate) continue;
      if (!sFirst || compareDates(e.valueDate, sFirst) < 0) sFirst = e.valueDate;
      if (!sLast || compareDates(e.valueDate, sLast) > 0) sLast = e.valueDate;
    }
    if (sFirst && (!first || compareDates(sFirst, first) < 0)) first = sFirst;
    if (sLast && (!last || compareDates(sLast, last) > 0)) last = sLast;

    const check = checks.get(s) ?? { outcome: 'not-checkable' as const, difference: '', note: '' };
    if (check.outcome === 'passed') balanceChecks.passed++;
    else if (check.outcome === 'failed') balanceChecks.failed++;
    else balanceChecks.notCheckable++;

    if (s.account !== '' && !accounts.includes(s.account)) accounts.push(s.account);
    if (currency !== '' && !currencies.includes(currency)) currencies.push(currency);
    const bucket = perCurrency.get(currency) ?? { count: 0, credits: [], debits: [] };
    bucket.count += s.entries.length;
    bucket.credits.push(totalCredits);
    bucket.debits.push(totalDebits);
    perCurrency.set(currency, bucket);

    transactionCount += s.entries.length;
    creditCount += credits.length;
    debitCount += debits.length;
    reversalCount += s.entries.filter((e) => e.reversal).length;

    statements.push({
      index: s.index,
      line: s.line,
      messageType: s.messageType,
      reference: s.reference,
      relatedReference: s.relatedReference,
      account: s.account,
      statementNumber: s.statementNumber,
      sequenceNumber: s.sequenceNumber,
      currency,
      opening: balanceSummary(s.opening),
      closing: balanceSummary(s.closing),
      available: balanceSummary(s.available),
      forward: s.forward.map((b) => balanceSummary(b)!),
      dateTime: s.dateTime?.iso ?? '',
      entryCount: s.entries.length,
      creditCount: credits.length,
      debitCount: debits.length,
      reversalCount: s.entries.filter((e) => e.reversal).length,
      unreadableCount: s.entries.length - readable.length,
      totalCredits,
      totalDebits,
      netMovement: sumDecimals([totalCredits, negateDecimal(totalDebits)]),
      firstValueDate: sFirst ? toIsoDate(sFirst) : '',
      lastValueDate: sLast ? toIsoDate(sLast) : '',
      balanceCheck: check.outcome,
      balanceDifference: check.difference,
      balanceCheckNote: check.note,
      information: s.information?.raw ?? '',
    });
  }

  const totals: Mt940CurrencyTotals[] = [...perCurrency.entries()]
    .filter(([, b]) => b.count > 0)
    .map(([currency, b]) => ({
      currency,
      entryCount: b.count,
      totalCredits: sumDecimals(b.credits),
      totalDebits: sumDecimals(b.debits),
    }));

  return {
    lineEnding: parsed.lineEnding,
    lineCount: parsed.lineCount,
    hasEnvelope: parsed.hasEnvelope,
    statementCount: parsed.statements.length,
    mt940Count: parsed.statements.filter((s) => s.messageType === '940').length,
    mt942Count: parsed.statements.filter((s) => s.messageType === '942').length,
    accounts,
    currencies,
    transactionCount,
    creditCount,
    debitCount,
    reversalCount,
    totals,
    firstValueDate: first ? toIsoDate(first) : '',
    lastValueDate: last ? toIsoDate(last) : '',
    balanceChecks,
    statements,
  };
}

const CAVEAT =
  'This is a reading aid, not validation against the SWIFT standard. A balance that adds up shows the file is consistent with itself; it does not show that no transaction is missing.';

/** Overall verdict. Never claims SWIFT compliance, completeness or accuracy of the statement. */
export function mt940VerdictText(
  counts: { error: number; warning: number; info: number },
  summary?: Pick<Mt940FileSummary, 'balanceChecks' | 'statementCount'>,
): string {
  let balances = '';
  if (summary && summary.statementCount > 0) {
    const { passed, failed, notCheckable } = summary.balanceChecks;
    const bits: string[] = [];
    if (passed > 0) bits.push(`${passed} add${passed === 1 ? 's' : ''} up`);
    if (failed > 0) bits.push(`${failed} ${failed === 1 ? 'does' : 'do'} not add up`);
    if (notCheckable > 0) bits.push(`${notCheckable} could not be checked`);
    balances = ` Of ${plural(summary.statementCount, 'message')}, ${bits.join(', ')}.`;
  }
  if (counts.error > 0) {
    return `${plural(counts.error, 'error')} found${counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''}.${balances} The file was read as far as possible; check the listed lines before relying on it. ${CAVEAT}`;
  }
  if (counts.warning > 0) {
    return `No errors found, with ${plural(counts.warning, 'warning')} to review.${balances} ${CAVEAT}`;
  }
  return `No errors found.${balances} ${CAVEAT}`;
}
