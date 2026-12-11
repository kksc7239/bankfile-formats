/**
 * CSV rows + originator settings -> CPA 005 file specification.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return. One file is produced: header, the
 * rows as credit (C) or debit (D) transactions packed six to a record, and
 * the trailer.
 */

import {
  CPA005_FUTURE_DATE_WARNING_DAYS,
  CPA005_MAX_CREDIT_BACKDATING_DAYS,
  CPA005_MAX_DEBIT_BACKDATING_DAYS,
  CPA005_MAX_TOTAL_CENTS,
  CPA005_SAMPLE_CREATION_DATE,
  CPA005_SAMPLE_PAYMENT_DATE,
  dayOfWeek,
  daysBetween,
  formatCpa005Date,
  generateCpa005,
  getCpa005BankPreset,
  getCpa005TransactionCode,
  parseIsoDate,
  toCpa005Text,
  validateCpa005,
  type CalendarDate,
  type Cpa005BankPresetId,
  type Cpa005FileSpec,
  type Cpa005GenerateOptions,
  type Cpa005TransactionSpec,
  type Cpa005ValidationResult,
} from '../cpa005/index.js';
import { columnHasDecimals, parseAmountToCents } from '../csv/amount.js';

/* ------------------------------ Column mapping ----------------------------- */

export type Cpa005ColumnRole =
  | 'name'
  | 'institution'
  | 'transit'
  | 'routing'
  | 'account'
  | 'amount'
  | 'date'
  | 'code'
  | 'crossReference'
  | 'sundry';

export interface Cpa005ColumnRoleDef {
  readonly role: Cpa005ColumnRole;
  readonly label: string;
  /** "always", or "branch" for the columns of which one combination is needed: institution + transit, or routing. */
  readonly required: 'always' | 'branch' | 'no';
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const CPA005_COLUMN_ROLES: readonly Cpa005ColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Payee or payor name',
    required: 'always',
    help: 'Name of the account holder being paid or debited, up to 30 characters.',
    synonyms: ['name', 'payee', 'payeename', 'payor', 'payorname', 'payer', 'payername', 'accountname', 'accountholder', 'employee', 'employeename', 'recipient', 'recipientname', 'supplier', 'suppliername', 'vendor', 'vendorname', 'customer', 'customername', 'beneficiary', 'beneficiaryname', 'fullname'],
  },
  {
    role: 'institution',
    label: 'Institution number',
    required: 'branch',
    help: 'Three-digit number of the financial institution, for example 003.',
    synonyms: ['institution', 'institutionnumber', 'institutionno', 'institutioncode', 'institutionid', 'inst', 'instno', 'instnumber', 'bank', 'banknumber', 'bankno', 'bankcode', 'fi', 'finumber', 'fino'],
  },
  {
    role: 'transit',
    label: 'Transit number',
    required: 'branch',
    help: 'Five-digit branch transit number.',
    synonyms: ['transit', 'transitnumber', 'transitno', 'transitcode', 'branch', 'branchnumber', 'branchno', 'branchtransit', 'branchtransitnumber', 'branchcode'],
  },
  {
    role: 'routing',
    label: 'Institution and transit in one column',
    required: 'branch',
    help: 'Use this instead of the two separate columns when one column holds both numbers: 0IIITTTTT (nine digits), IIITTTTT, or the cheque style TTTTT-III.',
    synonyms: ['routing', 'routingnumber', 'routingno', 'routingcode', 'institutionandtransit', 'institutiontransit', 'transitandinstitution', 'transitinstitution', 'dprn', 'bankrouting', 'routingtransit', 'routingtransitnumber'],
  },
  {
    role: 'account',
    label: 'Account number',
    required: 'always',
    help: 'Account number, up to 12 characters. Spaces and dashes are removed.',
    synonyms: ['account', 'accountnumber', 'accountno', 'accountnum', 'acct', 'acctnumber', 'acctno', 'acc', 'accno', 'accnumber', 'bankaccount', 'bankaccountnumber'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: 'always',
    help: 'Amount in dollars, for example 1234.56.',
    synonyms: ['amount', 'amt', 'paymentamount', 'payment', 'netpay', 'netamount', 'net', 'total', 'dollars', 'value', 'pay'],
  },
  {
    role: 'date',
    label: 'Payment date',
    required: 'no',
    help: 'A date for this row only, written YYYY-MM-DD. If not mapped or empty, the payment date from the settings is used.',
    synonyms: ['date', 'paymentdate', 'paydate', 'duedate', 'valuedate', 'effectivedate', 'fundsdate', 'datefundsavailable'],
  },
  {
    role: 'code',
    label: 'Transaction code',
    required: 'no',
    help: 'A three-digit transaction code for this row only, for example 200. If not mapped or empty, the code from the settings is used.',
    synonyms: ['transactioncode', 'transactiontype', 'trancode', 'trantype', 'txcode', 'txncode', 'code', 'cpacode'],
  },
  {
    role: 'crossReference',
    label: 'Cross reference',
    required: 'no',
    help: 'Your own reference for the transaction, such as an employee or invoice number, up to 19 characters.',
    synonyms: ['crossreference', 'crossref', 'crossreferencenumber', 'crossreferenceno', 'reference', 'ref', 'referencenumber', 'employeenumber', 'employeeno', 'employeeid', 'invoice', 'invoicenumber', 'invoiceno', 'customernumber', 'policynumber', 'id'],
  },
  {
    role: 'sundry',
    label: 'Sundry information',
    required: 'no',
    help: 'Extra information for the other party, such as a pay period, up to 15 characters.',
    synonyms: ['sundry', 'sundryinformation', 'sundryinfo', 'memo', 'description', 'details', 'note', 'notes', 'narrative', 'payperiod'],
  },
];

