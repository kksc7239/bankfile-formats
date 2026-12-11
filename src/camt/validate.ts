/**
 * CAMT checker.
 *
 * validateCamt never throws on bad input: every problem becomes a finding
 * with a severity, a location (line, columns of the start tag, element path)
 * and a suggested fix.
 *
 * What this is NOT: XML Schema (XSD) validation. Only the elements this tool
 * reads are checked, so the verdict never says "schema-valid".
 *
 * Severity policy (sources and status of every rule: docs/camt-sources.md)
 * - error:   the ISO schema requires it (well-formed XML, required elements,
 *            amount / date / currency / indicator formats).
 * - warning: figures that do not agree with each other where no source states
 *            the comparison as a mandatory rule (basis "consistency-check"),
 *            rules of one banking community (basis "bank-practice"), and
 *            elements the stated version's schema does not have.
 * - info:    notes, including what was detected and what was not checked.
 */

import {
  CAMT_BOOKED_STATUS,
  CAMT_BALANCE_TYPES,
  CAMT_CLOSING_BALANCE_CODE,
  CAMT_ENTRY_STATUSES,
  CAMT_INTERIM_BALANCE_CODE,
  CAMT_OPENING_BALANCE_CODES,
  getCamtBalanceType,
  getCamtEntryStatus,
  isCamtCreditDebit,
} from './codes.js';
import {
  CAMT_BALANCE_FIELDS,
  CAMT_BATCH_FIELDS,
  CAMT_ENTRY_FIELDS,
  CAMT_HEADER_FIELDS,
  CAMT_STATEMENT_FIELDS,
  CAMT_TRANSACTION_FIELDS,
  getCamtMessage,
  isCamtFieldRequired,
  isCamtPathAbsentInVersion,
  type CamtFieldDef,
} from './fields.js';
import { camtLocationFinding, camtValueFinding, makeCamtFinding, sortCamtFindings } from './findings.js';
import {
  camtDatePart,
  formatCamtUnits,
  formatCamtUnitsGrouped,
  isCamtCurrencyCode,
  isCamtIbanShape,
  isIbanChecksumValid,
  parseCamtAmount,
  parseCamtBoolean,
  parseCamtDate,
  parseCamtDateTime,
  parseCamtDecimal,
  type AmountProblem,
} from './format.js';
import { parseCamt, type CamtParseOptions } from './parse.js';
import type {
  CamtBalance,
  CamtBalanceCheck,
  CamtBalanceSummary,
  CamtFileSummary,
  CamtFinding,
  CamtLocation,
  CamtStatement,
  CamtStatementSummary,
  CamtValidationResult,
  CamtValue,
  CamtValues,
  ParsedCamtFile,
} from './types.js';

export interface CamtValidateOptions extends CamtParseOptions {
  /** Stop collecting findings after this many (a note says so). Default 2000. */
  readonly maxFindings?: number;
}

const SCHEMA_CAVEAT =
  'This is not XML Schema (XSD) validation: only the elements this tool reads were checked, and it cannot tell whether the statement is complete or what your accounting system accepts.';

export function camtVerdictText(counts: { error: number; warning: number; info: number }): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (counts.error > 0) {
    return `${plural(counts.error, 'error')} found${
      counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''
    }. The file breaks the format in the places listed; the table may be incomplete.`;
  }
  if (counts.warning > 0) {
    return `No format errors found, with ${plural(counts.warning, 'warning')} to review. ${SCHEMA_CAVEAT}`;
  }
  return `No format errors found. ${SCHEMA_CAVEAT}`;
}

/** Fields whose absence is reported by a dedicated check, not by the generic "required" check. */
const CURRENCY_OF: Readonly<Record<string, string>> = {
  currency: 'amount',
  totalCurrency: 'totalAmount',
  instructedCurrency: 'instructedAmount',
};

function amountProblemText(problem: AmountProblem, name: string, value: string): { message: string; fix: string } {
  switch (problem) {
    case 'empty':
      return { message: `${name} is empty.`, fix: 'Put the amount in the element, for example 1234.56.' };
    case 'comma':
      return {
        message: `${name} "${value}" contains a comma. In a camt file the decimal separator is always a point, and there are no thousands separators.`,
        fix: `Write the amount with a point and no grouping, for example ${/^\d{1,3}(\.\d{3})+,\d+$/.test(value) ? value.replace(/\./g, '').replace(',', '.') : /^\d+,\d{1,5}$/.test(value) ? value.replace(',', '.') : '1234.56'}.`,
      };
    case 'exponent':
      return { message: `${name} "${value}" is in scientific notation, which the format does not allow.`, fix: 'Write the amount in full, for example 120000.00.' };
    case 'negative':
      return {
        message: `${name} "${value}" is negative. Amounts in a camt file are never negative: the direction is given by the credit/debit indicator (CdtDbtInd).`,
        fix: 'Remove the minus sign and set CdtDbtInd to DBIT for money out or CRDT for money in.',
      };
    case 'too-many-decimals':
      return { message: `${name} "${value}" has more than five decimal places, the most the format allows.`, fix: 'Use at most five digits after the point.' };
    case 'too-many-digits':
      return { message: `${name} "${value}" has more than 18 digits, the most the format allows.`, fix: 'Check the amount; it is implausibly large.' };
    default:
      return { message: `${name} "${value}" is not a number.`, fix: 'Write the amount as digits with a point as decimal separator, for example 1234.56. No currency symbol, no spaces.' };
  }
}

function signedUnits(amount: CamtValue | null, indicator: CamtValue | null): bigint | null {
  if (amount === null || indicator === null) return null;
  const a = parseCamtAmount(amount.text);
  if (!a.ok || !isCamtCreditDebit(indicator.text)) return null;
  return indicator.text === 'DBIT' ? -a.units : a.units;
}

