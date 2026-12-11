/**
 * BAI2 validator.
 *
 * validateBai2 never throws on bad input: every problem becomes a finding
 * with a severity, a location and a suggested fix.
 *
 * Severity policy (sources and disagreements: docs/bai2-sources.md)
 * - error:   the BAI2 specification states the rule and at least one other
 *            source agrees.
 * - warning: the rule is real but banks are known to deviate from it (control
 *            totals, missing slashes), or it rests on one source, or it is this
 *            tool's own caution (implied decimals).
 * - info:    a note, including what was not interpreted.
 *
 * A BAI2 file is a report from a bank, not an instruction to one. A clean
 * result means the file is well formed and its counts and checking totals add
 * up. It does not mean the statement is complete or the balances are right.
 */

import {
  BAI2_CODE_CLOSING_LEDGER,
  BAI2_CODE_NON_MONETARY,
  BAI2_CODE_OPENING_LEDGER,
  BAI2_CODE_TOTAL_CREDITS,
  BAI2_CODE_TOTAL_DEBITS,
  BAI2_TYPE_CODE_FORMAT,
  describeBai2TypeCode,
  getBai2AsOfDateModifier,
  getBai2GroupStatus,
} from './codes.js';
import { BAI2_LAYOUTS_BY_CODE, type Bai2FieldDef } from './fields.js';
import { bai2FieldFinding, bai2RecordFinding, bai2RecordLabel, makeBai2Finding, sortBai2Findings } from './findings.js';
import {
  BAI2_DEFAULT_CURRENCY,
  BAI2_SIGNED_AMOUNT,
  bai2DateToIso,
  formatBai2Minor,
  formatBai2Time,
  isBai2CurrencyCode,
  isBai2Time,
  parseBai2Amount,
  parseBai2Date,
  type Bai2DecimalOverrides,
} from './format.js';
import { bai2Field, bai2Value, parseBai2 } from './parse.js';
import { bai2AccountContext, bai2ToRows, bai2ToSummaryRows } from './table.js';
import type {
  Bai2Account,
  Bai2AccountSummary,
  Bai2Check,
  Bai2CheckId,
  Bai2CheckOutcome,
  Bai2CurrencyTotals,
  Bai2Field,
  Bai2FileSummary,
  Bai2Finding,
  Bai2FundsType,
  Bai2GroupSummary,
  Bai2Record,
  Bai2Severity,
  Bai2SummaryRow,
  Bai2TransactionRow,
  Bai2ValidationResult,
  ParsedBai2File,
} from './types.js';

export interface Bai2ValidateOptions {
  /** Implied decimals per currency code, overriding the default of two. */
  readonly decimalOverrides?: Bai2DecimalOverrides;
  /**
   * How to report a control total (49, 98, 99) that does not match.
   * Default "warning": banks are known to compute these totals in their own ways.
   */
  readonly controlTotalSeverity?: 'warning' | 'error';
}

const DIGITS = /^\d+$/;
const CODED_FIELDS: ReadonlySet<string> = new Set(['groupStatus', 'asOfDateModifier', 'versionNumber']);

interface AccountTotals {
  /** Sum of every Amount field of the 03 and 16 records, or null if one of them is not a number. */
  computed: bigint | null;
  /** The same sum leaving out the total credits (100) and total debits (400) amounts of the 03 record. */
  withoutTotals: bigint | null;
}

