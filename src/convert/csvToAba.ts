/**
 * CSV rows + user settings -> ABA file specification.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return.
 */

import {
  ABA_MAX_AMOUNT_CENTS,
  compareDates,
  dayOfWeek,
  formatDDMMYY,
  generateAba,
  getAbaTransactionCode,
  isBecsText,
  normaliseBsb,
  parseIsoDate,
  toPrintableAscii,
  validateAba,
  type AbaFileSpec,
  type AbaTransactionSpec,
  type AbaValidationResult,
  type CalendarDate,
} from '../aba/index.js';
import { columnHasDecimals, parseAmountToCents } from '../csv/amount.js';

/* ------------------------------ Column mapping ----------------------------- */

export type AbaColumnRole = 'name' | 'bsb' | 'account' | 'amount' | 'reference' | 'code';

export interface AbaColumnRoleDef {
  readonly role: AbaColumnRole;
  readonly label: string;
  readonly required: boolean;
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const ABA_COLUMN_ROLES: readonly AbaColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Account name',
    required: true,
    help: 'Name of the account to be paid (the title of account), up to 32 characters.',
    synonyms: ['name', 'accountname', 'accounttitle', 'titleofaccount', 'payee', 'payeename', 'employee', 'employeename', 'recipient', 'recipientname', 'supplier', 'suppliername', 'vendor', 'vendorname', 'customer', 'customername', 'accountholder', 'beneficiary', 'beneficiaryname', 'fullname'],
  },
  {
    role: 'bsb',
    label: 'BSB',
    required: true,
    help: 'Six-digit BSB, with or without the hyphen: 123-456 or 123456.',
    synonyms: ['bsb', 'bsbnumber', 'bsbno', 'bsbcode', 'bankstatebranch', 'branch', 'branchcode', 'branchnumber'],
  },
  {
    role: 'account',
    label: 'Account number',
    required: true,
    help: 'Account number, up to 9 characters.',
    synonyms: ['account', 'accountnumber', 'accountno', 'accountnum', 'acct', 'acctnumber', 'acctno', 'acc', 'accno', 'accnumber', 'bankaccount', 'bankaccountnumber'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: true,
    help: 'Amount in dollars, for example 1234.56.',
    synonyms: ['amount', 'amt', 'paymentamount', 'payment', 'netpay', 'netamount', 'net', 'total', 'dollars', 'value', 'pay'],
  },
  {
    role: 'reference',
    label: 'Lodgement reference',
    required: false,
    help: 'Text shown on the payee’s statement, up to 18 characters. If not mapped, the default reference from the settings is used.',
    synonyms: ['reference', 'ref', 'lodgementreference', 'lodgementref', 'lodgmentreference', 'paymentreference', 'payref', 'narrative', 'narration', 'description', 'memo', 'details', 'invoice', 'invoicenumber', 'statementtext'],
  },
  {
    role: 'code',
    label: 'Transaction code',
    required: false,
    help: 'A code from 50 to 57 (or 13) for this row. If not mapped, the code chosen in the settings is used.',
    synonyms: ['transactioncode', 'trancode', 'txcode', 'txncode', 'code'],
  },
];

export type AbaColumnMapping = Partial<Record<AbaColumnRole, number>>;

function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectAbaMapping(headers: readonly string[]): AbaColumnMapping {
  const mapping: AbaColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseHeader);
  for (const def of ABA_COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  // Second pass: looser matching for headers such as "Employee BSB No.".
  const loose: [AbaColumnRole, (h: string) => boolean][] = [
    ['bsb', (h) => h.includes('bsb')],
    ['amount', (h) => h.includes('amount') || h.includes('amt')],
    ['account', (h) => (h.includes('account') || h.includes('acct')) && !h.includes('name') && !h.includes('title')],
    ['name', (h) => h.includes('name') || h.includes('title')],
    ['reference', (h) => h.includes('ref') || h.includes('narrat')],
  ];
  for (const [role, test] of loose) {
    if (mapping[role] !== undefined) continue;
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
 * cell that looks like data (a BSB or a decimal amount).
 */
export function abaLooksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => /^\d{3}[- ]?\d{3}$/.test(c.trim()) || /^(A?\$)?\d[\d,]*\.\d{2}$/.test(c.trim()));
}

/* --------------------------------- Settings -------------------------------- */

export interface AbaBalancingSettings {
  enabled: boolean;
  /** Name of your own account, used as the title of account of the balancing entry. */
  accountTitle: string;
  lodgementReference: string;
}

