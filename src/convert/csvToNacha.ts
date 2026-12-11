/**
 * CSV rows + originator settings -> NACHA file specification.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return.
 */

import { columnHasDecimals, parseAmountToCents } from '../csv/amount.js';
import {
  compareDates,
  dayOfWeek,
  formatYYMMDD,
  generateNacha,
  isGeneratableSecCode,
  isPrintableAscii,
  isValidRoutingNumber,
  MAX_ENTRY_AMOUNT_CENTS,
  parseIsoDate,
  toPrintableAscii,
  validateNacha,
  type CalendarDate,
  type NachaEntrySpec,
  type NachaFileSpec,
  type ValidationResult,
} from '../nacha/index.js';

/* ------------------------------ Column mapping ----------------------------- */

export type ColumnRole = 'name' | 'routing' | 'account' | 'accountType' | 'amount' | 'id' | 'addenda';

export interface ColumnRoleDef {
  readonly role: ColumnRole;
  readonly label: string;
  readonly required: boolean;
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const COLUMN_ROLES: readonly ColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Name',
    required: true,
    help: 'Receiver’s name, up to 22 characters.',
    synonyms: ['name', 'fullname', 'payee', 'payeename', 'employee', 'employeename', 'recipient', 'recipientname', 'receiver', 'receivername', 'individualname', 'vendor', 'vendorname', 'customer', 'customername', 'accountname', 'accountholder', 'accountholdername', 'beneficiary', 'beneficiaryname', 'companyname', 'receivingcompanyname'],
  },
  {
    role: 'routing',
    label: 'Routing number',
    required: true,
    help: 'Receiver’s nine-digit ABA routing number.',
    synonyms: ['routing', 'routingnumber', 'routingno', 'routingnum', 'aba', 'abanumber', 'abarouting', 'abaroutingnumber', 'rtn', 'transit', 'transitnumber', 'routingtransit', 'routingtransitnumber', 'bankrouting', 'bankroutingnumber', 'rdfi', 'receivingdfi'],
  },
  {
    role: 'account',
    label: 'Account number',
    required: true,
    help: 'Receiver’s account number, up to 17 characters.',
    synonyms: ['account', 'accountnumber', 'accountno', 'accountnum', 'acct', 'acctnumber', 'acctno', 'acctnum', 'bankaccount', 'bankaccountnumber', 'dfiaccountnumber', 'dfiaccount'],
  },
  {
    role: 'accountType',
    label: 'Account type',
    required: false,
    help: 'Checking or savings. If not mapped, the default account type from the settings is used.',
    synonyms: ['accounttype', 'accttype', 'type', 'bankaccounttype', 'checkingsavings', 'checkingorsavings', 'accountkind'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: true,
    help: 'Amount in dollars, for example 1234.56.',
    synonyms: ['amount', 'amt', 'paymentamount', 'payment', 'netpay', 'netamount', 'net', 'total', 'dollars', 'dollaramount', 'value', 'pay'],
  },
  {
    role: 'id',
    label: 'ID number',
    required: false,
    help: 'Your reference for the receiver (employee or customer number), up to 15 characters.',
    synonyms: ['id', 'idnumber', 'employeeid', 'employeenumber', 'identificationnumber', 'individualid', 'individualidnumber', 'individualidentificationnumber', 'customerid', 'customernumber', 'vendorid', 'vendornumber', 'memberid', 'reference', 'ref', 'referencenumber'],
  },
  {
    role: 'addenda',
    label: 'Addenda',
    required: false,
    help: 'Payment information for the receiver, up to 80 characters. Creates one addenda record.',
    synonyms: ['addenda', 'addendum', 'memo', 'note', 'notes', 'remittance', 'remittanceinfo', 'remittanceinformation', 'paymentinfo', 'paymentinformation', 'paymentrelatedinformation', 'description', 'invoice', 'invoicenumber'],
  },
];

export type ColumnMapping = Partial<Record<ColumnRole, number>>;

function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectMapping(headers: readonly string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseHeader);
  for (const def of COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  // Second pass: looser matching for headers such as "Employee Bank Routing #".
  const loose: [ColumnRole, (h: string) => boolean][] = [
    ['accountType', (h) => h.includes('type')],
    ['routing', (h) => h.includes('routing') || h.includes('aba') || h.includes('transit')],
    ['amount', (h) => h.includes('amount') || h.includes('amt')],
    ['account', (h) => (h.includes('account') || h.includes('acct')) && !h.includes('name') && !h.includes('type')],
    ['name', (h) => h.includes('name')],
    ['addenda', (h) => h.includes('memo') || h.includes('addenda') || h.includes('remit')],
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
 * cell that looks like data (a nine-digit routing number or a decimal amount).
 */
export function looksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => /^\d{9}$/.test(c.trim()) || /^\$?\d[\d,]*\.\d{2}$/.test(c.trim()));
}

