/**
 * CSV rows + user settings -> Bacs Standard 18 file specification.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return.
 *
 * The result always carries a caution for the page to show: the file must
 * be tested with the user's bank or bureau before it is used.
 */

import {
  BACS_GENERATED_FILE_CAUTION,
  BACS_MAX_AMOUNT_PENCE,
  compareDates,
  dayOfWeek,
  generateBacs,
  getBacsTransactionCode,
  isBacsContraReference,
  parseIsoDate,
  toBacsText,
  toIsoDate,
  validateBacs,
  type BacsFileSpec,
  type BacsGenerateOptions,
  type BacsRecordLength,
  type BacsTransactionSpec,
  type BacsValidationResult,
  type CalendarDate,
} from '../bacs/index.js';
import { columnHasDecimals, parseAmountToCents } from '../csv/amount.js';

/* ------------------------------ Column mapping ----------------------------- */

export type BacsColumnRole = 'name' | 'sortCode' | 'account' | 'amount' | 'reference' | 'code' | 'date';

export interface BacsColumnRoleDef {
  readonly role: BacsColumnRole;
  readonly label: string;
  readonly required: boolean;
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const BACS_COLUMN_ROLES: readonly BacsColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Account name',
    required: true,
    help: 'Name of the account to pay or collect from, up to 18 characters.',
    synonyms: ['name', 'accountname', 'destinationname', 'destinationaccountname', 'payee', 'payeename', 'payer', 'payername', 'employee', 'employeename', 'recipient', 'recipientname', 'supplier', 'suppliername', 'customer', 'customername', 'accountholder', 'beneficiary', 'beneficiaryname', 'fullname'],
  },
  {
    role: 'sortCode',
    label: 'Sort code',
    required: true,
    help: 'Six-digit sort code, with or without hyphens: 12-34-56 or 123456.',
    synonyms: ['sortcode', 'sort', 'sc', 'sortcodeno', 'banksortcode', 'destinationsortcode', 'branchsortcode', 'branchcode'],
  },
  {
    role: 'account',
    label: 'Account number',
    required: true,
    help: 'Eight-digit account number.',
    synonyms: ['account', 'accountnumber', 'accountno', 'accountnum', 'acct', 'acctnumber', 'acctno', 'acc', 'accno', 'accnumber', 'bankaccount', 'bankaccountnumber', 'destinationaccountnumber'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: true,
    help: 'Amount in pounds, for example 1234.56.',
    synonyms: ['amount', 'amt', 'paymentamount', 'payment', 'netpay', 'netamount', 'net', 'total', 'pounds', 'value', 'pay', 'gbp'],
  },
  {
    role: 'reference',
    label: 'Reference',
    required: false,
    help: 'Text shown on the other party’s statement, up to 18 characters. If not mapped, the default reference from the settings is used.',
    synonyms: ['reference', 'ref', 'paymentreference', 'payref', 'usersreference', 'serviceuserreference', 'narrative', 'narration', 'description', 'memo', 'details', 'invoice', 'invoicenumber', 'mandatereference'],
  },
  {
    role: 'code',
    label: 'Transaction code',
    required: false,
    help: 'A transaction code for this row (99, Z4, Z5, or 01, 17, 18, 19). If not mapped, the code chosen in the settings is used.',
    synonyms: ['transactioncode', 'trancode', 'txcode', 'txncode', 'code'],
  },
  {
    role: 'date',
    label: 'Processing date',
    required: false,
    help: 'Only for 106-character (multi-day) files: the processing day of this row, as YYYY-MM-DD or DD/MM/YYYY. If not mapped, the date in the settings is used.',
    synonyms: ['processingdate', 'date', 'paymentdate', 'paydate', 'duedate', 'collectiondate'],
  },
];

export type BacsColumnMapping = Partial<Record<BacsColumnRole, number>>;

function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectBacsMapping(headers: readonly string[]): BacsColumnMapping {
  const mapping: BacsColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseHeader);
  for (const def of BACS_COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  // Second pass: looser matching for headers such as "Employee Sort Code".
  const loose: [BacsColumnRole, (h: string) => boolean][] = [
    ['sortCode', (h) => h.includes('sortcode') || h.includes('sort')],
    ['amount', (h) => h.includes('amount') || h.includes('amt')],
    ['account', (h) => (h.includes('account') || h.includes('acct')) && !h.includes('name') && !h.includes('sort')],
    ['name', (h) => h.includes('name')],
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
 * cell that looks like data (a sort code, an account number or a decimal amount).
 */
export function bacsLooksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => {
    const v = c.trim();
    return /^\d{2}[- ]?\d{2}[- ]?\d{2}$/.test(v) || /^\d{7,8}$/.test(v) || /^(£|GBP ?)?\d[\d,]*\.\d{2}$/i.test(v);
  });
}

