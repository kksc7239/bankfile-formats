import { describe, expect, it } from 'vitest';
import { parseDelimited } from '../src/csv/csv.js';
import {
  PAIN001_COLUMN_ROLES,
  autoDetectPain001Mapping,
  buildPain001FromCsv,
  convertCsvToPain001,
  defaultPain001Settings,
  detectPain001DecimalSeparator,
  pain001LooksLikeHeaderRow,
  validatePain001Settings,
  type Pain001BuildInput,
  type Pain001ColumnMapping,
  type Pain001UserSettings,
} from '../src/convert/csvToPain001.js';
import {
  PAIN008_COLUMN_ROLES,
  autoDetectPain008Mapping,
  buildPain008FromCsv,
  convertCsvToPain008,
  defaultPain008Settings,
  detectPain008DecimalSeparator,
  pain008LooksLikeHeaderRow,
  validatePain008Settings,
  type Pain008BuildInput,
  type Pain008ColumnMapping,
  type Pain008UserSettings,
} from '../src/convert/csvToPain008.js';
import { detectDecimalSeparator, parseCsvDate, parseEuroAmountToCents, parseSepa, sepaAutoMessageId, sepaCreationDateTime } from '../src/sepa/index.js';
import { SAMPLE_CREDITOR_ID, SAMPLE_IBANS, SAMPLE_SEPA_NOW, samplePain001Csv, samplePain001Settings, samplePain008Csv, samplePain008Settings } from '../src/sepa/samples.js';
import { SEPA_TODAY } from './sepa-helpers.js';

const NOW = { date: SEPA_TODAY, time: '09:30:00' };

/* ------------------------------- pain.001 ------------------------------- */

const M1: Pain001ColumnMapping = { name: 0, iban: 1, amount: 2, bic: 3, reference: 4, endToEndId: 5 };

function s1(overrides: Partial<Pain001UserSettings> = {}): Pain001UserSettings {
  return { ...defaultPain001Settings(), debtorName: 'Example Company GmbH', debtorIban: SAMPLE_IBANS.own, debtorBic: 'EXMPDEM0XXX', requestedExecutionDate: '2030-01-15', ...overrides };
}

function in1(rows: string[][], overrides: Partial<Pain001BuildInput> = {}): Pain001BuildInput {
  return { rows, mapping: M1, settings: s1(), now: NOW, ...overrides };
}

const GOOD1 = ['Alex Example', SAMPLE_IBANS.de1, '1500.00', 'EXMPDEM0', 'Invoice 1001', 'E2E-0001'];
const row1 = (changes: Partial<Record<keyof typeof COL1, string>>): string[] => {
  const r = [...GOOD1];
  for (const [k, v] of Object.entries(changes)) r[COL1[k as keyof typeof COL1]] = v!;
  return r;
};
const COL1 = { name: 0, iban: 1, amount: 2, bic: 3, reference: 4, endToEndId: 5 } as const;

describe('euro amount parsing', () => {
  const ok = (input: string, sep: '.' | ',', cents: number): void => expect(parseEuroAmountToCents(input, sep), `${input} (${sep})`).toEqual({ ok: true, cents });
  const bad = (input: string, sep: '.' | ',', pattern: RegExp): void => {
    const r = parseEuroAmountToCents(input, sep);
    expect(r.ok, `${input} (${sep})`).toBe(false);
    if (!r.ok) expect(r.error).toMatch(pattern);
  };

  it('reads amounts with a decimal point', () => {
    ok('1500.00', '.', 150000);
    ok('1500', '.', 150000);
    ok('0.01', '.', 1);
    ok('.5', '.', 50);
    ok('12.3', '.', 1230);
    ok('1,234,567.89', '.', 123456789);
    ok('1,234', '.', 123400);
    ok('1 234.50', '.', 123450);
    ok("1'234.50", '.', 123450);
    ok('€ 12.50', '.', 1250);
    ok('12.50 EUR', '.', 1250);
    ok('EUR12.50', '.', 1250);
    ok('0007.10', '.', 710);
    ok('999999999.99', '.', 99_999_999_999);
  });

  it('reads amounts with a decimal comma', () => {
    ok('1500,00', ',', 150000);
    ok('1.234.567,89', ',', 123456789);
    ok('1.234', ',', 123400);
    ok('0,5', ',', 50);
    ok('1 234,50', ',', 123450);
    ok('12,50 €', ',', 1250);
  });

  it('rejects what does not fit the chosen separator instead of guessing', () => {
    bad('1,5', '.', /uses "," as the decimal separator/);
    bad('1500,00', '.', /uses "," as the decimal separator/);
    bad('1.5', ',', /uses "\." as the decimal separator/);
    bad('1.234', '.', /three digits after the "\."/);
    bad('1,234', ',', /three digits after the ","/);
    bad('1.234,56', '.', /"," after the decimal point/);
    bad('1,234.56', ',', /"\." after the decimal comma/);
    bad('1.2.3', '.', /more than one decimal point/);
    bad('12,34,56', '.', /not valid thousands separators/);
    bad('1.2345', '.', /more than two decimal places/);
  });

  it('rejects everything that is not a plain positive amount', () => {
    bad('', '.', /empty/);
    bad('€', '.', /empty/);
    bad('-5.00', '.', /Negative/);
    bad('(5.00)', '.', /Negative/);
    bad('5.00-', '.', /Negative/);
    bad('+5.00', '.', /plus sign/);
    bad('1.2E+05', '.', /scientific notation/);
    bad('abc', '.', /not a number/);
    bad('12.50 USD', '.', /not a number/);
    bad('$12.50', '.', /not a number/);
    bad('5.', '.', /ends with a decimal point/);
    bad('1000000000.00', '.', /exceeds 999,999,999\.99/);
    bad('99999999999999999999', '.', /exceeds/);
  });

  it('guesses the decimal separator of a column', () => {
    expect(detectDecimalSeparator(['1500,00', '12,5', '1.234,56'])).toBe(',');
    expect(detectDecimalSeparator(['1500.00', '1,234.56'])).toBe('.');
    expect(detectDecimalSeparator(['1500', '20'])).toBe('.');
    expect(detectDecimalSeparator(['1,50', '2.50'])).toBe('.');
    expect(detectDecimalSeparator(['12,50 €'])).toBe(',');
    expect(detectDecimalSeparator([])).toBe('.');
    expect(detectPain001DecimalSeparator([['a', 'b', '12,50']], M1)).toBe(',');
    expect(detectPain001DecimalSeparator([['a', 'b', '12,50']], {})).toBe('.');
    expect(detectPain008DecimalSeparator([['a', 'b', '12,50']], { amount: 2 })).toBe(',');
  });
});