/* --------------------------------- Settings -------------------------------- */

export type AccountTypeChoice = 'checking' | 'savings';

export interface OffsetSettings {
  enabled: boolean;
  routingNumber: string;
  accountNumber: string;
  accountType: AccountTypeChoice;
}

export interface OriginatorSettings {
  companyName: string;
  /** Ten characters, as assigned by the bank. */
  companyIdentification: string;
  companyDiscretionaryData: string;
  /** Nine-digit routing number of the bank the file is sent to. */
  immediateDestination: string;
  immediateDestinationName: string;
  /** Nine or ten characters, as assigned by the bank. */
  immediateOrigin: string;
  immediateOriginName: string;
  /** Routing number of the originating bank: eight or nine digits. */
  odfiRouting: string;
  secCode: string;
  companyEntryDescription: string;
  companyDescriptiveDate: string;
  /** ISO date, YYYY-MM-DD. */
  effectiveEntryDate: string;
  direction: 'credit' | 'debit';
  /** "auto" derives 220 or 225 from the direction (200 with an offset entry). */
  serviceClassCode: 'auto' | '200' | '220' | '225';
  defaultAccountType: AccountTypeChoice;
  /** Zero-dollar prenotification entries instead of live payments. */
  prenote: boolean;
  /** Payment Type Code for WEB and TEL: S = single, R = recurring. */
  paymentTypeCode: 'S' | 'R';
  fileIdModifier: string;
  referenceCode: string;
  /** Left-pad routing numbers shorter than nine digits with zeros (Excel drops leading zeros). */
  restoreLeadingZeros: boolean;
  offset: OffsetSettings;
  lineEnding: 'LF' | 'CRLF';
}

export function defaultSettings(): OriginatorSettings {
  return {
    companyName: '',
    companyIdentification: '',
    companyDiscretionaryData: '',
    immediateDestination: '',
    immediateDestinationName: '',
    immediateOrigin: '',
    immediateOriginName: '',
    odfiRouting: '',
    secCode: 'PPD',
    companyEntryDescription: '',
    companyDescriptiveDate: '',
    effectiveEntryDate: '',
    direction: 'credit',
    serviceClassCode: 'auto',
    defaultAccountType: 'checking',
    prenote: false,
    paymentTypeCode: 'S',
    fileIdModifier: 'A',
    referenceCode: '',
    restoreLeadingZeros: false,
    offset: { enabled: false, routingNumber: '', accountNumber: '', accountType: 'checking' },
    lineEnding: 'CRLF',
  };
}