/* --------------------------------- Settings -------------------------------- */

export interface BacsUserSettings {
  /** Whether the rows are payments you make (credits) or collections (Direct Debits). */
  direction: 'credit' | 'debit';
  /** Transaction code for rows without their own: 99, Z4 or Z5 for credits; 01, 17, 18 or 19 for debits. */
  transactionCode: string;
  /** Six-digit Service User Number. Needed when labels are written. */
  serviceUserNumber: string;
  /** Submission serial number, one to six letters or digits. Needed when labels are written. */
  serialNumber: string;
  /** Your own account. */
  originatingSortCode: string;
  originatingAccountNumber: string;
  /** Your name as the other party sees it (max 18). */
  originatorName: string;
  /** ISO date, YYYY-MM-DD: the Bacs processing day. */
  processingDate: string;
  /** Reference for rows without their own (max 18). */
  defaultReference: string;
  /** Left-pad sort codes and account numbers that are too short with zeros (spreadsheets drop leading zeros). */
  restoreLeadingZeros: boolean;
  /** Write the VOL1 ... UTL1 labels. False writes data records only, which some banks take. */
  labels: boolean;
  /** 100 for a single processing day, 106 for a file with a date on every record. */
  recordLength: BacsRecordLength;
  /** Add the contra record(s) that balance the payments against your own account. */
  contra: boolean;
  /** Narrative of the contra record (max 18). Empty uses the originator name. */
  contraNarrative: string;
  lineEnding: 'CRLF' | 'LF' | 'none';
  /** End the file with a line terminator after the last record. */
  finalNewline: boolean;
}

export function defaultBacsSettings(): BacsUserSettings {
  return {
    direction: 'credit',
    transactionCode: '99',
    serviceUserNumber: '',
    serialNumber: '',
    originatingSortCode: '',
    originatingAccountNumber: '',
    originatorName: '',
    processingDate: '',
    defaultReference: '',
    restoreLeadingZeros: false,
    labels: true,
    recordLength: 100,
    contra: true,
    contraNarrative: '',
    lineEnding: 'CRLF',
    finalNewline: true,
  };
}

export interface BacsSettingIssue {
  /** Key of the setting, e.g. "originatorName". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

const digitsOf = (value: string): string => value.replace(/[\s-]/g, '');

/** Text for a settings field: upper-cased, accents removed. Null if a character cannot be written. */
function settingText(value: string): string | null {
  const t = toBacsText(value);
  return t.replaced.length > 0 ? null : t.text;
}

export function validateBacsSettings(s: BacsUserSettings, today: CalendarDate): BacsSettingIssue[] {
  const issues: BacsSettingIssue[] = [];
  const error = (field: string, message: string): void => {
    issues.push({ field, severity: 'error', message });
  };
  const warning = (field: string, message: string): void => {
    issues.push({ field, severity: 'warning', message });
  };
  const text = (field: string, value: string, max: number, required: boolean, label: string): void => {
    if (value.trim() === '') {
      if (required) error(field, `${label} is required.`);
      return;
    }
    const v = settingText(value);
    if (v === null) error(field, `${label} contains a character that is not allowed. Use letters, digits, full stop, ampersand, slash, hyphen and space.`);
    else if (v.length > max) error(field, `${label} is ${v.length} characters; the maximum is ${max}.`);
  };

  const tx = getBacsTransactionCode(s.transactionCode);
  if (!tx || tx.direction === 'auddis') error('transactionCode', 'Choose a transaction code.');
  else if (tx.direction !== s.direction) {
    error('transactionCode', s.direction === 'credit' ? 'For payments you make, choose 99, Z4 or Z5.' : 'For Direct Debit collections, choose 01, 17, 18 or 19.');
  }

  if (s.labels) {
    if (!/^\d{6}$/.test(s.serviceUserNumber.trim())) error('serviceUserNumber', 'Service User Number must be the six digits your bank gave you.');
    const serial = s.serialNumber.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(serial)) error('serialNumber', 'Submission serial number must be one to six letters or digits.');
    else if (/^0+$/.test(serial)) error('serialNumber', 'Submission serial number must not be all zeros.');
  }

