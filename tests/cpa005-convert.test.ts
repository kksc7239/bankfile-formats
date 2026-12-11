import { describe, expect, it } from 'vitest';
import {
  cpa005SampleCsv,
  cpa005SampleFile,
  cpa005ToRows,
  parseCpa005,
  validateCpa005,
} from '../src/cpa005/index.js';
import { parseDelimited } from '../src/csv/csv.js';
import {
  CPA005_COLUMN_ROLES,
  applyCpa005BankPreset,
  autoDetectCpa005Mapping,
  buildCpa005FromCsv,
  convertCsvToCpa005,
  cpa005LooksLikeHeaderRow,
  defaultCpa005Settings,
  nextCpa005FileCreationNumber,
  sampleCpa005Settings,
  validateCpa005Settings,
  type Cpa005BuildInput,
  type Cpa005ColumnMapping,
  type Cpa005UserSettings,
} from '../src/convert/csvToCpa005.js';
import { CPA_TODAY } from './cpa005-helpers.js';

const MAPPING: Cpa005ColumnMapping = { name: 0, institution: 1, transit: 2, account: 3, amount: 4, crossReference: 5 };

function settings(overrides: Partial<Cpa005UserSettings> = {}): Cpa005UserSettings {
  return {
    ...defaultCpa005Settings(),
    originatorId: 'EXAMPLE001',
    destinationDataCentre: '99999',
    fileCreationNumber: '42',
    creationDate: '2030-01-14',
    originatorShortName: 'EXAMPLE CO',
    originatorLongName: 'EXAMPLE COMPANY LTD',
    transactionCode: '200',
    paymentDate: '2030-01-15',
    ...overrides,
  };
}

function input(rows: string[][], overrides: Partial<Cpa005BuildInput> = {}): Cpa005BuildInput {
  return { rows, mapping: MAPPING, settings: settings(), now: { date: CPA_TODAY }, ...overrides };
}

const GOOD = ['Alex Example', '999', '00011', '1001001', '1500.00', 'E0001'];

function row(overrides: Partial<Record<'name' | 'institution' | 'transit' | 'account' | 'amount' | 'ref', string>>): string[] {
  const r = [...GOOD];
  if (overrides.name !== undefined) r[0] = overrides.name;
  if (overrides.institution !== undefined) r[1] = overrides.institution;
  if (overrides.transit !== undefined) r[2] = overrides.transit;
  if (overrides.account !== undefined) r[3] = overrides.account;
  if (overrides.amount !== undefined) r[4] = overrides.amount;
  if (overrides.ref !== undefined) r[5] = overrides.ref;
  return r;
}

/** Errors (column: message) for a single row. */
function rowErrors(r: string[], overrides: Partial<Cpa005BuildInput> = {}): string[] {
  return buildCpa005FromCsv(input([r], overrides)).rowIssues.filter((i) => i.severity === 'error').map((i) => `${i.column}`);
}