export type Cpa005ColumnMapping = Partial<Record<Cpa005ColumnRole, number>>;

function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectCpa005Mapping(headers: readonly string[]): Cpa005ColumnMapping {
  const mapping: Cpa005ColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseHeader);
  for (const def of CPA005_COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  // Second pass: looser matching for headers such as "Employee Transit No.".
  const loose: [Cpa005ColumnRole, (h: string) => boolean][] = [
    ['routing', (h) => h.includes('routing') || (h.includes('transit') && h.includes('inst'))],
    ['transit', (h) => h.includes('transit')],
    ['institution', (h) => h.includes('institution') || h.startsWith('inst')],
    ['amount', (h) => h.includes('amount') || h.includes('amt')],
    ['account', (h) => (h.includes('account') || h.includes('acct')) && !h.includes('name') && !h.includes('holder')],
    ['name', (h) => h.includes('name') || h.includes('payee') || h.includes('payor')],
    ['date', (h) => h.includes('date')],
    ['crossReference', (h) => h.includes('ref')],
  ];
  for (const [role, test] of loose) {
    if (mapping[role] !== undefined) continue;
    // A combined column is only wanted when the two separate ones were not both found, and the reverse.
    if (role === 'routing' && mapping.institution !== undefined && mapping.transit !== undefined) continue;
    if ((role === 'transit' || role === 'institution') && mapping.routing !== undefined) continue;
    const idx = normalised.findIndex((h, i) => !taken.has(i) && h !== '' && test(h));
    if (idx >= 0) {
      mapping[role] = idx;
      taken.add(idx);
    }
  }
  return mapping;
}

/**
 * Decide whether the first row is a header row: it is, unless it contains a
 * cell that looks like data (a decimal amount, or a transit or routing number).
 */
export function cpa005LooksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => {
    const v = c.trim();
    return /^(C?A?\$)?\d[\d,]*\.\d{2}$/.test(v) || /^\d{5}$/.test(v) || /^0\d{8}$/.test(v) || /^\d{5}-\d{3}$/.test(v);
  });
}

/* --------------------------------- Settings -------------------------------- */

/** Order of the two numbers in a combined column that has eight digits and no dash. */
export type Cpa005CombinedOrder = '' | 'institution-transit' | 'transit-institution';