  if (!/^\d{6}$/.test(digitsOf(s.originatingSortCode.trim()))) error('originatingSortCode', 'Your sort code must be six digits.');
  if (!/^\d{8}$/.test(digitsOf(s.originatingAccountNumber.trim()))) error('originatingAccountNumber', 'Your account number must be eight digits.');
  text('originatorName', s.originatorName, 18, true, 'Your name');
  text('defaultReference', s.defaultReference, 18, false, 'Default reference');
  if (isBacsContraReference(s.defaultReference)) error('defaultReference', 'The reference CONTRA is reserved: it marks a contra record.');
  if (s.contra) text('contraNarrative', s.contraNarrative, 18, false, 'Contra narrative');

  if (s.recordLength !== 100 && s.recordLength !== 106) error('recordLength', 'Record length must be 100 or 106.');

  const needsDate = s.labels || s.recordLength === 106;
  const date = parseIsoDate(s.processingDate);
  if (!date) {
    if (needsDate || s.processingDate.trim() !== '') error('processingDate', 'Processing date is required.');
  } else if (date.year < 2000 || date.year > 2099) error('processingDate', 'Processing date must be between 2000 and 2099.');
  else {
    const dow = dayOfWeek(date);
    if (dow === 0 || dow === 6) warning('processingDate', 'This date falls on a weekend. Bacs processes on working days only. Bank holidays are not checked.');
    else if (compareDates(date, today) < 0) warning('processingDate', 'This date is in the past.');
    if (!s.labels && s.recordLength === 100) warning('processingDate', 'A file without labels and with 100-character records carries no date: you choose the date when you upload it to your bank.');
  }
  if (s.labels && !s.contra) warning('contra', 'Without a contra record the debit and credit totals in the UTL1 label will not be equal, which the published guides require of a full file.');
  return issues;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface BacsRowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: BacsColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface BacsBuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: BacsColumnMapping;
  readonly settings: BacsUserSettings;
  /** Today: used as the creation date and for date warnings. */
  readonly now: { readonly date: CalendarDate };
}

export interface BacsBuildResult {
  readonly settingIssues: BacsSettingIssue[];
  readonly rowIssues: BacsRowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: BacsFileSpec | null;
  /** The generator options that go with the specification. */
  readonly options: BacsGenerateOptions;
  /** Number of payment records that will be written, not counting contra records. */
  readonly entryCount: number;
  /** Total of the rows, in pence. */
  readonly totalPence: number;
}

/** Pounds as text -> pence. Accepts a pound sign or "GBP". */
function parsePounds(raw: string, hasDecimals: boolean): { ok: true; pence: number } | { ok: false; error: string } {
  const stripped = raw
    .trim()
    .replace(/^(GBP|£)\s*/i, '')
    .replace(/\s*GBP$/i, '');
  if (stripped.startsWith('$')) return { ok: false, error: 'Amount has a dollar sign. Amounts in a Bacs file are in pounds sterling.' };
  const r = parseAmountToCents(stripped, { columnHasDecimals: hasDecimals });
  if (r.ok) return { ok: true, pence: r.cents };
  return {
    ok: false,
    error: r.error.includes('99,999,999.99') ? 'Amount is 100,000,000.00 or more, which this converter does not write. Check the amount.' : r.error,
  };
}

/** A date cell: YYYY-MM-DD or DD/MM/YYYY. */
function parseDateCell(raw: string): CalendarDate | null {
  const iso = parseIsoDate(raw);
  if (iso) return iso;
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(raw);
  if (!m) return null;
  return parseIsoDate(`${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`);
}