describe('CPA 005 column mapping', () => {
  it('detects columns from common header names', () => {
    expect(autoDetectCpa005Mapping(['Name', 'Institution', 'Transit', 'Account Number', 'Amount', 'Employee Number'])).toEqual(MAPPING);
    expect(autoDetectCpa005Mapping(['Payee Name', 'Bank No', 'Branch Transit Number', 'Acct No', 'Net Pay', 'Date', 'Transaction Code', 'Memo'])).toEqual({
      name: 0,
      institution: 1,
      transit: 2,
      account: 3,
      amount: 4,
      date: 5,
      code: 6,
      sundry: 7,
    });
    expect(autoDetectCpa005Mapping(['Vendor', 'Routing Number', 'Bank Account', 'Payment Amount (CAD)', 'Invoice No'])).toEqual({ name: 0, routing: 1, account: 2, amount: 3, crossReference: 4 });
    expect(autoDetectCpa005Mapping(['Employee', 'Employee Transit No.', 'Institution #', 'Account', 'Amt'])).toEqual({ name: 0, transit: 1, institution: 2, account: 3, amount: 4 });
    expect(autoDetectCpa005Mapping(['x', 'y'])).toEqual({});
  });

  it('never maps one column to two roles, and lists every role once', () => {
    const mapping = autoDetectCpa005Mapping(['Name', 'Account Name', 'Account', 'Transit', 'Institution', 'Amount', 'Amount 2']);
    const used = Object.values(mapping);
    expect(new Set(used).size).toBe(used.length);
    const roles = CPA005_COLUMN_ROLES.map((r) => r.role);
    expect(new Set(roles).size).toBe(roles.length);
    expect(roles).toEqual(['name', 'institution', 'transit', 'routing', 'account', 'amount', 'date', 'code', 'crossReference', 'sundry']);
    // No synonym selects two roles.
    const seen = new Map<string, string>();
    for (const def of CPA005_COLUMN_ROLES) {
      for (const syn of def.synonyms) {
        expect(seen.get(syn), `${syn} in ${def.role}`).toBeUndefined();
        seen.set(syn, def.role);
      }
    }
  });

  it('tells a header row from a data row', () => {
    expect(cpa005LooksLikeHeaderRow(['Name', 'Institution', 'Transit', 'Account', 'Amount'])).toBe(true);
    expect(cpa005LooksLikeHeaderRow(GOOD)).toBe(false);
    expect(cpa005LooksLikeHeaderRow(['Alex', '099900011', '1001001', '15'])).toBe(false);
    expect(cpa005LooksLikeHeaderRow(['Alex', '00011-999', '1001001', '15'])).toBe(false);
    expect(cpa005LooksLikeHeaderRow(['Alex', 'x', 'y', '$1,500.00'])).toBe(false);
    expect(cpa005LooksLikeHeaderRow([])).toBe(false);
  });

  it('requires the name, account, amount and a way to get institution and transit', () => {
    expect(buildCpa005FromCsv(input([GOOD], { mapping: {} })).mappingErrors).toEqual([
      'Choose which column contains the payee or payor name.',
      'Choose which column contains the account number.',
      'Choose which column contains the amount.',
      'Choose which columns contain the institution number and the transit number, or one column that holds both.',
    ]);
    expect(buildCpa005FromCsv(input([GOOD], { mapping: { name: 0, institution: 1, account: 3, amount: 4 } })).mappingErrors).toEqual([
      'Choose which column contains the transit number, or one column that holds both.',
    ]);
    expect(buildCpa005FromCsv(input([GOOD], { mapping: { ...MAPPING, crossReference: 4 } })).mappingErrors).toEqual(['The same column is selected for more than one field.']);
    expect(buildCpa005FromCsv(input([])).mappingErrors).toEqual(['There are no data rows.']);
    expect(buildCpa005FromCsv(input([GOOD])).mappingErrors).toEqual([]);
  });
});