describe('CSV dates and identifiers', () => {
  it('reads ISO and dotted dates only', () => {
    expect(parseCsvDate('2030-01-15')).toBe('2030-01-15');
    expect(parseCsvDate(' 15.01.2030 ')).toBe('2030-01-15');
    expect(parseCsvDate('5.1.2030')).toBe('2030-01-05');
    expect(parseCsvDate('29.02.2028')).toBe('2028-02-29');
    for (const bad of ['', '01/15/2030', '15/01/2030', '30.02.2030', '15.13.2030', '2030-1-5', '15.01.30', 'tomorrow', '45000']) expect(parseCsvDate(bad), bad).toBeNull();
  });

  it('builds the creation time and a message id from the clock passed in', () => {
    expect(sepaCreationDateTime(NOW)).toBe('2030-01-14T09:30:00');
    expect(sepaCreationDateTime({ date: SEPA_TODAY })).toBe('2030-01-14T00:00:00');
    expect(sepaCreationDateTime({ date: SEPA_TODAY, time: '25:99' })).toBe('2030-01-14T00:00:00');
    expect(sepaAutoMessageId(NOW)).toBe('MSG-20300114-093000');
  });
});

describe('pain.001 column mapping', () => {
  it('detects the columns of the sample and of headers in other languages', () => {
    expect(autoDetectPain001Mapping(['Name', 'IBAN', 'BIC', 'Amount', 'Reference', 'End To End Id'])).toEqual({ name: 0, iban: 1, bic: 2, amount: 3, reference: 4, endToEndId: 5 });
    expect(autoDetectPain001Mapping(['Empfänger', 'IBAN', 'Betrag', 'Verwendungszweck'])).toEqual({ name: 0, iban: 1, amount: 2, reference: 3 });
    expect(autoDetectPain001Mapping(['Bénéficiaire', 'Compte', 'Montant', 'Libellé'])).toEqual({ name: 0, iban: 1, amount: 2, reference: 3 });
    expect(autoDetectPain001Mapping(['Employee Name', 'Employee IBAN', 'Net Amount (EUR)', 'Swift code', 'Street', 'Postcode', 'City', 'Country', 'Purpose Code', 'Execution date'])).toEqual({
      name: 0, iban: 1, amount: 2, bic: 3, street: 4, postcode: 5, town: 6, country: 7, purposeCode: 8, executionDate: 9,
    });
    expect(autoDetectPain001Mapping(['a', 'b', 'c'])).toEqual({});
    expect(autoDetectPain001Mapping([])).toEqual({});
  });

  it('uses each column once', () => {
    const m = autoDetectPain001Mapping(['IBAN', 'IBAN', 'Name', 'Name']);
    const used = Object.values(m);
    expect(new Set(used).size).toBe(used.length);
    expect(m).toMatchObject({ iban: 0, name: 2 });
  });

  it('tells a header row from a data row', () => {
    expect(pain001LooksLikeHeaderRow(['Name', 'IBAN', 'Amount'])).toBe(true);
    expect(pain001LooksLikeHeaderRow(GOOD1)).toBe(false);
    expect(pain001LooksLikeHeaderRow(['Alex', 'x', '12,50'])).toBe(false);
    expect(pain001LooksLikeHeaderRow(['Alex', 'DE89 3704 0044 0532 0130 00', 'x'])).toBe(false);
    expect(pain001LooksLikeHeaderRow([])).toBe(false);
    expect(pain008LooksLikeHeaderRow(['Name', 'IBAN', 'Mandate'])).toBe(true);
    expect(pain008LooksLikeHeaderRow(['Alex', SAMPLE_IBANS.de1, '49.90'])).toBe(false);
  });

  it('describes every role', () => {
    expect(PAIN001_COLUMN_ROLES.filter((r) => r.required).map((r) => r.role)).toEqual(['name', 'iban', 'amount']);
    expect(PAIN008_COLUMN_ROLES.filter((r) => r.required).map((r) => r.role)).toEqual(['name', 'iban', 'amount', 'mandateId', 'mandateDate']);
    for (const r of [...PAIN001_COLUMN_ROLES, ...PAIN008_COLUMN_ROLES]) {
      expect(r.help.length).toBeGreaterThan(10);
      expect(r.synonyms.length).toBeGreaterThan(0);
      for (const syn of r.synonyms) expect(syn).toMatch(/^[a-z0-9]+$/);
    }
  });
});