export function buildBacsFromCsv(input: BacsBuildInput): BacsBuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validateBacsSettings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: BacsRowIssue[] = [];

  for (const def of BACS_COLUMN_ROLES) {
    if (def.required && mapping[def.role] === undefined) mappingErrors.push(`Choose which column contains the ${def.label.toLowerCase()}.`);
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');
  if (mapping.date !== undefined && s.recordLength !== 106) {
    mappingErrors.push('A processing date column is matched, but 100-character records carry no date of their own. Choose 106-character records, or unmatch the column.');
  }

  const cell = (row: readonly string[], role: BacsColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };
  const amountColumnHasDecimals = mapping.amount !== undefined ? columnHasDecimals(rows.map((r) => r[mapping.amount!] ?? '')) : false;
  const defaultReference = settingText(s.defaultReference) ?? '';
  const fileDate = parseIsoDate(s.processingDate);

  const transactions: BacsTransactionSpec[] = [];
  let totalPence = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: BacsColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };

    /* Account name */
    let name = cell(row, 'name');
    if (name === '') {
      issue('name', 'error', name, 'Account name is missing.');
    } else {
      const t = toBacsText(name);
      if (t.text === '') {
        issue('name', 'error', name, 'Account name has no characters that can be written in a Standard 18 file (letters, digits, full stop, ampersand, slash, hyphen and space).');
      } else {
        if (t.changed) {
          issue(
            'name',
            'warning',
            name,
            t.replaced.length > 0
              ? `Account name contains ${[...new Set(t.replaced)].join(' ')}, which cannot be written in a Standard 18 file. It will be written as "${t.text}".`
              : `Account name contains accented or typographic characters and will be written as "${t.text}".`,
          );
        }
        name = t.text;
        if (name.length > 18) {
          issue('name', 'warning', name, `Account name is ${name.length} characters and will be shortened to 18: "${name.slice(0, 18).trimEnd()}".`);
          name = name.slice(0, 18).trimEnd();
        }
      }
    }

    /* Sort code */
    const sortRaw = cell(row, 'sortCode');
    let sortCode = digitsOf(sortRaw);
    if (sortCode === '') {
      issue('sortCode', 'error', sortRaw, 'Sort code is missing.');
    } else if (!/^\d+$/.test(sortCode)) {
      issue('sortCode', 'error', sortRaw, 'Sort code must contain six digits, with or without hyphens.');
    } else {
      if (sortCode.length < 6 && s.restoreLeadingZeros) sortCode = sortCode.padStart(6, '0');
      if (sortCode.length < 6) {
        issue('sortCode', 'error', sortRaw, `Sort code has ${sortCode.length} digits instead of 6. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`);
      } else if (sortCode.length > 6) {
        issue('sortCode', 'error', sortRaw, `Sort code has ${sortCode.length} digits instead of 6.`);
      }
    }

    /* Account number */
    const accountRaw = cell(row, 'account');
    let account = digitsOf(accountRaw);
    if (account === '') {
      issue('account', 'error', accountRaw, 'Account number is missing.');
    } else if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number is in scientific notation, so digits have been lost. Format the spreadsheet column as Text and export again.');
    } else if (!/^\d+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number must contain digits only.');
    } else {
      if (account.length < 8 && s.restoreLeadingZeros) account = account.padStart(8, '0');
      if (account.length < 8) {
        issue('account', 'error', accountRaw, `Account number has ${account.length} digits instead of 8. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`);
      } else if (account.length > 8) {
        issue('account', 'error', accountRaw, `Account number has ${account.length} digits; a Standard 18 record has room for exactly 8. Ask the account holder or your bank how the number is written in eight digits.`);
      }
    }

    /* Transaction code */
    let code = s.transactionCode;
    if (mapping.code !== undefined) {
      const raw = cell(row, 'code').toUpperCase();
      if (raw !== '') {
        const tx = getBacsTransactionCode(raw);
        if (!tx || tx.direction === 'auddis') issue('code', 'error', raw, `"${raw}" is not a payment transaction code. Use 99, Z4 or Z5 for a credit, or 01, 17, 18 or 19 for a Direct Debit.`);
        else if (tx.direction !== s.direction) issue('code', 'error', raw, `Code ${raw} is a ${tx.direction}, but the settings say this file holds ${s.direction}s. Credits and debits go in separate files.`);
        else code = raw;
      }
    }

    /* Amount */
    let pence = 0;
    const amountRaw = cell(row, 'amount');
    const parsed = parsePounds(amountRaw, amountColumnHasDecimals);
    if (!parsed.ok) issue('amount', 'error', amountRaw, parsed.error);
    else if (parsed.pence === 0) issue('amount', 'error', amountRaw, 'Amount is zero. Remove the row.');
    else pence = parsed.pence;

    /* Reference */
    let reference = cell(row, 'reference');
    if (reference === '') {
      reference = defaultReference;
    } else {
      const t = toBacsText(reference);
      if (t.replaced.length > 0) {
        issue('reference', 'error', reference, `Reference contains ${[...new Set(t.replaced)].join(' ')}, which cannot be written in a Standard 18 file. It is not changed automatically because the other party may need the exact reference.`);
      } else if (t.text.length > 18) {
        issue('reference', 'error', reference, `Reference is ${t.text.length} characters; the maximum is 18. It is not shortened automatically because the other party may need the whole reference.`);
      } else if (isBacsContraReference(t.text)) {
        issue('reference', 'error', reference, 'The reference CONTRA is reserved: it marks a contra record.');
      } else {
        if (t.changed) issue('reference', 'warning', reference, `Reference contains accented or typographic characters and will be written as "${t.text}".`);
        reference = t.text;
      }
    }
    if (reference === '') {
      issue('reference', 'warning', '', 'Reference is blank and there is no default reference in the settings.');
    } else if (s.direction === 'debit' && reference.replace(/[^A-Z0-9]/g, '').length < 6) {
      issue('reference', 'warning', reference, 'A Direct Debit reference commonly needs at least six letters and digits.');
    }

    /* Processing date (106-character records) */
    let date: string | undefined;
    if (mapping.date !== undefined && s.recordLength === 106) {
      const raw = cell(row, 'date');
      if (raw !== '') {
        const d = parseDateCell(raw);
        if (!d || d.year < 2000 || d.year > 2099) issue('date', 'error', raw, 'Processing date must be written as YYYY-MM-DD or DD/MM/YYYY.');
        else {
          date = toIsoDate(d);
          const dow = dayOfWeek(d);
          if (dow === 0 || dow === 6) issue('date', 'warning', raw, 'This date falls on a weekend. Bacs processes on working days only.');
          if (fileDate && compareDates(d, fileDate) < 0) issue('date', 'warning', raw, 'This date is earlier than the processing date in the settings, which goes in the UHL1 label.');
        }
      }
    }

    if (rowHasError) return;
    totalPence += pence;
    transactions.push({
      sortCode,
      accountNumber: account,
      transactionCode: code,
      amountPence: pence,
      name,
      reference,
      ...(date !== undefined ? { processingDate: date } : {}),
    });
  });

  const options: BacsGenerateOptions = {
    labels: s.labels,
    recordLength: s.recordLength,
    contra: s.contra,
    lineEnding: s.lineEnding,
    finalNewline: s.finalNewline,
  };

  const hasErrors =
    mappingErrors.length > 0 || settingIssues.some((x) => x.severity === 'error') || rowIssues.some((x) => x.severity === 'error');
  if (!hasErrors && s.contra && s.recordLength === 100 && totalPence > BACS_MAX_AMOUNT_PENCE) {
    mappingErrors.push('The total is larger than 999,999,999.99, the most a single contra record can carry. Split the payments into several files.');
  }
  if (hasErrors || mappingErrors.length > 0) {
    return { settingIssues, rowIssues, mappingErrors, spec: null, options, entryCount: transactions.length, totalPence };
  }

  const originatorName = settingText(s.originatorName)!;
  const contraNarrative = settingText(s.contraNarrative) ?? '';
  const spec: BacsFileSpec = {
    originatingSortCode: digitsOf(s.originatingSortCode.trim()),
    originatingAccountNumber: digitsOf(s.originatingAccountNumber.trim()),
    originatorName,
    ...(fileDate ? { processingDate: toIsoDate(fileDate) } : {}),
    ...(s.labels
      ? {
          serviceUserNumber: s.serviceUserNumber.trim(),
          serialNumber: s.serialNumber.trim().toUpperCase(),
          creationDate: toIsoDate(now.date),
        }
      : {}),
    ...(s.contra && contraNarrative !== '' ? { contraNarrative } : {}),
    transactions,
  };
  return { settingIssues, rowIssues, mappingErrors, spec, options, entryCount: transactions.length, totalPence };
}

export interface BacsConvertResult extends BacsBuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: BacsValidationResult | null;
  /** Always set. The page must show it next to the generated file. */
  readonly caution: string;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToBacs(input: BacsBuildInput): BacsConvertResult {
  const caution = BACS_GENERATED_FILE_CAUTION;
  const built = buildBacsFromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null, caution };
  const generated = generateBacs(built.spec, built.options);
  if (!generated.ok) {
    return { ...built, text: null, generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`), validation: null, caution };
  }
  const validation = validateBacs(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation, caution };
}