describe('CPA 005 originator settings', () => {
  const issues = (overrides: Partial<Cpa005UserSettings>, today = CPA_TODAY): string[] =>
    validateCpa005Settings(settings(overrides), today).map((i) => `${i.severity}:${i.field}`);

  it('accepts the base settings', () => {
    expect(issues({})).toEqual([]);
    expect(validateCpa005Settings(sampleCpa005Settings(), CPA_TODAY)).toEqual([]);
  });

  it('checks the originator ID, data centre and file creation number', () => {
    expect(issues({ originatorId: '' })).toEqual(['error:originatorId']);
    expect(issues({ originatorId: 'ELEVENCHARS' })).toEqual(['error:originatorId']);
    expect(issues({ originatorId: 'HAS SPACE' })).toEqual(['error:originatorId']);
    expect(issues({ originatorId: '0000012345' })).toEqual(['error:originatorId']);
    expect(issues({ originatorId: '123456' })).toEqual(['warning:originatorId']);
    expect(issues({ destinationDataCentre: '8690' })).toEqual(['error:destinationDataCentre']);
    expect(issues({ destinationDataCentre: '' })).toEqual(['error:destinationDataCentre']);
    expect(issues({ fileCreationNumber: '' })).toEqual(['error:fileCreationNumber']);
    expect(issues({ fileCreationNumber: '0' })).toEqual(['error:fileCreationNumber']);
    expect(issues({ fileCreationNumber: '10000' })).toEqual(['error:fileCreationNumber']);
    expect(issues({ fileCreationNumber: '9999' })).toEqual([]);
    expect(issues({ fileCreationNumber: 'TEST' })).toEqual(['warning:fileCreationNumber']);
  });

  it('offers the next file creation number, rolling over after 9999', () => {
    expect(nextCpa005FileCreationNumber('1')).toBe('0002');
    expect(nextCpa005FileCreationNumber('0041')).toBe('0042');
    expect(nextCpa005FileCreationNumber('9999')).toBe('0001');
    expect(nextCpa005FileCreationNumber('0')).toBeNull();
    expect(nextCpa005FileCreationNumber('TEST')).toBeNull();
    expect(nextCpa005FileCreationNumber('')).toBeNull();
  });

  it('checks the dates', () => {
    expect(issues({ creationDate: '' })).toEqual(['error:creationDate']);
    expect(issues({ creationDate: '2030-02-30' })).toEqual(['error:creationDate']);
    expect(issues({ creationDate: '1999-12-31' })).toContain('error:creationDate');
    expect(issues({}, { year: 2030, month: 1, day: 22 })).toEqual(['warning:creationDate']);
    expect(issues({ paymentDate: '' })).toEqual(['error:paymentDate']);
    expect(issues({ paymentDate: '2030-01-19' })).toEqual(['warning:paymentDate']);
    expect(issues({ paymentDate: '2030-01-11' })).toEqual(['warning:paymentDate']);
    expect(issues({ paymentDate: '2029-12-14' })).toEqual(['warning:paymentDate']);
    expect(issues({ paymentDate: '2030-03-01' })).toEqual(['warning:paymentDate']);
    expect(issues({ paymentDate: '2030-02-28' })).toEqual([]);
    const tooOld = validateCpa005Settings(settings({ paymentDate: '2029-12-14' }), CPA_TODAY)[0]!;
    expect(tooOld.message).toMatch(/31 days before the creation date.*more than 30 days/);
  });

  it('checks names, transaction code and currency', () => {
    expect(issues({ originatorShortName: '' })).toEqual(['error:originatorShortName']);
    expect(issues({ originatorShortName: 'SIXTEEN CHARS XX' })).toEqual(['error:originatorShortName']);
    expect(issues({ originatorLongName: '' })).toEqual(['error:originatorLongName']);
    expect(issues({ originatorLongName: 'Société Exemple' })).toEqual(['warning:originatorLongName']);
    expect(issues({ originatorLongName: '株式会社' })).toEqual(['error:originatorLongName']);
    expect(issues({ transactionCode: '' })).toEqual(['error:transactionCode']);
    expect(issues({ transactionCode: '905' })).toEqual(['error:transactionCode']);
    expect(issues({ transactionCode: '208' })).toEqual(['warning:transactionCode']);
    expect(issues({ transactionCode: '650' })).toEqual(['warning:transactionCode']);
    expect(issues({ transactionCode: '650', fileType: 'debit' })).toEqual([]);
    expect(issues({ currency: 'EUR' as 'CAD' })).toEqual(['error:currency']);
    expect(issues({ currency: 'USD' })).toEqual([]);
  });

  it('wants all three return account parts or none', () => {
    expect(issues({ returnInstitution: '999' })).toEqual(['error:returnTransit', 'error:returnAccount']);
    expect(issues({ returnInstitution: '999', returnTransit: '00099', returnAccount: '9009009' })).toEqual([]);
    expect(issues({ returnInstitution: '99', returnTransit: '00099', returnAccount: '9009009' })).toEqual(['error:returnInstitution']);
    expect(issues({ returnInstitution: '000', returnTransit: '00099', returnAccount: '9009009' })).toEqual(['error:returnInstitution']);
    expect(issues({ returnInstitution: '999', returnTransit: '99', returnAccount: '9009009', restoreLeadingZeros: true })).toEqual([]);
    expect(issues({ returnInstitution: '999', returnTransit: '00099', returnAccount: '1234567890123' })).toEqual(['error:returnAccount']);
    expect(issues({ bankPreset: 'central1' })).toEqual(['warning:returnAccount']);
    expect(issues({ bankPreset: 'rbc' })).toEqual([]);
  });

  it('checks the routing line', () => {
    expect(issues({ routingLine: '$$AA01CPA1464[PROD[NL$$' })).toEqual([]);
    expect(issues({ routingLine: 'AA01CPA1464' })).toEqual(['error:routingLine']);
    expect(issues({ routingLine: '$$AA01$$', lineEnding: 'none' })).toEqual(['error:routingLine']);
  });

  it('applies a bank preset to the output options only', () => {
    const base = settings({ originatorId: 'KEEPME0001' });
    const rbc = applyCpa005BankPreset(base, 'rbc');
    expect(rbc).toMatchObject({ bankPreset: 'rbc', trailerFiller: 'zeros', invalidDataElement: 'spaces', itemTrace: 'zeros', originatorId: 'KEEPME0001' });
    const c1 = applyCpa005BankPreset(rbc, 'central1');
    expect(c1).toMatchObject({ bankPreset: 'central1', trailerFiller: 'spaces', invalidDataElement: 'zeros', lineEnding: 'CRLF' });
    expect(applyCpa005BankPreset(base, 'nope' as 'rbc')).toBe(base);
  });
});