export interface SettingIssue {
  /** Key of the setting, e.g. "companyName" or "offset.routingNumber". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export function validateSettings(s: OriginatorSettings, today: CalendarDate): SettingIssue[] {
  const issues: SettingIssue[] = [];
  const error = (field: string, message: string): void => {
    issues.push({ field, severity: 'error', message });
  };
  const warning = (field: string, message: string): void => {
    issues.push({ field, severity: 'warning', message });
  };
  const text = (field: string, value: string, max: number, required: boolean, label: string): void => {
    if (required && value.trim() === '') error(field, `${label} is required.`);
    else if (value.trim().length > max) error(field, `${label} is ${value.trim().length} characters; the maximum is ${max}.`);
    else if (!isPrintableAscii(value)) error(field, `${label} may contain only plain ASCII letters, digits and punctuation.`);
  };

  text('companyName', s.companyName, 16, true, 'Company name');
  text('companyDiscretionaryData', s.companyDiscretionaryData, 20, false, 'Company discretionary data');
  const companyId = s.companyIdentification.trim();
  if (companyId === '') error('companyIdentification', 'Company identification is required.');
  else if (!isPrintableAscii(companyId) || /\s/.test(companyId)) error('companyIdentification', 'Company identification may not contain spaces or special characters.');
  else if (companyId.length !== 10) {
    error(
      'companyIdentification',
      `Company identification must be exactly 10 characters (you entered ${companyId.length}). Banks commonly assign "1" followed by your nine-digit tax ID; use the value from your bank.`,
    );
  }

  const dest = s.immediateDestination.trim();
  if (!/^\d{9}$/.test(dest)) error('immediateDestination', 'Immediate destination must be the nine-digit routing number your bank specifies.');
  else if (!isValidRoutingNumber(dest)) error('immediateDestination', 'Immediate destination fails the routing number check digit test. Check for a typing mistake.');
  text('immediateDestinationName', s.immediateDestinationName, 23, false, 'Immediate destination name');
  if (s.immediateDestinationName.trim() === '') warning('immediateDestinationName', 'Most banks require a specific destination name, usually the bank’s name.');

  const origin = s.immediateOrigin.trim();
  if (!/^[A-Za-z0-9]{9,10}$/.test(origin)) {
    error('immediateOrigin', 'Immediate origin must be 9 or 10 letters or digits: the value your bank assigned (often your company ID or the bank’s routing number).');
  }
  text('immediateOriginName', s.immediateOriginName, 23, false, 'Immediate origin name');
  if (s.immediateOriginName.trim() === '') warning('immediateOriginName', 'Most banks expect your company name as the origin name.');

  const odfi = s.odfiRouting.trim();
  if (!/^\d{8,9}$/.test(odfi)) error('odfiRouting', 'ODFI routing number must be the 8 or 9 digits of your bank’s routing number.');
  else if (odfi.length === 9 && !isValidRoutingNumber(odfi)) error('odfiRouting', 'ODFI routing number fails the check digit test. Check for a typing mistake.');

  if (!isGeneratableSecCode(s.secCode)) error('secCode', 'Choose PPD, CCD, WEB or TEL.');
  text('companyEntryDescription', s.companyEntryDescription, 10, true, 'Entry description');
  text('companyDescriptiveDate', s.companyDescriptiveDate, 6, false, 'Descriptive date');
  text('referenceCode', s.referenceCode, 8, false, 'Reference code');

  const eff = parseIsoDate(s.effectiveEntryDate);
  if (!eff) error('effectiveEntryDate', 'Effective entry date is required.');
  else if (eff.year < 2000 || eff.year > 2099) error('effectiveEntryDate', 'Effective entry date must be between 2000 and 2099.');
  else {
    const dow = dayOfWeek(eff);
    if (dow === 0 || dow === 6) warning('effectiveEntryDate', 'This date falls on a weekend. ACH entries settle only on banking days.');
    else if (compareDates(eff, today) < 0) warning('effectiveEntryDate', 'This date is in the past.');
  }

  if (!/^[A-Z0-9]$/.test(s.fileIdModifier)) error('fileIdModifier', 'File ID modifier must be one upper-case letter A-Z or digit 0-9.');

  if (s.secCode === 'TEL' && s.direction === 'credit') error('direction', 'TEL entries are debits only. Choose debits, or a different SEC code.');

  if (s.serviceClassCode === '220' && s.direction === 'debit') error('serviceClassCode', 'Service class 220 is for credits only, but the entries are debits.');
  if (s.serviceClassCode === '225' && s.direction === 'credit') error('serviceClassCode', 'Service class 225 is for debits only, but the entries are credits.');

  if (s.offset.enabled) {
    if (s.prenote) error('offset.enabled', 'A prenote file has no dollar total, so it cannot have an offset entry.');
    if (s.serviceClassCode === '220' || s.serviceClassCode === '225') {
      error('serviceClassCode', 'A balanced file contains both debits and credits, so the service class must be 200 (or automatic).');
    }
    if (s.secCode === 'TEL') error('offset.enabled', 'A TEL batch may contain debits only, so it cannot carry an offsetting credit.');
    if (!isValidRoutingNumber(s.offset.routingNumber.trim())) error('offset.routingNumber', 'Offset routing number must be nine digits with a correct check digit.');
    const acct = s.offset.accountNumber.trim();
    if (acct === '' || acct.length > 17 || !/^[A-Za-z0-9-]+$/.test(acct)) error('offset.accountNumber', 'Offset account number is required: up to 17 letters or digits.');
  }
  return issues;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface RowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: ColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface BuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: ColumnMapping;
  readonly settings: OriginatorSettings;
  readonly now: { readonly date: CalendarDate; readonly time: string };
}

export interface BuildResult {
  readonly settingIssues: SettingIssue[];
  readonly rowIssues: RowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: NachaFileSpec | null;
  readonly entryCount: number;
  readonly totalCents: number;
}

export function parseAccountType(value: string): AccountTypeChoice | null {
  const v = value.trim().toLowerCase();
  if (['checking', 'check', 'chk', 'chequing', 'c', 'dda', 'ck', '22', '27'].includes(v)) return 'checking';
  if (['savings', 'saving', 'sav', 'svg', 's', '32', '37'].includes(v)) return 'savings';
  return null;
}

export function transactionCodeFor(
  accountType: AccountTypeChoice,
  direction: 'credit' | 'debit',
  prenote: boolean,
): string {
  const base = accountType === 'checking' ? 20 : 30;
  const unit = direction === 'credit' ? (prenote ? 3 : 2) : prenote ? 8 : 7;
  return String(base + unit);
}

export function buildFromCsv(input: BuildInput): BuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validateSettings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: RowIssue[] = [];

  for (const def of COLUMN_ROLES) {
    if (def.required && mapping[def.role] === undefined && !(def.role === 'amount' && s.prenote)) {
      mappingErrors.push(`Choose which column contains the ${def.label.toLowerCase()}.`);
    }
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');

  const cell = (row: readonly string[], role: ColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const amountColumnHasDecimals =
    mapping.amount !== undefined ? columnHasDecimals(rows.map((r) => r[mapping.amount!] ?? '')) : false;

  const entries: NachaEntrySpec[] = [];
  let totalCents = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: ColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };

    /* Name */
    let name = cell(row, 'name');
    if (name === '') {
      issue('name', 'error', name, 'Name is missing.');
    } else {
      const ascii = toPrintableAscii(name);
      if (ascii === null) {
        issue('name', 'error', name, 'Name contains characters that cannot be written in a NACHA file (only plain ASCII letters, digits and punctuation are allowed).');
      } else {
        if (ascii !== name) issue('name', 'warning', name, `Name contains accented or typographic characters and will be written as "${ascii}".`);
        name = ascii.replace(/\s+/g, ' ');
        if (name.length > 22) {
          issue('name', 'warning', name, `Name is ${name.length} characters and will be shortened to 22: "${name.slice(0, 22).trimEnd()}".`);
          name = name.slice(0, 22).trimEnd();
        }
      }
    }

