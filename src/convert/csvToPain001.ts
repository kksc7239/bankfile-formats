/**
 * CSV rows + user settings -> pain.001 (SEPA credit transfer) file.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return.
 */

import { compareDates, dayOfWeek, parseIsoDate, type CalendarDate } from '../nacha/format.js';
import { SEPA_NAME_MAX_LENGTH, SEPA_NOT_PROVIDED } from '../sepa/codes.js';
import {
  detectDecimalSeparator,
  normaliseCsvHeader,
  parseCsvDate,
  parseEuroAmountToCents,
  prepareBic,
  prepareIban,
  prepareSepaIdentifier,
  prepareSepaText,
  sepaAutoMessageId,
  sepaCreationDateTime,
  type SepaDecimalSeparator,
  type SepaNow,
} from '../sepa/csvCommon.js';
import { checkIban, firstNonSepaCharacter, isBicFormat, normaliseIban, sepaIdentifierProblems, toSepaText } from '../sepa/format.js';
import {
  generatePain001,
  type Pain001FileSpec,
  type Pain001PaymentSpec,
  type Pain001TransactionSpec,
  type Pain001Version,
  type SepaAddressSpec,
} from '../sepa/generate.js';
import type { SepaValidationResult } from '../sepa/types.js';
import { validateSepa } from '../sepa/validate.js';

/* ------------------------------ Column mapping ----------------------------- */

export type Pain001ColumnRole =
  | 'name'
  | 'iban'
  | 'amount'
  | 'bic'
  | 'reference'
  | 'endToEndId'
  | 'executionDate'
  | 'purposeCode'
  | 'street'
  | 'building'
  | 'postcode'
  | 'town'
  | 'country';

export interface Pain001ColumnRoleDef {
  readonly role: Pain001ColumnRole;
  readonly label: string;
  readonly required: boolean;
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const PAIN001_COLUMN_ROLES: readonly Pain001ColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Payee name',
    required: true,
    help: 'Name of the person or company to be paid, up to 70 characters.',
    synonyms: ['name', 'payee', 'payeename', 'creditor', 'creditorname', 'beneficiary', 'beneficiaryname', 'recipient', 'recipientname', 'employee', 'employeename', 'supplier', 'suppliername', 'vendor', 'vendorname', 'accountname', 'accountholder', 'fullname', 'empfanger', 'empfaenger', 'begunstigter', 'beguenstigter', 'nom', 'beneficiaire', 'nombre', 'beneficiario', 'naam'],
  },
  {
    role: 'iban',
    label: 'IBAN',
    required: true,
    help: 'IBAN of the account to be paid. Spaces are removed.',
    synonyms: ['iban', 'ibannumber', 'creditoriban', 'payeeiban', 'beneficiaryiban', 'account', 'accountnumber', 'bankaccount', 'konto', 'kontonummer', 'compte', 'cuenta', 'rekening'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: true,
    help: 'Amount in euro, for example 1234.56 (or 1234,56 with the decimal separator set to comma).',
    synonyms: ['amount', 'amt', 'paymentamount', 'payment', 'netpay', 'netamount', 'net', 'total', 'eur', 'euro', 'value', 'betrag', 'montant', 'importe', 'importo', 'bedrag'],
  },
  {
    role: 'bic',
    label: 'BIC',
    required: false,
    help: 'BIC of the payee’s bank. Optional; left out of the file when empty.',
    synonyms: ['bic', 'swift', 'swiftcode', 'swiftbic', 'biccode', 'bankcode'],
  },
  {
    role: 'reference',
    label: 'Remittance information',
    required: false,
    help: 'Text shown to the payee, up to 140 characters. If not mapped or empty, the default text from the settings is used.',
    synonyms: ['reference', 'ref', 'remittance', 'remittanceinformation', 'remittanceinfo', 'paymentreference', 'description', 'memo', 'details', 'narrative', 'purpose', 'text', 'invoice', 'invoicenumber', 'verwendungszweck', 'zweck', 'motif', 'libelle', 'concepto', 'omschrijving', 'causale'],
  },
  {
    role: 'endToEndId',
    label: 'End-to-end identification',
    required: false,
    help: 'Your own reference for the payment, up to 35 characters. NOTPROVIDED is written when empty.',
    synonyms: ['endtoendid', 'endtoend', 'e2eid', 'e2e', 'endtoendidentification', 'endtoendreference', 'paymentid', 'transactionid'],
  },
  {
    role: 'executionDate',
    label: 'Execution date',
    required: false,
    help: 'Requested execution date for this row (YYYY-MM-DD or DD.MM.YYYY). Rows with different dates go into separate payment blocks. The date in the settings is used when empty.',
    synonyms: ['executiondate', 'requestedexecutiondate', 'paymentdate', 'date', 'duedate', 'valuedate', 'ausfuhrungsdatum', 'ausfuehrungsdatum', 'datum'],
  },
  {
    role: 'purposeCode',
    label: 'Purpose code',
    required: false,
    help: 'Optional four-character purpose code, for example SALA.',
    synonyms: ['purposecode', 'purpcd', 'purposecd'],
  },
  { role: 'street', label: 'Street', required: false, help: 'Street name of the payee’s address (optional).', synonyms: ['street', 'streetname', 'address', 'address1', 'strasse', 'rue', 'calle', 'straat'] },
  { role: 'building', label: 'Building number', required: false, help: 'Building number of the payee’s address (optional).', synonyms: ['building', 'buildingnumber', 'housenumber', 'houseno', 'hausnummer', 'number'] },
  { role: 'postcode', label: 'Postcode', required: false, help: 'Postcode of the payee’s address (optional).', synonyms: ['postcode', 'postalcode', 'zip', 'zipcode', 'plz', 'codepostal', 'cp'] },
  { role: 'town', label: 'Town', required: false, help: 'Town of the payee’s address. Required when any address column has a value.', synonyms: ['town', 'city', 'townname', 'ort', 'stadt', 'ville', 'ciudad', 'plaats'] },
  { role: 'country', label: 'Country', required: false, help: 'Two-letter country code of the payee’s address, for example DE. Required when any address column has a value.', synonyms: ['country', 'countrycode', 'land', 'pays', 'pais'] },
];