export function validateBai2(input: string | ParsedBai2File, options: Bai2ValidateOptions = {}): Bai2ValidationResult {
  const parsed = typeof input === 'object' && input !== null ? input : parseBai2(input);
  const out: Bai2Finding[] = [...parsed.findings];
  const checks: Bai2Check[] = [];
  const totalSeverity: Bai2Severity = options.controlTotalSeverity === 'error' ? 'error' : 'warning';
  const tableOptions = options.decimalOverrides ? { decimalOverrides: options.decimalOverrides } : {};

  /* ------------------------------ field-level checks ------------------------------ */

  /** Checks driven by the layout of a record whose fields sit at fixed ordinal positions. */
  const checkLayout = (record: Bai2Record): void => {
    const layout = BAI2_LAYOUTS_BY_CODE[record.code];
    const defs = layout.fields.filter((d) => !d.repeating && d.format !== 'text' && d.format !== 'fundsType');
    // The 16 record is checked field by field with its transaction; a 03 record goes on into repeating fields.
    const fixed = record.code === '03' ? null : defs.length;

    if (fixed !== null && record.fields.length > fixed) {
      const extra = record.fields[fixed]!;
      out.push(
        bai2FieldFinding(record, extra, '', {
          code: 'EXTRA_FIELDS',
          severity: 'warning',
          basis: 'tool',
          message: `This ${layout.name} record has ${record.fields.length} fields; the layout has ${fixed}. The extra field(s) were ignored.`,
          fix: 'Check for a stray comma in one of the fields. Commas are allowed only inside the text of a transaction.',
        }),
      );
    }

    let missingReported = false;
    for (let i = 1; i < defs.length; i++) {
      const def = defs[i]!;
      const field = record.fields[i];
      if (!field) {
        if (missingReported) continue;
        missingReported = true;
        const mandatory = defs.slice(i).some((d) => d.requirement === 'M');
        out.push(
          bai2RecordFinding(record, {
            code: 'MISSING_FIELDS',
            severity: mandatory ? 'error' : 'warning',
            field: def.name,
            value: `${record.fields.length} fields`,
            message: `This ${layout.name} record ends after ${record.fields.length} field(s); ${def.name} (field ${def.number}) ${
              defs.length - i > 1 ? 'and what follows it are' : 'is'
            } missing.${mandatory ? '' : ' An optional field may be empty, but its comma must still be there.'}`,
            fix: `A ${layout.name} record has ${defs.length} fields: ${defs.map((d) => d.name).join(', ')}. Leave an optional field empty between its commas rather than dropping it.`,
          }),
        );
        continue;
      }
      checkField(record, def, field);
    }
  };

  const checkField = (record: Bai2Record, def: Bai2FieldDef, field: Bai2Field): void => {
    const value = field.value;
    const layout = BAI2_LAYOUTS_BY_CODE[record.code];
    if (value === '') {
      if (def.requirement !== 'M') return;
      const timeOfFile = record.code === '01' && def.key === 'creationTime';
      out.push(
        bai2FieldFinding(record, field, def.name, {
          code: 'FIELD_REQUIRED',
          severity: timeOfFile ? 'warning' : 'error',
          basis: timeOfFile ? 'bank-practice' : 'bai2-format',
          message: timeOfFile
            ? 'File Creation Time is empty. The specification calls for a time; at least one importing system reads an empty time as end of day.'
            : `${def.name} is empty. It is a mandatory field of the ${layout.name} record.`,
          fix: timeOfFile ? 'Nothing to fix unless the importing system rejects the file.' : `Field ${def.number} of the record must contain: ${def.contents}.`,
        }),
      );
      return;
    }
    switch (def.format) {
      case 'date':
        if (!parseBai2Date(value)) {
          out.push(
            bai2FieldFinding(record, field, def.name, {
              code: 'INVALID_DATE',
              severity: 'error',
              message: `${def.name} "${value}" is not a valid date in the form YYMMDD (two-digit year, month, day).`,
              fix: 'Write the date as six digits, year first: 21 June 2030 is 300621.',
            }),
          );
        }
        break;
      case 'time':
        if (!isBai2Time(value)) {
          const reference = def.requirement === 'O';
          out.push(
            bai2FieldFinding(record, field, def.name, {
              code: 'INVALID_TIME',
              severity: reference ? 'warning' : 'error',
              message: `${def.name} "${value}" is not a time in the form HHMM between 0000 and 2400${reference ? '. The field is for reference only' : ''}.`,
              fix: 'Write the time as four digits on the 24-hour clock, for example 1730. Some processors use 9999 for end of day.',
            }),
          );
        }
        break;
      case 'numeric':
        // Group status, as-of-date modifier and version number have their own check of allowed values.
        if (!DIGITS.test(value) && !CODED_FIELDS.has(def.key)) {
          out.push(
            bai2FieldFinding(record, field, def.name, {
              code: 'FIELD_NOT_NUMERIC',
              severity: def.requirement === 'M' ? 'error' : 'warning',
              message: `${def.name} "${value}" is not a whole number.`,
              fix: `Field ${def.number} of the ${layout.name} record must contain digits only${def.requirement === 'M' ? '' : ', or be empty'}.`,
            }),
          );
        }
        break;
      case 'currency':
        if (!isBai2CurrencyCode(value.trim().toUpperCase())) {
          out.push(
            bai2FieldFinding(record, field, def.name, {
              code: 'CURRENCY_CODE_FORMAT',
              severity: 'warning',
              basis: 'tool',
              message: `${def.name} "${value}" is not a three-letter currency code. Amounts were read with two implied decimals.`,
              fix: 'Use a three-letter currency code such as USD, or leave the field empty to take the default.',
            }),
          );
        }
        break;
      case 'amount':
        // Only the control totals of 49, 98 and 99 come through here.
        if (!BAI2_SIGNED_AMOUNT.test(value)) {
          out.push(
            bai2FieldFinding(record, field, def.name, {
              code: 'CONTROL_TOTAL_NOT_NUMERIC',
              severity: 'error',
              message: `${def.name} "${value}" is not a whole number. Control totals have no decimal point${value.includes('.') ? '; this one contains a period' : ''}.`,
              fix: 'Write the total as digits only, with an optional leading + or -.',
            }),
          );
        }
        break;
      default:
        break;
    }
  };

  const checkFunds = (record: Bai2Record, funds: Bai2FundsType | null): void => {
    if (!funds || funds.code.value === '') return;
    const code = funds.code.value;
    if (!funds.known) {
      out.push(
        bai2FieldFinding(record, funds.code, 'Funds Type', {
          code: 'FUNDS_TYPE_UNKNOWN',
          severity: 'error',
          message: `Funds Type "${code}" is not a BAI2 funds type. The funds types are 0, 1, 2, S, V, D and Z, in upper case. The fields after it were read as if no funds-type fields followed, so they may be shifted.`,
          fix: 'Check for a missing or extra comma before this field: an amount or reference may have slipped into the funds type position.',
        }),
      );
      return;
    }
    if (!funds.complete) {
      const needs =
        code === 'V'
          ? 'a value date and a value time (the time may be empty)'
          : code === 'S'
            ? 'three amounts: immediate, one-day and two-or-more-day'
            : 'the number of distributions, then that many pairs of days and amount';
      out.push(
        bai2FieldFinding(record, funds.code, 'Funds Type', {
          code: 'FUNDS_TYPE_INCOMPLETE',
          severity: 'error',
          message: `Funds Type ${code} must be followed by ${needs}, but the record ends before they are all there${
            code === 'D' && funds.distributionCount && !DIGITS.test(funds.distributionCount.value)
              ? ` (the number of distributions "${funds.distributionCount.value}" is not a number)`
              : ''
          }.`,
          fix: 'Add the missing fields, each separated by a comma. If the record was wrapped onto a new line, the new line must start with "88,".',
        }),
      );
    }
    if (code === 'V') {
      if (funds.valueDate && !parseBai2Date(funds.valueDate.value)) {
        out.push(
          bai2FieldFinding(record, funds.valueDate, 'Value Date', {
            code: 'FUNDS_VALUE_DATE',
            severity: 'error',
            message: `Funds Type V (value dated) must be followed by a value date, but "${funds.valueDate.value}" is not a valid date in the form YYMMDD.`,
            fix: 'Write the value date as six digits, year first: 1 July 2030 is 300701.',
          }),
        );
      }
      if (funds.valueTime && funds.valueTime.value !== '' && !isBai2Time(funds.valueTime.value)) {
        out.push(
          bai2FieldFinding(record, funds.valueTime, 'Value Time', {
            code: 'FUNDS_VALUE_TIME',
            severity: 'error',
            message: `The value time "${funds.valueTime.value}" after Funds Type V is not a time in the form HHMM between 0000 and 2400.`,
            fix: 'Write the time as four digits on the 24-hour clock, or leave it empty between its commas.',
          }),
        );
      }
    }
    const amountFields: Bai2Field[] = [...funds.amounts];
    for (const d of funds.distributions) {
      if (!DIGITS.test(d.days.value)) {
        out.push(
          bai2FieldFinding(record, d.days, 'Distribution Days', {
            code: 'FUNDS_DAYS_NOT_NUMERIC',
            severity: 'error',
            message: `After Funds Type D each distribution is a number of days and an amount, but the number of days "${d.days.value}" is not a whole number.`,
            fix: 'Write the number of days as digits, for example 0, 1 or 2.',
          }),
        );
      }
      if (d.amount) amountFields.push(d.amount);
    }
    for (const f of amountFields) {
      if (f.value !== '' && !BAI2_SIGNED_AMOUNT.test(f.value)) {
        out.push(
          bai2FieldFinding(record, f, 'Funds Type Amount', {
            code: 'FUNDS_AMOUNT_NOT_NUMERIC',
            severity: 'error',
            message: `The availability amount "${f.value}" after Funds Type ${code} is not a whole number. Amounts have no decimal point.`,
            fix: 'Write the amount as digits only; the currency decides where the decimal point belongs.',
          }),
        );
      }
    }
  };

  const checkTypeCodeFormat = (record: Bai2Record, field: Bai2Field): boolean => {
    if (BAI2_TYPE_CODE_FORMAT.test(field.value)) return true;
    out.push(
      bai2FieldFinding(record, field, 'Type Code', {
        code: field.value === '' ? 'TYPE_CODE_MISSING' : 'TYPE_CODE_FORMAT',
        severity: 'error',
        message:
          field.value === ''
            ? `The Type Code is empty${record.code === '03' ? ', but an amount, item count or funds type follows it' : ''}. Without a type code the amount cannot be told apart as a balance, a credit or a debit.`
            : `Type Code "${field.value}" is not three digits. Leading zeros are part of the code: 10 and 010 are not the same.`,
        fix: 'Type codes are three digits, for example 015 or 475. If the value looks like an amount or a reference, a comma is missing or extra earlier in the record.',
      }),
    );
    return false;
  };

  const checkAmount = (record: Bai2Record, field: Bai2Field | null, signAllowed: boolean): bigint | null | 'invalid' => {
    if (!field || field.value === '') return null;
    const value = field.value;
    const minor = parseBai2Amount(value);
    if (minor === null) {
      out.push(
        bai2FieldFinding(record, field, 'Amount', {
          code: 'AMOUNT_NOT_NUMERIC',
          severity: 'error',
          message: `Amount "${value}" is not a whole number. ${
            /^[+-]?\d*[.,]\d*$/.test(value)
              ? 'BAI2 amounts have no decimal point: the currency decides how many of the last digits are decimals.'
              : 'An amount is digits only, with an optional sign on a status amount.'
          }`,
          fix: 'Write the amount without a decimal point or thousands separators: 1,500.00 US dollars is 150000.',
        }),
      );
      return 'invalid';
    }
    if (!signAllowed && value.startsWith('-')) {
      out.push(
        bai2FieldFinding(record, field, 'Amount', {
          code: 'AMOUNT_SIGN',
          severity: 'error',
          message: `Amount "${value}" is negative. Only status amounts (type codes 001-099, a balance) may carry a sign; summary and transaction amounts are always positive, and the type code says whether they are credits or debits.`,
          fix: 'Remove the sign. If the transaction is a debit, it needs a debit type code (401-699), not a minus sign.',
        }),
      );
    }
    return minor;
  };

  const checkAccountHeader = (account: Bai2Account): AccountTotals => {
    const record = account.header!;
    let sum: bigint | null = 0n;
    let withoutTotals = 0n;
    for (const item of account.items) {
      const info = describeBai2TypeCode(item.typeCode.value);
      if (checkTypeCodeFormat(record, item.typeCode)) {
        if (info.category === 'unknown') {
          out.push(
            bai2FieldFinding(record, item.typeCode, 'Type Code', {
              code: 'TYPE_CODE_RANGE',
              severity: 'warning',
              message: `Type Code ${item.typeCode.value} is not in any range the BAI2 specification defines (001-799, 890, 900-999). It is shown by its number, with no description.`,
              fix: 'Ask the bank what this code means. If the value looks like part of another field, a comma is missing or extra earlier in the record.',
            }),
          );
        } else if (info.category === 'nonMonetary') {
          out.push(
            bai2FieldFinding(record, item.typeCode, 'Type Code', {
              code: 'TYPE_CODE_PLACEMENT',
              severity: 'warning',
              message: `Type Code ${item.typeCode.value} (non-monetary information) belongs in a Transaction Detail (16) record, but is used here as a status or summary code of the account.`,
              fix: 'Nothing to fix on your side; the bank wrote the file this way.',
            }),
          );
        }
      }
      if (!item.amount || !item.itemCount || !item.funds) {
        out.push(
          bai2FieldFinding(record, item.typeCode, 'Type Code', {
            code: 'INCOMPLETE_FIELDS',
            severity: 'warning',
            message: `The record ends after Type Code ${item.typeCode.value}${item.amount ? ' and its amount' : ''}. Each type code in a 03 record is followed by an amount, an item count and a funds type; they may be empty, but their commas must be there.`,
            fix: 'End the group of fields with its commas, for example "015,250000,,/". If the record was wrapped onto a new line, the new line must start with "88,".',
          }),
        );
      }
      const amount = checkAmount(record, item.amount, info.isStatus);
      if (amount === 'invalid') sum = null;
      else if (amount !== null) {
        if (sum !== null) sum += amount;
        if (item.typeCode.value !== BAI2_CODE_TOTAL_CREDITS && item.typeCode.value !== BAI2_CODE_TOTAL_DEBITS) withoutTotals += amount;
      }
      if (item.itemCount && item.itemCount.value !== '') {
        if (!DIGITS.test(item.itemCount.value)) {
          out.push(
            bai2FieldFinding(record, item.itemCount, 'Item Count', {
              code: 'ITEM_COUNT_NOT_NUMERIC',
              severity: 'error',
              message: `Item Count "${item.itemCount.value}" is not a whole number.`,
              fix: 'Write the item count as digits, or leave it empty between its commas.',
            }),
          );
        } else if (info.isStatus) {
          out.push(
            bai2FieldFinding(record, item.itemCount, 'Item Count', {
              code: 'ITEM_COUNT_ON_STATUS',
              severity: 'warning',
              message: `Type Code ${item.typeCode.value} is a status code (a balance), but an item count follows it. Item counts go with summary codes only.`,
              fix: 'Nothing to fix on your side; the bank wrote the file this way. The item count was kept as found.',
            }),
          );
        }
      }
      if (item.funds && item.funds.code.value !== '' && info.isStatus) {
        out.push(
          bai2FieldFinding(record, item.funds.code, 'Funds Type', {
            code: 'FUNDS_TYPE_ON_STATUS',
            severity: 'warning',
            message: `Type Code ${item.typeCode.value} is a status code (a balance), but a funds type follows it. The funds type should be empty after a status code.`,
            fix: 'Nothing to fix on your side; the bank wrote the file this way. The funds type was kept as found.',
          }),
        );
      }
      checkFunds(record, item.funds);
    }
    return { computed: sum, withoutTotals: sum === null ? null : withoutTotals };
  };

  /** Returns the sum of the amounts of the 16 records, or null if one is not a number. */
  const checkTransactions = (account: Bai2Account): bigint | null => {
    let sum: bigint | null = 0n;
    for (const t of account.transactions) {
      const record = t.record;
      if (!t.typeCode || t.typeCode.value === '') {
        out.push(
          bai2RecordFinding(record, {
            code: 'TYPE_CODE_MISSING',
            severity: 'error',
            field: 'Type Code',
            start: t.typeCode?.start ?? null,
            end: t.typeCode?.end ?? null,
            value: '',
            message: 'This transaction has no Type Code, so it cannot be told apart as a credit or a debit.',
            fix: 'The second field of a 16 record is a three-digit type code, for example 475.',
          }),
        );
      } else if (checkTypeCodeFormat(record, t.typeCode)) {
        const code = t.typeCode.value;
        const info = describeBai2TypeCode(code);
        if (info.category === 'unknown') {
          out.push(
            bai2FieldFinding(record, t.typeCode, 'Type Code', {
              code: 'TYPE_CODE_RANGE',
              severity: 'warning',
              message: `Type Code ${code} is not in any range the BAI2 specification defines (001-799, 890, 900-999), so this tool cannot say whether the transaction is a credit or a debit.`,
              fix: 'Ask the bank what this code means.',
            }),
          );
        } else if (info.isStatus || code === BAI2_CODE_TOTAL_CREDITS || code === BAI2_CODE_TOTAL_DEBITS) {
          const custom = info.category === 'customStatus';
          out.push(
            bai2FieldFinding(record, t.typeCode, 'Type Code', {
              code: 'TYPE_CODE_PLACEMENT',
              severity: custom ? 'warning' : 'error',
              basis: custom ? 'bank-practice' : 'bai2-format',
              message: `Type Code ${code} is ${
                info.isStatus ? `a${custom ? ' custom' : 'n'} account status code (a balance)` : `the ${code === BAI2_CODE_TOTAL_CREDITS ? 'total credits' : 'total debits'} summary code`
              }, which belongs in the Account Identifier (03) record, but it is used here on a transaction.`,
              fix: 'A transaction carries a detail type code: 101-399 for a credit, 401-699 for a debit. If the code is right, the line may be a continuation of the 03 record that lost its "88," prefix.',
            }),
          );
        }
      }
      const amount = checkAmount(record, t.amount, false);
      if (amount === 'invalid') sum = null;
      else if (amount !== null) {
        if (sum !== null) sum += amount;
        if (t.typeCode?.value === BAI2_CODE_NON_MONETARY && amount !== 0n) {
          out.push(
            bai2FieldFinding(record, t.amount!, 'Amount', {
              code: 'NON_MONETARY_AMOUNT',
              severity: 'warning',
              message: 'Type Code 890 is non-monetary information, neither a debit nor a credit, yet this record carries an amount. The amount should be empty. It was still added into the control total, as the specification says for every amount; at least one importing system leaves it out.',
              fix: 'Nothing to fix on your side. Do not treat this amount as money moved.',
            }),
          );
        }
      }
      checkFunds(record, t.funds);
      if (t.typeCode && (!t.amount || !t.funds || !t.bankReference || !t.customerReference)) {
        const last = record.fields[record.fields.length - 1]!;
        out.push(
          bai2FieldFinding(record, last, '', {
            code: 'INCOMPLETE_FIELDS',
            severity: 'warning',
            value: record.raw[0]!.length > 40 ? `${record.raw[0]!.slice(0, 40)}…` : record.raw[0]!,
            message:
              'This transaction ends before its Customer Reference Number. A 16 record has a type code, amount, funds type, bank reference and customer reference before any text; they may be empty, but their commas must be there.',
            fix: 'A transaction with no references and no text ends ",,,/" after the funds type. If the record was wrapped onto a new line, the new line must start with "88,".',
          }),
        );
      }
    }
    return sum;
  };

  /* ---------------------------------- the checks ---------------------------------- */

  const addCheck = (
    id: Bai2CheckId,
    scope: Bai2Check['scope'],
    where: { groupIndex: number | null; accountIndex: number | null; accountNumber: string | null },
    label: string,
    outcome: Bai2CheckOutcome,
    stated: string | null,
    computed: string | null,
    line: number | null,
    detail: string,
  ): void => {
    checks.push({ id, scope, ...where, label, outcome, stated, computed, line, detail });
  };

  /** Compare a stated count or total in a trailer with the computed one. */
  const compare = (
    id: Bai2CheckId,
    scope: Bai2Check['scope'],
    where: { groupIndex: number | null; accountIndex: number | null; accountNumber: string | null },
    label: string,
    trailer: Bai2Record | null,
    key: string,
    computed: bigint | null,
    notComputable: string,
  ): 'passed' | 'failed' | 'notCheckable' => {
    const field = bai2Field(trailer, key);
    const name = trailer ? `${bai2RecordLabel(trailer.code)} record` : 'trailer record';
    let outcome: Bai2CheckOutcome;
    let detail = '';
    const statedValue = field && BAI2_SIGNED_AMOUNT.test(field.value) ? parseBai2Amount(field.value) : null;
    if (!trailer) {
      outcome = 'notCheckable';
      detail = 'The trailer record that carries this value is missing.';
    } else if (statedValue === null) {
      outcome = 'notCheckable';
      detail = `The value in the ${name} is missing or not a number.`;
    } else if (computed === null) {
      outcome = 'notCheckable';
      detail = notComputable;
    } else if (statedValue === computed) {
      outcome = 'passed';
    } else {
      outcome = 'failed';
      detail = `The file says ${statedValue.toString()}; the records give ${computed.toString()}.`;
    }
    addCheck(id, scope, where, label, outcome, field?.value ?? null, computed === null ? null : computed.toString(), trailer?.line ?? null, detail);
    return outcome;
  };

  const groupSummaries: Bai2GroupSummary[] = [];
  const summaryRows = bai2ToSummaryRows(parsed, tableOptions);
  const transactionRows = bai2ToRows(parsed, tableOptions);
  const summaryRowsByAccount = new Map<string, Bai2SummaryRow[]>();
  for (const r of summaryRows) {
    const k = `${r.groupIndex}/${r.accountIndex}`;
    const list = summaryRowsByAccount.get(k);
    if (list) list.push(r);
    else summaryRowsByAccount.set(k, [r]);
  }
  const transactionRowsByAccount = new Map<string, Bai2TransactionRow[]>();
  for (const r of transactionRows) {
    const k = `${r.groupIndex}/${r.accountIndex}`;
    const list = transactionRowsByAccount.get(k);
    if (list) list.push(r);
    else transactionRowsByAccount.set(k, [r]);
  }

  const currencyTotals = new Map<string, { decimals: number; source: Bai2CurrencyTotals['decimalsSource']; accounts: number; cc: number; dc: number; ct: bigint; dt: bigint }>();
  const hintedCurrencies = new Map<string, { line: number; decimals: number }>();
  const typeCodesUsed = new Set<string>();
  const asOfDates: string[] = [];
  let fileCredit = 0;
  let fileDebit = 0;
  let fileOther = 0;
  let fileTransactions = 0;
  let fileAccounts = 0;

  if (parsed.header) {
    checkLayout(parsed.header);
    const version = bai2Field(parsed.header, 'versionNumber');
    if (version && version.value !== '' && version.value !== '2') {
      if (version.value === '3') {
        out.push(
          bai2FieldFinding(parsed.header, version, 'Version Number', {
            code: 'BTRS_VERSION',
            severity: 'info',
            basis: 'tool',
            message:
              'The File Header says version 3, which is BTRS (the successor of BAI2), not BAI2. The file was read with the BAI2 rules. The records the two standards share are shown; anything BTRS adds or changes is not checked.',
            fix: 'Nothing to fix. Do not take this result as a check against the BTRS standard.',
          }),
        );
      } else {
        out.push(
          bai2FieldFinding(parsed.header, version, 'Version Number', {
            code: 'INVALID_VERSION',
            severity: 'error',
            message: `Version Number is "${version.value}". A BAI2 file carries version 2.`,
            fix: 'Check that this is a BAI2 file. If the value looks like part of another field, a comma is missing or extra earlier in the record.',
          }),
        );
      }
    }
  }

  if (parsed.header && parsed.groups.length === 0 && parsed.findings.every((f) => f.code !== 'EMPTY_FILE')) {
    out.push(
      bai2RecordFinding(parsed.header, {
        code: 'NO_GROUPS',
        severity: 'error',
        message: 'The file contains no Group Header (02) record. A BAI2 file holds at least one group.',
        fix: 'Get a complete copy of the file from the bank.',
      }),
    );
  }

  let fileTotal: bigint | null = 0n;

  parsed.groups.forEach((group, groupIndex) => {
    const g = group.header;
    const whereGroup = { groupIndex, accountIndex: null, accountNumber: null };
    const groupLabel = `Group ${groupIndex + 1}`;
    if (g) {
      checkLayout(g);
      const status = bai2Field(g, 'groupStatus');
      if (status && status.value !== '' && !getBai2GroupStatus(status.value)) {
        out.push(
          bai2FieldFinding(g, status, 'Group Status', {
            code: 'INVALID_GROUP_STATUS',
            severity: 'error',
            message: `Group Status "${status.value}" is not one of 1 (update), 2 (deletion), 3 (correction) or 4 (test only).`,
            fix: 'Check for a missing or extra comma earlier in the record; the group status is the fourth field.',
          }),
        );
      }
      const modifier = bai2Field(g, 'asOfDateModifier');
      if (modifier && modifier.value !== '' && !getBai2AsOfDateModifier(modifier.value)) {
        out.push(
          bai2FieldFinding(g, modifier, 'As-of-Date Modifier', {
            code: 'INVALID_AS_OF_DATE_MODIFIER',
            severity: 'error',
            message: `As-of-Date Modifier "${modifier.value}" is not one of 1 (interim previous-day), 2 (final previous-day), 3 (interim same-day) or 4 (final same-day), or empty.`,
            fix: 'Check for a missing or extra comma earlier in the record; the modifier is the eighth and last field.',
          }),
        );
      }
      if (group.accounts.length === 0) {
        out.push(
          bai2RecordFinding(g, {
            code: 'NO_ACCOUNTS',
            severity: 'error',
            message: 'This group contains no Account Identifier (03) record. A group holds at least one account.',
            fix: 'Get a complete copy of the file from the bank.',
          }),
        );
      }
    }
    const asOf = bai2DateToIso(bai2Value(g, 'asOfDate'));
    if (asOf !== '' && !asOfDates.includes(asOf)) asOfDates.push(asOf);

    let groupTotal: bigint | null = 0n;
    let groupTransactions = 0;
    const accountSummaries: Bai2AccountSummary[] = [];

    group.accounts.forEach((account, accountIndex) => {
      const ctx = bai2AccountContext(group, account, tableOptions);
      const decimals = ctx.decimals.decimals;
      const where = { groupIndex, accountIndex, accountNumber: ctx.accountNumber };
      const accountLabel = `Account ${ctx.accountNumber === '' ? `${accountIndex + 1} of group ${groupIndex + 1}` : ctx.accountNumber}`;
      const key = `${groupIndex}/${accountIndex}`;
      const firstLine = account.header?.line ?? account.transactions[0]?.record.line ?? 0;
      fileAccounts++;

      let headerTotals: AccountTotals = { computed: 0n, withoutTotals: 0n };
      if (account.header) {
        checkLayout(account.header);
        headerTotals = checkAccountHeader(account);
      }
      const detailTotal = checkTransactions(account);
      const computed = headerTotals.computed === null || detailTotal === null ? null : headerTotals.computed + detailTotal;

      if (ctx.decimals.source === 'iso4217' && !hintedCurrencies.has(ctx.currency)) {
        hintedCurrencies.set(ctx.currency, { line: firstLine, decimals });
      }

      // Transactions by direction.
      const rows = transactionRowsByAccount.get(key) ?? [];
      let creditCount = 0;
      let debitCount = 0;
      let otherCount = 0;
      let creditTotal = 0n;
      let debitTotal = 0n;
      for (const r of rows) {
        if (r.typeCode !== '') typeCodesUsed.add(r.typeCode);
        const minor = r.amountMinor === null ? 0n : BigInt(r.amountMinor);
        if (r.direction === 'credit') {
          creditCount++;
          creditTotal += minor;
        } else if (r.direction === 'debit') {
          debitCount++;
          debitTotal += minor;
        } else {
          otherCount++;
        }
      }
      fileCredit += creditCount;
      fileDebit += debitCount;
      fileOther += otherCount;
      fileTransactions += rows.length;
      groupTransactions += rows.length;
      const ct = currencyTotals.get(ctx.currency) ?? { decimals, source: ctx.decimals.source, accounts: 0, cc: 0, dc: 0, ct: 0n, dt: 0n };
      ct.accounts++;
      ct.cc += creditCount;
      ct.dc += debitCount;
      ct.ct += creditTotal;
      ct.dt += debitTotal;
      currencyTotals.set(ctx.currency, ct);

      // Account control total and record count (49).
      const trailer = account.trailer;
      if (trailer) checkLayout(trailer);
      const totalOutcome = compare(
        'ACCOUNT_CONTROL_TOTAL',
        'account',
        where,
        `${accountLabel}: control total`,
        trailer,
        'controlTotal',
        account.header ? computed : null,
        account.header ? 'An amount in the account is not a number, so the total cannot be worked out.' : 'The account has no Account Identifier (03) record.',
      );
      const statedField = bai2Field(trailer, 'controlTotal');
      const stated = statedField ? parseBai2Amount(statedField.value) : null;
      if (totalOutcome === 'failed' && trailer && statedField && stated !== null && computed !== null) {
        const nonMonetary = account.transactions.reduce(
          (s, t) => (t.typeCode?.value === BAI2_CODE_NON_MONETARY ? s + (parseBai2Amount(t.amount?.value ?? '') ?? 0n) : s),
          0n,
        );
        const variant =
          headerTotals.withoutTotals !== null && detailTotal !== null && stated === headerTotals.withoutTotals + detailTotal
            ? ' The stated total does match the sum when the total credits (100) and total debits (400) amounts of the 03 record are left out, a variant at least one bank documents.'
            : nonMonetary !== 0n && stated === computed - nonMonetary
              ? ' The stated total does match the sum when the amounts on type code 890 (non-monetary) records are left out, as at least one importing system does.'
              : '';
        out.push(
          bai2FieldFinding(trailer, statedField, 'Account Control Total', {
            code: 'ACCOUNT_CONTROL_TOTAL_MISMATCH',
            severity: totalSeverity,
            message: `The Account Control Total is ${statedField.value}, but the amounts of the account add up to ${computed.toString()}. The control total is the sum of every Amount field in the 03 record and in the 16 records of the account (balances, totals and transactions together; funds-type amounts and item counts are left out). It is a checking total, not a balance.${variant} Some banks compute this total in their own way, so a mismatch does not by itself mean the file is damaged.`,
            fix: 'If the file came straight from the bank, compare a few balances and transactions with online banking; if they agree, the bank computes the total differently. If the file was edited or cut, get a fresh copy.',
          }),
        );
      }
      const countOutcome = compare(
        'ACCOUNT_RECORD_COUNT',
        'account',
        where,
        `${accountLabel}: number of records`,
        trailer,
        'recordCount',
        account.header ? BigInt(account.physicalRecordCount) : null,
        'The account has no Account Identifier (03) record.',
      );
      if (countOutcome === 'failed' && trailer) {
        const field = bai2Field(trailer, 'recordCount')!;
        const foreign = account.foreignRecordCount > 0;
        out.push(
          bai2FieldFinding(trailer, field, 'Number of Records', {
            code: 'ACCOUNT_RECORD_COUNT_MISMATCH',
            severity: foreign ? 'warning' : 'error',
            basis: foreign ? 'tool' : 'bai2-format',
            message: `The Account Trailer says the account has ${field.value} record(s), but ${account.physicalRecordCount} were found from the 03 record on line ${firstLine} to this 49 record (the 03, every 16 and 88, and the 49 itself, each physical line counted once).${
              foreign ? ` ${account.foreignRecordCount} of those are not BAI2 records, and this tool does not know whether the sender counts them.` : ''
            }`,
            fix: 'Records may have been lost or added after the bank wrote the file, or a long line was wrapped by an editor or an email program. Get a fresh copy of the file.',
          }),
        );
      }

      // Ledger identity and detail sums, only when the file carries the codes.
      const items = summaryRowsByAccount.get(key) ?? [];
      const amountOf = (code: string): bigint | null | 'duplicate' => {
        const found = items.filter((r) => r.typeCode === code);
        if (found.length > 1) return 'duplicate';
        const one = found[0];
        return one && one.amountMinor !== null ? BigInt(one.amountMinor) : null;
      };
      const opening = amountOf(BAI2_CODE_OPENING_LEDGER);
      const closing = amountOf(BAI2_CODE_CLOSING_LEDGER);
      const credits = amountOf(BAI2_CODE_TOTAL_CREDITS);
      const debits = amountOf(BAI2_CODE_TOTAL_DEBITS);
      let ledgerCheck: Bai2CheckOutcome = 'notCheckable';
      {
        const parts: [string, bigint | null | 'duplicate'][] = [
          [BAI2_CODE_OPENING_LEDGER, opening],
          [BAI2_CODE_TOTAL_CREDITS, credits],
          [BAI2_CODE_TOTAL_DEBITS, debits],
          [BAI2_CODE_CLOSING_LEDGER, closing],
        ];
        const absent = parts.filter(([, v]) => v === null).map(([c]) => c);
        const repeated = parts.filter(([, v]) => v === 'duplicate').map(([c]) => c);
        let detail = '';
        let computedClosing: bigint | null = null;
        if (repeated.length > 0) {
          detail = `Type code ${repeated.join(', ')} appears more than once for the account.`;
        } else if (absent.length > 0) {
          detail = `The file does not carry type code ${absent.join(', ')} for this account. The check needs 010, 100, 400 and 015.`;
        } else {
          computedClosing = (opening as bigint) + (credits as bigint) - (debits as bigint);
          ledgerCheck = computedClosing === closing ? 'passed' : 'failed';
          if (ledgerCheck === 'failed') {
            detail = `Opening ledger ${formatBai2Minor(opening as bigint, decimals)} + total credits ${formatBai2Minor(credits as bigint, decimals)} - total debits ${formatBai2Minor(debits as bigint, decimals)} = ${formatBai2Minor(computedClosing, decimals)}, but the closing ledger balance is ${formatBai2Minor(closing as bigint, decimals)}.`;
            const row = items.find((r) => r.typeCode === BAI2_CODE_CLOSING_LEDGER)!;
            out.push(
              makeBai2Finding({
                code: 'LEDGER_BALANCE_MISMATCH',
                severity: 'warning',
                line: row.line,
                recordType: bai2RecordLabel('03'),
                field: 'Amount',
                value: row.amountRaw,
                message: `${accountLabel}: ${detail} By the definitions of these codes, opening ledger (010) plus total credits (100) minus total debits (400) equals closing ledger (015).`,
                fix: 'Compare the balances with online banking. Check that the implied decimals are right for the currency, and that the file was not edited.',
              }),
            );
          }
        }
        addCheck(
          'LEDGER_BALANCE',
          'account',
          where,
          `${accountLabel}: opening ledger + credits - debits = closing ledger`,
          ledgerCheck,
          typeof closing === 'bigint' ? closing.toString() : null,
          computedClosing === null ? null : computedClosing.toString(),
          account.header?.line ?? null,
          detail,
        );
      }
      const detailSum = (id: 'CREDIT_DETAIL_SUM' | 'DEBIT_DETAIL_SUM', total: bigint | null | 'duplicate', sum: bigint, n: number): void => {
        const side = id === 'CREDIT_DETAIL_SUM' ? 'credit' : 'debit';
        const code = id === 'CREDIT_DETAIL_SUM' ? BAI2_CODE_TOTAL_CREDITS : BAI2_CODE_TOTAL_DEBITS;
        let outcome: Bai2CheckOutcome = 'notCheckable';
        let detail = '';
        if (total === null || total === 'duplicate') {
          detail = total === null ? `The file does not carry type code ${code} (total ${side}s) for this account.` : `Type code ${code} appears more than once for the account.`;
        } else if (rows.length === 0) {
          detail = 'The account has no transaction records, so the file reports totals only.';
        } else if (detailTotal === null) {
          detail = 'A transaction amount is not a number.';
        } else if (total === sum) {
          outcome = 'passed';
        } else {
          outcome = 'failed';
          detail = `The ${n} ${side} transaction(s) add up to ${formatBai2Minor(sum, decimals)}; total ${side}s (${code}) is ${formatBai2Minor(total, decimals)}. A summary total may include items the file does not list one by one, so this is not necessarily an error.`;
          const row = items.find((r) => r.typeCode === code)!;
          out.push(
            makeBai2Finding({
              code: id === 'CREDIT_DETAIL_SUM' ? 'CREDIT_DETAIL_SUM_DIFFERS' : 'DEBIT_DETAIL_SUM_DIFFERS',
              severity: 'info',
              basis: 'tool',
              line: row.line,
              recordType: bai2RecordLabel('03'),
              field: 'Amount',
              value: row.amountRaw,
              message: `${accountLabel}: ${detail}`,
              fix: 'Nothing to fix. If you expected every transaction to be listed, ask the bank whether the file carries full detail.',
            }),
          );
        }
        addCheck(
          id,
          'account',
          where,
          `${accountLabel}: ${side} transactions add up to total ${side}s (${code})`,
          outcome,
          typeof total === 'bigint' ? total.toString() : null,
          rows.length === 0 || detailTotal === null ? null : sum.toString(),
          account.header?.line ?? null,
          detail,
        );
      };
      detailSum('CREDIT_DETAIL_SUM', credits, creditTotal, creditCount);
      detailSum('DEBIT_DETAIL_SUM', debits, debitTotal, debitCount);

      // What this account contributes to the group control total: its own 49 if it has one.
      const contribution = stated !== null ? stated : account.header ? computed : null;
      if (groupTotal !== null) groupTotal = contribution === null ? null : groupTotal + contribution;

      accountSummaries.push({
        index: accountIndex,
        groupIndex,
        line: firstLine,
        accountNumber: ctx.accountNumber,
        currency: ctx.currency,
        currencySource: ctx.currencySource,
        decimals,
        decimalsSource: ctx.decimals.source,
        asOfDate: ctx.asOfDate,
        items,
        transactionCount: rows.length,
        creditCount,
        debitCount,
        otherCount,
        creditTotalMinor: creditTotal.toString(),
        creditTotal: formatBai2Minor(creditTotal, decimals),
        debitTotalMinor: debitTotal.toString(),
        debitTotal: formatBai2Minor(debitTotal, decimals),
        statedControlTotal: statedField?.value ?? null,
        computedControlTotal: computed === null ? null : computed.toString(),
        ledgerCheck,
      });
    });

    // Group trailer (98).
    const trailer = group.trailer;
    if (trailer) checkLayout(trailer);
    const totalOutcome = compare(
      'GROUP_CONTROL_TOTAL',
      'group',
      whereGroup,
      `${groupLabel}: control total`,
      trailer,
      'controlTotal',
      groupTotal,
      'The control total of an account in the group is missing or not a number.',
    );
    const statedField = bai2Field(trailer, 'controlTotal');
    const stated = statedField ? parseBai2Amount(statedField.value) : null;
    if (totalOutcome === 'failed' && trailer && statedField && groupTotal !== null) {
      out.push(
        bai2FieldFinding(trailer, statedField, 'Group Control Total', {
          code: 'GROUP_CONTROL_TOTAL_MISMATCH',
          severity: totalSeverity,
          message: `The Group Control Total is ${statedField.value}, but the account control totals of the group (the values in its 49 records) add up to ${(groupTotal as bigint).toString()}. Some banks compute this total in their own way, so a mismatch does not by itself mean the file is damaged.`,
          fix: 'If an account is missing from the group, get a fresh copy of the file. Otherwise compare a few balances with online banking.',
        }),
      );
    }
    const accountCount = group.accounts.filter((a) => a.header !== null).length;
    if (compare('GROUP_ACCOUNT_COUNT', 'group', whereGroup, `${groupLabel}: number of accounts`, trailer, 'accountCount', BigInt(accountCount), '') === 'failed' && trailer) {
      const field = bai2Field(trailer, 'accountCount')!;
      out.push(
        bai2FieldFinding(trailer, field, 'Number of Accounts', {
          code: 'GROUP_ACCOUNT_COUNT_MISMATCH',
          severity: 'error',
          message: `The Group Trailer says the group has ${field.value} account(s), but ${accountCount} Account Identifier (03) record(s) were found in it.`,
          fix: 'An account may have been lost or added after the bank wrote the file. Get a fresh copy.',
        }),
      );
    }
    if (
      compare('GROUP_RECORD_COUNT', 'group', whereGroup, `${groupLabel}: number of records`, trailer, 'recordCount', g ? BigInt(group.physicalRecordCount) : null, 'The group has no Group Header (02) record.') ===
        'failed' &&
      trailer
    ) {
      const field = bai2Field(trailer, 'recordCount')!;
      const foreign = group.foreignRecordCount > 0;
      out.push(
        bai2FieldFinding(trailer, field, 'Number of Records', {
          code: 'GROUP_RECORD_COUNT_MISMATCH',
          severity: foreign ? 'warning' : 'error',
          basis: foreign ? 'tool' : 'bai2-format',
          message: `The Group Trailer says the group has ${field.value} record(s), but ${group.physicalRecordCount} were found from the 02 record${g ? ` on line ${g.line}` : ''} to this 98 record (the 02, every 03, 16, 88 and 49, and the 98 itself, each physical line counted once).${
            foreign ? ` ${group.foreignRecordCount} of those are not BAI2 records, and this tool does not know whether the sender counts them.` : ''
          }`,
          fix: 'Records may have been lost or added after the bank wrote the file, or a long line was wrapped by an editor or an email program. Get a fresh copy of the file.',
        }),
      );
    }

    const contribution = stated !== null ? stated : groupTotal;
    if (fileTotal !== null) fileTotal = contribution === null ? null : fileTotal + contribution;

    const statusValue = bai2Value(g, 'groupStatus');
    const modifierValue = bai2Value(g, 'asOfDateModifier');
    const groupCurrency = bai2Value(g, 'currencyCode').trim().toUpperCase();
    const asOfTime = bai2Value(g, 'asOfTime');
    groupSummaries.push({
      index: groupIndex,
      line: g?.line ?? group.accounts[0]?.header?.line ?? 0,
      ultimateReceiverId: bai2Value(g, 'ultimateReceiverId'),
      originatorId: bai2Value(g, 'originatorId'),
      groupStatus: statusValue,
      groupStatusName: getBai2GroupStatus(statusValue)?.name ?? '',
      asOfDate: asOf,
      asOfTime: asOfTime === '' ? '' : formatBai2Time(asOfTime),
      currency: groupCurrency === '' ? BAI2_DEFAULT_CURRENCY : groupCurrency,
      asOfDateModifier: modifierValue,
      asOfDateModifierName: getBai2AsOfDateModifier(modifierValue)?.name ?? '',
      accountCount: group.accounts.length,
      transactionCount: groupTransactions,
      accounts: accountSummaries,
    });
  });

  // File trailer (99).
  {
    const trailer = parsed.trailer;
    const whereFile = { groupIndex: null, accountIndex: null, accountNumber: null };
    if (trailer) checkLayout(trailer);
    const statedField = bai2Field(trailer, 'controlTotal');
    if (compare('FILE_CONTROL_TOTAL', 'file', whereFile, 'File: control total', trailer, 'controlTotal', fileTotal, 'The control total of a group is missing or not a number.') === 'failed' && trailer && statedField && fileTotal !== null) {
      out.push(
        bai2FieldFinding(trailer, statedField, 'File Control Total', {
          code: 'FILE_CONTROL_TOTAL_MISMATCH',
          severity: totalSeverity,
          message: `The File Control Total is ${statedField.value}, but the group control totals of the file (the values in its 98 records) add up to ${(fileTotal as bigint).toString()}. Some banks compute this total in their own way, so a mismatch does not by itself mean the file is damaged.`,
          fix: 'If a group is missing from the file, get a fresh copy. Otherwise compare a few balances with online banking.',
        }),
      );
    }
    const groupCount = parsed.groups.filter((x) => x.header !== null).length;
    if (compare('FILE_GROUP_COUNT', 'file', whereFile, 'File: number of groups', trailer, 'groupCount', BigInt(groupCount), '') === 'failed' && trailer) {
      const field = bai2Field(trailer, 'groupCount')!;
      out.push(
        bai2FieldFinding(trailer, field, 'Number of Groups', {
          code: 'FILE_GROUP_COUNT_MISMATCH',
          severity: 'error',
          message: `The File Trailer says the file has ${field.value} group(s), but ${groupCount} Group Header (02) record(s) were found.`,
          fix: 'A group may have been lost or added after the bank wrote the file. Get a fresh copy.',
        }),
      );
    }
    if (compare('FILE_RECORD_COUNT', 'file', whereFile, 'File: number of records', trailer, 'recordCount', BigInt(parsed.recordCount), '') === 'failed' && trailer) {
      const field = bai2Field(trailer, 'recordCount')!;
      const foreign = parsed.foreignRecordCount > 0;
      out.push(
        bai2FieldFinding(trailer, field, 'Number of Records', {
          code: 'FILE_RECORD_COUNT_MISMATCH',
          severity: foreign ? 'warning' : 'error',
          basis: foreign ? 'tool' : 'bai2-format',
          message: `The File Trailer says the file has ${field.value} record(s), but ${parsed.recordCount} were found (every physical line, including the 01 and this 99; a continuation record counts as one).${
            foreign ? ` ${parsed.foreignRecordCount} of those are not BAI2 records, and this tool does not know whether the sender counts them.` : ''
          }`,
          fix: 'Records may have been lost or added after the bank wrote the file, or a long line was wrapped by an editor or an email program. Get a fresh copy of the file.',
        }),
      );
    }
  }

  for (const [currency, hint] of hintedCurrencies) {
    out.push(
      makeBai2Finding({
        code: 'IMPLIED_DECIMALS_ASSUMED',
        severity: 'warning',
        basis: 'tool',
        line: hint.line === 0 ? null : hint.line,
        field: 'Currency Code',
        value: currency,
        message: `Amounts in ${currency} were read with ${hint.decimals} implied decimal(s), the number of minor units ISO 4217 gives for that currency. BAI2 amounts carry no decimal point and this tool could not confirm which currencies BAI2 treats as having other than two decimals, so the scale may be wrong by a factor of ten or more.`,
        fix: `Compare one balance with online banking. If the scale is wrong, set the number of decimals for ${currency} yourself.`,
      }),
    );
  }

  sortBai2Findings(out);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;

  const h = parsed.header;
  const creationTime = bai2Value(h, 'creationTime');
  const summary: Bai2FileSummary = {
    lineEnding: parsed.lineEnding,
    recordCount: parsed.recordCount,
    senderId: bai2Value(h, 'senderId'),
    receiverId: bai2Value(h, 'receiverId'),
    creationDate: bai2DateToIso(bai2Value(h, 'creationDate')),
    creationTime: creationTime === '' ? '' : formatBai2Time(creationTime),
    fileId: bai2Value(h, 'fileId'),
    versionNumber: bai2Value(h, 'versionNumber'),
    physicalRecordLength: bai2Value(h, 'physicalRecordLength'),
    groupCount: parsed.groups.length,
    accountCount: fileAccounts,
    transactionCount: fileTransactions,
    creditCount: fileCredit,
    debitCount: fileDebit,
    otherCount: fileOther,
    asOfDates,
    currencies: [...currencyTotals.entries()].map(([currency, t]) => ({
      currency,
      decimals: t.decimals,
      decimalsSource: t.source,
      accountCount: t.accounts,
      creditCount: t.cc,
      debitCount: t.dc,
      creditTotalMinor: t.ct.toString(),
      creditTotal: formatBai2Minor(t.ct, t.decimals),
      debitTotalMinor: t.dt.toString(),
      debitTotal: formatBai2Minor(t.dt, t.decimals),
    })),
    typeCodes: [...typeCodesUsed].sort(),
    groups: groupSummaries,
  };

  return { findings: out, counts, summary, checks, noErrors: counts.error === 0, verdict: bai2VerdictText(counts) };
}

const CAVEAT =
  'This checks the structure of the BAI2 file, its record counts and its control totals only. It does not show that the statement is complete, that it came from your bank unchanged, or that the balances are right.';

/** Overall verdict. Deliberately never says that the statement is correct. */
export function bai2VerdictText(counts: { error: number; warning: number; info: number }): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (counts.error > 0) {
    return `${plural(counts.error, 'format error')} found${
      counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''
    }. The tables below show what could be read; treat them with care until the errors are explained.`;
  }
  if (counts.warning > 0) {
    return `No format errors found, with ${plural(counts.warning, 'warning')} to review. ${CAVEAT}`;
  }
  return `No format errors found. ${CAVEAT}`;
}