describe('pain.001 settings', () => {
  const issues = (overrides: Partial<Pain001UserSettings>): [string, string][] => validatePain001Settings(s1(overrides), SEPA_TODAY).map((i) => [i.field, i.severity]);

  it('accepts complete settings', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ debtorBic: '', debtorIban: SAMPLE_IBANS.own.replace(/(.{4})/g, '$1 ').toLowerCase(), messageId: 'PAYROLL-2030-01', categoryPurpose: 'SALA' })).toEqual([]);
  });

  it('reports what is missing from empty settings', () => {
    expect(validatePain001Settings(defaultPain001Settings(), SEPA_TODAY).map((i) => i.field)).toEqual(['debtorName', 'debtorIban', 'requestedExecutionDate']);
  });

  it('reports each bad value', () => {
    expect(issues({ debtorName: 'N'.repeat(71) })).toEqual([['debtorName', 'error']]);
    expect(issues({ debtorName: 'Müller GmbH' })).toEqual([['debtorName', 'warning']]);
    expect(issues({ debtorIban: 'DE00999999990000001234' })).toEqual([['debtorIban', 'error']]);
    expect(issues({ debtorIban: SAMPLE_IBANS.own.slice(0, -1) })).toEqual([['debtorIban', 'error']]);
    expect(issues({ debtorIban: 'hello' })).toEqual([['debtorIban', 'error']]);
    expect(issues({ debtorBic: 'BANK' })).toEqual([['debtorBic', 'error']]);
    expect(issues({ initiatingPartyName: 'N'.repeat(71) })).toEqual([['initiatingPartyName', 'error']]);
    expect(issues({ requestedExecutionDate: '15.01.2030' })).toEqual([['requestedExecutionDate', 'error']]);
    expect(issues({ requestedExecutionDate: '2030-01-11' })).toEqual([['requestedExecutionDate', 'warning']]);
    expect(issues({ requestedExecutionDate: '2030-01-19' })).toEqual([['requestedExecutionDate', 'warning']]);
    expect(issues({ messageId: 'MSG_1' })).toEqual([['messageId', 'error']]);
    expect(issues({ messageId: '/MSG' })).toEqual([['messageId', 'error']]);
    expect(issues({ messageId: 'M'.repeat(32) })).toEqual([['messageId', 'error']]);
    expect(issues({ categoryPurpose: 'SALARY' })).toEqual([['categoryPurpose', 'error']]);
    expect(issues({ defaultReference: 'R'.repeat(141) })).toEqual([['defaultReference', 'error']]);
    expect(issues({ version: 'pain.001.001.03' })).toEqual([['version', 'warning']]);
    expect(issues({ version: 'pain.001.001.03', debtorBic: 'EX12DEM0' })).toEqual([['version', 'warning'], ['debtorBic', 'error']]);
    // @ts-expect-error: wrong version on purpose
    expect(issues({ version: 'pain.001.001.11' })).toEqual([['version', 'error']]);
  });
});