describe('CPA 005 rows', () => {
  it('builds a transaction from a good row', () => {
    const result = buildCpa005FromCsv(input([GOOD]));
    expect(result.rowIssues).toEqual([]);
    expect(result).toMatchObject({ entryCount: 1, recordCount: 3, totalCents: 150000 });
    expect(result.spec).toEqual({
      originatorId: 'EXAMPLE001',
      fileCreationNumber: '0042',
      creationDate: '030014',
      destinationDataCentre: '99999',
      currency: 'CAD',
      originatorShortName: 'EXAMPLE CO',
      originatorLongName: 'EXAMPLE COMPANY LTD',
      transactions: [
        { recordType: 'C', transactionType: '200', amountCents: 150000, date: '030015', institutionId: '099900011', accountNumber: '1001001', payeeName: 'Alex Example', crossReference: 'E0001' },
      ],
    });
  });

  it('name: missing, accented, unwritable, too long, upper case', () => {
    expect(rowErrors(row({ name: '' }))).toEqual(['name']);
    expect(rowErrors(row({ name: '株式会社' }))).toEqual(['name']);
    const accented = buildCpa005FromCsv(input([row({ name: 'Zoé  Bélanger' })]));
    expect(accented.rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:name']);
    expect(accented.spec!.transactions[0]!.payeeName).toBe('Zoe Belanger');
    const long = buildCpa005FromCsv(input([row({ name: 'Alexandria Montgomery-Featherstonehaugh' })]));
    expect(long.rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:name']);
    expect(long.spec!.transactions[0]!.payeeName).toBe('Alexandria Montgomery-Feathers');
    expect(long.spec!.transactions[0]!.payeeName.length).toBe(30);
    const upper = buildCpa005FromCsv(input([GOOD], { settings: settings({ upperCase: true }) }));
    expect(upper.rowIssues).toEqual([]);
    expect(upper.spec!.transactions[0]!.payeeName).toBe('ALEX EXAMPLE');
    const debit = buildCpa005FromCsv(input([row({ name: '' })], { settings: settings({ fileType: 'debit' }) }));
    expect(debit.rowIssues[0]!.message).toBe('Payor name is missing.');
  });

  it('institution and transit in separate columns', () => {
    expect(rowErrors(row({ institution: '' }))).toEqual(['institution']);
    expect(rowErrors(row({ institution: '99' }))).toEqual(['institution']);
    expect(rowErrors(row({ institution: '9999' }))).toEqual(['institution']);
    expect(rowErrors(row({ institution: 'RBC' }))).toEqual(['institution']);
    expect(rowErrors(row({ institution: '000' }))).toEqual(['institution']);
    expect(rowErrors(row({ transit: '' }))).toEqual(['transit']);
    expect(rowErrors(row({ transit: '11' }))).toEqual(['transit']);
    expect(rowErrors(row({ transit: '000111' }))).toEqual(['transit']);
    expect(rowErrors(row({ institution: '3', transit: '11' }))).toEqual(['institution', 'transit']);
    const short = buildCpa005FromCsv(input([row({ institution: '3' })]));
    expect(short.rowIssues[0]!.message).toMatch(/dropped them/);
    const restored = buildCpa005FromCsv(input([row({ institution: '3', transit: '11' })], { settings: settings({ restoreLeadingZeros: true }) }));
    expect(restored.rowIssues).toEqual([]);
    expect(restored.spec!.transactions[0]!.institutionId).toBe('000300011');
  });

  it('institution and transit in one column', () => {
    const mapping: Cpa005ColumnMapping = { name: 0, routing: 1, account: 3, amount: 4 };
    const id = (value: string, s: Partial<Cpa005UserSettings> = {}): string | string[] => {
      const result = buildCpa005FromCsv(input([row({ institution: value })], { mapping, settings: settings(s) }));
      return result.spec ? result.spec.transactions[0]!.institutionId : result.rowIssues.map((i) => `${i.severity}:${i.column}`);
    };
    expect(id('099900011')).toBe('099900011');
    expect(id('00011-999')).toBe('099900011');
    expect(id('999-00011')).toBe('099900011');
    expect(id('0999 00011')).toBe('099900011');
    // Eight digits without a dash can be read two ways: the order has to be chosen.
    expect(id('99900011')).toEqual(['error:routing']);
    expect(id('99900011', { combinedOrder: 'institution-transit' })).toBe('099900011');
    expect(id('00011999', { combinedOrder: 'transit-institution' })).toBe('099900011');
    expect(id('199900011')).toEqual(['error:routing']);
    expect(id('')).toEqual(['error:routing']);
    expect(id('000-00011')).toEqual(['error:routing']);
    expect(id('11999')).toEqual(['error:routing']);
    expect(id('11999', { combinedOrder: 'transit-institution', restoreLeadingZeros: true })).toBe('099900011');
    expect(id('300011', { combinedOrder: 'institution-transit', restoreLeadingZeros: true })).toBe('000300011');
    expect(id('not a number')).toEqual(['error:routing']);
    const ambiguous = buildCpa005FromCsv(input([row({ institution: '99900011' })], { mapping }));
    expect(ambiguous.rowIssues[0]!.message).toMatch(/Choose the order in the settings/);
  });

  it('account number: spaces and dashes removed, bad values refused', () => {
    expect(rowErrors(row({ account: '' }))).toEqual(['account']);
    expect(rowErrors(row({ account: '1.00100E+06' }))).toEqual(['account']);
    expect(rowErrors(row({ account: '1234567890123' }))).toEqual(['account']);
    expect(rowErrors(row({ account: '1001/001' }))).toEqual(['account']);
    const dashed = buildCpa005FromCsv(input([row({ account: '100-1001 22' })]));
    expect(dashed.rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:account']);
    expect(dashed.spec!.transactions[0]!.accountNumber).toBe('100100122');
    expect(buildCpa005FromCsv(input([row({ account: '0001001001' })])).spec!.transactions[0]!.accountNumber).toBe('0001001001');
    expect(buildCpa005FromCsv(input([row({ account: '123456789012' })])).rowIssues).toEqual([]);
  });

  it('amount: exact cents, currency markers, refusals', () => {
    const cents = (amount: string, s: Partial<Cpa005UserSettings> = {}): number | string => {
      const result = buildCpa005FromCsv(input([row({ amount })], { settings: settings(s) }));
      return result.spec ? result.spec.transactions[0]!.amountCents : result.rowIssues.map((i) => i.column).join(',');
    };
    expect(cents('1500.00')).toBe(150000);
    expect(cents('0.1')).toBe(10);
    expect(cents('1,234.56')).toBe(123456);
    expect(cents('$1,234.56')).toBe(123456);
    expect(cents('CAD 15.25')).toBe(1525);
    expect(cents('C$15.25')).toBe(1525);
    expect(cents('CA$15.25')).toBe(1525);
    expect(cents('15.25 CAD')).toBe(1525);
    expect(cents('15')).toBe(1500);
    expect(cents('99999999.99')).toBe(9_999_999_999);
    expect(cents('US$15.25', { currency: 'USD' })).toBe(1525);
    expect(cents('15.25 USD', { currency: 'USD' })).toBe(1525);
    for (const bad of ['', '0', '0.00', '-5.00', '(5.00)', '1.234', '1,5', 'abc', '1e5', '100000000.00', 'US$15.25', 'USD 15.25']) {
      expect(cents(bad), bad).toBe('amount');
    }
    expect(cents('CAD 15.25', { currency: 'USD' })).toBe('amount');
    expect(cents('C$15.25', { currency: 'USD' })).toBe('amount');
    const marked = buildCpa005FromCsv(input([row({ amount: 'US$15.25' })]));
    expect(marked.rowIssues[0]!.message).toMatch(/marked as U\.S\. dollars, but the file currency is CAD/);
    // 0.1 + 0.2 + 0.7 is exactly one dollar.
    const sum = buildCpa005FromCsv(input([row({ amount: '0.1' }), row({ amount: '0.2' }), row({ amount: '0.7' })]));
    expect(sum.totalCents).toBe(100);
  });

  it('an integer amount in a column with decimals and a thousands comma is refused as ambiguous', () => {
    const result = buildCpa005FromCsv(input([row({ amount: '1,234' }), row({ amount: '10.50' })]));
    expect(result.rowIssues.map((i) => `${i.row}:${i.column}`)).toEqual(['1:amount']);
  });

  it('per-row date and transaction code override the settings', () => {
    const mapping: Cpa005ColumnMapping = { ...MAPPING, date: 6, code: 7 };
    const build = (date: string, code: string) => buildCpa005FromCsv(input([[...GOOD, date, code]], { mapping }));
    expect(build('', '').spec!.transactions[0]).toMatchObject({ date: '030015', transactionType: '200' });
    expect(build('2030-01-16', '452').spec!.transactions[0]).toMatchObject({ date: '030016', transactionType: '452' });
    expect(build('2030/02/01', '').spec!.transactions[0]!.date).toBe('030032');
    expect(build('2028-12-31', '').rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:date']);
    for (const bad of ['16/01/2030', '01/16/2030', '2030-13-01', '2030-02-30', 'tomorrow', '030016', '1999-01-01']) {
      expect(build(bad, '').rowIssues.map((i) => `${i.severity}:${i.column}`), bad).toEqual(['error:date']);
    }
    expect(build('', '20').rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['error:code']);
    expect(build('', '905').rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['error:code']);
    expect(build('', '208').rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:code']);
    expect(build('', '208').spec!.transactions[0]!.transactionType).toBe('208');
    expect(build('', '650').rowIssues.map((i) => `${i.severity}:${i.column}`)).toEqual(['warning:code']);
    expect(build('2030-04-01', '').rowIssues[0]!.message).toMatch(/77 days after the creation date/);
  });

  it('cross reference and sundry information are never shortened', () => {
    const mapping: Cpa005ColumnMapping = { ...MAPPING, sundry: 6 };
    const ok = buildCpa005FromCsv(input([[...GOOD, 'PAY PERIOD 01']], { mapping }));
    expect(ok.spec!.transactions[0]).toMatchObject({ crossReference: 'E0001', sundryInformation: 'PAY PERIOD 01' });
    expect(buildCpa005FromCsv(input([[...row({ ref: 'X'.repeat(19) }), 'Y'.repeat(15)]], { mapping })).rowIssues).toEqual([]);
    expect(rowErrors(row({ ref: 'X'.repeat(20) }))).toEqual(['crossReference']);
    expect(rowErrors([...GOOD, 'Y'.repeat(16)], { mapping })).toEqual(['sundry']);
    expect(rowErrors(row({ ref: '参照' }))).toEqual(['crossReference']);
    const blank = buildCpa005FromCsv(input([row({ ref: '' })]));
    expect(blank.spec!.transactions[0]).not.toHaveProperty('crossReference');
  });

  it('reports row numbers and source lines, and gives no spec while any row has an error', () => {
    const result = buildCpa005FromCsv(input([GOOD, row({ amount: 'x' }), GOOD, row({ name: '' })], { rowLines: [2, 3, 5, 9] }));
    expect(result.spec).toBeNull();
    expect(result.rowIssues.map((i) => [i.row, i.sourceLine, i.column])).toEqual([[2, 3, 'amount'], [4, 9, 'name']]);
    expect(result.entryCount).toBe(2);
    expect(buildCpa005FromCsv(input([GOOD], { settings: settings({ originatorId: '' }) })).spec).toBeNull();
  });
});

describe('convertCsvToCpa005', () => {
  it('produces a file that passes the validator with zero errors and zero warnings', () => {
    const rows = Array.from({ length: 13 }, (_, i) => row({ amount: `${i + 1}.25`, account: String(1000 + i) }));
    const result = convertCsvToCpa005(input(rows));
    expect(result.generatorErrors).toEqual([]);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.counts.warning).toBe(0);
    expect(result.validation!.noErrors).toBe(true);
    expect(result).toMatchObject({ entryCount: 13, recordCount: 5, totalCents: 9100 + 13 * 25 });
    const lines = result.text!.split('\r\n');
    expect(lines).toHaveLength(6);
    expect(lines.slice(0, 5).map((l) => [l[0], l.length])).toEqual([['A', 1464], ['C', 1464], ['C', 1464], ['C', 1464], ['Z', 1464]]);
    expect(result.validation!.summary).toMatchObject({ transactionCount: 13, creditCount: 13, totalCreditCents: 9425, recordCount: 5 });
  });

  it('writes debits as D records', () => {
    const result = convertCsvToCpa005(input([GOOD, GOOD], { settings: settings({ fileType: 'debit', transactionCode: '430' }) }));
    expect(result.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    expect(result.text!.split('\r\n')[1]![0]).toBe('D');
    expect(result.validation!.summary).toMatchObject({ debitCount: 2, creditCount: 0, totalDebitCents: 300000 });
    expect(result.text!.split('\r\n')[2]!.slice(24, 46)).toBe('00000000300000' + '00000002');
  });

  it('follows the bank presets and still validates cleanly', () => {
    for (const preset of ['standard', 'rbc', 'central1'] as const) {
      const s = applyCpa005BankPreset(settings({ returnInstitution: '999', returnTransit: '00099', returnAccount: '9009009' }), preset);
      const result = convertCsvToCpa005(input([GOOD, GOOD, GOOD], { settings: s }));
      expect(result.validation!.counts, preset).toMatchObject({ error: 0, warning: 0 });
      const trailer = result.text!.split('\r\n')[2]!;
      expect(trailer.slice(112, 120), preset).toBe(preset === 'rbc' ? '00000000' : '        ');
    }
  });

  it('honours line ending, final newline and routing line', () => {
    const lf = convertCsvToCpa005(input([GOOD], { settings: settings({ lineEnding: 'LF', finalNewline: false }) }));
    expect(lf.text!.length).toBe(3 * 1464 + 2);
    expect(lf.validation!.summary.lineEnding).toBe('LF');
    const none = convertCsvToCpa005(input([GOOD], { settings: settings({ lineEnding: 'none' }) }));
    expect(none.text!.length).toBe(3 * 1464);
    expect(none.validation!.counts.error).toBe(0);
    const routed = convertCsvToCpa005(input([GOOD], { settings: settings({ routingLine: ' $$AA01CPA1464[PROD[NL$$ ' }) }));
    expect(routed.text!.startsWith('$$AA01CPA1464[PROD[NL$$\r\nA000000001')).toBe(true);
    expect(routed.validation!.counts).toMatchObject({ error: 0, warning: 0 });
    expect(routed.validation!.summary.hasRoutingLine).toBe(true);
  });

  it('writes plain ASCII only: every record is 1464 bytes', () => {
    const result = convertCsvToCpa005(input([row({ name: 'Zoé Bélanger' }), row({ name: 'Sören “Sam” O’Neil' })]));
    expect(result.text).not.toBeNull();
    expect(/^[\x20-\x7E\r\n]*$/.test(result.text!)).toBe(true);
    for (const line of result.text!.split('\r\n').slice(0, 3)) expect(new TextEncoder().encode(line).length).toBe(1464);
    expect(cpa005ToRows(parseCpa005(result.text!)).map((r) => r.name)).toEqual(['Zoe Belanger', 'Soren "Sam" O\'Neil']);
    // A letter with no plain equivalent is refused, not guessed.
    expect(rowErrors(row({ name: 'Søren Example' }))).toEqual(['name']);
  });

  it('returns no file when there are errors', () => {
    const result = convertCsvToCpa005(input([row({ amount: '' })]));
    expect(result).toMatchObject({ text: null, validation: null, spec: null, generatorErrors: [] });
  });

  it('converts the sample CSV into exactly the clean sample file', () => {
    const parsed = parseDelimited(cpa005SampleCsv());
    expect(cpa005LooksLikeHeaderRow(parsed.rows[0]!)).toBe(true);
    const mapping = autoDetectCpa005Mapping(parsed.rows[0]!);
    expect(mapping).toEqual(MAPPING);
    const result = convertCsvToCpa005({ rows: parsed.rows.slice(1), rowLines: parsed.rowLines.slice(1), mapping, settings: sampleCpa005Settings(), now: { date: CPA_TODAY } });
    expect(result.rowIssues).toEqual([]);
    expect(result.settingIssues).toEqual([]);
    expect(result.text).toBe(cpa005SampleFile());
    expect(result.validation!.counts).toMatchObject({ error: 0, warning: 0 });
  });

  it('handles 30,000 rows', () => {
    const rows = Array.from({ length: 30_000 }, (_, i) => row({ amount: `${(i % 900) + 1}.00`, account: String(100000 + i), ref: `R${i}` }));
    const started = Date.now();
    const result = convertCsvToCpa005(input(rows));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary.transactionCount).toBe(30_000);
    expect(result.recordCount).toBe(5002);
  }, 30_000);

  it('never throws on odd rows', () => {
    const odd: string[][] = [[], [''], ['only name'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ['=1+1', '999', '00011', '@x', '-1', '+2'], ['\u0000', '\t', '\n', '999', '1', '']];
    expect(() => convertCsvToCpa005(input(odd))).not.toThrow();
    expect(() => convertCsvToCpa005(input(odd, { mapping: { name: 9, routing: 8, account: 7, amount: 6 } }))).not.toThrow();
    expect(() => validateCpa005(convertCsvToCpa005(input([GOOD])).text!)).not.toThrow();
  });
});