export interface Cpa005UserSettings {
  /** Which institution's conventions the output options follow. Informational; see applyCpa005BankPreset. */
  bankPreset: Cpa005BankPresetId;
  /** Originator ID assigned by the bank (up to 10 characters). */
  originatorId: string;
  /** Five-digit destination data centre code from the bank. */
  destinationDataCentre: string;
  /** 1 to 9999; one higher than the previous file. */
  fileCreationNumber: string;
  /** ISO date, YYYY-MM-DD. */
  creationDate: string;
  currency: 'CAD' | 'USD';
  /** Credits (C records) or debits (D records). */
  fileType: 'credit' | 'debit';
  /** Originator's short name (max 15). */
  originatorShortName: string;
  /** Originator's long name (max 30). */
  originatorLongName: string;
  /** Your own account for returned items: institution (3 digits), transit (5 digits) and account (max 12). */
  returnInstitution: string;
  returnTransit: string;
  returnAccount: string;
  /** Transaction code for rows without their own, e.g. "200". */
  transactionCode: string;
  /** Payment date for rows without their own. ISO date, YYYY-MM-DD. */
  paymentDate: string;
  /** How to read an eight-digit value in a combined institution/transit column. */
  combinedOrder: Cpa005CombinedOrder;
  /** Left-pad institution and transit numbers that lost their leading zeros in a spreadsheet. */
  restoreLeadingZeros: boolean;
  /** Write names and references in upper case. */
  upperCase: boolean;
  /** Trailer positions 113-1464. */
  trailerFiller: 'spaces' | 'zeros';
  /** Field 21 of each transaction. */
  invalidDataElement: 'zeros' | 'spaces';
  /** Field 09 of each transaction. */
  itemTrace: 'zeros' | 'spaces';
  lineEnding: 'LF' | 'CRLF' | 'none';
  /** End the file with a line ending after the trailer. */
  finalNewline: boolean;
  /** Optional transmission routing line ("$$...$$") written before the header, exactly as the bank gives it. */
  routingLine: string;
}

export function defaultCpa005Settings(): Cpa005UserSettings {
  return {
    bankPreset: 'standard',
    originatorId: '',
    destinationDataCentre: '',
    fileCreationNumber: '',
    creationDate: '',
    currency: 'CAD',
    fileType: 'credit',
    originatorShortName: '',
    originatorLongName: '',
    returnInstitution: '',
    returnTransit: '',
    returnAccount: '',
    transactionCode: '450',
    paymentDate: '',
    combinedOrder: '',
    restoreLeadingZeros: false,
    upperCase: false,
    trailerFiller: 'spaces',
    invalidDataElement: 'zeros',
    itemTrace: 'zeros',
    lineEnding: 'CRLF',
    finalNewline: true,
    routingLine: '',
  };
}

/** Copy a bank preset's output options into the settings. Everything the user typed is kept. */
export function applyCpa005BankPreset(settings: Cpa005UserSettings, presetId: Cpa005BankPresetId): Cpa005UserSettings {
  const preset = getCpa005BankPreset(presetId);
  if (!preset) return settings;
  return {
    ...settings,
    bankPreset: preset.id,
    trailerFiller: preset.trailerFiller,
    invalidDataElement: preset.invalidDataElement,
    itemTrace: preset.itemTrace,
    lineEnding: preset.lineEnding,
  };
}

/** The file creation number that follows the given one: 9999 rolls over to 1. Null if the input is not 1-9999. */
export function nextCpa005FileCreationNumber(previous: string): string | null {
  const v = previous.trim();
  if (!/^\d{1,4}$/.test(v) || Number(v) === 0) return null;
  return String(Number(v) === 9999 ? 1 : Number(v) + 1).padStart(4, '0');
}

/** Settings that go with cpa005SampleCsv(). All values are placeholders. */
export function sampleCpa005Settings(): Cpa005UserSettings {
  return {
    ...defaultCpa005Settings(),
    originatorId: 'EXAMPLE001',
    destinationDataCentre: '99999',
    fileCreationNumber: '1',
    creationDate: CPA005_SAMPLE_CREATION_DATE,
    originatorShortName: 'EXAMPLE CO',
    originatorLongName: 'EXAMPLE COMPANY LTD',
    returnInstitution: '999',
    returnTransit: '00099',
    returnAccount: '9009009',
    transactionCode: '200',
    paymentDate: CPA005_SAMPLE_PAYMENT_DATE,
  };
}