export interface AbaUserSettings {
  /** Three-letter abbreviation of the bank the file is lodged with. */
  financialInstitution: string;
  /** Name of the user supplying the file (max 26). */
  userName: string;
  /** Direct Entry User ID, up to six digits. */
  userId: string;
  /** Description of entries (max 12). */
  description: string;
  /** ISO date, YYYY-MM-DD. */
  processingDate: string;
  /** Transaction code for rows without their own: 50-57 for credits, 13 for debits. */
  transactionCode: string;
  /** Your own account: BSB and number written to the trace fields of every record. */
  traceBsb: string;
  traceAccountNumber: string;
  /** Name of remitter (max 16). */
  remitterName: string;
  /** Lodgement reference for rows without their own (max 18). */
  defaultReference: string;
  /** Left-pad BSBs shorter than six digits with zeros (Excel drops leading zeros). */
  restoreLeadingZeros: boolean;
  balancing: AbaBalancingSettings;
  lineEnding: 'LF' | 'CRLF';
  /** End the file with a line ending after the file total record. */
  finalNewline: boolean;
}

export function defaultAbaSettings(): AbaUserSettings {
  return {
    financialInstitution: '',
    userName: '',
    userId: '',
    description: '',
    processingDate: '',
    transactionCode: '50',
    traceBsb: '',
    traceAccountNumber: '',
    remitterName: '',
    defaultReference: '',
    restoreLeadingZeros: false,
    balancing: { enabled: false, accountTitle: '', lodgementReference: '' },
    lineEnding: 'CRLF',
    finalNewline: true,
  };
}

export interface AbaSettingIssue {
  /** Key of the setting, e.g. "userName" or "balancing.accountTitle". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

/** Strip spaces from an account number; drop hyphens only when it would not otherwise fit. */
function normaliseAccount(raw: string): string {
  const compact = raw.replace(/\s/g, '');
  return compact.length > 9 ? compact.replace(/-/g, '') : compact;
}

export function validateAbaSettings(s: AbaUserSettings, today: CalendarDate): AbaSettingIssue[] {
  const issues: AbaSettingIssue[] = [];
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
    } else if (v.length > max) error(field, `${label} is ${v.length} characters; the maximum is ${max}.`);
    else if (!isBecsText(v)) error(field, `${label} contains a character that is not allowed in an ABA file. Use letters, digits, spaces and simple punctuation.`);
  };

  if (!/^[A-Za-z]{3}$/.test(s.financialInstitution.trim())) {
    error('financialInstitution', 'Enter your bank’s three-letter abbreviation, for example ANZ, CBA, NAB or WBC. Your bank’s file specification gives the exact value.');
  }
  text('userName', s.userName, 26, true, 'User name');
  const userId = s.userId.trim();
  if (!/^\d{1,6}$/.test(userId)) error('userId', 'User ID must be up to six digits: the Direct Entry User ID (APCA ID) your bank gave you.');
  else if (/^0+$/.test(userId)) warning('userId', 'An all-zero User ID is accepted by some online banking channels and rejected by others. Check your bank’s instructions.');
  text('description', s.description, 12, true, 'Description of entries');

  const date = parseIsoDate(s.processingDate);
  if (!date) error('processingDate', 'Date to be processed is required.');
  else if (date.year < 2000 || date.year > 2099) error('processingDate', 'Date to be processed must be between 2000 and 2099.');
  else {
    const dow = dayOfWeek(date);
    if (dow === 0 || dow === 6) warning('processingDate', 'This date falls on a weekend. Direct Entry files are processed on banking days.');
    else if (compareDates(date, today) < 0) warning('processingDate', 'This date is in the past.');
  }

  const tx = getAbaTransactionCode(s.transactionCode);
  if (!tx) error('transactionCode', 'Choose a transaction code.');

  if (normaliseBsb(s.traceBsb) === null) error('traceBsb', 'Trace BSB must be the six digits of your own account’s BSB.');
  const trace = normaliseAccount(s.traceAccountNumber.trim());
  if (trace === '' || trace.length > 9 || !/^[\d-]+$/.test(trace) || !/[1-9]/.test(trace)) {
    error('traceAccountNumber', 'Trace account number is required: your own account number, up to 9 digits.');
  }
  text('remitterName', s.remitterName, 16, true, 'Name of remitter');
  text('defaultReference', s.defaultReference, 18, false, 'Default lodgement reference');

  if (s.balancing.enabled) {
    text('balancing.accountTitle', s.balancing.accountTitle, 32, true, 'Balancing account name');
    text('balancing.lodgementReference', s.balancing.lodgementReference, 18, false, 'Balancing entry reference');
  }
  return issues;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface AbaRowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: AbaColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface AbaBuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: AbaColumnMapping;
  readonly settings: AbaUserSettings;
  readonly now: { readonly date: CalendarDate };
}