    /* Routing number */
    let routing = cell(row, 'routing').replace(/[\s-]/g, '');
    if (routing === '') {
      issue('routing', 'error', routing, 'Routing number is missing.');
    } else if (!/^\d+$/.test(routing)) {
      issue('routing', 'error', routing, 'Routing number must contain digits only.');
    } else {
      if (routing.length < 9 && s.restoreLeadingZeros) routing = routing.padStart(9, '0');
      if (routing.length < 9) {
        issue('routing', 'error', routing, `Routing number has ${routing.length} digits instead of 9. If it should start with zeros, your spreadsheet has dropped them: format the column as Text, or turn on "Restore leading zeros".`);
      } else if (routing.length > 9) {
        issue('routing', 'error', routing, `Routing number has ${routing.length} digits instead of 9.`);
      } else if (!isValidRoutingNumber(routing)) {
        issue('routing', 'error', routing, 'Routing number fails the check digit test, so at least one digit is wrong.');
      }
    }

    /* Account number */
    const accountRaw = cell(row, 'account');
    let account = accountRaw.replace(/[\s-]/g, '');
    if (account === '') {
      issue('account', 'error', accountRaw, 'Account number is missing.');
    } else if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number is in scientific notation, so digits have been lost. Format the spreadsheet column as Text and export again.');
    } else if (!/^[A-Za-z0-9]+$/.test(account)) {
      issue('account', 'error', accountRaw, 'Account number may contain only letters and digits.');
    } else if (account.length > 17) {
      issue('account', 'error', accountRaw, `Account number is ${account.length} characters; the maximum is 17.`);
    } else if (account !== accountRaw) {
      issue('account', 'warning', accountRaw, `Spaces and hyphens are not written to the file. The account number will be "${account}".`);
    }
    account = account.toUpperCase();

    /* Account type */
    let accountType: AccountTypeChoice = s.defaultAccountType;
    if (mapping.accountType !== undefined) {
      const raw = cell(row, 'accountType');
      if (raw === '') {
        issue('accountType', 'error', raw, 'Account type is missing. Enter checking or savings.');
      } else {
        const parsed = parseAccountType(raw);
        if (!parsed) issue('accountType', 'error', raw, `"${raw}" is not a recognised account type. Use checking or savings.`);
        else accountType = parsed;
      }
    }

    /* Amount */
    let cents = 0;
    const amountRaw = cell(row, 'amount');
    if (s.prenote) {
      if (amountRaw !== '') {
        const parsed = parseAmountToCents(amountRaw, { columnHasDecimals: amountColumnHasDecimals });
        if (!parsed.ok || parsed.cents !== 0) {
          issue('amount', 'warning', amountRaw, 'Prenotes are zero-dollar entries. The amount in this row is ignored.');
        }
      }
    } else {
      const parsed = parseAmountToCents(amountRaw, { columnHasDecimals: amountColumnHasDecimals });
      if (!parsed.ok) issue('amount', 'error', amountRaw, parsed.error);
      else if (parsed.cents === 0) issue('amount', 'error', amountRaw, 'Amount is zero. Remove the row, or send the file as prenotes.');
      else cents = parsed.cents;
    }

    /* ID number */
    let id = cell(row, 'id');
    if (id !== '') {
      const ascii = toPrintableAscii(id);
      if (ascii === null) issue('id', 'error', id, 'ID number contains characters that cannot be written in a NACHA file.');
      else if (ascii.length > 15) issue('id', 'error', id, `ID number is ${ascii.length} characters; the maximum is 15.`);
      else id = ascii;
    }

    /* Addenda */
    let addenda = cell(row, 'addenda');
    if (addenda !== '') {
      const ascii = toPrintableAscii(addenda);
      if (s.secCode === 'TEL') issue('addenda', 'error', addenda, 'TEL entries may not have addenda. Unmap the addenda column or choose a different SEC code.');
      else if (ascii === null) issue('addenda', 'error', addenda, 'Addenda contains characters that cannot be written in a NACHA file.');
      else if (ascii.length > 80) issue('addenda', 'error', addenda, `Addenda is ${ascii.length} characters; the maximum is 80. It is not shortened automatically because remittance information would be lost.`);
      else addenda = ascii;
    }

    if (rowHasError) return;
    totalCents += cents;
    const entry: NachaEntrySpec = {
      transactionCode: transactionCodeFor(accountType, s.direction, s.prenote),
      routingNumber: routing,
      accountNumber: account,
      amountCents: cents,
      name,
    };
    if (id !== '') entry.identificationNumber = id;
    if (addenda !== '') entry.addenda = addenda;
    if (s.secCode === 'WEB' || s.secCode === 'TEL') entry.discretionaryData = s.paymentTypeCode;
    entries.push(entry);
  });

  const hasErrors =
    mappingErrors.length > 0 ||
    settingIssues.some((x) => x.severity === 'error') ||
    rowIssues.some((x) => x.severity === 'error');

  if (!hasErrors && s.offset.enabled && totalCents > MAX_ENTRY_AMOUNT_CENTS) {
    mappingErrors.push('The total is larger than 99,999,999.99, the most a single offset entry can carry. Split the payments into several files.');
  }

  if (hasErrors || mappingErrors.length > 0) {
    return { settingIssues, rowIssues, mappingErrors, spec: null, entryCount: entries.length, totalCents };
  }

  if (s.offset.enabled) {
    const offsetDirection = s.direction === 'credit' ? 'debit' : 'credit';
    entries.push({
      transactionCode: transactionCodeFor(s.offset.accountType, offsetDirection, false),
      routingNumber: s.offset.routingNumber.trim(),
      accountNumber: s.offset.accountNumber.trim().replace(/-/g, '').toUpperCase(),
      amountCents: totalCents,
      name: s.companyName.trim(),
      identificationNumber: 'OFFSET',
    });
  }

  const eff = parseIsoDate(s.effectiveEntryDate)!;
  const odfi = s.odfiRouting.trim().slice(0, 8);
  const batch: NachaFileSpec['batches'][number] = {
    companyName: s.companyName.trim(),
    companyDiscretionaryData: s.companyDiscretionaryData.trim(),
    companyIdentification: s.companyIdentification.trim(),
    secCode: s.secCode,
    companyEntryDescription: s.companyEntryDescription.trim(),
    companyDescriptiveDate: s.companyDescriptiveDate.trim(),
    effectiveEntryDate: formatYYMMDD(eff),
    odfiIdentification: odfi,
    entries,
  };
  if (s.serviceClassCode !== 'auto') batch.serviceClassCode = s.serviceClassCode;

  const spec: NachaFileSpec = {
    immediateDestination: s.immediateDestination.trim(),
    immediateOrigin: s.immediateOrigin.trim().toUpperCase(),
    immediateDestinationName: s.immediateDestinationName.trim(),
    immediateOriginName: s.immediateOriginName.trim(),
    referenceCode: s.referenceCode.trim(),
    fileCreationDate: formatYYMMDD(now.date),
    fileCreationTime: now.time,
    fileIdModifier: s.fileIdModifier,
    batches: [batch],
  };
  return { settingIssues, rowIssues, mappingErrors, spec, entryCount: entries.length, totalCents };
}

export interface ConvertResult extends BuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: ValidationResult | null;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToNacha(input: BuildInput): ConvertResult {
  const built = buildFromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null };
  const generated = generateNacha(built.spec, { lineEnding: input.settings.lineEnding });
  if (!generated.ok) {
    return {
      ...built,
      text: null,
      generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`),
      validation: null,
    };
  }
  const validation = validateNacha(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation };
}