export interface Cpa005SettingIssue {
  /** Key of the setting, e.g. "originatorId". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

/** Strip spaces and dashes from an account number. */
function normaliseAccount(raw: string): string {
  return raw.replace(/[\s-]/g, '');
}

function checkDigits(raw: string, length: number, restore: boolean): { digits: string } | { error: 'empty' | 'not-digits' | 'short' | 'long'; found: number } {
  let digits = raw.replace(/\s/g, '');
  if (digits === '') return { error: 'empty', found: 0 };
  if (!/^\d+$/.test(digits)) return { error: 'not-digits', found: digits.length };
  if (digits.length < length && restore) digits = digits.padStart(length, '0');
  if (digits.length < length) return { error: 'short', found: digits.length };
  if (digits.length > length) return { error: 'long', found: digits.length };
  return { digits };
}

/** Apply the settings' text conversion: plain ASCII, single spaces, optional upper case. Null if it cannot be written. */
function fold(value: string, upperCase: boolean): string | null {
  const text = toCpa005Text(value);
  if (text === null) return null;
  return upperCase ? text.toUpperCase() : text;
}

export function validateCpa005Settings(s: Cpa005UserSettings, today: CalendarDate): Cpa005SettingIssue[] {
  const issues: Cpa005SettingIssue[] = [];
  const error = (field: string, message: string): void => {
    issues.push({ field, severity: 'error', message });
  };
  const warning = (field: string, message: string): void => {
    issues.push({ field, severity: 'warning', message });
  };
  const text = (field: string, value: string, max: number, required: boolean, label: string): void => {
    const v = value.trim();
    if (v === '') {
      if (required) error(field, `${label} is required.`);
      return;
    }
    const folded = fold(v, s.upperCase);
    if (folded === null) error(field, `${label} contains a character that cannot be written to the file. Use plain letters, digits, spaces and simple punctuation.`);
    else if (folded.length > max) error(field, `${label} is ${folded.length} characters; the maximum is ${max}.`);
    else if (folded !== (s.upperCase ? v.toUpperCase() : v).replace(/\s+/g, ' ')) warning(field, `${label} contains accented or typographic characters and will be written as "${folded}".`);
  };

  const originatorId = s.originatorId.trim();
  if (originatorId === '') error('originatorId', 'Originator ID is required: the identifier your bank or credit union assigned to you.');
  else if (originatorId.length > 10) error('originatorId', `Originator ID is ${originatorId.length} characters; the maximum is 10.`);
  else if (!/^[\x21-\x7E]+$/.test(originatorId)) error('originatorId', 'Originator ID must be plain letters and digits without spaces.');
  else {
    if (/^0{5}/.test(originatorId)) error('originatorId', 'Originator ID must not start with more than four zeros.');
    else if (originatorId.length < 10) warning('originatorId', `Originator ID is ${originatorId.length} characters. Banks assign a ten-character ID; it will be padded with spaces on the right. Check that no leading zeros were dropped.`);
  }

  const centre = s.destinationDataCentre.trim();
  if (!/^\d{5}$/.test(centre)) error('destinationDataCentre', 'Destination data centre must be the five-digit code your bank gave you.');

  const fcn = s.fileCreationNumber.trim();
  if (fcn === 'TEST') warning('fileCreationNumber', 'TEST marks a test file at one bank. For a production file use the next number in your sequence.');
  else if (!/^\d{1,4}$/.test(fcn) || Number(fcn) === 0) error('fileCreationNumber', 'File creation number must be a number from 1 to 9999: one higher than your previous file.');

  const creation = parseIsoDate(s.creationDate);
  if (!creation) error('creationDate', 'Creation date is required.');
  else if (creation.year < 2000 || creation.year > 2099) error('creationDate', 'Creation date must be between 2000 and 2099.');
  else if (daysBetween(creation, today) > 7) warning('creationDate', 'This creation date is more than 7 days ago. A bank may reject a file that old.');

  if (s.currency !== 'CAD' && s.currency !== 'USD') error('currency', 'Choose CAD or USD.');
  if (s.fileType !== 'credit' && s.fileType !== 'debit') error('fileType', 'Choose whether the file contains credits or debits.');

  text('originatorShortName', s.originatorShortName, 15, true, 'Originator short name');
  text('originatorLongName', s.originatorLongName, 30, true, 'Originator long name');

  /* Return account: all three parts or none. */
  const preset = getCpa005BankPreset(s.bankPreset);
  const parts = [s.returnInstitution.trim(), s.returnTransit.trim(), s.returnAccount.trim()];
  const given = parts.filter((p) => p !== '').length;
  if (given === 0) {
    if (preset?.returnAccountRequired) {
      warning('returnAccount', 'The selected institution’s guide requires your own institution, transit and account number for returned items.');
    }
  } else {
    const inst = checkDigits(s.returnInstitution, 3, s.restoreLeadingZeros);
    if ('error' in inst) error('returnInstitution', 'Return institution must be the three-digit number of your own financial institution.');
    else if (inst.digits === '000') error('returnInstitution', 'Return institution 000 is not an institution number.');
    const transit = checkDigits(s.returnTransit, 5, s.restoreLeadingZeros);
    if ('error' in transit) error('returnTransit', 'Return transit must be the five-digit transit number of your own branch.');
    const account = normaliseAccount(s.returnAccount);
    if (account === '') error('returnAccount', 'Return account number is required when a return institution or transit is given.');
    else if (account.length > 12) error('returnAccount', `Return account number is ${account.length} characters; the maximum is 12.`);
    else if (!/^[A-Za-z0-9]+$/.test(account)) error('returnAccount', 'Return account number may contain only letters and digits.');
  }

  const code = s.transactionCode.trim();
  if (!/^\d{3}$/.test(code)) error('transactionCode', 'Choose a three-digit transaction code.');
  else if (Number(code) >= 900) error('transactionCode', `${code} is a return reason code and cannot be used on a payment.`);
  else {
    const def = getCpa005TransactionCode(code);
    if (!def) warning('transactionCode', `${code} is not in the list of transaction codes in Payments Canada Standard 007.`);
    else if (def.debitOnly && s.fileType === 'credit') warning('transactionCode', `${code} (${def.name}) is for debit transactions only.`);
  }

  const payment = parseIsoDate(s.paymentDate);
  if (!payment) error('paymentDate', 'Payment date is required.');
  else if (payment.year < 2000 || payment.year > 2099) error('paymentDate', 'Payment date must be between 2000 and 2099.');
  else {
    const dow = dayOfWeek(payment);
    if (dow === 0 || dow === 6) warning('paymentDate', 'This date falls on a weekend. A transaction dated on a non-business day is treated as dated the next business day.');
    if (creation) {
      const message = paymentDateWarning(creation, payment, s.fileType);
      if (message) warning('paymentDate', message);
    }
  }

  const routing = s.routingLine.trim();
  if (routing !== '') {
    if (!/^\$\$.*\$\$$/.test(routing) || routing.length < 5 || !/^[\x20-\x7E]+$/.test(routing)) {
      error('routingLine', 'A routing line starts and ends with $$. Copy it exactly from your bank’s instructions, or leave the field empty.');
    } else if (s.lineEnding === 'none') {
      error('routingLine', 'A routing line cannot be written to a file without line endings.');
    }
  }
  return issues;
}

function paymentDateWarning(creation: CalendarDate, payment: CalendarDate, fileType: 'credit' | 'debit'): string | null {
  const diff = daysBetween(creation, payment);
  const limit = fileType === 'debit' ? CPA005_MAX_DEBIT_BACKDATING_DAYS : CPA005_MAX_CREDIT_BACKDATING_DAYS;
  if (diff < -limit) return `This date is ${-diff} days before the creation date. A ${fileType} dated more than ${limit} days before the creation date is rejected.`;
  if (diff < 0) return 'This date is before the creation date.';
  if (diff > CPA005_FUTURE_DATE_WARNING_DAYS) return `This date is ${diff} days after the creation date. Institutions limit how far ahead a transaction may be dated; one guide allows 45 days.`;
  return null;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface Cpa005RowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: Cpa005ColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface Cpa005BuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: Cpa005ColumnMapping;
  readonly settings: Cpa005UserSettings;
  readonly now: { readonly date: CalendarDate };
}

export interface Cpa005BuildResult {
  readonly settingIssues: Cpa005SettingIssue[];
  readonly rowIssues: Cpa005RowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: Cpa005FileSpec | null;
  /** Options for generateCpa005 that follow from the settings. */
  readonly generateOptions: Cpa005GenerateOptions;
  /** Number of transactions that will be written. */
  readonly entryCount: number;
  /** Number of 1464-character records the file will have, header and trailer included. */
  readonly recordCount: number;
  /** Total of the rows, in cents. */
  readonly totalCents: number;
}

type BranchResult = { ok: true; id: string } | { ok: false; error: string };

/** Read a combined institution/transit value. */
function parseCombined(raw: string, order: Cpa005CombinedOrder, restore: boolean): BranchResult {
  const v = raw.replace(/\s/g, '');
  const build = (institution: string, transit: string): BranchResult =>
    institution === '000' ? { ok: false, error: 'Institution number 000 is not an institution.' } : { ok: true, id: `0${institution}${transit}` };
  let m: RegExpExecArray | null;
  if (/^0\d{8}$/.test(v)) return build(v.slice(1, 4), v.slice(4));
  if ((m = /^(\d{5})-(\d{3})$/.exec(v))) return build(m[2]!, m[1]!);
  if ((m = /^(\d{3})-(\d{5})$/.exec(v))) return build(m[1]!, m[2]!);
  if (/^\d{9}$/.test(v)) {
    return { ok: false, error: 'A nine-digit institution and transit number starts with a zero (0, institution, transit). This one does not, so it may be in a different order or have an extra digit.' };
  }
  if (/^\d{8}$/.test(v)) {
    if (order === 'institution-transit') return build(v.slice(0, 3), v.slice(3));
    if (order === 'transit-institution') return build(v.slice(5), v.slice(0, 5));
    return { ok: false, error: 'This value has eight digits and no dash, so it could be institution then transit, or transit then institution. Choose the order in the settings.' };
  }
  if (/^\d{1,7}$/.test(v)) {
    if (restore && order !== '') return parseCombined(v.padStart(8, '0'), order, false);
    return {
      ok: false,
      error: `This value has ${v.length} digits; institution and transit together are eight. If it should start with zeros, your spreadsheet has dropped them: format the column as Text${order !== '' ? ', or turn on "Restore leading zeros"' : ''}.`,
    };
  }
  return { ok: false, error: 'Expected the institution and transit numbers: 0IIITTTTT (nine digits), IIITTTTT, or the cheque style TTTTT-III.' };
}

/** Accept ISO dates with dashes or slashes. Anything else could be read two ways and is refused. */
function parseRowDate(raw: string): CalendarDate | null {
  const v = raw.trim().replace(/^(\d{4})\/(\d{2})\/(\d{2})$/, '$1-$2-$3');
  return parseIsoDate(v);
}

export function buildCpa005FromCsv(input: Cpa005BuildInput): Cpa005BuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validateCpa005Settings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: Cpa005RowIssue[] = [];