export interface AbaBuildResult {
  readonly settingIssues: AbaSettingIssue[];
  readonly rowIssues: AbaRowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: AbaFileSpec | null;
  /** Number of detail records that will be written, including a balancing entry. */
  readonly entryCount: number;
  /** Total of the rows (without the balancing entry), in cents. */
  readonly totalCents: number;
}

/** Fold text into the ABA character set where that can be done without guessing. */
function toAbaText(value: string): string | null {
  const ascii = toPrintableAscii(value);
  if (ascii === null) return null;
  const folded = ascii.replace(/"/g, "'").replace(/\s+/g, ' ');
  return isBecsText(folded) ? folded : null;
}

export function buildAbaFromCsv(input: AbaBuildInput): AbaBuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validateAbaSettings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: AbaRowIssue[] = [];

  for (const def of ABA_COLUMN_ROLES) {
    if (def.required && mapping[def.role] === undefined) {
      mappingErrors.push(`Choose which column contains the ${def.label === 'BSB' ? 'BSB' : def.label.toLowerCase()}.`);
    }
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');
  if (mapping.reference === undefined && s.defaultReference.trim() === '') {
    mappingErrors.push('Match a lodgement reference column, or enter a default lodgement reference in the settings.');
  }

  const cell = (row: readonly string[], role: AbaColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const amountColumnHasDecimals =
    mapping.amount !== undefined ? columnHasDecimals(rows.map((r) => r[mapping.amount!] ?? '')) : false;

  const traceBsb = normaliseBsb(s.traceBsb) ?? '';
  const traceAccountNumber = normaliseAccount(s.traceAccountNumber.trim());
  const remitterName = s.remitterName.trim();
  const defaultReference = s.defaultReference.trim();

  const transactions: AbaTransactionSpec[] = [];
  let credit = 0;
  let debit = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: AbaColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };

    /* Account name */
    let name = cell(row, 'name');
    if (name === '') {
      issue('name', 'error', name, 'Account name is missing.');
    } else {
      const folded = toAbaText(name);
      if (folded === null) {
        issue('name', 'error', name, 'Account name contains characters that cannot be written in an ABA file (only letters, digits, spaces and simple punctuation are allowed).');
      } else {
        if (folded !== name.replace(/\s+/g, ' ')) issue('name', 'warning', name, `Account name contains accented or typographic characters and will be written as "${folded}".`);
        name = folded;
        if (name.length > 32) {
          issue('name', 'warning', name, `Account name is ${name.length} characters and will be shortened to 32: "${name.slice(0, 32).trimEnd()}".`);
          name = name.slice(0, 32).trimEnd();
        }
      }
    }

    /* BSB */
    const bsbRaw = cell(row, 'bsb');
    let bsbDigits = bsbRaw.replace(/[\s-]/g, '');
    let bsb = '';
    if (bsbDigits === '') {
      issue('bsb', 'error', bsbRaw, 'BSB is missing.');
    } else if (!/^\d+$/.test(bsbDigits)) {
      issue('bsb', 'error', bsbRaw, 'BSB must contain six digits, with or without a hyphen.');
    } else {
      if (bsbDigits.length < 6 && s.restoreLeadingZeros) bsbDigits = bsbDigits.padStart(6, '0');
      if (bsbDigits.length < 6) {
        issue('bsb', 'error', bsbRaw, `BSB has ${bsbDigits.length} digits instead of 6. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`);
      } else if (bsbDigits.length > 6) {
        issue('bsb', 'error', bsbRaw, `BSB has ${bsbDigits.length} digits instead of 6.`);
      } else {
        bsb = `${bsbDigits.slice(0, 3)}-${bsbDigits.slice(3)}`;
      }
    }

    /* Account number */
    const accountRaw = cell(row, 'account');
    const account = normaliseAccount(accountRaw);
    if (account === '') {
      issue('account', 'error', accountRaw, 'Account number is missing.');
    } else if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number is in scientific notation, so digits have been lost. Format the spreadsheet column as Text and export again.');
    } else if (!/^[A-Za-z0-9-]+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number may contain only digits and hyphens (and letters, where the bank uses them).');
    } else if (account.length > 9) {
      issue('account', 'error', accountRaw, `Account number is ${account.length} characters; an ABA file has room for 9.`);
    } else if (!/[A-Za-z1-9]/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number is all zeros.');
    } else {
      if (/[A-Za-z]/.test(account)) issue('account', 'warning', accountRaw, 'Account number contains letters. The format allows them, but some banks accept digits and hyphens only.');
      else if (account !== accountRaw) issue('account', 'warning', accountRaw, `The account number will be written as "${account}".`);
    }

    /* Transaction code */
    let code = s.transactionCode;
    if (mapping.code !== undefined) {
      const raw = cell(row, 'code');
      if (raw !== '') {
        if (!getAbaTransactionCode(raw)) issue('code', 'error', raw, `"${raw}" is not a transaction code. Use 13 for a debit or 50 to 57 for a credit.`);
        else code = raw;
      }
    }

    /* Amount */
    let cents = 0;
    const amountRaw = cell(row, 'amount');
    const parsed = parseAmountToCents(amountRaw, { columnHasDecimals: amountColumnHasDecimals, currency: 'AUD' });
    if (!parsed.ok) issue('amount', 'error', amountRaw, parsed.error);
    else if (parsed.cents === 0) issue('amount', 'error', amountRaw, 'Amount is zero. An ABA file cannot carry a zero amount; remove the row.');
    else cents = parsed.cents;

    /* Lodgement reference */
    let reference = cell(row, 'reference');
    if (reference === '') {
      reference = defaultReference;
      if (reference === '' && mapping.reference !== undefined) issue('reference', 'error', '', 'Lodgement reference is missing and there is no default reference in the settings.');
    } else {
      const folded = toAbaText(reference);
      if (folded === null) issue('reference', 'error', reference, 'Lodgement reference contains characters that cannot be written in an ABA file.');
      else if (folded.length > 18) issue('reference', 'error', reference, `Lodgement reference is ${folded.length} characters; the maximum is 18. It is not shortened automatically because the payee may need the whole reference.`);
      else reference = folded;
    }

    if (rowHasError) return;
    if (getAbaTransactionCode(code)?.direction === 'debit') debit += cents;
    else credit += cents;
    transactions.push({
      bsb,
      accountNumber: account,
      transactionCode: code,
      amountCents: cents,
      accountTitle: name,
      lodgementReference: reference,
      traceBsb,
      traceAccountNumber,
      remitterName,
    });
  });

  const totalCents = credit + debit;
  const hasErrors =
    mappingErrors.length > 0 ||
    settingIssues.some((x) => x.severity === 'error') ||
    rowIssues.some((x) => x.severity === 'error');

  if (!hasErrors) {
    if (credit > ABA_MAX_AMOUNT_CENTS || debit > ABA_MAX_AMOUNT_CENTS) {
      mappingErrors.push('The total is larger than 99,999,999.99, the most the file total record can carry. Split the payments into several files.');
    } else if (s.balancing.enabled && credit === debit) {
      mappingErrors.push('The credits and debits in your rows already balance, so there is nothing for a balancing entry to offset. Untick the balancing entry.');
    }
  }

  if (hasErrors || mappingErrors.length > 0) {
    return { settingIssues, rowIssues, mappingErrors, spec: null, entryCount: transactions.length, totalCents };
  }

  if (s.balancing.enabled) {
    // Credits exceed debits: the balancing entry is a debit (13) to your own account, and the reverse.
    const net = credit - debit;
    transactions.push({
      bsb: traceBsb,
      accountNumber: traceAccountNumber,
      transactionCode: net > 0 ? '13' : '50',
      amountCents: Math.abs(net),
      accountTitle: s.balancing.accountTitle.trim(),
      lodgementReference: s.balancing.lodgementReference.trim() || s.description.trim(),
      traceBsb,
      traceAccountNumber,
      remitterName,
    });
  }

  const spec: AbaFileSpec = {
    financialInstitution: s.financialInstitution.trim().toUpperCase(),
    userName: s.userName.trim(),
    userId: s.userId.trim(),
    description: s.description.trim(),
    processingDate: formatDDMMYY(parseIsoDate(s.processingDate)!),
    transactions,
  };
  return { settingIssues, rowIssues, mappingErrors, spec, entryCount: transactions.length, totalCents };
}

export interface AbaConvertResult extends AbaBuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: AbaValidationResult | null;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToAba(input: AbaBuildInput): AbaConvertResult {
  const built = buildAbaFromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null };
  const generated = generateAba(built.spec, { lineEnding: input.settings.lineEnding, finalNewline: input.settings.finalNewline });
  if (!generated.ok) {
    return { ...built, text: null, generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`), validation: null };
  }
  const validation = validateAba(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation };
}