describe('CSV -> pain.001', () => {
  it('converts the sample CSV into a file with no errors and no warnings', () => {
    const parsed = parseDelimited(samplePain001Csv());
    const mapping = autoDetectPain001Mapping(parsed.rows[0]!);
    const result = convertCsvToPain001({ rows: parsed.rows.slice(1), rowLines: parsed.rowLines.slice(1), mapping, settings: samplePain001Settings(), now: SAMPLE_SEPA_NOW });
    expect(result.settingIssues).toEqual([]);
    expect(result.rowIssues).toEqual([]);
    expect(result.mappingErrors).toEqual([]);
    expect(result.generatorErrors).toEqual([]);
    expect(result).toMatchObject({ entryCount: 8, paymentCount: 1, totalCents: 1442107 });
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(result.validation!.summary).toMatchObject({ transactionCount: 8, total: '14421.07', messageId: 'SAMPLE-20300114-0001' });
  });

  it('builds the expected specification', () => {
    const built = buildPain001FromCsv(in1([GOOD1, row1({ name: 'Blake Sample', iban: SAMPLE_IBANS.fr, amount: '0.99', bic: '', reference: '', endToEndId: '' })]));
    expect(built.spec).toEqual({
      version: 'pain.001.001.09',
      messageId: 'MSG-20300114-093000',
      creationDateTime: '2030-01-14T09:30:00',
      initiatingPartyName: 'Example Company GmbH',
      payments: [
        {
          paymentInfoId: 'MSG-20300114-093000-1',
          requestedExecutionDate: '2030-01-15',
          debtorName: 'Example Company GmbH',
          debtorIban: SAMPLE_IBANS.own,
          debtorBic: 'EXMPDEM0XXX',
          transactions: [
            { endToEndId: 'E2E-0001', amountCents: 150000, creditorName: 'Alex Example', creditorIban: SAMPLE_IBANS.de1, creditorBic: 'EXMPDEM0', remittance: 'Invoice 1001' },
            { endToEndId: 'NOTPROVIDED', amountCents: 99, creditorName: 'Blake Sample', creditorIban: SAMPLE_IBANS.fr },
          ],
        },
      ],
    });
    expect(built).toMatchObject({ entryCount: 2, paymentCount: 1, totalCents: 150099 });
  });

  for (const version of ['pain.001.001.09', 'pain.001.001.03'] as const) {
    it(`writes ${version} that passes the validator`, () => {
      const result = convertCsvToPain001(in1([GOOD1], { settings: s1({ version, batchBooking: 'false', categoryPurpose: 'sala', debtorBic: '', initiatingPartyName: 'Payroll Office' }) }));
      expect(result.text).toContain(`xsd:${version}"`);
      expect(result.text).toContain('<BtchBookg>false</BtchBookg>');
      expect(result.text).toContain('<Cd>SALA</Cd>');
      expect(result.text).toContain('<Id>NOTPROVIDED</Id>');
      expect(result.text).toContain('<Nm>Payroll Office</Nm>');
      expect(result.validation!.counts.error).toBe(0);
    });
  }

  it('normalises IBANs and BICs', () => {
    const built = buildPain001FromCsv(in1([row1({ iban: ` ${SAMPLE_IBANS.de1.toLowerCase().replace(/(.{4})/g, '$1 ')}`, bic: 'exmp dem0' })]));
    expect(built.rowIssues).toEqual([]);
    expect(built.spec!.payments[0]!.transactions[0]).toMatchObject({ creditorIban: SAMPLE_IBANS.de1, creditorBic: 'EXMPDEM0' });
  });

  it('reports IBAN problems precisely', () => {
    const cases: [string, RegExp][] = [
      ['', /IBAN is missing/],
      ['12345678', /not an IBAN/],
      [SAMPLE_IBANS.de1.slice(0, -1), /has 21 characters; an IBAN of country DE has 22/],
      [`${SAMPLE_IBANS.de1.slice(0, -1)}${SAMPLE_IBANS.de1.endsWith('5') ? '6' : '5'}`, /check digits that do not match/],
      ['XX12345678901234', /check digits|not an IBAN country code/],
      ['8.90E+21', /scientific notation/],
    ];
    for (const [iban, pattern] of cases) {
      const built = buildPain001FromCsv(in1([row1({ iban })]));
      expect(built.spec, iban).toBeNull();
      expect(built.rowIssues.map((i) => [i.column, i.severity]), iban).toEqual([['iban', 'error']]);
      expect(built.rowIssues[0]!.message).toMatch(pattern);
    }
  });

  it('warns about an IBAN outside the SEPA countries but still converts', () => {
    const result = convertCsvToPain001(in1([row1({ iban: 'TR330006100519786457841326' })]));
    expect(result.rowIssues.map((i) => [i.column, i.severity])).toEqual([['iban', 'warning']]);
    expect(result.validation!.findings.map((f) => f.code)).toContain('IBAN_COUNTRY_NOT_SEPA');
    expect(result.validation!.counts.error).toBe(0);
  });

  it('reports row problems with row number, source line and column', () => {
    const built = buildPain001FromCsv(in1([GOOD1, row1({ name: '', amount: '0', bic: 'NOPE', endToEndId: 'X'.repeat(36), reference: 'R'.repeat(141) })], { rowLines: [2, 7] }));
    expect(built.spec).toBeNull();
    expect(built.rowIssues.map((i) => [i.row, i.sourceLine, i.column, i.severity])).toEqual([
      [2, 7, 'name', 'error'],
      [2, 7, 'bic', 'error'],
      [2, 7, 'amount', 'error'],
      [2, 7, 'reference', 'error'],
      [2, 7, 'endToEndId', 'error'],
    ]);
    expect(built.entryCount).toBe(1);
  });

  it('replaces special characters when asked, and shows the result', () => {
    const rows = [row1({ name: 'Müller & Söhne GmbH', reference: 'Rechnung Nr. 17 – März', endToEndId: 'E2E_0001' })];
    const on = convertCsvToPain001(in1(rows));
    expect(on.rowIssues.map((i) => [i.column, i.severity])).toEqual([['name', 'warning'], ['reference', 'warning'], ['endToEndId', 'warning']]);
    expect(on.rowIssues[0]!.message).toContain('"Muller + Sohne GmbH"');
    expect(on.spec!.payments[0]!.transactions[0]).toMatchObject({ creditorName: 'Muller + Sohne GmbH', remittance: 'Rechnung Nr. 17 - Marz', endToEndId: 'E2E-0001' });
    expect(on.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });

    const off = convertCsvToPain001(in1([row1({ name: 'Müller & Söhne GmbH' })], { settings: s1({ transliterate: false }) }));
    expect(off.rowIssues.map((i) => [i.column, i.severity])).toEqual([['name', 'warning']]);
    expect(off.text).toContain('<Nm>Müller &amp; Söhne GmbH</Nm>');
    expect(off.validation!.counts.error).toBe(0);
    expect(off.validation!.findings.map((f) => f.code)).toContain('TEXT_CHARACTERS');

    const idOff = buildPain001FromCsv(in1(rows, { settings: s1({ transliterate: false }) }));
    expect(idOff.rowIssues.filter((i) => i.severity === 'error').map((i) => i.column)).toEqual(['endToEndId']);
  });

  it('shortens a long name with a warning and never shortens references', () => {
    const long = `${'Very Long Company Name '.repeat(4)}Ltd`;
    const built = buildPain001FromCsv(in1([row1({ name: long })]));
    expect(built.rowIssues.map((i) => [i.column, i.severity])).toEqual([['name', 'warning']]);
    expect(built.spec!.payments[0]!.transactions[0]!.creditorName).toHaveLength(70);
    expect(built.rowIssues[0]!.message).toContain('is 95 characters and will be shortened to 70');
    expect(long.startsWith(built.spec!.payments[0]!.transactions[0]!.creditorName)).toBe(true);
  });

  it('rejects identifiers with bad slashes', () => {
    for (const endToEndId of ['/E2E', 'E2E/', 'E2E//1']) {
      const built = buildPain001FromCsv(in1([row1({ endToEndId })]));
      expect(built.rowIssues.map((i) => [i.column, i.severity]), endToEndId).toEqual([['endToEndId', 'error']]);
    }
  });

  it('reads amounts with the chosen decimal separator', () => {
    const comma = buildPain001FromCsv(in1([row1({ amount: '1.500,00' }), row1({ amount: '12,5', endToEndId: 'E2' })], { settings: s1({ decimalSeparator: ',' }) }));
    expect(comma.rowIssues).toEqual([]);
    expect(comma.totalCents).toBe(151250);
    const wrong = buildPain001FromCsv(in1([row1({ amount: '1.500,00' })]));
    expect(wrong.rowIssues.map((i) => [i.column, i.severity])).toEqual([['amount', 'error']]);
  });

  it('uses the default remittance text for rows without their own', () => {
    const built = buildPain001FromCsv(in1([row1({ reference: '' }), row1({ endToEndId: 'E2' })], { settings: s1({ defaultReference: 'Salary January' }) }));
    expect(built.spec!.payments[0]!.transactions.map((t) => t.remittance)).toEqual(['Salary January', 'Invoice 1001']);
    const noColumn = buildPain001FromCsv(in1([GOOD1], { mapping: { name: 0, iban: 1, amount: 2 } }));
    expect(noColumn.spec!.payments[0]!.transactions[0]).toEqual({ endToEndId: 'NOTPROVIDED', amountCents: 150000, creditorName: 'Alex Example', creditorIban: SAMPLE_IBANS.de1 });
  });

  it('puts rows with different execution dates into separate payment blocks, earliest first', () => {
    const mapping: Pain001ColumnMapping = { ...M1, executionDate: 6 };
    const rows = [[...GOOD1, '2030-01-17'], [...row1({ endToEndId: 'E2' }), ''], [...row1({ endToEndId: 'E3' }), '16.01.2030'], [...row1({ endToEndId: 'E4' }), '2030-01-17']];
    const result = convertCsvToPain001(in1(rows, { mapping }));
    expect(result.paymentCount).toBe(3);
    expect(result.spec!.payments.map((p) => [p.paymentInfoId, p.requestedExecutionDate, p.transactions.map((t) => t.endToEndId)])).toEqual([
      ['MSG-20300114-093000-1', '2030-01-15', ['E2']],
      ['MSG-20300114-093000-2', '2030-01-16', ['E3']],
      ['MSG-20300114-093000-3', '2030-01-17', ['E2E-0001', 'E4']],
    ]);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary.payments.map((p) => p.transactionCount)).toEqual([1, 1, 2]);
    const bad = buildPain001FromCsv(in1([[...GOOD1, '01/17/2030'], [...row1({ endToEndId: 'E2' }), '2030-01-12'], [...row1({ endToEndId: 'E3' }), '2030-01-19']], { mapping }));
    expect(bad.rowIssues.map((i) => [i.row, i.column, i.severity])).toEqual([[1, 'executionDate', 'error'], [2, 'executionDate', 'warning'], [3, 'executionDate', 'warning']]);
  });

  it('writes a structured address when town and country are given', () => {
    const mapping: Pain001ColumnMapping = { ...M1, street: 6, building: 7, postcode: 8, town: 9, country: 10, purposeCode: 11 };
    const result = convertCsvToPain001(in1([[...GOOD1, 'Example Street', '12a', '10115', 'Berlin', 'de', 'sala']], { mapping }));
    expect(result.rowIssues).toEqual([]);
    expect(result.spec!.payments[0]!.transactions[0]).toMatchObject({ creditorAddress: { streetName: 'Example Street', buildingNumber: '12a', postCode: '10115', townName: 'Berlin', country: 'DE' }, purposeCode: 'SALA' });
    expect(result.text).toMatch(/<PstlAdr>\s*<StrtNm>Example Street<\/StrtNm>\s*<BldgNb>12a<\/BldgNb>\s*<PstCd>10115<\/PstCd>\s*<TwnNm>Berlin<\/TwnNm>\s*<Ctry>DE<\/Ctry>\s*<\/PstlAdr>/);
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
    const missingTown = buildPain001FromCsv(in1([[...GOOD1, 'Example Street', '', '', '', 'DE', '']], { mapping }));
    expect(missingTown.rowIssues.map((i) => [i.column, i.severity])).toEqual([['town', 'error']]);
    const badCountry = buildPain001FromCsv(in1([[...GOOD1, '', '', '', 'Berlin', 'Germany', 'TOOLONG']], { mapping }));
    expect(badCountry.rowIssues.map((i) => [i.column, i.severity])).toEqual([['purposeCode', 'error'], ['country', 'error']]);
  });

  it('reports mapping problems', () => {
    expect(buildPain001FromCsv(in1([GOOD1], { mapping: {} })).mappingErrors).toEqual(['Choose which column contains the payee name.', 'Choose which column contains the IBAN.', 'Choose which column contains the amount.']);
    expect(buildPain001FromCsv(in1([GOOD1], { mapping: { name: 0, iban: 1, amount: 1 } })).mappingErrors).toEqual(['The same column is selected for more than one field.']);
    expect(buildPain001FromCsv(in1([])).mappingErrors).toEqual(['There are no data rows.']);
    expect(convertCsvToPain001(in1([])).text).toBeNull();
  });

  it('does not build a file when a setting is wrong', () => {
    const result = convertCsvToPain001(in1([GOOD1], { settings: s1({ debtorIban: '' }) }));
    expect(result).toMatchObject({ spec: null, text: null, validation: null, entryCount: 1 });
    expect(result.settingIssues.map((i) => i.field)).toEqual(['debtorIban']);
  });

  it('handles short rows, extra cells and odd input without throwing', () => {
    const rows = [[], ['only a name'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ['\u0000', '�', 'NaN', '<x>', '&amp;', '"'], GOOD1];
    const built = buildPain001FromCsv(in1(rows));
    expect(built.spec).toBeNull();
    expect(built.entryCount).toBe(1);
    expect(new Set(built.rowIssues.map((i) => i.row))).toEqual(new Set([1, 2, 3, 4]));
  });

  it('escapes CSV content so that it cannot add elements to the file', () => {
    const result = convertCsvToPain001(in1([row1({ name: '</Nm><Evil>x</Evil><Nm>', reference: ']]><!-- x -->' })], { settings: s1({ transliterate: false }) }));
    expect(result.text).not.toContain('<Evil>');
    expect(result.text).toContain('&lt;/Nm&gt;&lt;Evil&gt;x&lt;/Evil&gt;&lt;Nm&gt;');
    expect(parseSepa(result.text!).payments[0]!.transactions[0]!.counterparty.name).toBe('</Nm><Evil>x</Evil><Nm>');
    expect(result.validation!.counts.error).toBe(0);
    const folded = convertCsvToPain001(in1([row1({ name: '</Nm><Evil>x</Evil><Nm>' })]));
    expect(folded.spec!.payments[0]!.transactions[0]!.creditorName).toBe('./Nm..Evil.x./Evil..Nm.');
  });

  it('converts 10,000 rows', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => row1({ name: `Payee ${i}`, amount: `${1 + (i % 500)}.${String(i % 100).padStart(2, '0')}`, endToEndId: `E2E-${i}` }));
    const started = Date.now();
    const result = convertCsvToPain001(in1(rows));
    expect(Date.now() - started).toBeLessThan(8000);
    expect(result.entryCount).toBe(10_000);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary.totalCents).toBe(result.totalCents);
  });
});