  for (const def of CPA005_COLUMN_ROLES) {
    if (def.required === 'always' && mapping[def.role] === undefined) {
      mappingErrors.push(`Choose which column contains the ${def.label.toLowerCase()}.`);
    }
  }
  const separate = mapping.institution !== undefined && mapping.transit !== undefined;
  const combined = mapping.routing !== undefined;
  if (!separate && !combined) {
    mappingErrors.push(
      mapping.institution !== undefined || mapping.transit !== undefined
        ? `Choose which column contains the ${mapping.institution === undefined ? 'institution number' : 'transit number'}, or one column that holds both.`
        : 'Choose which columns contain the institution number and the transit number, or one column that holds both.',
    );
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');

  const cell = (row: readonly string[], role: Cpa005ColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const amountColumnHasDecimals =
    mapping.amount !== undefined ? columnHasDecimals(rows.map((r) => r[mapping.amount!] ?? '')) : false;

  const recordType: 'C' | 'D' = s.fileType === 'debit' ? 'D' : 'C';
  const who = recordType === 'D' ? 'Payor' : 'Payee';
  const creation = parseIsoDate(s.creationDate);
  const defaultPayment = parseIsoDate(s.paymentDate);
  const defaultCode = s.transactionCode.trim();
  const otherCurrency = s.currency === 'USD' ? /CAD|CA\$|C\$/i : /USD|US\$/i;

  const transactions: Cpa005TransactionSpec[] = [];
  let totalCents = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: Cpa005ColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };
    /** Fold an optional text cell; too long is an error because references must not be cut. */
    const optionalText = (role: 'crossReference' | 'sundry', max: number, label: string): string => {
      const raw = cell(row, role);
      if (raw === '') return '';
      const folded = fold(raw, s.upperCase);
      if (folded === null) {
        issue(role, 'error', raw, `${label} contains characters that cannot be written to the file.`);
        return '';
      }
      if (folded.length > max) {
        issue(role, 'error', raw, `${label} is ${folded.length} characters; the maximum is ${max}. It is not shortened automatically because the whole reference may be needed.`);
        return '';
      }
      return folded;
    };

    /* Name */
    let name = cell(row, 'name');
    if (name === '') {
      issue('name', 'error', name, `${who} name is missing.`);
    } else {
      const folded = fold(name, s.upperCase);
      if (folded === null) {
        issue('name', 'error', name, `${who} name contains characters that cannot be written to the file (only plain letters, digits, spaces and simple punctuation are allowed).`);
      } else {
        if (folded.toUpperCase() !== name.replace(/\s+/g, ' ').toUpperCase()) {
          issue('name', 'warning', name, `${who} name contains accented or typographic characters and will be written as "${folded}".`);
        }
        name = folded;
        if (name.length > 30) {
          issue('name', 'warning', name, `${who} name is ${name.length} characters and will be shortened to 30: "${name.slice(0, 30).trimEnd()}".`);
          name = name.slice(0, 30).trimEnd();
        }
      }
    }

    /* Institution and transit */
    let institutionId = '';
    if (combined) {
      const raw = cell(row, 'routing');
      if (raw === '') issue('routing', 'error', raw, 'Institution and transit number is missing.');
      else {
        const parsed = parseCombined(raw, s.combinedOrder, s.restoreLeadingZeros);
        if (parsed.ok) institutionId = parsed.id;
        else issue('routing', 'error', raw, parsed.error);
      }
    } else if (separate) {
      const instRaw = cell(row, 'institution');
      const inst = checkDigits(instRaw, 3, s.restoreLeadingZeros);
      let institution = '';
      if ('error' in inst) {
        issue(
          'institution',
          'error',
          instRaw,
          inst.error === 'empty'
            ? 'Institution number is missing.'
            : inst.error === 'not-digits'
              ? 'Institution number must be three digits.'
              : inst.error === 'short'
                ? `Institution number has ${inst.found} digit(s) instead of 3. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`
                : `Institution number has ${inst.found} digits instead of 3.`,
        );
      } else if (inst.digits === '000') {
        issue('institution', 'error', instRaw, 'Institution number 000 is not an institution.');
      } else institution = inst.digits;

      const transitRaw = cell(row, 'transit');
      const transit = checkDigits(transitRaw, 5, s.restoreLeadingZeros);
      if ('error' in transit) {
        issue(
          'transit',
          'error',
          transitRaw,
          transit.error === 'empty'
            ? 'Transit number is missing.'
            : transit.error === 'not-digits'
              ? 'Transit number must be five digits.'
              : transit.error === 'short'
                ? `Transit number has ${transit.found} digit(s) instead of 5. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`
                : `Transit number has ${transit.found} digits instead of 5.`,
        );
      } else if (institution !== '') institutionId = `0${institution}${transit.digits}`;
    }

    /* Account number */
    const accountRaw = cell(row, 'account');
    const account = normaliseAccount(accountRaw);
    if (account === '') {
      issue('account', 'error', accountRaw, 'Account number is missing.');
    } else if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number is in scientific notation, so digits have been lost. Format the spreadsheet column as Text and export again.');
    } else if (!/^[A-Za-z0-9]+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number may contain only digits (and letters, where the institution uses them). Spaces and dashes are removed automatically.');
    } else if (account.length > 12) {
      issue('account', 'error', accountRaw, `Account number is ${account.length} characters; a CPA 005 file has room for 12.`);
    } else if (account !== accountRaw) {
      issue('account', 'warning', accountRaw, `The account number will be written without spaces or dashes: "${account}".`);
    }

