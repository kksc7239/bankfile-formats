/**
 * CSV rows + user settings -> pain.008 (SEPA direct debit) file.
 *
 * Framework-free. The page script calls these functions (in a Web Worker)
 * and only renders what they return.
 */

import { compareDates, dayOfWeek, parseIsoDate, type CalendarDate } from '../nacha/format.js';
import { SEPA_NAME_MAX_LENGTH, SEPA_NOT_PROVIDED, SEPA_SEQUENCE_TYPES, getSepaSequenceType } from '../sepa/codes.js';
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
import { checkCreditorId, checkIban, firstNonSepaCharacter, isBicFormat, normaliseIban, sepaIdentifierProblems, toSepaText } from '../sepa/format.js';
import { generatePain008, type Pain008FileSpec, type Pain008PaymentSpec, type Pain008TransactionSpec, type Pain008Version } from '../sepa/generate.js';
import type { SepaValidationResult } from '../sepa/types.js';
import { validateSepa } from '../sepa/validate.js';

/* ------------------------------ Column mapping ----------------------------- */

export type Pain008ColumnRole = 'name' | 'iban' | 'amount' | 'mandateId' | 'mandateDate' | 'bic' | 'sequenceType' | 'collectionDate' | 'reference' | 'endToEndId';

export interface Pain008ColumnRoleDef {
  readonly role: Pain008ColumnRole;
  readonly label: string;
  readonly required: boolean;
  readonly help: string;
  /** Header names (lower case, letters and digits only) that select this role. */
  readonly synonyms: readonly string[];
}

export const PAIN008_COLUMN_ROLES: readonly Pain008ColumnRoleDef[] = [
  {
    role: 'name',
    label: 'Payer name',
    required: true,
    help: 'Name of the person or company you collect from (the debtor), up to 70 characters.',
    synonyms: ['name', 'debtor', 'debtorname', 'payer', 'payername', 'customer', 'customername', 'member', 'membername', 'client', 'clientname', 'accountname', 'accountholder', 'fullname', 'zahler', 'kunde', 'mitglied', 'kontoinhaber', 'nom', 'debiteur', 'nombre', 'naam'],
  },
  {
    role: 'iban',
    label: 'IBAN',
    required: true,
    help: 'IBAN of the account to collect from. Spaces are removed.',
    synonyms: ['iban', 'ibannumber', 'debtoriban', 'payeriban', 'customeriban', 'account', 'accountnumber', 'bankaccount', 'konto', 'kontonummer', 'compte', 'cuenta', 'rekening'],
  },
  {
    role: 'amount',
    label: 'Amount',
    required: true,
    help: 'Amount in euro, for example 49.90 (or 49,90 with the decimal separator set to comma).',
    synonyms: ['amount', 'amt', 'collectionamount', 'fee', 'total', 'eur', 'euro', 'value', 'betrag', 'beitrag', 'montant', 'importe', 'importo', 'bedrag'],
  },
  {
    role: 'mandateId',
    label: 'Mandate reference',
    required: true,
    help: 'The unique reference of the mandate the payer signed, up to 35 characters.',
    synonyms: ['mandateid', 'mandate', 'mandatereference', 'mandateref', 'mandatenumber', 'umr', 'mndtid', 'mandatsreferenz', 'mandat', 'mandatsnummer', 'rum', 'mandaat', 'mandaatid'],
  },
  {
    role: 'mandateDate',
    label: 'Mandate signature date',
    required: true,
    help: 'Date on which the payer signed the mandate (YYYY-MM-DD or DD.MM.YYYY).',
    synonyms: ['mandatedate', 'mandatesigned', 'mandatesignaturedate', 'dateofsignature', 'signaturedate', 'signed', 'signedon', 'mandatsdatum', 'unterschriftsdatum', 'datesignature'],
  },
  {
    role: 'bic',
    label: 'BIC',
    required: false,
    help: 'BIC of the payer’s bank. Optional; NOTPROVIDED is written when empty.',
    synonyms: ['bic', 'swift', 'swiftcode', 'swiftbic', 'biccode'],
  },
  {
    role: 'sequenceType',
    label: 'Sequence type',
    required: false,
    help: 'FRST, RCUR, FNAL or OOFF for this row. The sequence type in the settings is used when empty.',
    synonyms: ['sequencetype', 'sequence', 'seqtp', 'seqtype', 'sequenztyp', 'sequenz'],
  },
  {
    role: 'collectionDate',
    label: 'Collection date',
    required: false,
    help: 'Due date for this row (YYYY-MM-DD or DD.MM.YYYY). Rows with different dates go into separate payment blocks. The date in the settings is used when empty.',
    synonyms: ['collectiondate', 'requestedcollectiondate', 'duedate', 'date', 'debitdate', 'falligkeit', 'faelligkeit', 'falligkeitsdatum', 'faelligkeitsdatum', 'einzugsdatum', 'datum', 'echeance'],
  },
  {
    role: 'reference',
    label: 'Remittance information',
    required: false,
    help: 'Text shown to the payer, up to 140 characters. If not mapped or empty, the default text from the settings is used.',
    synonyms: ['reference', 'ref', 'remittance', 'remittanceinformation', 'remittanceinfo', 'paymentreference', 'description', 'memo', 'details', 'narrative', 'purpose', 'text', 'invoice', 'invoicenumber', 'verwendungszweck', 'zweck', 'motif', 'libelle', 'concepto', 'omschrijving', 'causale'],
  },
  {
    role: 'endToEndId',
    label: 'End-to-end identification',
    required: false,
    help: 'Your own reference for the collection, up to 35 characters. NOTPROVIDED is written when empty.',
    synonyms: ['endtoendid', 'endtoend', 'e2eid', 'e2e', 'endtoendidentification', 'endtoendreference', 'paymentid', 'transactionid'],
  },
];