/* ------------------------------- pain.008 ------------------------------- */

const M8: Pain008ColumnMapping = { name: 0, iban: 1, amount: 2, mandateId: 3, mandateDate: 4, bic: 5, sequenceType: 6, collectionDate: 7, reference: 8, endToEndId: 9 };
const COL8 = { name: 0, iban: 1, amount: 2, mandateId: 3, mandateDate: 4, bic: 5, sequenceType: 6, collectionDate: 7, reference: 8, endToEndId: 9 } as const;
const GOOD8 = ['Alex Example', SAMPLE_IBANS.de1, '49.90', 'MANDATE-0001', '2029-03-01', 'EXMPDEM0', '', '', 'Fee January', 'FEE-0001'];
const row8 = (changes: Partial<Record<keyof typeof COL8, string>>): string[] => {
  const r = [...GOOD8];
  for (const [k, v] of Object.entries(changes)) r[COL8[k as keyof typeof COL8]] = v!;
  return r;
};

function s8(overrides: Partial<Pain008UserSettings> = {}): Pain008UserSettings {
  return { ...defaultPain008Settings(), creditorName: 'Example Sports Club', creditorIban: SAMPLE_IBANS.own, creditorBic: 'EXMPDEM0XXX', creditorId: SAMPLE_CREDITOR_ID, collectionDate: '2030-01-22', ...overrides };
}