    /* Transaction code */
    let code = defaultCode;
    if (mapping.code !== undefined) {
      const raw = cell(row, 'code');
      if (raw !== '') {
        if (!/^\d{3}$/.test(raw)) issue('code', 'error', raw, `"${raw}" is not a three-digit transaction code.`);
        else if (Number(raw) >= 900) issue('code', 'error', raw, `${raw} is a return reason code and cannot be used on a payment.`);
        else {
          const def = getCpa005TransactionCode(raw);
          if (!def) issue('code', 'warning', raw, `${raw} is not in the list of transaction codes in Payments Canada Standard 007.`);
          else if (def.debitOnly && recordType === 'C') issue('code', 'warning', raw, `${raw} (${def.name}) is for debit transactions only.`);
          code = raw;
        }
      }
    }

    /* Date */
    let date = defaultPayment;
    if (mapping.date !== undefined) {
      const raw = cell(row, 'date');
      if (raw !== '') {
        const parsed = parseRowDate(raw);
        if (!parsed) {
          issue('date', 'error', raw, `"${raw}" is not a date written as YYYY-MM-DD. Other date styles can be read in more than one way (is 03/04 the third of April or the fourth of March?), so they are not guessed.`);
        } else if (parsed.year < 2000 || parsed.year > 2099) {
          issue('date', 'error', raw, 'The date must be between 2000 and 2099.');
        } else {
          date = parsed;
          if (creation) {
            const message = paymentDateWarning(creation, parsed, s.fileType);
            if (message) issue('date', 'warning', raw, message);
          }
        }
      }
    }