function balanceCode(b: CamtBalance): { code: string; proprietary: boolean } {
  const t = b.f.type;
  return { code: t ? t.text : '', proprietary: t !== null && t.candidate === 1 };
}

function summariseBalance(b: CamtBalance): CamtBalanceSummary {
  const { code, proprietary } = balanceCode(b);
  const signed = signedUnits(b.f.amount, b.f.creditDebit);
  return {
    code,
    name: proprietary ? '' : (getCamtBalanceType(code)?.name ?? ''),
    proprietary,
    subType: b.f.subType?.text ?? '',
    amount: b.f.amount?.text ?? '',
    currency: b.f.currency?.text ?? '',
    creditDebit: b.f.creditDebit?.text ?? '',
    signedAmount: signed === null ? null : formatCamtUnits(signed),
    date: b.f.date ? camtDatePart(b.f.date.text) : '',
    line: b.line,
  };
}

export function validateCamt(input: string | ParsedCamtFile, options: CamtValidateOptions = {}): CamtValidationResult {
  const parsed = typeof input === 'string' ? parseCamt(input, options) : input;
  const maxFindings = options.maxFindings ?? 2000;
  const out: CamtFinding[] = [];
  let dropped = 0;
  const push = (f: CamtFinding): void => {
    if (out.length < maxFindings) out.push(f);
    else dropped++;
  };
  for (const f of parsed.findings) push(f);

  const message = parsed.messageType !== null ? getCamtMessage(parsed.messageType) : null;
  const version = parsed.versionNumber;
  /** Version used for rules that depend on it; null unless the schema of that version was compared. */
  const reviewedVersion = parsed.versionStatus === 'reviewed' ? version : null;
  const block = parsed.blockLabel;
  const blockLower = block.toLowerCase();

  /**
   * "Required" was read from the schemas of the compared versions. For any
   * other version it is an assumption, so a missing element is a warning there.
   */
  const requiredSeverity: 'error' | 'warning' = parsed.versionStatus === 'reviewed' ? 'error' : 'warning';
  const requiredCaveat =
    parsed.versionStatus === 'reviewed'
      ? ''
      : ' (Required in the versions compared for this tool; the schema of this file\'s version was not read, so this is a warning.)';

  /* ---------------------------------------------------------------- */
  /* Generic checks driven by the field definitions                    */
  /* ---------------------------------------------------------------- */

  const checkLevel = <K extends string>(defs: readonly CamtFieldDef<K>[], values: CamtValues<K>, at: CamtLocation, where: string): void => {
    for (const def of defs) {
      const value: CamtValue | null = values[def.key];
      const pairedAmountKey = CURRENCY_OF[def.key];

      if (value === null) {
        if (pairedAmountKey !== undefined) {
          const amount = (values as Record<string, CamtValue | null>)[pairedAmountKey] ?? null;
          if (amount !== null) {
            push(
              camtValueFinding(amount, {
                code: 'CURRENCY_MISSING',
                severity: 'error',
                recordType: where,
                field: def.name,
                path: `${amount.path}/@Ccy`,
                value: null,
                message: `The amount "${amount.text}" has no currency. Every amount element must carry a Ccy attribute, for example <Amt Ccy="EUR">.`,
                fix: 'Add the Ccy attribute with the three-letter currency code to the amount element.',
              }),
            );
          }
          continue;
        }
        // An element the reader never saw the end of may simply be cut off; the cut is reported on its own.
        if (at.closed && isCamtFieldRequired(def, reviewedVersion)) {
          const expected = def.paths.find((p) => !isCamtPathAbsentInVersion(p, reviewedVersion)) ?? def.paths[0]!;
          const alternatives = def.paths.filter((p) => !isCamtPathAbsentInVersion(p, reviewedVersion)).map((p) => p.path);
          push(
            camtLocationFinding(at, {
              code: 'REQUIRED_ELEMENT_MISSING',
              severity: requiredSeverity,
              recordType: where,
              field: def.name,
              path: `${at.path}/${expected.path}`,
              message: `${def.name} is missing. The format requires ${alternatives.length > 1 ? `one of ${alternatives.join(', ')}` : expected.path} here${
                typeof def.requirement === 'object' ? ` in version ${parsed.version}` : ''
              }.${requiredCaveat}`,
              fix: `Add ${alternatives.length > 1 ? `${alternatives.slice(0, -1).join(', ')} or ${alternatives[alternatives.length - 1]}` : expected.path}. If the file came from a bank, it may be damaged or cut off: download it again.`,
            }),
          );
        }
        continue;
      }

      const usedPath = def.paths[value.candidate]!;
      if (isCamtPathAbsentInVersion(usedPath, reviewedVersion)) {
        const proper = def.paths.find((p) => !isCamtPathAbsentInVersion(p, reviewedVersion));
        push(
          camtValueFinding(value, {
            code: 'ELEMENT_NOT_IN_VERSION',
            severity: 'warning',
            recordType: where,
            field: def.name,
            message: `${def.name} is given at ${usedPath.path}, which the schema of version ${parsed.version} does not have${
              proper ? `; in version ${parsed.version} it belongs at ${proper.path}` : ''
            }. The value was read anyway. A system that validates the file against the schema of version ${parsed.version} would reject it.`,
            fix: 'Check that the namespace of the Document element names the version the file was really built for.',
          }),
        );
      }

      if (value.text === '') {
        if (isCamtFieldRequired(def, reviewedVersion)) {
          push(
            camtValueFinding(value, {
              code: 'ELEMENT_EMPTY',
              severity: requiredSeverity,
              recordType: where,
              field: def.name,
              message: `${def.name} is present but empty. The format requires a value here.${requiredCaveat}`,
              fix: `Fill in ${usedPath.path}.`,
            }),
          );
        }
        continue;
      }

      const text = value.text;
      const common = { recordType: where, field: def.name } as const;
      switch (value.format) {
        case 'amount': {
          const a = parseCamtAmount(text);
          if (!a.ok) push(camtValueFinding(value, { ...common, code: 'AMOUNT_FORMAT', severity: 'error', ...amountProblemText(a.problem, def.name, text) }));
          break;
        }
        case 'decimal': {
          const d = parseCamtDecimal(text);
          if (!d.ok) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'DECIMAL_FORMAT',
                severity: 'error',
                message: `${def.name} "${text}" is not a decimal number.`,
                fix: 'Write the number as digits with a point as decimal separator.',
              }),
            );
          }
          break;
        }
        case 'currency':
          if (!isCamtCurrencyCode(text)) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'CURRENCY_FORMAT',
                severity: 'error',
                message: `${def.name} "${text}" is not a currency code. The format requires three capital letters, such as EUR, CHF or USD.`,
                fix: /^[A-Za-z]{3}$/.test(text) ? `Write it in capitals: ${text.toUpperCase()}.` : 'Use the three-letter ISO 4217 code of the currency, not a symbol or a name.',
              }),
            );
          }
          break;
        case 'creditDebit':
          if (!isCamtCreditDebit(text)) {
            const guess = /^(c|cr|crdt|credit|h|haben)$/i.test(text) ? 'CRDT' : /^(d|dr|dbit|debit|s|soll)$/i.test(text) ? 'DBIT' : null;
            push(
              camtValueFinding(value, {
                ...common,
                code: 'CREDIT_DEBIT_INVALID',
                severity: 'error',
                message: `${def.name} is "${text}". Only CRDT (credit, money in) and DBIT (debit, money out) are allowed, in capitals.`,
                fix: guess ? `Write ${guess}.` : 'Write CRDT or DBIT.',
              }),
            );
          }
          break;
        case 'date':
          if (parseCamtDate(text) === null) {
            const isDateTime = parseCamtDateTime(text) !== null;
            push(
              camtValueFinding(value, {
                ...common,
                code: 'DATE_FORMAT',
                severity: 'error',
                message: isDateTime
                  ? `${def.name} "${text}" is a date with a time, but it is in a Dt element, which holds a date only.`
                  : `${def.name} "${text}" is not a valid date. The format is YYYY-MM-DD, and the day must exist in the calendar.`,
                fix: isDateTime ? `Either cut it to ${text.slice(0, 10)} or put it in a DtTm element instead of Dt.` : 'Write the date as year-month-day with hyphens, for example 2030-01-15.',
              }),
            );
          }
          break;
        case 'dateTime':
          if (parseCamtDateTime(text) === null) {
            const isDate = parseCamtDate(text) !== null;
            push(
              camtValueFinding(value, {
                ...common,
                code: 'DATE_TIME_FORMAT',
                severity: 'error',
                message: isDate
                  ? `${def.name} "${text}" is a date without a time, but this element holds a date and time.`
                  : `${def.name} "${text}" is not a valid date and time. The format is YYYY-MM-DDThh:mm:ss, optionally followed by fractions of a second and a time zone (Z or +01:00).`,
                fix: isDate ? `Add a time, for example ${text.slice(0, 10)}T00:00:00.` : 'Write it like 2030-01-15T18:30:00.',
              }),
            );
          }
          break;
        case 'boolean':
          if (parseCamtBoolean(text) === null) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'BOOLEAN_FORMAT',
                severity: 'error',
                message: `${def.name} is "${text}". Only true and false (or 1 and 0) are allowed, in lower case.`,
                fix: 'Write true or false.',
              }),
            );
          }
          break;
        case 'numericText':
          if (!/^[0-9]+$/.test(text)) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'NUMBER_FORMAT',
                severity: 'error',
                message: `${def.name} "${text}" must consist of digits only.`,
                fix: 'Remove everything that is not a digit.',
              }),
            );
          }
          break;
        case 'iban':
          if (!isCamtIbanShape(text)) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'IBAN_FORMAT',
                severity: 'error',
                message: `${def.name} "${text}" is in an IBAN element but does not have the shape of an IBAN: two capital letters, two digits, then up to 30 letters or digits, with no spaces.`,
                fix: /\s/.test(value.text) ? 'Remove the spaces from the IBAN.' : 'Correct the IBAN, or, if the account has no IBAN, put the number in Othr/Id instead of IBAN.',
              }),
            );
          } else if (!isIbanChecksumValid(text)) {
            push(
              camtValueFinding(value, {
                ...common,
                code: 'IBAN_CHECK_DIGITS',
                severity: 'warning',
                basis: 'consistency-check',
                message: `${def.name} "${text}" fails the IBAN check-digit test (ISO 13616, modulo 97). An IBAN that fails this test contains a typing error or was altered.`,
                fix: 'Compare the IBAN with its source. In test files with invented account numbers this warning is expected.',
              }),
            );
          }
          break;
        default:
          break;
      }
    }
  };

  /* ---------------------------------------------------------------- */
  /* File level                                                        */
  /* ---------------------------------------------------------------- */

  const emptySummary: CamtFileSummary = {
    messageType: parsed.messageType,
    messageName: message?.name ?? '',
    version: parsed.version,
    versionStatus: parsed.versionStatus,
    namespace: parsed.namespace,
    messageId: parsed.header?.f.messageId?.text ?? '',
    created: parsed.header?.f.created?.text ?? '',
    lineCount: parsed.lineCount,
    statementCount: 0,
    entryCount: 0,
    creditCount: 0,
    debitCount: 0,
    transactionCount: 0,
    currencies: [],
    statements: [],
  };

  const finish = (summary: CamtFileSummary): CamtValidationResult => {
    if (dropped > 0) {
      out.push(
        makeCamtFinding({
          code: 'FINDINGS_TRUNCATED',
          severity: 'info',
          basis: 'tool',
          recordType: 'File',
          message: `Only the first ${maxFindings.toLocaleString('en-US')} findings are listed; ${dropped.toLocaleString('en-US')} more were left out.`,
          fix: 'Fix the listed problems and check the file again.',
        }),
      );
    }
    const findings = sortCamtFindings(out);
    const counts = { error: 0, warning: 0, info: 0 };
    for (const f of findings) counts[f.severity]++;
    return { findings, counts, summary, noErrors: counts.error === 0, verdict: camtVerdictText(counts) };
  };

  if (message === null || parsed.header === null) return finish(emptySummary);

  const header = parsed.header;
  const statementWord = parsed.statements.length === 1 ? blockLower : `${blockLower}s`;
  push(
    makeCamtFinding({
      code: 'CAMT_MESSAGE_TYPE',
      severity: 'info',
      basis: 'tool',
      recordType: 'File',
      value: parsed.namespace,
      message: `This is a ${message.type} file (${message.name})${parsed.version !== null ? `, version ${parsed.version}` : ''}, with ${parsed.statements.length} ${statementWord}. ${message.description}`,
      fix: 'Nothing to fix.',
    }),
  );

  if (parsed.version !== null && parsed.versionStatus === 'not-reviewed') {
    push(
      makeCamtFinding({
        code: 'CAMT_VERSION_NOT_REVIEWED',
        severity: 'info',
        basis: 'tool',
        recordType: 'File',
        value: parsed.version,
        message: `Version ${parsed.version} of ${message.type} was not compared element by element for this tool (compared: ${message.reviewedVersions
          .map((v) => String(v).padStart(2, '0'))
          .join(', ')}). The file was read by trying the element paths of the compared versions, which normally works, but checks that depend on the version were left out and a value may be missed.`,
        fix: 'Compare a few rows of the table with the statement as your bank shows it.',
      }),
    );
  } else if (parsed.versionStatus === 'unknown') {
    push(
      makeCamtFinding({
        code: 'CAMT_VERSION_UNKNOWN',
        severity: 'info',
        basis: 'tool',
        recordType: 'File',
        value: parsed.version,
        message:
          parsed.version !== null
            ? `Version ${parsed.version} of ${message.type} is not a version this tool knows. The file was read as far as possible by trying the element paths of the known versions; checks that depend on the version were left out and values may be missed.`
            : `The version of this ${message.type} file could not be read from the namespace. The file was read as far as possible by trying the element paths of the known versions; checks that depend on the version were left out.`,
        fix: 'Compare a few rows of the table with the statement as your bank shows it.',
      }),
    );
  }

  if (parsed.declaredEncoding !== null && !/^utf-?8$/i.test(parsed.declaredEncoding.trim())) {
    push(
      makeCamtFinding({
        code: 'ENCODING_NOT_UTF8',
        severity: 'warning',
        basis: 'bank-practice',
        line: 1,
        recordType: 'File',
        field: 'XML declaration',
        value: parsed.declaredEncoding,
        message: `The XML declaration says the file is encoded as ${parsed.declaredEncoding}. The German and Swiss rules for camt files require UTF-8, and many systems assume it. Accented letters may show wrongly if the file is read as UTF-8.`,
        fix: 'If names with accents or umlauts look wrong in the table, ask the sender for a UTF-8 file.',
      }),
    );
  }

  if (!header.present) {
    push(
      camtLocationFinding(header, {
        code: 'REQUIRED_ELEMENT_MISSING',
        severity: requiredSeverity,
        recordType: 'Group header',
        field: 'Group header',
        path: `${header.path}/GrpHdr`,
        message: `The group header (GrpHdr) is missing. Every message starts with a GrpHdr that carries the message identification and the creation date and time.${requiredCaveat}`,
        fix: 'Add GrpHdr with MsgId and CreDtTm as the first element of the message. If the file came from a bank, it may be damaged: download it again.',
      }),
    );
  } else {
    checkLevel(CAMT_HEADER_FIELDS, header.f, header, 'Group header');
  }

  if (parsed.statements.length === 0) {
    // A cut-off file already has an error that explains it.
    if (!parsed.truncated) {
      push(
        camtLocationFinding(header, {
          code: 'NO_STATEMENTS',
          severity: 'error',
          recordType: 'File',
          path: `${header.path}/${message.blockElement}`,
          message: `The message contains no ${message.blockElement} element. A ${message.type} file must have at least one.`,
          fix: `Check that the file is complete. Each ${blockLower} is one ${message.blockElement} element after the group header.`,
        }),
      );
    }
  } else if (parsed.statements.length > 1) {
    push(
      makeCamtFinding({
        code: 'MULTIPLE_STATEMENTS',
        severity: 'info',
        basis: 'bank-practice',
        line: parsed.statements[1]!.line,
        recordType: 'File',
        path: parsed.statements[1]!.path,
        message: `The file holds ${parsed.statements.length} ${blockLower}s (several accounts or several days). The ISO format allows this; the German banking rules allow only one per message. Each one is summarised and checked separately, and the table has a column that tells them apart.`,
        fix: 'Nothing to fix. When you sum the table, filter by statement first.',
      }),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Statements                                                        */
  /* ---------------------------------------------------------------- */

  const headerPage = header.f.pageNumber?.text ?? '';
  const headerLast = header.f.lastPage ? parseCamtBoolean(header.f.lastPage.text) : null;
  const isLaterPage = (text: string): boolean => /^[0-9]+$/.test(text) && Number(text) > 1;

  const summaries: CamtStatementSummary[] = [];
  const allCurrencies = new Set<string>();

  for (const st of parsed.statements) {
    const where = `${block} ${st.index}`;
    checkLevel(CAMT_STATEMENT_FIELDS, st.f, st, where);

    if (!message.hasBalances && st.balances.length > 0) {
      push(
        camtLocationFinding(st.balances[0]!, {
          code: 'BALANCE_NOT_IN_MESSAGE',
          severity: 'warning',
          recordType: where,
          field: 'Balance',
          message: `This ${message.type} ${blockLower} contains a balance (Bal), which the ${message.type} schema does not have. The balance is shown but not checked against the entries.`,
          fix: `If the file is really a statement with balances, its namespace and message element should be those of camt.053.`,
        }),
      );
    }
    if (message.balanceRequired && st.balances.length === 0 && st.closed) {
      push(
        camtLocationFinding(st, {
          code: 'REQUIRED_ELEMENT_MISSING',
          severity: requiredSeverity,
          recordType: where,
          field: 'Balance',
          path: `${st.path}/Bal`,
          message: `This statement has no balance (Bal). A ${message.type} statement must have at least one.${requiredCaveat}`,
          fix: 'Add the opening and closing balances. If the file came from a bank, it may be damaged or cut off: download it again.',
        }),
      );
    }

    for (const b of st.balances) {
      const bWhere = `${where}, balance ${b.index}`;
      checkLevel(CAMT_BALANCE_FIELDS, b.f, b, bWhere);
      const type = b.f.type;
      if (type !== null && type.candidate === 0 && type.text !== '' && reviewedVersion !== null && reviewedVersion <= 4 && getCamtBalanceType(type.text) === null) {
        push(
          camtValueFinding(type, {
            code: 'BALANCE_TYPE_INVALID',
            severity: 'error',
            recordType: bWhere,
            field: 'Balance type',
            message: `Balance type "${type.text}" is not one of the codes the version ${parsed.version} schema allows: ${CAMT_BALANCE_TYPES.map((t) => t.code).join(', ')}.`,
            fix: 'Use one of the listed codes, for example OPBD for the opening and CLBD for the closing booked balance. A bank-specific type goes in Tp/CdOrPrtry/Prtry instead of Cd.',
          }),
        );
      }
    }

    for (const e of st.entries) {
      const eWhere = `${where}, entry ${e.index}`;
      checkLevel(CAMT_ENTRY_FIELDS, e.f, e, eWhere);

      if (!e.hasBankTransactionCode && e.closed) {
        push(
          camtLocationFinding(e, {
            code: 'REQUIRED_ELEMENT_MISSING',
            severity: requiredSeverity,
            recordType: eWhere,
            field: 'Bank transaction code',
            path: `${e.path}/BkTxCd`,
            message: `The entry has no bank transaction code (BkTxCd). The format requires the element in every entry; it says what kind of booking this is.${requiredCaveat}`,
            fix: 'Add BkTxCd with either Domn (ISO code) or Prtry (the bank\'s own code).',
          }),
        );
      }

      const status = e.f.status;
      if (status !== null && status.text !== '') {
        const known = getCamtEntryStatus(status.text) !== null;
        if (status.candidate === 2 && !known && reviewedVersion !== null && reviewedVersion <= 4) {
          push(
            camtValueFinding(status, {
              code: 'ENTRY_STATUS_INVALID',
              severity: 'error',
              recordType: eWhere,
              field: 'Entry status',
              message: `Entry status is "${status.text}". The version ${parsed.version} schema allows only ${CAMT_ENTRY_STATUSES.map((s) => s.code).join(', ')}.`,
              fix: 'Write BOOK for a booked entry, PDNG for a pending one, INFO for an entry given for information.',
            }),
          );
        } else if (!known && status.candidate !== 1) {
          push(
            camtValueFinding(status, {
              code: 'ENTRY_STATUS_UNKNOWN',
              severity: 'info',
              basis: 'tool',
              recordType: eWhere,
              field: 'Entry status',
              message: `Entry status "${status.text}" is not one this tool knows (${CAMT_ENTRY_STATUSES.map((s) => s.code).join(', ')}). The entry is treated as not booked and left out of the balance check.`,
              fix: 'Nothing to fix if your bank uses this status. Check what it means in the bank\'s documentation.',
            }),
          );
        }
      }

      for (const batch of e.batches) checkLevel(CAMT_BATCH_FIELDS, batch.f, batch, `${eWhere}, batch`);

      for (const t of e.transactions) {
        const tWhere = `${eWhere}, transaction ${t.index}`;
        checkLevel(CAMT_TRANSACTION_FIELDS, t.f, t, tWhere);
        // Version 04 requires TxDtls/Amt itself; an amount found only under AmtDtls does not satisfy that.
        if (reviewedVersion === 4 && t.f.amount !== null && t.f.amount.candidate !== 0) {
          push(
            camtLocationFinding(t, {
              code: 'REQUIRED_ELEMENT_MISSING',
              severity: requiredSeverity,
              recordType: tWhere,
              field: 'Transaction amount',
              path: `${t.path}/Amt`,
              message: 'Transaction amount is missing. The format requires Amt directly inside TxDtls in version 04 (the amount under AmtDtls does not replace it).',
              fix: 'Add Amt (with its Ccy attribute) and CdtDbtInd to the transaction details.',
            }),
          );
        }
      }

      // Information only: a batch count or a detail sum that differs from the entry is common and legitimate.
      const stated = e.batches.find((bt) => bt.f.transactionCount !== null && /^[0-9]+$/.test(bt.f.transactionCount.text));
      if (stated && e.transactions.length > 0 && Number(stated.f.transactionCount!.text) !== e.transactions.length) {
        push(
          camtValueFinding(stated.f.transactionCount!, {
            code: 'BATCH_COUNT_DIFFERS',
            severity: 'info',
            basis: 'tool',
            recordType: eWhere,
            field: 'Batch: number of transactions',
            message: `The batch information says ${stated.f.transactionCount!.text} transactions, but the entry lists ${e.transactions.length} transaction detail${e.transactions.length === 1 ? '' : 's'}. A bank may deliver the full breakdown separately (for example in a camt.054), so this is not an error.`,
            fix: 'Nothing to fix. If you need every single transaction, ask the bank where the breakdown is delivered.',
          }),
        );
      }
      const entryAmount = e.f.amount ? parseCamtAmount(e.f.amount.text) : null;
      if (entryAmount?.ok && e.transactions.length > 0 && e.f.currency) {
        let sum = 0n;
        let complete = true;
        for (const t of e.transactions) {
          const a = t.f.amount ? parseCamtAmount(t.f.amount.text) : null;
          if (!a?.ok || t.f.currency?.text !== e.f.currency.text) {
            complete = false;
            break;
          }
          sum += a.units;
        }
        if (complete && sum !== entryAmount.units) {
          push(
            camtValueFinding(e.f.amount!, {
              code: 'DETAIL_SUM_DIFFERS',
              severity: 'info',
              basis: 'tool',
              recordType: eWhere,
              field: 'Entry amount',
              message: `The entry amount is ${formatCamtUnitsGrouped(entryAmount.units)} ${e.f.currency.text}, but its ${e.transactions.length} transaction detail${
                e.transactions.length === 1 ? '' : 's'
              } add up to ${formatCamtUnitsGrouped(sum)}. The two levels need not agree (charges or currency conversion can sit on either level), so this is not an error. The balance check uses the entry amount only.`,
              fix: 'Nothing to fix. Do not add entry amounts and transaction amounts together.',
            }),
          );
        }
      }
    }

    const summary = summariseStatement(st);
    summaries.push(summary);
    for (const e of st.entries) if (e.f.currency && isCamtCurrencyCode(e.f.currency.text)) allCurrencies.add(e.f.currency.text);
  }

  /* ---------------------------------------------------------------- */
  /* Per-statement summary, balance arithmetic, summary totals         */
  /* ---------------------------------------------------------------- */

  function summariseStatement(st: CamtStatement): CamtStatementSummary {
    const where = `${block} ${st.index}`;
    const stmtPage = st.f.pageNumber?.text ?? '';
    const stmtLast = st.f.lastPage ? parseCamtBoolean(st.f.lastPage.text) : null;
    const partial = isLaterPage(stmtPage) || isLaterPage(headerPage) || stmtLast === false || headerLast === false;
    const pageNumber = stmtPage !== '' ? stmtPage : headerPage;

    let creditCount = 0;
    let debitCount = 0;
    let notBooked = 0;
    let bookedCredits = 0;
    let bookedDebits = 0;
    let transactionCount = 0;
    let credit = 0n;
    let debit = 0n;
    let bookedCredit = 0n;
    let bookedDebit = 0n;
    let unreadable = 0;
    const currencies = new Set<string>();
    let firstDate = '';
    let lastDate = '';

    for (const e of st.entries) {
      transactionCount += e.transactions.length;
      const ind = e.f.creditDebit?.text ?? '';
      const amount = e.f.amount ? parseCamtAmount(e.f.amount.text) : null;
      // An entry without a status is counted as booked; the missing status is reported on its own.
      const statusText = e.f.status?.text ?? '';
      const booked = statusText === '' || (statusText === CAMT_BOOKED_STATUS && e.f.status?.candidate !== 1);
      if (!booked) notBooked++;
      if (e.f.currency) currencies.add(e.f.currency.text);
      if (ind === 'CRDT') creditCount++;
      else if (ind === 'DBIT') debitCount++;
      if (!amount?.ok || !isCamtCreditDebit(ind)) {
        unreadable++;
      } else if (ind === 'CRDT') {
        credit += amount.units;
        if (booked) {
          bookedCredit += amount.units;
          bookedCredits++;
        }
      } else {
        debit += amount.units;
        if (booked) {
          bookedDebit += amount.units;
          bookedDebits++;
        }
      }
      if (e.f.bookingDate) {
        const d = parseCamtDate(e.f.bookingDate.text) ?? parseCamtDateTime(e.f.bookingDate.text);
        if (d) {
          if (firstDate === '' || d.date < firstDate) firstDate = d.date;
          if (lastDate === '' || d.date > lastDate) lastDate = d.date;
        }
      }
    }

    const sumsUsable = unreadable === 0 && currencies.size <= 1;
    const entryCurrency = currencies.size === 1 ? [...currencies][0]! : '';

    /* ---- opening + entries = closing ---- */
    const balances = st.balances.map(summariseBalance);
    const skip = (reason: string): CamtBalanceCheck => ({
      status: 'skipped',
      reason,
      openingCode: null,
      opening: null,
      closing: null,
      computedClosing: null,
      difference: null,
      currency: null,
    });

    /** The one balance with this code, or why there is not exactly one. */
    const pick = (code: string): { balance: CamtBalance; units: bigint } | 'none' | 'ambiguous' | 'unreadable' => {
      const matches = st.balances.filter((b) => b.f.type !== null && b.f.type.candidate === 0 && b.f.type.text === code);
      if (matches.length === 0) return 'none';
      const keys = new Set<string>();
      let chosen: { balance: CamtBalance; units: bigint } | null = null;
      for (const b of matches) {
        const units = signedUnits(b.f.amount, b.f.creditDebit);
        if (units === null || b.f.currency === null) return 'unreadable';
        keys.add(`${b.f.currency.text}|${units.toString()}`);
        chosen ??= { balance: b, units };
      }
      return keys.size > 1 ? 'ambiguous' : chosen!;
    };

    let check: CamtBalanceCheck;
    let openingBalance: CamtBalance | null = null;
    let closingBalance: CamtBalance | null = null;
    const hasInterim = st.balances.some((b) => b.f.type?.text === CAMT_INTERIM_BALANCE_CODE);

    const opbd = pick('OPBD');
    const prcd = pick('PRCD');
    const clbd = pick(CAMT_CLOSING_BALANCE_CODE);
    if (typeof opbd === 'object') openingBalance = opbd.balance;
    else if (typeof prcd === 'object') openingBalance = prcd.balance;
    if (typeof clbd === 'object') closingBalance = clbd.balance;

    if (!message!.hasBalances) {
      check = skip(`A ${message!.type} ${blockLower} carries no balances, so there is nothing to check its entries against.`);
    } else if (parsed.truncated) {
      check = skip('The file could not be read to the end, so entries may be missing.');
    } else if (partial) {
      check = skip(
        `This ${blockLower} is one page of a split ${blockLower} (page ${pageNumber === '' ? 'unknown' : pageNumber}${
          stmtLast === false || headerLast === false ? ', more pages follow' : ''
        }). Its balances are intermediate ones and the other pages are in other files.`,
      );
    } else if (st.balances.length === 0) {
      check = skip(`The ${blockLower} has no balances.`);
    } else if (opbd === 'unreadable' || prcd === 'unreadable' || clbd === 'unreadable') {
      check = skip('An opening or closing balance has an amount, currency or credit/debit indicator that cannot be read.');
    } else if (opbd === 'ambiguous' || prcd === 'ambiguous' || clbd === 'ambiguous') {
      check = skip('There are several opening or closing balances of the same type with different amounts, so it is unclear which to use.');
    } else if (opbd === 'none' && prcd === 'none') {
      check = skip(
        `There is no opening balance (type ${CAMT_OPENING_BALANCE_CODES.join(' or ')}).${
          hasInterim ? ` The ${blockLower} has interim balances (ITBD), which is how the parts of a split statement and intraday reports are delivered.` : ''
        }`,
      );
    } else if (clbd === 'none') {
      check = skip(
        `There is no closing balance (type ${CAMT_CLOSING_BALANCE_CODE}).${
          hasInterim ? ` The ${blockLower} has interim balances (ITBD), which is how the parts of a split statement and intraday reports are delivered.` : ''
        }`,
      );
    } else if (typeof opbd === 'object' && typeof prcd === 'object' && (opbd.units !== prcd.units || opbd.balance.f.currency!.text !== prcd.balance.f.currency!.text)) {
      check = skip('The statement has both an OPBD and a PRCD balance and they differ, so it is unclear which is the opening balance.');
    } else {
      const opening = (typeof opbd === 'object' ? opbd : prcd) as { balance: CamtBalance; units: bigint };
      const closing = clbd as { balance: CamtBalance; units: bigint };
      const currency = opening.balance.f.currency!.text;
      if (closing.balance.f.currency!.text !== currency) {
        check = skip('The opening and closing balances are in different currencies.');
      } else if (unreadable > 0) {
        check = skip(`${unreadable} ${unreadable === 1 ? 'entry has' : 'entries have'} an amount or credit/debit indicator that cannot be read.`);
      } else if (currencies.size > 1 || (currencies.size === 1 && entryCurrency !== currency)) {
        check = skip(`The entries are not all in the currency of the balances (${currency}).`);
      } else {
        const computed = opening.units + bookedCredit - bookedDebit;
        const difference = computed - closing.units;
        check = {
          status: difference === 0n ? 'ok' : 'mismatch',
          reason: '',
          openingCode: opening.balance.f.type!.text,
          opening: formatCamtUnits(opening.units),
          closing: formatCamtUnits(closing.units),
          computedClosing: formatCamtUnits(computed),
          difference: formatCamtUnits(difference),
          currency,
        };
        const sums = `opening balance (${check.openingCode}) ${formatCamtUnitsGrouped(opening.units)} ${currency}, plus ${bookedCredits} booked credit${
          bookedCredits === 1 ? '' : 's'
        } of ${formatCamtUnitsGrouped(bookedCredit)}, minus ${bookedDebits} booked debit${bookedDebits === 1 ? '' : 's'} of ${formatCamtUnitsGrouped(bookedDebit)}`;
        if (difference === 0n) {
          push(
            camtLocationFinding(closing.balance, {
              code: 'BALANCE_CHECK_OK',
              severity: 'info',
              basis: 'consistency-check',
              recordType: where,
              field: 'Closing balance',
              value: check.closing,
              message: `The balances and the entries agree: ${sums}, gives the closing balance (CLBD) ${formatCamtUnitsGrouped(closing.units)} ${currency}.`,
              fix: 'Nothing to fix.',
            }),
          );
        } else {
          push(
            camtLocationFinding(closing.balance, {
              code: 'BALANCE_MISMATCH',
              severity: 'warning',
              basis: 'consistency-check',
              recordType: where,
              field: 'Closing balance',
              value: check.closing,
              message: `The balances and the entries of this ${blockLower} do not add up: ${sums}, gives ${formatCamtUnitsGrouped(computed)}, but the closing balance (CLBD) is ${formatCamtUnitsGrouped(
                closing.units,
              )} ${currency}. The difference is ${formatCamtUnitsGrouped(difference < 0n ? -difference : difference)}. This comparison follows from what the balance types mean; none of the specifications read for this tool states it as a rule every file must meet, so take it as a strong hint that something is missing or altered, not as proof.`,
              fix: 'Check whether entries are missing (a cut-off or filtered export, or a statement delivered in several files), and whether an amount or a credit/debit indicator was changed. If the file came unchanged from the bank, ask the bank how it computes the balances.',
            }),
          );
        }
      }
    }

    if (check.status === 'skipped' && message!.hasBalances) {
      push(
        camtLocationFinding(st, {
          code: 'BALANCE_CHECK_SKIPPED',
          severity: 'info',
          basis: 'tool',
          recordType: where,
          field: 'Balances',
          message: `The check "opening balance + entries = closing balance" was not run for this ${blockLower}. ${check.reason}`,
          fix: 'Nothing to fix. The entries are still listed in the table.',
        }),
      );
    }
    if (notBooked > 0 && check.status !== 'skipped') {
      push(
        camtLocationFinding(st, {
          code: 'ENTRIES_NOT_BOOKED',
          severity: 'info',
          basis: 'bank-practice',
          recordType: where,
          field: 'Entry status',
          message: `${notBooked} ${notBooked === 1 ? 'entry is' : 'entries are'} not booked (status other than BOOK, for example PDNG) and ${
            notBooked === 1 ? 'was' : 'were'
          } left out of the balance check. Leaving pending entries out follows the German banking rules, under which a statement balance covers booked entries only; other banks may count differently.`,
          fix: 'Nothing to fix. The Status column of the table shows which entries are not booked.',
        }),
      );
    }

    /* ---- TxsSummry against the entries ---- */
    const mismatches: string[] = [];
    let firstSummaryValue: CamtValue | null = null;
    const compareCount = (v: CamtValue | null, actual: number, what: string): void => {
      if (v === null || !/^[0-9]+$/.test(v.text)) return;
      if (BigInt(v.text) !== BigInt(actual)) {
        mismatches.push(`${what}: the summary says ${v.text}, the ${blockLower} has ${actual}`);
        firstSummaryValue ??= v;
      }
    };
    const compareSum = (v: CamtValue | null, actual: bigint, what: string): void => {
      if (v === null || !sumsUsable) return;
      const d = parseCamtDecimal(v.text);
      if (!d.ok || d.units === null) return;
      if (d.units !== actual) {
        mismatches.push(`${what}: the summary says ${v.text}, the entries add up to ${formatCamtUnits(actual)}`);
        firstSummaryValue ??= v;
      }
    };
    compareCount(st.f.summaryEntryCount, st.entries.length, 'number of entries');
    compareSum(st.f.summaryEntrySum, credit + debit, 'sum of entries');
    compareCount(st.f.summaryCreditCount, creditCount, 'number of credit entries');
    compareSum(st.f.summaryCreditSum, credit, 'sum of credit entries');
    compareCount(st.f.summaryDebitCount, debitCount, 'number of debit entries');
    compareSum(st.f.summaryDebitSum, debit, 'sum of debit entries');
    if (mismatches.length > 0 && firstSummaryValue !== null && !parsed.truncated) {
      push(
        camtValueFinding(firstSummaryValue as CamtValue, {
          code: 'SUMMARY_MISMATCH',
          severity: partial ? 'info' : 'warning',
          basis: 'consistency-check',
          recordType: where,
          field: 'Transactions summary',
          path: `${st.path}/TxsSummry`,
          message: `The transactions summary (TxsSummry) does not agree with the entries in the file. ${mismatches.join('; ')}.${
            partial
              ? ` This ${blockLower} is one page of a split ${blockLower}, and the summary may cover all pages.`
              : ' No specification read for this tool says how a bank must fill the summary (for example whether pending entries count), so take this as a hint that entries may be missing.'
          }`,
          fix: 'Check whether the file is complete and unedited. If it came unchanged from the bank, the bank may count differently; the table still lists every entry in the file.',
        }),
      );
    }

    const account = st.f.accountId;
    return {
      index: st.index,
      line: st.line,
      id: st.f.id?.text ?? '',
      account: account?.text ?? '',
      accountIsIban: account !== null && account.candidate === 0,
      accountCurrency: st.f.accountCurrency?.text ?? '',
      accountName: st.f.accountName?.text ?? '',
      accountOwner: st.f.accountOwner?.text ?? '',
      servicerBic: st.f.servicerBic?.text ?? '',
      created: st.f.created?.text ?? '',
      fromDateTime: st.f.fromDateTime?.text ?? '',
      toDateTime: st.f.toDateTime?.text ?? '',
      electronicSequenceNumber: st.f.electronicSequenceNumber?.text ?? '',
      legalSequenceNumber: st.f.legalSequenceNumber?.text ?? '',
      pageNumber,
      partial,
      balances,
      openingBalance: openingBalance ? summariseBalance(openingBalance) : null,
      closingBalance: closingBalance ? summariseBalance(closingBalance) : null,
      entryCount: st.entries.length,
      creditCount,
      debitCount,
      notBookedCount: notBooked,
      transactionCount,
      currency: entryCurrency,
      creditSum: sumsUsable ? formatCamtUnits(credit) : null,
      debitSum: sumsUsable ? formatCamtUnits(debit) : null,
      bookedCreditSum: sumsUsable ? formatCamtUnits(bookedCredit) : null,
      bookedDebitSum: sumsUsable ? formatCamtUnits(bookedDebit) : null,
      firstBookingDate: firstDate,
      lastBookingDate: lastDate,
      balanceCheck: check,
    };
  }

  if (!message.hasBalances && parsed.statements.length > 0) {
    push(
      makeCamtFinding({
        code: 'BALANCE_CHECK_SKIPPED',
        severity: 'info',
        basis: 'tool',
        recordType: 'File',
        field: 'Balances',
        message: `The check "opening balance + entries = closing balance" does not apply: a ${message.type} ${blockLower} carries no balances.`,
        fix: 'Nothing to fix.',
      }),
    );
  }

  return finish({
    ...emptySummary,
    statementCount: summaries.length,
    entryCount: summaries.reduce((n, s) => n + s.entryCount, 0),
    creditCount: summaries.reduce((n, s) => n + s.creditCount, 0),
    debitCount: summaries.reduce((n, s) => n + s.debitCount, 0),
    transactionCount: summaries.reduce((n, s) => n + s.transactionCount, 0),
    currencies: [...allCurrencies].sort(),
    statements: summaries,
  });
}