export type Pain008ColumnMapping = Partial<Record<Pain008ColumnRole, number>>;

/** Map column roles to column indexes from header names. Each column is used at most once. */
export function autoDetectPain008Mapping(headers: readonly string[]): Pain008ColumnMapping {
  const mapping: Pain008ColumnMapping = {};
  const taken = new Set<number>();
  const normalised = headers.map(normaliseCsvHeader);
  for (const def of PAIN008_COLUMN_ROLES) {
    const idx = normalised.findIndex((h, i) => !taken.has(i) && def.synonyms.includes(h));
    if (idx >= 0) {
      mapping[def.role] = idx;
      taken.add(idx);
    }
  }
  const loose: [Pain008ColumnRole, (h: string) => boolean][] = [
    ['iban', (h) => h.includes('iban')],
    ['bic', (h) => h.includes('bic') || h.includes('swift')],
    // "mandate" itself contains "date", so look for a date word in what is left without it.
    ['mandateDate', (h) => (h.includes('mandat') || h.includes('sign')) && (/date|datum/.test(h.replace(/mandate?/g, '')) || h.includes('sign'))],
    ['mandateId', (h) => h.includes('mandat') || h.includes('umr')],
    ['amount', (h) => h.includes('amount') || h.includes('betrag') || h.includes('montant')],
    ['sequenceType', (h) => h.includes('seq')],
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
export function pain008LooksLikeHeaderRow(firstRow: readonly string[]): boolean {
  if (firstRow.length === 0) return false;
  return !firstRow.some((c) => /^[A-Za-z]{2}\d{2}[A-Za-z0-9 ]{8,}$/.test(c.trim()) || /^(€|EUR)?\s*\d[\d.,' ]*[.,]\d{2}(\s*(€|EUR))?$/i.test(c.trim()));
}

/* --------------------------------- Settings -------------------------------- */

export interface Pain008UserSettings {
  /** Message version to write. */
  version: Pain008Version;
  /** Your name as account holder (max 70). */
  creditorName: string;
  /** Your IBAN, the account the collections are paid into. */
  creditorIban: string;
  /** BIC of your bank. Optional: NOTPROVIDED is written when empty. */
  creditorBic: string;
  /** Your SEPA creditor identifier. */
  creditorId: string;
  /** Direct debit scheme: CORE or B2B. */
  scheme: 'CORE' | 'B2B';
  /** Sequence type for rows without their own: FRST, RCUR, FNAL or OOFF. */
  sequenceType: string;
  /** ISO date, YYYY-MM-DD, for rows without their own date. */
  collectionDate: string;
  /** Name of the party sending the file. The creditor name is used when empty. */
  initiatingPartyName: string;
  /** One booking for the batch, one per transaction, or leave the element out. */
  batchBooking: 'true' | 'false' | 'omit';
  /** Message identification. Generated from the date and time when empty. */
  messageId: string;
  /** Remittance text for rows without their own (max 140). */
  defaultReference: string;
  /** How decimals are written in the amount column. */
  decimalSeparator: SepaDecimalSeparator;
  /** Replace characters outside the basic SEPA character set (é -> e, & -> +). */
  transliterate: boolean;
  lineEnding: 'LF' | 'CRLF';
}

export function defaultPain008Settings(): Pain008UserSettings {
  return {
    version: 'pain.008.001.08',
    creditorName: '',
    creditorIban: '',
    creditorBic: '',
    creditorId: '',
    scheme: 'CORE',
    sequenceType: 'RCUR',
    collectionDate: '',
    initiatingPartyName: '',
    batchBooking: 'omit',
    messageId: '',
    defaultReference: '',
    decimalSeparator: '.',
    transliterate: true,
    lineEnding: 'LF',
  };
}

export interface Pain008SettingIssue {
  /** Key of the setting, e.g. "creditorId". */
  readonly field: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export function validatePain008Settings(s: Pain008UserSettings, today: CalendarDate): Pain008SettingIssue[] {
  const issues: Pain008SettingIssue[] = [];
  const add = (field: string, severity: 'error' | 'warning', message: string): void => {
    issues.push({ field, severity, message });
  };
  if (s.version !== 'pain.008.001.08' && s.version !== 'pain.008.001.02') add('version', 'error', 'Choose pain.008.001.08 or pain.008.001.02.');
  else if (s.version === 'pain.008.001.02') add('version', 'warning', 'pain.008.001.02 is the 2009 version. Some banks no longer accept it; check with your bank.');

  const name = s.creditorName.trim();
  if (name === '') add('creditorName', 'error', 'Enter your name as it appears on your account.');
  else if ([...name].length > SEPA_NAME_MAX_LENGTH) add('creditorName', 'error', `Your name is ${[...name].length} characters; the maximum is ${SEPA_NAME_MAX_LENGTH}.`);
  else if (firstNonSepaCharacter(name) !== null) {
    add('creditorName', 'warning', s.transliterate ? `Your name contains characters outside the basic SEPA character set and will be written as "${toSepaText(name).text}".` : 'Your name contains characters outside the basic SEPA character set. It is kept as it is; your bank must support them.');
  }

  const iban = normaliseIban(s.creditorIban);
  if (iban === '') add('creditorIban', 'error', 'Enter your IBAN.');
  else {
    const c = checkIban(iban);
    if (c.problem === 'format') add('creditorIban', 'error', 'Your IBAN must start with a two-letter country code and two check digits, followed by letters and digits.');
    else if (c.problem === 'length') add('creditorIban', 'error', `Your IBAN has ${iban.length} characters; an IBAN of country ${c.country} has ${c.expectedLength}.`);
    else if (c.problem === 'checksum') add('creditorIban', 'error', 'The check digits of your IBAN do not match; it contains a typing error.');
    else if (c.problem === 'unknown-country') add('creditorIban', 'error', `"${c.country}" is not an IBAN country code.`);
  }

  const bic = s.creditorBic.replace(/\s+/g, '').toUpperCase();
  if (bic !== '' && (!isBicFormat(bic) || (s.version === 'pain.008.001.02' && !/^[A-Z]{6}/.test(bic)))) add('creditorBic', 'error', 'The BIC must be 8 or 11 letters and digits. Leave it empty if you do not have it.');

  const cidRaw = s.creditorId.replace(/\s+/g, '').toUpperCase();
  if (cidRaw === '') add('creditorId', 'error', 'Enter your SEPA creditor identifier. You get it from your bank or national authority before you may collect direct debits.');
  else {
    const cid = checkCreditorId(cidRaw);
    if (cid.problem === 'format' || cidRaw.length > 35) add('creditorId', 'error', 'This is not built like a SEPA creditor identifier: country code, two check digits, three-character business code (ZZZ if unused), then your national identifier.');
    else if (cid.problem === 'checksum') add('creditorId', 'error', 'The check digits of the creditor identifier do not match; it contains a typing error.');
  }

  if (s.scheme !== 'CORE' && s.scheme !== 'B2B') add('scheme', 'error', 'Choose the Core or the B2B scheme.');
  if (!getSepaSequenceType(s.sequenceType)) add('sequenceType', 'error', `Choose a sequence type: ${SEPA_SEQUENCE_TYPES.map((c) => c.code).join(', ')}.`);

  const date = parseIsoDate(s.collectionDate);
  if (!date) add('collectionDate', 'error', 'Choose the collection date.');
  else if (compareDates(date, today) < 0) add('collectionDate', 'warning', 'The collection date is in the past.');
  else if (dayOfWeek(date) === 0 || dayOfWeek(date) === 6) add('collectionDate', 'warning', 'The collection date is at the weekend. Direct debits are collected on banking days.');

  if ([...s.initiatingPartyName.trim()].length > SEPA_NAME_MAX_LENGTH) add('initiatingPartyName', 'error', `The initiating party name is longer than ${SEPA_NAME_MAX_LENGTH} characters.`);

  const msgId = s.messageId.trim();
  if (msgId !== '') {
    const problems = sepaIdentifierProblems(msgId);
    if (problems.includes('characters')) add('messageId', 'error', "The message identification may contain only letters, digits, spaces and / - ? : ( ) . , ' +");
    if (problems.some((p) => p !== 'characters')) add('messageId', 'error', 'The message identification must not start or end with "/" or contain "//".');
    // Payment blocks are numbered "<message id>-1", "-2", ...
    if ([...msgId].length > 31) add('messageId', 'error', 'Use a message identification of at most 31 characters, so that the payment blocks can be numbered after it.');
  }
  if ([...s.defaultReference.trim()].length > 140) add('defaultReference', 'error', 'The default remittance text is longer than 140 characters.');
  return issues;
}

/* ----------------------------------- Rows ---------------------------------- */

export interface Pain008RowIssue {
  /** 1-based position of the row among the data rows. */
  readonly row: number;
  /** Line of the row in the pasted or uploaded text. */
  readonly sourceLine: number;
  readonly column: Pain008ColumnRole | null;
  readonly severity: 'error' | 'warning';
  readonly value: string;
  readonly message: string;
}

export interface Pain008BuildInput {
  /** Data rows only (no header row). */
  readonly rows: readonly (readonly string[])[];
  /** Source line of each data row, same length as rows. */
  readonly rowLines?: readonly number[];
  readonly mapping: Pain008ColumnMapping;
  readonly settings: Pain008UserSettings;
  readonly now: SepaNow;
}

export interface Pain008BuildResult {
  readonly settingIssues: Pain008SettingIssue[];
  readonly rowIssues: Pain008RowIssue[];
  readonly mappingErrors: string[];
  /** Null when there are setting, mapping or row errors. */
  readonly spec: Pain008FileSpec | null;
  /** Number of collections that will be written. */
  readonly entryCount: number;
  /** Number of payment information blocks (one per sequence type and collection date). */
  readonly paymentCount: number;
  /** Total of the rows, in cents. */
  readonly totalCents: number;
}

/** Suggest the decimal separator setting from the amount column. */
export function detectPain008DecimalSeparator(rows: readonly (readonly string[])[], mapping: Pain008ColumnMapping): SepaDecimalSeparator {
  const idx = mapping.amount;
  return idx === undefined ? '.' : detectDecimalSeparator(rows.map((r) => r[idx] ?? ''));
}

export function buildPain008FromCsv(input: Pain008BuildInput): Pain008BuildResult {
  const { rows, mapping, settings: s, now } = input;
  const settingIssues = validatePain008Settings(s, now.date);
  const mappingErrors: string[] = [];
  const rowIssues: Pain008RowIssue[] = [];

  for (const def of PAIN008_COLUMN_ROLES) {
    if (def.required && mapping[def.role] === undefined) mappingErrors.push(`Choose which column contains the ${def.role === 'iban' ? 'IBAN' : def.label.toLowerCase()}.`);
  }
  const used = Object.values(mapping).filter((v): v is number => v !== undefined);
  if (new Set(used).size !== used.length) mappingErrors.push('The same column is selected for more than one field.');
  if (rows.length === 0) mappingErrors.push('There are no data rows.');

  const cell = (row: readonly string[], role: Pain008ColumnRole): string => {
    const idx = mapping[role];
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const strictBic = s.version === 'pain.008.001.02';
  const defaultDate = parseIsoDate(s.collectionDate) ? s.collectionDate : '';
  const defaultSequence = getSepaSequenceType(s.sequenceType) ? s.sequenceType : '';
  /** Key: "<collection date>|<sequence type>". */
  const groups = new Map<string, { date: string; sequenceType: string; transactions: Pain008TransactionSpec[] }>();
  let total = 0;
  let count = 0;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const sourceLine = input.rowLines?.[i] ?? rowNumber;
    let rowHasError = false;
    const issue = (column: Pain008ColumnRole | null, severity: 'error' | 'warning', value: string, message: string): void => {
      rowIssues.push({ row: rowNumber, sourceLine, column, severity, value, message });
      if (severity === 'error') rowHasError = true;
    };

    /* Name */
    const nameRaw = cell(row, 'name');
    let name = '';
    if (nameRaw === '') issue('name', 'error', nameRaw, 'Payer name is missing.');
    else {
      name = prepareSepaText(nameRaw, 'Payer name', 'name', s.transliterate, issue);
      if (name === '') issue('name', 'error', nameRaw, 'Payer name has no usable characters.');
      else if ([...name].length > SEPA_NAME_MAX_LENGTH) {
        const short = [...name].slice(0, SEPA_NAME_MAX_LENGTH).join('').trimEnd();
        issue('name', 'warning', nameRaw, `Payer name is ${[...name].length} characters and will be shortened to ${SEPA_NAME_MAX_LENGTH}: "${short}".`);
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
    else if (amount.cents === 0) issue('amount', 'error', amountRaw, 'Amount is zero. A SEPA collection must be at least 0.01; remove the row.');
    else cents = amount.cents;

    /* Mandate */
    let mandateId = '';
    const mandateRaw = cell(row, 'mandateId');
    if (mandateRaw === '') issue('mandateId', 'error', mandateRaw, 'Mandate reference is missing. Every direct debit must refer to the mandate the payer signed.');
    else mandateId = prepareSepaIdentifier(mandateRaw, 'Mandate reference', 'mandateId', false, issue) ?? '';

    let mandateDate = '';
    const mandateDateRaw = cell(row, 'mandateDate');
    if (mandateDateRaw === '') issue('mandateDate', 'error', mandateDateRaw, 'Mandate signature date is missing.');
    else {
      const parsed = parseCsvDate(mandateDateRaw);
      if (parsed === null) issue('mandateDate', 'error', mandateDateRaw, 'Mandate signature date is not a date this tool can read. Write it as YYYY-MM-DD or DD.MM.YYYY.');
      else if (compareDates(parseIsoDate(parsed)!, now.date) > 0) issue('mandateDate', 'error', mandateDateRaw, 'Mandate signature date is in the future. Enter the date on which the payer signed the mandate.');
      else mandateDate = parsed;
    }

    /* Sequence type */
    let sequenceType = defaultSequence;
    const seqRaw = cell(row, 'sequenceType').toUpperCase();
    if (seqRaw !== '') {
      if (!getSepaSequenceType(seqRaw)) issue('sequenceType', 'error', seqRaw, `"${seqRaw}" is not a sequence type. Use FRST, RCUR, FNAL or OOFF.`);
      else sequenceType = seqRaw;
    }

    /* Collection date */
    let date = defaultDate;
    const dateRaw = cell(row, 'collectionDate');
    if (dateRaw !== '') {
      const parsed = parseCsvDate(dateRaw);
      if (parsed === null) issue('collectionDate', 'error', dateRaw, 'Collection date is not a date this tool can read. Write it as YYYY-MM-DD or DD.MM.YYYY.');
      else {
        date = parsed;
        const d = parseIsoDate(parsed)!;
        if (compareDates(d, now.date) < 0) issue('collectionDate', 'warning', dateRaw, 'Collection date is in the past.');
        else if (dayOfWeek(d) === 0 || dayOfWeek(d) === 6) issue('collectionDate', 'warning', dateRaw, 'Collection date is at the weekend.');
      }
    }

    /* Remittance information */
    let reference = cell(row, 'reference');
    if (reference === '') reference = s.defaultReference.trim();
    if (reference !== '') {
      reference = prepareSepaText(reference, 'Remittance information', 'reference', s.transliterate, issue);
      if ([...reference].length > 140) issue('reference', 'error', reference, `Remittance information is ${[...reference].length} characters; the maximum is 140. It is not shortened automatically because the payer may need all of it.`);
    }

    /* End-to-end identification */
    let endToEndId = SEPA_NOT_PROVIDED;
    const e2eRaw = cell(row, 'endToEndId');
    if (e2eRaw !== '') {
      const prepared = prepareSepaIdentifier(e2eRaw, 'End-to-end identification', 'endToEndId', s.transliterate, issue);
      if (prepared !== null && prepared !== '') endToEndId = prepared;
    }

    if (rowHasError || date === '' || sequenceType === '') return;
    total += cents;
    count++;
    const tx: Pain008TransactionSpec = {
      endToEndId,
      amountCents: cents,
      mandateId,
      mandateDate,
      debtorName: name,
      debtorIban: iban,
      ...(bic !== '' ? { debtorBic: bic } : {}),
      ...(reference !== '' ? { remittance: reference } : {}),
    };
    const key = `${date}|${sequenceType}`;
    const group = groups.get(key);
    if (group) group.transactions.push(tx);
    else groups.set(key, { date, sequenceType, transactions: [tx] });
  });

  const hasErrors = mappingErrors.length > 0 || settingIssues.some((x) => x.severity === 'error') || rowIssues.some((x) => x.severity === 'error');
  if (hasErrors) return { settingIssues, rowIssues, mappingErrors, spec: null, entryCount: count, paymentCount: groups.size, totalCents: total };

  const fold = (v: string): string => (s.transliterate ? toSepaText(v).text : v);
  const messageId = s.messageId.trim() || sepaAutoMessageId(now);
  const creditorName = fold(s.creditorName.trim());
  const creditorBic = s.creditorBic.replace(/\s+/g, '').toUpperCase();
  const order = SEPA_SEQUENCE_TYPES.map((c) => c.code);
  const sorted = [...groups.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : order.indexOf(a.sequenceType) - order.indexOf(b.sequenceType)));
  const payments: Pain008PaymentSpec[] = sorted.map((g, k) => ({
    paymentInfoId: `${messageId}-${k + 1}`,
    ...(s.batchBooking === 'omit' ? {} : { batchBooking: s.batchBooking === 'true' }),
    sequenceType: g.sequenceType,
    collectionDate: g.date,
    creditorName,
    creditorIban: normaliseIban(s.creditorIban),
    ...(creditorBic !== '' ? { creditorBic } : {}),
    transactions: g.transactions,
  }));
  const spec: Pain008FileSpec = {
    version: s.version,
    messageId,
    creationDateTime: sepaCreationDateTime(now),
    initiatingPartyName: fold(s.initiatingPartyName.trim()) || creditorName,
    localInstrument: s.scheme,
    creditorId: s.creditorId.replace(/\s+/g, '').toUpperCase(),
    payments,
  };
  return { settingIssues, rowIssues, mappingErrors, spec, entryCount: count, paymentCount: payments.length, totalCents: total };
}

export interface Pain008ConvertResult extends Pain008BuildResult {
  /** The generated file, or null if it could not be generated. */
  readonly text: string | null;
  /** Errors from the generator itself (should be empty when spec is set). */
  readonly generatorErrors: string[];
  /** The generated file checked by the same validator the validator page uses. */
  readonly validation: SepaValidationResult | null;
}

/** Build, generate, then validate the output with the validator. */
export function convertCsvToPain008(input: Pain008BuildInput): Pain008ConvertResult {
  const built = buildPain008FromCsv(input);
  if (!built.spec) return { ...built, text: null, generatorErrors: [], validation: null };
  const generated = generatePain008(built.spec, { lineEnding: input.settings.lineEnding });
  if (!generated.ok) {
    return { ...built, text: null, generatorErrors: generated.errors.map((e) => `${e.path}: ${e.message}`), validation: null };
  }
  const validation = validateSepa(generated.text, { today: input.now.date });
  return { ...built, text: generated.text, generatorErrors: [], validation };
}