    /* Amount */
    let cents = 0;
    const amountRaw = cell(row, 'amount');
    if (otherCurrency.test(amountRaw)) {
      issue('amount', 'error', amountRaw, `This amount is marked as ${s.currency === 'USD' ? 'Canadian' : 'U.S.'} dollars, but the file currency is ${s.currency}. One file carries one currency.`);
    } else {
      // The shared parser knows "$", "US$" and "USD"; strip the Canadian markers here.
      const stripped = amountRaw.replace(/^(CAD|CA\$|C\$)\s*/i, '').replace(/\s*CAD$/i, '');
      const parsed = parseAmountToCents(stripped, { columnHasDecimals: amountColumnHasDecimals });
      if (!parsed.ok) issue('amount', 'error', amountRaw, parsed.error);
      else if (parsed.cents === 0) issue('amount', 'error', amountRaw, 'Amount is zero. A CPA 005 file cannot carry a zero amount; remove the row.');
      else cents = parsed.cents;
    }

    const crossReference = optionalText('crossReference', 19, 'Cross reference');
    const sundryInformation = optionalText('sundry', 15, 'Sundry information');

    if (rowHasError || date === null) return;
    totalCents += cents;
    transactions.push({
      recordType,
      transactionType: code,
      amountCents: cents,
      date: formatCpa005Date(date),
      institutionId,
      accountNumber: account,
      payeeName: name,
      ...(crossReference !== '' ? { crossReference } : {}),
      ...(sundryInformation !== '' ? { sundryInformation } : {}),
    });
  });

  const generateOptions: Cpa005GenerateOptions = {
    lineEnding: s.lineEnding,
    finalNewline: s.finalNewline,
    trailerFiller: s.trailerFiller,
    invalidDataElement: s.invalidDataElement,
    itemTrace: s.itemTrace,
    ...(s.routingLine.trim() !== '' ? { routingLine: s.routingLine.trim() } : {}),
  };
  const recordCount = transactions.length === 0 ? 0 : Math.ceil(transactions.length / 6) + 2;

  const hasErrors =
    mappingErrors.length > 0 ||
    settingIssues.some((x) => x.severity === 'error') ||
    rowIssues.some((x) => x.severity === 'error');
  if (!hasErrors && totalCents > CPA005_MAX_TOTAL_CENTS) {
    mappingErrors.push('The total is larger than 999,999,999,999.99, the most the trailer record can carry. Split the payments into several files.');
  }
  if (hasErrors || mappingErrors.length > 0) {
    return { settingIssues, rowIssues, mappingErrors, spec: null, generateOptions, entryCount: transactions.length, recordCount, totalCents };
  }

  const returnGiven = s.returnInstitution.trim() !== '';
  const returnInstitution = returnGiven ? checkDigits(s.returnInstitution, 3, s.restoreLeadingZeros) : null;
  const returnTransit = returnGiven ? checkDigits(s.returnTransit, 5, s.restoreLeadingZeros) : null;
  const fcn = s.fileCreationNumber.trim();

  const spec: Cpa005FileSpec = {
    originatorId: s.originatorId.trim(),
    fileCreationNumber: fcn === 'TEST' ? fcn : fcn.padStart(4, '0'),
    creationDate: formatCpa005Date(parseIsoDate(s.creationDate)!),
    destinationDataCentre: s.destinationDataCentre.trim(),
    currency: s.currency,
    originatorShortName: fold(s.originatorShortName.trim(), s.upperCase)!,
    originatorLongName: fold(s.originatorLongName.trim(), s.upperCase)!,
    ...(returnInstitution && returnTransit && 'digits' in returnInstitution && 'digits' in returnTransit
      ? { returnInstitutionId: `0${returnInstitution.digits}${returnTransit.digits}`, returnAccountNumber: normaliseAccount(s.returnAccount) }
      : {}),
    transactions,
  };
  return { settingIssues, rowIssues, mappingErrors, spec, generateOptions, entryCount: transactions.length, recordCount, totalCents };
}

export interface Cpa005ConvertResult extends Cpa005BuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: Cpa005ValidationResult | null;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToCpa005(input: Cpa005BuildInput): Cpa005ConvertResult {
  const built = buildCpa005FromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null };
  const generated = generateCpa005(built.spec, built.generateOptions);
  if (!generated.ok) {
    return { ...built, text: null, generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`), validation: null };
  }
  const validation = validateCpa005(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation };
}