function in8(rows: string[][], overrides: Partial<Pain008BuildInput> = {}): Pain008BuildInput {
  return { rows, mapping: M8, settings: s8(), now: NOW, ...overrides };
}

describe('pain.008 settings and mapping', () => {
  const issues = (overrides: Partial<Pain008UserSettings>): [string, string][] => validatePain008Settings(s8(overrides), SEPA_TODAY).map((i) => [i.field, i.severity]);

  it('detects the columns of the sample and of other headers', () => {
    expect(autoDetectPain008Mapping(['Name', 'IBAN', 'Amount', 'Mandate Id', 'Mandate Date', 'Sequence Type', 'Reference', 'End To End Id'])).toEqual({ name: 0, iban: 1, amount: 2, mandateId: 3, mandateDate: 4, sequenceType: 5, reference: 6, endToEndId: 7 });
    expect(autoDetectPain008Mapping(['Mitglied', 'IBAN', 'BIC', 'Beitrag', 'Mandatsreferenz', 'Mandatsdatum', 'Fälligkeit', 'Verwendungszweck'])).toEqual({
      name: 0, iban: 1, bic: 2, amount: 3, mandateId: 4, mandateDate: 5, collectionDate: 6, reference: 7,
    });
    expect(autoDetectPain008Mapping(['Customer name', 'Customer IBAN', 'Amount due', 'Mandate reference no', 'Mandate signed on'])).toEqual({ name: 0, iban: 1, amount: 2, mandateId: 3, mandateDate: 4 });
  });

  it('accepts complete settings and reports what is missing from empty ones', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ creditorId: ` ${SAMPLE_CREDITOR_ID.toLowerCase().replace(/(.{4})/g, '$1 ')}`, scheme: 'B2B', sequenceType: 'OOFF', creditorBic: '' })).toEqual([]);
    expect(validatePain008Settings(defaultPain008Settings(), SEPA_TODAY).map((i) => i.field)).toEqual(['creditorName', 'creditorIban', 'creditorId', 'collectionDate']);
  });

  it('reports each bad value', () => {
    expect(issues({ creditorId: 'CLUB-1' })).toEqual([['creditorId', 'error']]);
    expect(issues({ creditorId: `${SAMPLE_CREDITOR_ID.slice(0, 2)}00${SAMPLE_CREDITOR_ID.slice(4)}` })).toEqual([['creditorId', 'error']]);
    expect(validatePain008Settings(s8({ creditorId: `${SAMPLE_CREDITOR_ID.slice(0, 2)}00${SAMPLE_CREDITOR_ID.slice(4)}` }), SEPA_TODAY)[0]!.message).toContain('check digits');
    // @ts-expect-error: wrong scheme on purpose
    expect(issues({ scheme: 'COR1' })).toEqual([['scheme', 'error']]);
    expect(issues({ sequenceType: 'RPRE' })).toEqual([['sequenceType', 'error']]);
    expect(issues({ collectionDate: '' })).toEqual([['collectionDate', 'error']]);
    expect(issues({ collectionDate: '2030-01-10' })).toEqual([['collectionDate', 'warning']]);
    expect(issues({ collectionDate: '2030-01-20' })).toEqual([['collectionDate', 'warning']]);
    expect(issues({ creditorName: '' })).toEqual([['creditorName', 'error']]);
    expect(issues({ creditorName: 'Sportverein Müller' })).toEqual([['creditorName', 'warning']]);
    expect(issues({ creditorIban: 'DE00' })).toEqual([['creditorIban', 'error']]);
    expect(issues({ creditorBic: 'X' })).toEqual([['creditorBic', 'error']]);
    expect(issues({ messageId: 'A//B' })).toEqual([['messageId', 'error']]);
    expect(issues({ version: 'pain.008.001.02' })).toEqual([['version', 'warning']]);
  });
});