export type Pain001ColumnMapping = Partial<Record<Pain001ColumnRole, number>>;

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectPain001Mapping(headers: readonly string[]): Pain001ColumnMapping {
  const mapping: Pain001ColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseCsvHeader);
  for (const def of PAIN001_COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  const loose: [Pain001ColumnRole, (h: string) => boolean][] = [
    ['iban', (h) => h.includes('iban')],
    ['bic', (h) => h.includes('bic') || h.includes('swift')],
    ['amount', (h) => h.includes('amount') || h.includes('betrag') || h.includes('montant')],
    ['endToEndId', (h) => h.includes('endtoend') || h.includes('e2e')],
    ['name', (h) => h.includes('name') || h.includes('nom')],
    ['reference', (h) => h.includes('ref') || h.includes('remitt') || h.includes('zweck')],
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

/** The first row is a header row unless it contains a cell that looks like data (an IBAN or a decimal amount). */
export function pain001LooksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => /^[A-Za-z]{2}\d{2}[A-Za-z0-9 ]{8,}$/.test(c.trim()) || /^(€|EUR)?\s*\d[\d.,' ]*[.,]\d{2}(\s*(€|EUR))?$/i.test(c.trim()));
}

/* --------------------------------- Settings -------------------------------- */

export type SepaBatchBookingSetting = 'true' | 'false' | 'omit';

export interface Pain001UserSettings {
  /** Message version to write. */
  version: Pain001Version;
  /** Your name as account holder (max 70). */
  debtorName: string;
  /** Your IBAN. */
  debtorIban: string;
  /** BIC of your bank. Optional: NOTPROVIDED is written when empty. */
  debtorBic: string;
  /** Name of the party sending the file. The debtor name is used when empty. */
  initiatingPartyName: string;
  /** ISO date, YYYY-MM-DD, for rows without their own date. */
  requestedExecutionDate: string;
  /** One booking for the batch, one per transaction, or leave the element out. */
  batchBooking: SepaBatchBookingSetting;
  /** Message identification. Generated from the date and time when empty. */
  messageId: string;
  /** Optional category purpose code for all payments, e.g. SALA for salaries. */
  categoryPurpose: string;
  /** Remittance text for rows without their own (max 140). */
  defaultReference: string;
  /** How decimals are written in the amount column. */
  decimalSeparator: SepaDecimalSeparator;
  /** Replace characters outside the basic SEPA character set (é -> e, & -> +). */
  transliterate: boolean;
  lineEnding: 'LF' | 'CRLF';
}

export function defaultPain001Settings(): Pain001UserSettings {
  return {
    version: 'pain.001.001.09',
    debtorName: '',
    debtorIban: '',
    debtorBic: '',
    initiatingPartyName: '',
    requestedExecutionDate: '',
    batchBooking: 'omit',
    messageId: '',
    categoryPurpose: '',
    defaultReference: '',
    decimalSeparator: '.',
    transliterate: true,
    lineEnding: 'LF',
  };
}

export interface Pain001SettingIssue {
  /** Key of the setting, e.g. "debtorIban". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export function validatePain001Settings(s: Pain001UserSettings, today: CalendarDate): Pain001SettingIssue[] {
  const issues: Pain001SettingIssue[] = [];
  const add = (field: string, severity: 'error' | 'warning', message: string): void => {
    issues.push({ field, severity, message });
  };
  if (s.version !== 'pain.001.001.09' && s.version !== 'pain.001.001.03') add('version', 'error', 'Choose pain.001.001.09 or pain.001.001.03.');
  else if (s.version === 'pain.001.001.03') add('version', 'warning', 'pain.001.001.03 is the 2009 version. Some banks no longer accept it; check with your bank.');

  const name = s.debtorName.trim();
  if (name === '') add('debtorName', 'error', 'Enter your name as it appears on your account.');
  else if ([...name].length > SEPA_NAME_MAX_LENGTH) add('debtorName', 'error', `Your name is ${[...name].length} characters; the maximum is ${SEPA_NAME_MAX_LENGTH}.`);
  else if (firstNonSepaCharacter(name) !== null) {
    add('debtorName', 'warning', s.transliterate ? `Your name contains characters outside the basic SEPA character set and will be written as "${toSepaText(name).text}".` : 'Your name contains characters outside the basic SEPA character set. It is kept as it is; your bank must support them.');
  }

  const iban = normaliseIban(s.debtorIban);
  if (iban === '') add('debtorIban', 'error', 'Enter your IBAN.');
  else {
    const c = checkIban(iban);
    if (c.problem === 'format') add('debtorIban', 'error', 'Your IBAN must start with a two-letter country code and two check digits, followed by letters and digits.');
    else if (c.problem === 'length') add('debtorIban', 'error', `Your IBAN has ${iban.length} characters; an IBAN of country ${c.country} has ${c.expectedLength}.`);
    else if (c.problem === 'checksum') add('debtorIban', 'error', 'The check digits of your IBAN do not match; it contains a typing error.');
    else if (c.problem === 'unknown-country') add('debtorIban', 'error', `"${c.country}" is not an IBAN country code.`);
  }

  const bic = s.debtorBic.replace(/\s+/g, '').toUpperCase();
  if (bic !== '' && (!isBicFormat(bic) || (s.version === 'pain.001.001.03' && !/^[A-Z]{6}/.test(bic)))) add('debtorBic', 'error', 'The BIC must be 8 or 11 letters and digits. Leave it empty if you do not have it.');

  if ([...s.initiatingPartyName.trim()].length > SEPA_NAME_MAX_LENGTH) add('initiatingPartyName', 'error', `The initiating party name is longer than ${SEPA_NAME_MAX_LENGTH} characters.`);

  const date = parseIsoDate(s.requestedExecutionDate);
  if (!date) add('requestedExecutionDate', 'error', 'Choose the requested execution date.');
  else if (compareDates(date, today) < 0) add('requestedExecutionDate', 'warning', 'The requested execution date is in the past.');
  else if (dayOfWeek(date) === 0 || dayOfWeek(date) === 6) add('requestedExecutionDate', 'warning', 'The requested execution date is at the weekend. Banks execute SEPA payments on banking days.');

  const msgId = s.messageId.trim();
  if (msgId !== '') {
    if ([...msgId].length > 35) add('messageId', 'error', 'The message identification is longer than 35 characters.');
    const problems = sepaIdentifierProblems(msgId);
    if (problems.includes('characters')) add('messageId', 'error', "The message identification may contain only letters, digits, spaces and / - ? : ( ) . , ' +");
    if (problems.some((p) => p !== 'characters')) add('messageId', 'error', 'The message identification must not start or end with "/" or contain "//".');
    // Payment blocks are numbered "<message id>-1", "-2", ...
    if ([...msgId].length > 31) add('messageId', 'error', 'Use a message identification of at most 31 characters, so that the payment blocks can be numbered after it.');
  }
  if (s.categoryPurpose.trim() !== '' && !/^[A-Za-z0-9]{1,4}$/.test(s.categoryPurpose.trim())) add('categoryPurpose', 'error', 'The category purpose is a code of up to four letters, for example SALA.');
  if ([...s.defaultReference.trim()].length > 140) add('defaultReference', 'error', 'The default remittance text is longer than 140 characters.');
  return issues;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface Pain001RowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: Pain001ColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface Pain001BuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: Pain001ColumnMapping;
  readonly settings: Pain001UserSettings;
  readonly now: SepaNow;
}

export interface Pain001BuildResult {
  readonly settingIssues: Pain001SettingIssue[];
  readonly rowIssues: Pain001RowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: Pain001FileSpec | null;
  /** Number of transactions that will be written. */
  readonly entryCount: number;
  /** Number of payment information blocks (one per execution date). */
  readonly paymentCount: number;
  /** Total of the rows, in cents. */
  readonly totalCents: number;
}

/** Suggest the decimal separator setting from the amount column. */
export function detectPain001DecimalSeparator(rows: readonly (readonly string[])[], mapping: Pain001ColumnMapping): SepaDecimalSeparator {
  const idx = mapping.amount;
  return idx === undefined ? '.' : detectDecimalSeparator(rows.map((r) => r[idx] ?? ''));
}

export function buildPain001FromCsv(input: Pain001BuildInput): Pain001BuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validatePain001Settings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: Pain001RowIssue[] = [];

  for (const def of PAIN001_COLUMN_ROLES) {
    if (def.required && mapping[def.role] === undefined) mappingErrors.push(`Choose which column contains the ${def.role === 'iban' ? 'IBAN' : def.label.toLowerCase()}.`);
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');

  const cell = (row: readonly string[], role: Pain001ColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const strictBic = s.version === 'pain.001.001.03';
  const defaultDate = parseIsoDate(s.requestedExecutionDate) ? s.requestedExecutionDate : '';
  const byDate = new Map<string, Pain001TransactionSpec[]>();
  let total = 0;
  let count = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: Pain001ColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };

    /* Name */
    const nameRaw = cell(row, 'name');
    let name = '';
    if (nameRaw === '') issue('name', 'error', nameRaw, 'Payee name is missing.');
    else {
      name = prepareSepaText(nameRaw, 'Payee name', 'name', s.transliterate, issue);
      if (name === '') issue('name', 'error', nameRaw, 'Payee name has no usable characters.');
      else if ([...name].length > SEPA_NAME_MAX_LENGTH) {
        const short = [...name].slice(0, SEPA_NAME_MAX_LENGTH).join('').trimEnd();
        issue('name', 'warning', nameRaw, `Payee name is ${[...name].length} characters and will be shortened to ${SEPA_NAME_MAX_LENGTH}: "${short}".`);
        name = short;
      }
    }

    const iban = prepareIban(cell(row, 'iban'), 'IBAN', 'iban', issue);
    const bic = prepareBic(cell(row, 'bic'), 'BIC', 'bic', strictBic, issue);

    /* Amount */
    let cents = 0;
    const amountRaw = cell(row, 'amount');
    const amount = parseEuroAmountToCents(amountRaw, s.decimalSeparator);
    if (!amount.ok) issue('amount', 'error', amountRaw, amount.error);
    else if (amount.cents === 0) issue('amount', 'error', amountRaw, 'Amount is zero. A SEPA payment must be at least 0.01; remove the row.');
    else cents = amount.cents;

    /* Remittance information */
    let reference = cell(row, 'reference');
    if (reference === '') reference = s.defaultReference.trim();
    if (reference !== '') {
      reference = prepareSepaText(reference, 'Remittance information', 'reference', s.transliterate, issue);
      if ([...reference].length > 140) issue('reference', 'error', reference, `Remittance information is ${[...reference].length} characters; the maximum is 140. It is not shortened automatically because the payee may need all of it.`);
    }

    /* End-to-end identification */
    let endToEndId = SEPA_NOT_PROVIDED;
    const e2eRaw = cell(row, 'endToEndId');
    if (e2eRaw !== '') {
      const prepared = prepareSepaIdentifier(e2eRaw, 'End-to-end identification', 'endToEndId', s.transliterate, issue);
      if (prepared !== null && prepared !== '') endToEndId = prepared;
    }

    /* Execution date */
    let date = defaultDate;
    const dateRaw = cell(row, 'executionDate');
    if (dateRaw !== '') {
      const parsed = parseCsvDate(dateRaw);
      if (parsed === null) issue('executionDate', 'error', dateRaw, 'Execution date is not a date this tool can read. Write it as YYYY-MM-DD or DD.MM.YYYY.');
      else {
        date = parsed;
        const d = parseIsoDate(parsed)!;
        if (compareDates(d, now.date) < 0) issue('executionDate', 'warning', dateRaw, 'Execution date is in the past.');
        else if (dayOfWeek(d) === 0 || dayOfWeek(d) === 6) issue('executionDate', 'warning', dateRaw, 'Execution date is at the weekend.');
      }
    }

    /* Purpose code */
    const purposeRaw = cell(row, 'purposeCode').toUpperCase();
    if (purposeRaw !== '' && !/^[A-Z0-9]{1,4}$/.test(purposeRaw)) issue('purposeCode', 'error', purposeRaw, 'Purpose code must be up to four letters or digits, for example SALA.');

    /* Address */
    let address: SepaAddressSpec | undefined;
    const street = cell(row, 'street');
    const building = cell(row, 'building');
    const postcode = cell(row, 'postcode');
    const town = cell(row, 'town');
    const country = cell(row, 'country').toUpperCase();
    if (street !== '' || building !== '' || postcode !== '' || town !== '' || country !== '') {
      if (country !== '' && !/^[A-Z]{2}$/.test(country)) issue('country', 'error', country, 'Country must be a two-letter code, for example DE or FR.');
      else if (town === '' || country === '') issue(town === '' ? 'town' : 'country', 'error', '', 'An address needs at least the town and the country. Fill in both, or leave all address columns empty.');
      else {
        const part = (raw: string, what: string, role: Pain001ColumnRole, max: number): string | undefined => {
          if (raw === '') return undefined;
          const v = prepareSepaText(raw, what, role, s.transliterate, issue);
          if ([...v].length > max) {
            issue(role, 'error', raw, `${what} is ${[...v].length} characters; the maximum is ${max}.`);
            return undefined;
          }
          return v;
        };
        address = {
          streetName: part(street, 'Street', 'street', 70),
          buildingNumber: part(building, 'Building number', 'building', 16),
          postCode: part(postcode, 'Postcode', 'postcode', 16),
          townName: part(town, 'Town', 'town', 35),
          country,
        };
      }
    }

    if (rowHasError || date === '') return;
    total += cents;
    count++;
    const tx: Pain001TransactionSpec = {
      endToEndId,
      amountCents: cents,
      creditorName: name,
      creditorIban: iban,
      ...(bic !== '' ? { creditorBic: bic } : {}),
      ...(address ? { creditorAddress: address } : {}),
      ...(reference !== '' ? { remittance: reference } : {}),
      ...(purposeRaw !== '' ? { purposeCode: purposeRaw } : {}),
    };
    const list = byDate.get(date);
    if (list) list.push(tx);
    else byDate.set(date, [tx]);
  });

  const hasErrors = mappingErrors.length > 0 || settingIssues.some((x) => x.severity === 'error') || rowIssues.some((x) => x.severity === 'error');
  if (hasErrors) return { settingIssues, rowIssues, mappingErrors, spec: null, entryCount: count, paymentCount: byDate.size, totalCents: total };

  const messageId = s.messageId.trim() || sepaAutoMessageId(now);
  const fold = (v: string): string => (s.transliterate ? toSepaText(v).text : v);
  const debtorName = fold(s.debtorName.trim());
  const debtorBic = s.debtorBic.replace(/\s+/g, '').toUpperCase();
  const categoryPurpose = s.categoryPurpose.trim().toUpperCase();
  const dates = [...byDate.keys()].sort();
  const payments: Pain001PaymentSpec[] = dates.map((date, k) => ({
    paymentInfoId: `${messageId}-${k + 1}`,
    ...(s.batchBooking === 'omit' ? {} : { batchBooking: s.batchBooking === 'true' }),
    requestedExecutionDate: date,
    debtorName,
    debtorIban: normaliseIban(s.debtorIban),
    ...(debtorBic !== '' ? { debtorBic } : {}),
    ...(categoryPurpose !== '' ? { categoryPurpose } : {}),
    transactions: byDate.get(date)!,
  }));
  const spec: Pain001FileSpec = {
    version: s.version,
    messageId,
    creationDateTime: sepaCreationDateTime(now),
    initiatingPartyName: fold(s.initiatingPartyName.trim()) || debtorName,
    payments,
  };
  return { settingIssues, rowIssues, mappingErrors, spec, entryCount: count, paymentCount: payments.length, totalCents: total };
}

export interface Pain001ConvertResult extends Pain001BuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: SepaValidationResult | null;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToPain001(input: Pain001BuildInput): Pain001ConvertResult {
  const built = buildPain001FromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null };
  const generated = generatePain001(built.spec, { lineEnding: input.settings.lineEnding });
  if (!generated.ok) {
    return { ...built, text: null, generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`), validation: null };
  }
  const validation = validateSepa(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation };
}