describe('CSV -> pain.008', () => {
  it('converts the sample CSV into a file with no errors and no warnings', () => {
    const parsed = parseDelimited(samplePain008Csv());
    const mapping = autoDetectPain008Mapping(parsed.rows[0]!);
    const result = convertCsvToPain008({ rows: parsed.rows.slice(1), rowLines: parsed.rowLines.slice(1), mapping, settings: samplePain008Settings(), now: SAMPLE_SEPA_NOW });
    expect(result.settingIssues).toEqual([]);
    expect(result.rowIssues).toEqual([]);
    expect(result.mappingErrors).toEqual([]);
    expect(result).toMatchObject({ entryCount: 6, paymentCount: 2, totalCents: 34910 });
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(result.validation!.summary).toMatchObject({ localInstrument: 'CORE', creditorIds: [SAMPLE_CREDITOR_ID], total: '349.10' });
    expect(result.validation!.summary.payments.map((p) => [p.sequenceType, p.transactionCount, p.total])).toEqual([['FRST', 2, '149.50'], ['RCUR', 4, '199.60']]);
  });

  for (const version of ['pain.008.001.08', 'pain.008.001.02'] as const) {
    for (const scheme of ['CORE', 'B2B'] as const) {
      it(`writes ${version} (${scheme}) that passes the validator`, () => {
        const result = convertCsvToPain008(in8([GOOD8, row8({ bic: '', endToEndId: '', reference: '', mandateId: 'MANDATE-0002' })], { settings: s8({ version, scheme, creditorBic: '', batchBooking: 'true' }) }));
        expect(result.text).toContain(`xsd:${version}"`);
        expect(result.text).toContain(`<Cd>${scheme}</Cd>`);
        expect(result.text).toContain('<SeqTp>RCUR</SeqTp>');
        expect(result.text).toContain(`<Id>${SAMPLE_CREDITOR_ID}</Id>`);
        expect(result.text!.match(/<Id>NOTPROVIDED<\/Id>/g)).toHaveLength(2);
        expect(result.validation!.counts.error).toBe(0);
        expect(result.validation!.findings.filter((f) => f.severity === 'warning').map((f) => f.code)).toEqual(version === 'pain.008.001.02' ? ['LEGACY_VERSION'] : []);
      });
    }
  }

  it('groups rows by collection date and sequence type', () => {
    const rows = [
      row8({ endToEndId: 'A', sequenceType: 'rcur' }),
      row8({ endToEndId: 'B', sequenceType: 'FRST', mandateId: 'M-B' }),
      row8({ endToEndId: 'C', collectionDate: '2030-02-22', mandateId: 'M-C' }),
      row8({ endToEndId: 'D', sequenceType: 'FRST', collectionDate: '22.02.2030', mandateId: 'M-D' }),
      row8({ endToEndId: 'E', mandateId: 'M-E' }),
      row8({ endToEndId: 'F', sequenceType: 'OOFF', mandateId: 'M-F' }),
      row8({ endToEndId: 'G', sequenceType: 'FNAL', mandateId: 'M-G' }),
    ];
    const result = convertCsvToPain008(in8(rows));
    expect(result.rowIssues).toEqual([]);
    expect(result.spec!.payments.map((p) => [p.paymentInfoId.slice(-2), p.collectionDate, p.sequenceType, p.transactions.map((t) => t.endToEndId).join('')])).toEqual([
      ['-1', '2030-01-22', 'FRST', 'B'],
      ['-2', '2030-01-22', 'RCUR', 'AE'],
      ['-3', '2030-01-22', 'FNAL', 'G'],
      ['-4', '2030-01-22', 'OOFF', 'F'],
      ['-5', '2030-02-22', 'FRST', 'D'],
      ['-6', '2030-02-22', 'RCUR', 'C'],
    ]);
    expect(result.validation!.counts.error).toBe(0);
    expect(result.validation!.summary.transactionCount).toBe(7);
  });

  it('requires the mandate reference and signature date', () => {
    const built = buildPain008FromCsv(in8([row8({ mandateId: '', mandateDate: '' }), row8({ mandateId: 'M_1', mandateDate: '01/03/2029' }), row8({ mandateId: 'M'.repeat(36), mandateDate: '2030-01-15' }), row8({ mandateId: 'M/', mandateDate: '2030-01-14' })]));
    expect(built.spec).toBeNull();
    expect(built.rowIssues.map((i) => [i.row, i.column, i.severity])).toEqual([
      [1, 'mandateId', 'error'],
      [1, 'mandateDate', 'error'],
      [2, 'mandateId', 'error'],
      [2, 'mandateDate', 'error'],
      [3, 'mandateId', 'error'],
      [3, 'mandateDate', 'error'],
      [4, 'mandateId', 'error'],
    ]);
    expect(built.rowIssues[5]!.message).toContain('in the future');
    expect(buildPain008FromCsv(in8([GOOD8], { mapping: { name: 0, iban: 1, amount: 2 } })).mappingErrors).toEqual(['Choose which column contains the mandate reference.', 'Choose which column contains the mandate signature date.']);
  });

  it('never rewrites a mandate reference', () => {
    const built = buildPain008FromCsv(in8([row8({ mandateId: 'MÄNDAT-1' })]));
    expect(built.rowIssues.map((i) => [i.column, i.severity])).toEqual([['mandateId', 'error']]);
  });

  it('reports other row problems', () => {
    const built = buildPain008FromCsv(in8([row8({ name: '', iban: 'nope', amount: '-5', bic: '123', sequenceType: 'FIRST', collectionDate: 'soon' })]));
    expect(built.rowIssues.map((i) => [i.column, i.severity])).toEqual([['name', 'error'], ['iban', 'error'], ['bic', 'error'], ['amount', 'error'], ['sequenceType', 'error'], ['collectionDate', 'error']]);
    const warn = buildPain008FromCsv(in8([row8({ collectionDate: '2030-01-12' }), row8({ collectionDate: '2030-01-10', mandateId: 'M-2' })]));
    expect(warn.rowIssues.map((i) => [i.row, i.column, i.severity])).toEqual([[1, 'collectionDate', 'warning'], [2, 'collectionDate', 'warning']]);
    expect(warn.spec).not.toBeNull();
  });

  it('transliterates names and remittance text but keeps the amount exact', () => {
    const result = convertCsvToPain008(in8([row8({ name: 'Jürgen Größe', reference: 'Beitrag für Januar', amount: '0,07' })], { settings: s8({ decimalSeparator: ',', creditorName: 'Sportverein Müller e.V.' }) }));
    expect(result.spec!.payments[0]).toMatchObject({ creditorName: 'Sportverein Muller e.V.' });
    expect(result.spec!.payments[0]!.transactions[0]).toMatchObject({ debtorName: 'Jurgen Grosse', remittance: 'Beitrag fur Januar', amountCents: 7 });
    expect(result.spec!.initiatingPartyName).toBe('Sportverein Muller e.V.');
    expect(result.text).toContain('<InstdAmt Ccy="EUR">0.07</InstdAmt>');
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
  });

  it('does not build a file without a valid creditor identifier', () => {
    const result = convertCsvToPain008(in8([GOOD8], { settings: s8({ creditorId: '' }) }));
    expect(result).toMatchObject({ spec: null, text: null, validation: null });
    expect(result.settingIssues.map((i) => i.field)).toEqual(['creditorId']);
  });

  it('handles odd rows without throwing', () => {
    const built = buildPain008FromCsv(in8([[], ['x'], ['\u0000', '', '', '', '', '', '', '', '', '', 'extra', 'cells']]));
    expect(built.spec).toBeNull();
    expect(built.entryCount).toBe(0);
    expect(convertCsvToPain008(in8([])).mappingErrors).toEqual(['There are no data rows.']);
  });

  it('converts 10,000 rows', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => row8({ name: `Member ${i}`, mandateId: `MANDATE-${i}`, endToEndId: `FEE-${i}`, sequenceType: i % 10 === 0 ? 'FRST' : 'RCUR' }));
    const started = Date.now();
    const result = convertCsvToPain008(in8(rows));
    expect(Date.now() - started).toBeLessThan(8000);
    expect(result).toMatchObject({ entryCount: 10_000, paymentCount: 2, totalCents: 49_900_000 });
    expect(result.validation!.counts.error).toBe(0);
  });
});
