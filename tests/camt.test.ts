import { describe, expect, it } from 'vitest';
import {
  CAMT_BALANCE_TYPES,
  CAMT_CSV_COLUMNS,
  CAMT_ENTRY_FIELDS,
  CAMT_FIELDS,
  CAMT_FIELDS_BY_LEVEL,
  CAMT_MESSAGES,
  CAMT_NAMESPACE_PATTERN,
  CAMT_TRANSACTION_FIELDS,
  camtDatePart,
  camtNamespace,
  camtRowToCsvCells,
  camtToCsv,
  camtToRows,
  camtVerdictText,
  decodeCamtBytes,
  formatCamtUnits,
  formatCamtUnitsGrouped,
  getCamtBalanceType,
  getCamtEntryStatus,
  getCamtField,
  getCamtMessage,
  getCamtMessageByRoot,
  isCamtCreditDebit,
  isCamtCurrencyCode,
  isCamtFieldRequired,
  isCamtIbanShape,
  isCamtPathAbsentInVersion,
  isIbanChecksumValid,
  maskCamtAccount,
  parse,
  parseCamt,
  parseCamtAmount,
  parseCamtBoolean,
  parseCamtDate,
  parseCamtDateTime,
  parseCamtDecimal,
  sampleCamt052,
  sampleCamt053,
  sampleCamt053V02,
  sampleCamt053WithErrors,
  sampleCamt054,
  validate,
  validateCamt,
} from '../src/camt/index.js';
import { parseDelimited } from '../src/csv/csv.js';
import { V02, V08, bal, codes, drop, find, has, mini, ntry, onlyError, swap, swapAll } from './camt-helpers.js';

/* ------------------------------------------------------------------ */
describe('CAMT grammar definitions', () => {
  it('defines the three messages with distinct roots and blocks', () => {
    expect(CAMT_MESSAGES.map((m) => [m.type, m.rootElement, m.blockElement])).toEqual([
      ['camt.052', 'BkToCstmrAcctRpt', 'Rpt'],
      ['camt.053', 'BkToCstmrStmt', 'Stmt'],
      ['camt.054', 'BkToCstmrDbtCdtNtfctn', 'Ntfctn'],
    ]);
    expect(getCamtMessage('camt.054')!.hasBalances).toBe(false);
    expect(getCamtMessage('camt.053')!.balanceRequired).toBe(true);
    expect(getCamtMessage('camt.052')!.balanceRequired).toBe(false);
    expect(getCamtMessage('pain.001')).toBeNull();
    expect(getCamtMessageByRoot('BkToCstmrStmt')!.type).toBe('camt.053');
    expect(getCamtMessageByRoot('CstmrCdtTrfInitn')).toBeNull();
  });

  it('builds and recognises namespaces', () => {
    expect(camtNamespace('camt.053', 8)).toBe('urn:iso:std:iso:20022:tech:xsd:camt.053.001.08');
    expect(CAMT_NAMESPACE_PATTERN.exec(camtNamespace('camt.052', 2))!.slice(1)).toEqual(['052', '02']);
    expect(CAMT_NAMESPACE_PATTERN.test('urn:iso:std:iso:20022:tech:xsd:pain.001.001.09')).toBe(false);
    expect(CAMT_NAMESPACE_PATTERN.test('urn:iso:std:iso:20022:tech:xsd:camt.053.001.8')).toBe(false);
  });

  it('has unique keys per level, non-empty names and well-formed paths', () => {
    for (const [level, defs] of Object.entries(CAMT_FIELDS_BY_LEVEL)) {
      const keys = defs.map((d) => d.key);
      expect(new Set(keys).size, level).toBe(keys.length);
      for (const d of defs) {
        expect(d.level).toBe(level);
        expect(d.name.length).toBeGreaterThan(2);
        expect(d.paths.length).toBeGreaterThan(0);
        expect(d.card02).not.toBe('');
        expect(d.card08).not.toBe('');
        for (const p of d.paths) {
          expect(p.path, `${level}.${d.key}`).toMatch(/^[A-Za-z]+(\/[A-Za-z0-9]+)*(\/@[A-Za-z]+)?$/);
        }
      }
    }
    expect(CAMT_FIELDS.length).toBe(Object.values(CAMT_FIELDS_BY_LEVEL).reduce((n, d) => n + d.length, 0));
  });

  it('encodes the version differences that break parsers', () => {
    const debtor = getCamtField('transaction', 'debtorName')!;
    const [pty, plain] = debtor.paths;
    expect(pty!.path).toBe('RltdPties/Dbtr/Pty/Nm');
    expect(plain!.path).toBe('RltdPties/Dbtr/Nm');
    expect(isCamtPathAbsentInVersion(pty!, 2)).toBe(true);
    expect(isCamtPathAbsentInVersion(pty!, 4)).toBe(true);
    expect(isCamtPathAbsentInVersion(pty!, 6)).toBe(false); // not compared: no claim
    expect(isCamtPathAbsentInVersion(pty!, 8)).toBe(false);
    expect(isCamtPathAbsentInVersion(plain!, 4)).toBe(false);
    expect(isCamtPathAbsentInVersion(plain!, 8)).toBe(true);
    expect(isCamtPathAbsentInVersion(plain!, 13)).toBe(true);
    expect(isCamtPathAbsentInVersion(plain!, null)).toBe(false);

    const status = CAMT_ENTRY_FIELDS.find((f) => f.key === 'status')!;
    expect(status.paths.map((p) => p.path)).toEqual(['Sts/Cd', 'Sts/Prtry', 'Sts']);

    const bic = getCamtField('statement', 'servicerBic')!;
    expect(isCamtPathAbsentInVersion(bic.paths.find((p) => p.path.endsWith('/BIC'))!, 4)).toBe(true);
    expect(isCamtPathAbsentInVersion(bic.paths.find((p) => p.path.endsWith('/BICFI'))!, 2)).toBe(true);
    expect(isCamtPathAbsentInVersion(bic.paths.find((p) => p.path.endsWith('/BICFI'))!, 4)).toBe(false);
  });

  it('knows which fields are required in which version', () => {
    const created = getCamtField('statement', 'created')!;
    expect([2, 4, 8, 13, null].map((v) => isCamtFieldRequired(created, v))).toEqual([true, true, false, false, false]);
    const txAmount = CAMT_TRANSACTION_FIELDS.find((f) => f.key === 'amount')!;
    expect([2, 4, 8].map((v) => isCamtFieldRequired(txAmount, v))).toEqual([false, true, false]);
    expect(isCamtFieldRequired(getCamtField('entry', 'amount')!, null)).toBe(true);
    expect(isCamtFieldRequired(getCamtField('entry', 'valueDate')!, 8)).toBe(false);
    expect(getCamtField('entry', 'nope')).toBeNull();
  });

  it('lists the balance and status codes', () => {
    expect(CAMT_BALANCE_TYPES.map((b) => b.code).sort()).toEqual(['CLAV', 'CLBD', 'FWAV', 'INFO', 'ITAV', 'ITBD', 'OPAV', 'OPBD', 'PRCD', 'XPCD']);
    expect(getCamtBalanceType('PRCD')!.role).toBe('opening');
    expect(getCamtBalanceType('OPBD')!.role).toBe('opening');
    expect(getCamtBalanceType('CLBD')!.role).toBe('closing');
    expect(getCamtBalanceType('XXXX')).toBeNull();
    expect(getCamtEntryStatus('PDNG')!.name).toBe('Pending');
    expect(getCamtEntryStatus('book')).toBeNull();
    expect([isCamtCreditDebit('CRDT'), isCamtCreditDebit('DBIT'), isCamtCreditDebit('crdt'), isCamtCreditDebit('')]).toEqual([true, true, false, false]);
  });
});

/* ------------------------------------------------------------------ */
describe('CAMT value formats', () => {
  it('parses decimals exactly', () => {
    const ok = (s: string): bigint | null => {
      const d = parseCamtDecimal(s);
      if (!d.ok) throw new Error(`${s} rejected`);
      return d.units;
    };
    expect(ok('0')).toBe(0n);
    expect(ok('1')).toBe(100000n);
    expect(ok('1234.56')).toBe(123456000n);
    expect(ok('0.1')).toBe(10000n);
    expect(ok('.5')).toBe(50000n);
    expect(ok('5.')).toBe(500000n);
    expect(ok('007.10')).toBe(710000n);
    expect(ok('+3.00001')).toBe(300001n);
    expect(ok('-2.5')).toBe(-250000n);
    expect(ok('-0.00')).toBe(0n);
    expect(ok(' 12.30 ')).toBe(1230000n);
    expect(ok('1.000000')).toBe(100000n); // trailing zeros are not significant
    expect(ok('1.123456')).toBeNull(); // more precise than the scale
    expect(ok('999999999999999999')).toBe(99999999999999999900000n);
  });

  it('adds 0.1 and 0.2 without floating-point error', () => {
    const a = parseCamtAmount('0.1');
    const b = parseCamtAmount('0.2');
    if (!a.ok || !b.ok) throw new Error('rejected');
    expect(formatCamtUnits(a.units + b.units)).toBe('0.30');
  });

  it('says why a decimal is not one', () => {
    const problem = (s: string): string => {
      const d = parseCamtDecimal(s);
      return d.ok ? 'ok' : d.problem;
    };
    expect(problem('')).toBe('empty');
    expect(problem('   ')).toBe('empty');
    expect(problem('1,5')).toBe('comma');
    expect(problem('1.500,00')).toBe('comma');
    expect(problem('1,500.00')).toBe('comma');
    expect(problem('1e3')).toBe('exponent');
    expect(problem('1.5E+05')).toBe('exponent');
    expect(problem('abc')).toBe('not-a-number');
    expect(problem('12 000')).toBe('not-a-number');
    expect(problem('EUR 5')).toBe('not-a-number');
    expect(problem('.')).toBe('not-a-number');
    expect(problem('1.2.3')).toBe('not-a-number');
    expect(problem('--1')).toBe('not-a-number');
    expect(problem('0x10')).toBe('not-a-number');
    expect(problem('NaN')).toBe('not-a-number');
    expect(problem('Infinity')).toBe('not-a-number');
  });

  it('applies the amount facets: not negative, 5 decimals, 18 digits', () => {
    const problem = (s: string): string => {
      const a = parseCamtAmount(s);
      return a.ok ? 'ok' : a.problem;
    };
    expect(problem('0')).toBe('ok');
    expect(problem('0.00001')).toBe('ok');
    expect(problem('1.12345')).toBe('ok');
    expect(problem('1.123450')).toBe('ok');
    expect(problem('1.123456')).toBe('too-many-decimals');
    expect(problem('-1')).toBe('negative');
    expect(problem('-0')).toBe('ok');
    expect(problem('1234567890123.12345')).toBe('ok'); // 18 digits
    expect(problem('12345678901234.12345')).toBe('too-many-digits'); // 19 digits
    expect(problem('999999999999999999')).toBe('ok');
    expect(problem('1000000000000000000')).toBe('too-many-digits');
    expect(problem('1,00')).toBe('comma');
  });

  it('formats units without rounding', () => {
    expect(formatCamtUnits(0n)).toBe('0.00');
    expect(formatCamtUnits(123456000n)).toBe('1234.56');
    expect(formatCamtUnits(100001n)).toBe('1.00001');
    expect(formatCamtUnits(-50000n)).toBe('-0.50');
    expect(formatCamtUnits(500000n, 0)).toBe('5');
    expect(formatCamtUnits(510000n, 0)).toBe('5.1');
    expect(formatCamtUnitsGrouped(123456789012345n)).toBe('1,234,567,890.12345');
    expect(formatCamtUnitsGrouped(-100000000n)).toBe('-1,000.00');
    expect(formatCamtUnitsGrouped(99900000n)).toBe('999.00');
  });

  it('checks currency codes and booleans', () => {
    expect(['EUR', 'CHF', 'eur', 'EU', 'EURO', '€', ''].map(isCamtCurrencyCode)).toEqual([true, true, false, false, false, false, false]);
    expect(['true', 'false', '1', '0', ' true ', 'TRUE', 'yes', ''].map(parseCamtBoolean)).toEqual([true, false, true, false, true, null, null, null]);
  });

  it('parses ISO dates and rejects impossible ones', () => {
    expect(parseCamtDate('2030-01-15')).toEqual({ date: '2030-01-15', time: null, offset: null });
    expect(parseCamtDate('2030-01-15Z')!.offset).toBe('Z');
    expect(parseCamtDate('2030-01-15+01:00')!.offset).toBe('+01:00');
    expect(parseCamtDate('2028-02-29')).not.toBeNull();
    expect(parseCamtDate('2100-02-29')).toBeNull();
    expect(parseCamtDate('2000-02-29')).not.toBeNull();
    for (const bad of ['2030-02-30', '2030-13-01', '2030-00-10', '2030-01-00', '2030-1-5', '15.01.2030', '15/01/2030', '20300115', '2030-01-15T10:00:00', '0000-01-01', '', '2030-01-15+25:00']) {
      expect(parseCamtDate(bad), bad).toBeNull();
    }
  });

  it('parses ISO date-times', () => {
    expect(parseCamtDateTime('2030-01-15T18:30:00')).toEqual({ date: '2030-01-15', time: '18:30:00', offset: null });
    expect(parseCamtDateTime('2030-01-15T18:30:00.123+01:00')).toEqual({ date: '2030-01-15', time: '18:30:00', offset: '+01:00' });
    expect(parseCamtDateTime('2030-01-15T18:30:00Z')!.offset).toBe('Z');
    expect(parseCamtDateTime('2030-01-15T24:00:00')).not.toBeNull();
    for (const bad of ['2030-01-15', '2030-01-15 18:30:00', '2030-01-15T25:00:00', '2030-01-15T24:00:01', '2030-01-15T18:60:00', '2030-01-15T18:30', '2030-02-30T10:00:00', '2030-01-15T18:30:00+1', '']) {
      expect(parseCamtDateTime(bad), bad).toBeNull();
    }
    expect(camtDatePart('2030-01-15T23:30:00-05:00')).toBe('2030-01-15');
    expect(camtDatePart('2030-01-15')).toBe('2030-01-15');
    expect(camtDatePart(' 15.01.2030 ')).toBe('15.01.2030');
  });

  it('checks IBAN shape and check digits', () => {
    expect(isCamtIbanShape('DE57000000000000010001')).toBe(true);
    expect(isCamtIbanShape('DE57 0000 0000 0000 0100 01')).toBe(false);
    expect(isCamtIbanShape('de57000000000000010001')).toBe(false);
    expect(isCamtIbanShape('12345')).toBe(false);
    expect(isIbanChecksumValid('DE57000000000000010001')).toBe(true);
    expect(isIbanChecksumValid('DE58000000000000010001')).toBe(false);
    expect(isIbanChecksumValid('GB82WEST12345698765432')).toBe(true); // the example IBAN of ISO 13616 documentation
    expect(isIbanChecksumValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(isIbanChecksumValid('GB82WEST12345698765433')).toBe(false);
    expect(isIbanChecksumValid('')).toBe(false);
    expect(isIbanChecksumValid('nonsense')).toBe(false);
  });

  it('masks accounts', () => {
    expect(maskCamtAccount('DE57000000000000010001')).toBe('******************0001');
    expect(maskCamtAccount('1234')).toBe('****');
    expect(maskCamtAccount('')).toBe('');
  });

  it('decodes bytes by BOM, declaration, then UTF-8 with a fallback', () => {
    const enc = new TextEncoder();
    const utf8 = decodeCamtBytes(enc.encode('<?xml version="1.0" encoding="UTF-8"?><a>é</a>'));
    expect([utf8.encoding, utf8.note, utf8.text.includes('é')]).toEqual(['utf-8', null, true]);
    const bom = decodeCamtBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('<a/>')]));
    expect(bom.text.charCodeAt(0)).toBe(0xfeff);
    expect(parseCamt(bom.text).hasBom).toBe(true);
    const latin = decodeCamtBytes(new Uint8Array([...enc.encode('<?xml version="1.0" encoding="ISO-8859-1"?><a>'), 0xe9, ...enc.encode('</a>')]));
    expect(latin.text).toContain('<a>é</a>');
    expect(latin.note).toBeNull();
    const broken = decodeCamtBytes(new Uint8Array([...enc.encode('<a>'), 0xe9, ...enc.encode('</a>')]));
    expect(broken.encoding).toBe('windows-1252');
    expect(broken.text).toBe('<a>é</a>');
    expect(broken.note).toContain('not valid UTF-8');
    const le = decodeCamtBytes(new Uint8Array([0xff, 0xfe, 0x3c, 0x00, 0x61, 0x00, 0x2f, 0x00, 0x3e, 0x00]));
    expect([le.encoding, le.text]).toEqual(['utf-16le', '<a/>']);
    const be = decodeCamtBytes(new Uint8Array([0xfe, 0xff, 0x00, 0x3c, 0x00, 0x61, 0x00, 0x2f, 0x00, 0x3e]));
    expect([be.encoding, be.text]).toEqual(['utf-16be', '<a/>']);
    expect(decodeCamtBytes(enc.encode('<?xml version="1.0" encoding="no-such-encoding"?><a/>')).encoding).toBe('utf-8');
    expect(decodeCamtBytes(new Uint8Array(0)).text).toBe('');
  });
});

/* ------------------------------------------------------------------ */
describe('parseCamt: clean input', () => {
  it('reads the version 08 sample', () => {
    const p = parseCamt(V08);
    expect(p.findings).toEqual([]);
    expect(p).toMatchObject({
      wellFormed: true,
      truncated: false,
      declaredEncoding: 'UTF-8',
      rootName: 'Document',
      namespace: 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.08',
      messageType: 'camt.053',
      detectedBy: 'namespace',
      version: '08',
      versionNumber: 8,
      versionStatus: 'reviewed',
      blockLabel: 'Statement',
    });
    expect(p.lineCount).toBe(V08.split('\n').length - 1);
    expect(p.header!.f.messageId!.text).toBe('SAMPLE-053-08-MSG-0001');
    expect(p.header!.f.pageNumber!.text).toBe('1');
    expect(p.header!.f.lastPage!.text).toBe('true');
    expect(p.statements).toHaveLength(1);
    const st = p.statements[0]!;
    expect(st.path).toBe('Document/BkToCstmrStmt/Stmt[1]');
    expect(st.f.id!.text).toBe('SAMPLE-STMT-2030-011');
    expect(st.f.accountId).toMatchObject({ text: 'DE57000000000000010001', candidate: 0, format: 'iban', path: 'Document/BkToCstmrStmt/Stmt[1]/Acct/Id/IBAN' });
    expect(st.f.servicerBic!.text).toBe('TESTDE00XXX');
    expect(st.f.accountOwner!.text).toBe('Example Trading GmbH');
    expect(st.f.summaryEntryCount!.text).toBe('5');
    expect(st.balances.map((b) => [b.f.type!.text, b.f.amount!.text, b.f.currency!.text, b.f.creditDebit!.text, b.f.date!.text])).toEqual([
      ['PRCD', '12500.00', 'EUR', 'CRDT', '2030-01-14'],
      ['CLBD', '10707.94', 'EUR', 'CRDT', '2030-01-15'],
      ['CLAV', '10707.94', 'EUR', 'CRDT', '2030-01-15'],
    ]);
    expect(st.entries.map((e) => [e.index, e.f.amount!.text, e.f.creditDebit!.text, e.f.status!.text, e.transactions.length, e.batches.length])).toEqual([
      [1, '1500.00', 'CRDT', 'BOOK', 1, 0],
      [2, '234.56', 'DBIT', 'BOOK', 1, 0],
      [3, '3000.00', 'DBIT', 'BOOK', 3, 1],
      [4, '45.00', 'DBIT', 'BOOK', 1, 0],
      [5, '12.50', 'DBIT', 'BOOK', 0, 0],
    ]);
    const e1 = st.entries[0]!;
    expect(e1.f.status).toMatchObject({ candidate: 0, path: 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/Sts/Cd' });
    expect([e1.f.domainCode!.text, e1.f.familyCode!.text, e1.f.subFamilyCode!.text, e1.f.proprietaryCode!.text, e1.f.proprietaryIssuer!.text]).toEqual(['PMNT', 'RCDT', 'ESCT', 'NTRF+166', 'DK']);
    expect(e1.hasBankTransactionCode).toBe(true);
    const t1 = e1.transactions[0]!;
    expect(t1.path).toBe('Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/NtryDtls[1]/TxDtls[1]');
    expect(t1.f.debtorName).toMatchObject({ text: 'Blake Sample & Partners', candidate: 0 });
    expect(t1.f.debtorAccount!.text).toBe('DE78000000000000020002');
    expect(t1.f.debtorAgentBic!.text).toBe('TESTDE01XXX');
    expect(t1.f.amount).toMatchObject({ text: '1500.00', candidate: 0 });
    expect(t1.lists.unstructured.map((v) => v.text)).toEqual(['INVOICE 1001 DATED 2030-01-02']);
    const batch = st.entries[2]!.batches[0]!;
    expect([batch.f.transactionCount!.text, batch.f.totalAmount!.text, batch.f.totalCurrency!.text, batch.f.paymentInfoId!.text]).toEqual(['3', '3000.00', 'EUR', 'PAYROLL-2030-01']);
    expect(st.entries[2]!.transactions.map((t) => t.f.creditorName!.text)).toEqual(['Alex Example', 'Casey Testcase', 'Dana Placeholder']);
    expect(st.entries[1]!.transactions[0]!.lists.creditorReference.map((v) => v.text)).toEqual(['SUPPLY-2030-0042']);
    expect(st.entries[1]!.transactions[0]!.lists.additionalRemittance.map((v) => v.text)).toEqual(['OFFICE SUPPLIES JANUARY']);
    expect(st.entries[3]!.f.reversal!.text).toBe('true');
    expect(st.entries[3]!.transactions[0]!.f.returnReason!.text).toBe('AC04');
    expect(st.entries[4]!.f.additionalInfo!.text).toBe('ACCOUNT FEE JANUARY 2030');
  });

  it('gives line and column of the element that holds a value', () => {
    const p = parseCamt(V08);
    const lines = V08.split('\n');
    const amount = p.statements[0]!.entries[1]!.f.amount!;
    expect(lines[amount.line - 1]!.slice(amount.column - 1, amount.endColumn)).toBe('<Amt');
    const ccy = p.statements[0]!.entries[1]!.f.currency!;
    expect([ccy.line, ccy.column]).toEqual([amount.line, amount.column]);
    expect(ccy.path.endsWith('/Ntry[2]/Amt/@Ccy')).toBe(true);
    const st = p.statements[0]!;
    expect(lines[st.line - 1]!.slice(st.column - 1, st.endColumn)).toBe('<Stmt');
  });

  it('reads the version 02 sample by its own paths', () => {
    const p = parseCamt(V02);
    expect(p.findings).toEqual([]);
    expect([p.messageType, p.version, p.versionStatus]).toEqual(['camt.053', '02', 'reviewed']);
    const st = p.statements[0]!;
    expect(st.f.servicerBic).toMatchObject({ text: 'TESTCH00XXX', candidate: 1 });
    expect(st.entries.map((e) => [e.f.status!.text, e.f.status!.candidate])).toEqual([
      ['BOOK', 2],
      ['BOOK', 2],
      ['BOOK', 2],
    ]);
    const [t1, t2] = st.entries[0]!.transactions;
    expect(t1!.f.debtorName).toMatchObject({ text: 'Finley Specimen', candidate: 1 });
    expect(t1!.f.amount).toMatchObject({ text: '1150.75', candidate: 1, path: 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/NtryDtls[1]/TxDtls[1]/AmtDtls/TxAmt/Amt' });
    expect(t1!.f.currency!.text).toBe('CHF');
    expect(t2!.f.debtorAgentBic).toBeNull();
    expect(t1!.f.debtorAgentBic).toMatchObject({ text: 'TESTCH01XXX', candidate: 1 });
    const rent = st.entries[1]!.transactions[0]!;
    expect(rent.f.amount).toBeNull();
    expect(rent.lists.unstructured.map((v) => v.text)).toEqual(['RENT WORKSHOP MARCH 2030', 'CONTRACT 77-1']);
    expect(st.entries[2]!.f.proprietaryCode!.text).toBe('INTEREST');
  });

  it('reads camt.052 and camt.054', () => {
    const r = parseCamt(sampleCamt052());
    expect([r.messageType, r.version, r.blockLabel, r.statements.length]).toEqual(['camt.052', '08', 'Report', 1]);
    expect(r.statements[0]!.path).toBe('Document/BkToCstmrAcctRpt/Rpt[1]');
    expect(r.statements[0]!.balances[0]!.f.date).toMatchObject({ text: '2030-01-16T12:00:00+01:00', candidate: 1, format: 'dateTime' });
    expect(r.statements[0]!.entries.map((e) => e.f.status!.text)).toEqual(['BOOK', 'PDNG']);
    expect(r.statements[0]!.entries[0]!.f.bookingDate!.format).toBe('dateTime');
    const n = parseCamt(sampleCamt054());
    expect([n.messageType, n.version, n.blockLabel, n.statements.length]).toEqual(['camt.054', '08', 'Notification', 1]);
    expect(n.statements[0]!.balances).toHaveLength(0);
    expect(n.statements[0]!.entries[0]!.transactions).toHaveLength(2);
    expect(r.findings.concat(n.findings)).toEqual([]);
  });

  it('reads a file that uses a namespace prefix on every element', () => {
    const plain = parseCamt(mini({ entries: ntry('5.00') }));
    const prefixed = parseCamt(mini({ entries: ntry('5.00'), prefix: 'ns2' }));
    expect(prefixed.findings).toEqual([]);
    expect(prefixed.rootName).toBe('ns2:Document');
    expect([prefixed.messageType, prefixed.version, prefixed.detectedBy]).toEqual(['camt.053', '08', 'namespace']);
    expect(prefixed.statements[0]!.entries[0]!.f.amount!.text).toBe('5.00');
    expect(prefixed.statements[0]!.entries[0]!.f.currency!.text).toBe('EUR');
    expect(prefixed.statements[0]!.path).toBe(plain.statements[0]!.path);
    expect(validateCamt(prefixed).counts).toEqual(validateCamt(plain).counts);
  });

  it('ignores schemaLocation hints, comments, a BOM and CRLF line endings', () => {
    const decorated = '﻿' + swap(V08, '<Document ', '<Document xsi:schemaLocation="urn:x camt.053.001.08.xsd" ').replace(/\n/g, '\r\n').replace('<GrpHdr>', '<!-- exported by a test --><GrpHdr>');
    const p = parseCamt(decorated);
    expect(p.findings).toEqual([]);
    expect(p.hasBom).toBe(true);
    expect(p.statements[0]!.entries).toHaveLength(5);
    expect(p.statements[0]!.line).toBe(parseCamt(V08).statements[0]!.line);
    expect(validateCamt(decorated).counts).toEqual(validateCamt(V08).counts);
  });

  it('collapses whitespace and reads CDATA inside values', () => {
    const p = parseCamt(mini({ entries: ntry('\n   12.50\n  ', 'CRDT', { extra: '<AddtlNtryInf><![CDATA[A & B <ok>]]>\n   more</AddtlNtryInf>' }) }));
    expect(p.findings).toEqual([]);
    expect(p.statements[0]!.entries[0]!.f.amount!.text).toBe('12.50');
    expect(p.statements[0]!.entries[0]!.f.additionalInfo!.text).toBe('A & B <ok> more');
  });

  it('exports parse and validate aliases', () => {
    expect(parse).toBe(parseCamt);
    expect(validate).toBe(validateCamt);
  });

  it('returns plain data that survives structured cloning (worker postMessage)', () => {
    const p = parseCamt(V08);
    expect(structuredClone(p)).toEqual(p);
    const r = validateCamt(p);
    expect(structuredClone(r)).toEqual(r);
    expect(JSON.parse(JSON.stringify(r.summary))).toEqual(r.summary);
  });
});

/* ------------------------------------------------------------------ */
describe('parseCamt: message recognition', () => {
  it('detects type and version from the namespace for every reviewed version', () => {
    for (const [type, versions] of [
      ['053', ['02', '04', '08', '13']],
      ['052', ['02', '08']],
      ['054', ['02', '08']],
    ] as const) {
      for (const version of versions) {
        const p = parseCamt(mini({ type, version }));
        expect([p.messageType, p.version, p.versionStatus], `${type}.${version}`).toEqual([`camt.${type}`, version, 'reviewed']);
        expect(p.findings).toEqual([]);
        expect(has(validateCamt(p), 'CAMT_VERSION_NOT_REVIEWED')).toBe(false);
        expect(has(validateCamt(p), 'CAMT_VERSION_UNKNOWN')).toBe(false);
      }
    }
  });

  it('reads versions that were not compared, with a note', () => {
    for (const [type, version] of [
      ['053', '03'],
      ['053', '06'],
      ['053', '10'],
      ['053', '14'],
      ['052', '04'],
      ['054', '09'],
    ] as const) {
      const p = parseCamt(mini({ type, version, entries: ntry('1.00') }));
      expect([p.messageType, p.version, p.versionStatus], `${type}.${version}`).toEqual([`camt.${type}`, version, 'not-reviewed']);
      const r = validateCamt(p);
      const note = find(r, 'CAMT_VERSION_NOT_REVIEWED');
      expect(note.severity).toBe('info');
      expect(note.basis).toBe('tool');
      expect(r.noErrors).toBe(true);
      expect(r.summary.entryCount).toBe(1);
    }
  });

  it('reads an unknown future version best-effort, with a note', () => {
    const p = parseCamt(mini({ version: '27', entries: ntry('1.00') + ntry('2.00', 'DBIT') }));
    expect([p.messageType, p.version, p.versionStatus]).toEqual(['camt.053', '27', 'unknown']);
    const r = validateCamt(p);
    expect(find(r, 'CAMT_VERSION_UNKNOWN').severity).toBe('info');
    expect(find(r, 'CAMT_VERSION_UNKNOWN').message).toContain('Version 27');
    expect(r.noErrors).toBe(true);
    expect(r.summary.statements[0]!.entryCount).toBe(2);
    expect(parseCamt(mini({ version: '00' })).versionStatus).toBe('unknown');
  });

  it('does not apply version-dependent rules to versions that were not compared', () => {
    // Statement CreDtTm is mandatory in 02 and 04, optional in 08; for 06 nothing is claimed.
    expect(codes(validateCamt(mini({ version: '06', statementExtras: '' })), 'error')).toEqual([]);
    // Party path of version 02 in a version 06 file: no ELEMENT_NOT_IN_VERSION.
    const details = '<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Alex Example</Nm></Dbtr></RltdPties></TxDtls></NtryDtls>';
    expect(has(validateCamt(mini({ version: '06', entries: ntry('1.00', 'CRDT', { details }) })), 'ELEMENT_NOT_IN_VERSION')).toBe(false);
  });

  it('reports a missing namespace as an error and detects the type from the element', () => {
    const xml = mini({ namespace: null, type: '052' });
    const f = onlyError(xml, 'CAMT_NAMESPACE_MISSING');
    expect(f.message).toContain('camt.052');
    expect([f.line, f.path]).toEqual([2, 'Document']);
    const p = parseCamt(xml);
    expect([p.messageType, p.detectedBy, p.version, p.versionStatus]).toEqual(['camt.052', 'element', null, 'unknown']);
    expect(has(validateCamt(xml), 'CAMT_VERSION_UNKNOWN')).toBe(true);
  });

  it('warns about a namespace that is not a camt namespace at all', () => {
    const r = validateCamt(mini({ namespace: 'http://example.invalid/statement' }));
    expect(find(r, 'CAMT_NAMESPACE_UNRECOGNISED').severity).toBe('warning');
    expect(r.noErrors).toBe(true);
    expect(r.summary.messageType).toBe('camt.053');
  });

  it('accepts a variant namespace that names the message, with a warning', () => {
    const p = parseCamt(mini({ namespace: 'ISO:camt.053.001.02:APACS' }));
    expect([p.messageType, p.version, p.detectedBy]).toEqual(['camt.053', '02', 'namespace']);
    const f = p.findings.find((x) => x.code === 'CAMT_NAMESPACE_VARIANT')!;
    expect(f.severity).toBe('warning');
    expect(f.value).toBe('ISO:camt.053.001.02:APACS');
    expect(parseCamt(mini({ namespace: 'urn:swift:xsd:camt.054.001.02', type: '054' })).messageType).toBe('camt.054');
  });

  it('reports a namespace that disagrees with the message element', () => {
    const xml = mini({ type: '052', namespace: 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.08' });
    const f = onlyError(xml, 'CAMT_NAMESPACE_ELEMENT_MISMATCH');
    expect(f.message).toContain('camt.053');
    expect(f.message).toContain('<BkToCstmrAcctRpt>');
    const p = parseCamt(xml);
    expect([p.messageType, p.detectedBy, p.statements.length]).toEqual(['camt.052', 'element', 1]);
  });

  it('says what another ISO 20022 message is', () => {
    const pain = '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn><GrpHdr/></CstmrCdtTrfInitn></Document>';
    const f = onlyError(pain, 'CAMT_NOT_RECOGNISED');
    expect(f.message).toContain('pain.001.001.09');
    expect(validateCamt(pain).summary).toMatchObject({ messageType: null, statementCount: 0 });
  });

  it('rejects XML that is not ISO 20022', () => {
    const f = onlyError('<html><body>Statement</body></html>', 'CAMT_NOT_RECOGNISED');
    expect(f.message).toContain('<html>');
    expect(onlyError('<Document><Something/></Document>', 'CAMT_NOT_RECOGNISED').message).toContain('<Something>');
  });

  it('reports a camt namespace with no message element inside', () => {
    const f = onlyError('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"></Document>', 'CAMT_MESSAGE_ELEMENT_MISSING');
    expect(f.message).toContain('<BkToCstmrStmt>');
    expect(f.message).toContain('it is empty');
  });

  it('reports a message element without a Document wrapper, and still reads it', () => {
    const xml = mini().replace(/<Document[^>]*>\n/, '').replace('</Document>\n', '').replace('<BkToCstmrStmt>', '<BkToCstmrStmt xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">');
    const f = onlyError(xml, 'CAMT_DOCUMENT_MISSING');
    expect(f.value).toBe('BkToCstmrStmt');
    expect(parseCamt(xml).statements).toHaveLength(1);
    expect(parseCamt(xml).statements[0]!.path).toBe('BkToCstmrStmt/Stmt[1]');
  });

  it('finds a Document wrapped in an envelope, with a note', () => {
    const inner = mini({ entries: ntry('3.00') }).replace(/^<\?xml[^>]*\?>\n/, '');
    const r = validateCamt(`<Envelope><Header><Sender>X</Sender></Header><Body>${inner}</Body></Envelope>`);
    expect(find(r, 'CAMT_WRAPPED_DOCUMENT').severity).toBe('info');
    expect(r.noErrors).toBe(true);
    expect(r.summary.entryCount).toBe(1);
    expect(parseCamt(`<Envelope><Body>${inner}</Body></Envelope>`).statements[0]!.path).toBe('Envelope/Body/Document/BkToCstmrStmt/Stmt[1]');
  });

  it('reads a version 01 file, whose message element carries the version in its name', () => {
    const xml = swapAll(mini({ version: '01', entries: ntry('1.00', 'CRDT', { sts: 'text' }) }), 'BkToCstmrStmt>', 'BkToCstmrStmtV01>');
    const p = parseCamt(xml);
    expect([p.messageType, p.version, p.versionStatus, p.detectedBy]).toEqual(['camt.053', '01', 'not-reviewed', 'namespace']);
    expect(p.statements[0]!.path).toBe('Document/BkToCstmrStmtV01/Stmt[1]');
    expect(validateCamt(p).noErrors).toBe(true);
    expect(getCamtMessageByRoot('BkToCstmrAcctRptV01')!.type).toBe('camt.052');
  });

  it('reads blocks named for another message type so a mixed-up file still shows content', () => {
    const xml = swapAll(mini({ entries: ntry('1.00') }), 'Stmt>', 'Rpt>').replace(/BkToCstmrRpt/g, 'BkToCstmrStmt');
    const p = parseCamt(xml);
    expect(p.messageType).toBe('camt.053');
    expect(p.statements).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: clean files', () => {
  it('finds nothing wrong with the clean samples', () => {
    for (const [name, xml] of Object.entries({ v08: V08, v02: V02, c052: sampleCamt052(), c054: sampleCamt054() })) {
      const r = validateCamt(xml);
      expect(codes(r, 'error'), name).toEqual([]);
      expect(codes(r, 'warning'), name).toEqual([]);
      expect(r.noErrors).toBe(true);
      expect(r.verdict).toMatch(/^No format errors found\. This is not XML Schema/);
    }
  });

  it('accepts a parsed file as well as text', () => {
    expect(validateCamt(parseCamt(V08))).toEqual(validateCamt(V08));
  });

  it('says what the file is', () => {
    const f = find(validateCamt(V08), 'CAMT_MESSAGE_TYPE');
    expect(f).toMatchObject({ severity: 'info', basis: 'tool' });
    expect(f.message).toContain('camt.053');
    expect(f.message).toContain('version 08');
    expect(f.message).toContain('1 statement.');
    expect(find(validateCamt(sampleCamt052()), 'CAMT_MESSAGE_TYPE').message).toContain('1 report.');
  });

  it('never claims schema validity or bank acceptance in the verdict', () => {
    for (const counts of [
      { error: 0, warning: 0, info: 0 },
      { error: 0, warning: 2, info: 1 },
      { error: 1, warning: 0, info: 0 },
      { error: 3, warning: 1, info: 0 },
    ]) {
      const v = camtVerdictText(counts);
      expect(v).not.toMatch(/schema-valid|is valid|will be accepted|compliant/i);
    }
    expect(camtVerdictText({ error: 0, warning: 1, info: 0 })).toContain('1 warning to review');
    expect(camtVerdictText({ error: 2, warning: 1, info: 0 })).toContain('2 errors found and 1 warning.');
    expect(camtVerdictText({ error: 1, warning: 0, info: 0 })).toContain('1 error found.');
  });

  it('sorts errors first, then warnings, then notes, each in file order', () => {
    const r = validateCamt(sampleCamt053WithErrors());
    const order = r.findings.map((f) => f.severity);
    expect(order).toEqual([...order].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));
    const errorLines = r.findings.filter((f) => f.severity === 'error').map((f) => f.line!);
    expect(errorLines).toEqual([...errorLines].sort((a, b) => a - b));
    expect(r.counts).toEqual({ error: 6, warning: 2, info: 3 });
  });

  it('gives every finding a message, a fix, a basis and (for located ones) a path', () => {
    const r = validateCamt(sampleCamt053WithErrors());
    for (const f of r.findings) {
      expect(f.message.length, f.code).toBeGreaterThan(20);
      expect(f.fix.length, f.code).toBeGreaterThan(10);
      expect(['camt-format', 'bank-practice', 'consistency-check', 'tool']).toContain(f.basis);
      if (f.line !== null) expect(f.path, f.code).not.toBeNull();
    }
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: the planted-error sample', () => {
  const xml = sampleCamt053WithErrors();
  const r = validateCamt(xml);
  const lines = xml.split('\n');

  it('finds each planted format error at its line', () => {
    const errs = r.findings.filter((f) => f.severity === 'error').map((f) => [f.code, f.recordType, f.value]);
    expect(errs).toEqual([
      ['AMOUNT_FORMAT', 'Statement 1, entry 1', '1.500,00'],
      ['CREDIT_DEBIT_INVALID', 'Statement 1, entry 2', 'CREDIT'],
      ['DATE_FORMAT', 'Statement 1, entry 3', '2030-02-30'],
      ['DATE_FORMAT', 'Statement 1, entry 3', '28.02.2030'],
      ['AMOUNT_FORMAT', 'Statement 1, entry 4', '-250.00'],
      ['CURRENCY_MISSING', 'Statement 1, entry 4', null],
    ]);
    for (const f of r.findings.filter((x) => x.severity === 'error')) {
      expect(f.basis).toBe('camt-format');
      if (f.value !== null) expect(lines[f.line! - 1], f.code).toContain(f.value);
      expect(lines[f.line! - 1]!.slice(f.start! - 1, f.start!)).toBe('<');
    }
    expect(find(r, 'AMOUNT_FORMAT').fix).toContain('1500.00');
    expect(find(r, 'CREDIT_DEBIT_INVALID').fix).toBe('Write CRDT.');
  });

  it('skips the balance check where amounts cannot be read, and says so', () => {
    const skipped = find(r, 'BALANCE_CHECK_SKIPPED');
    expect(skipped).toMatchObject({ severity: 'info', basis: 'tool', recordType: 'Statement 1' });
    expect(skipped.message).toContain('3 entries have an amount or credit/debit indicator that cannot be read');
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('skipped');
    expect(r.summary.statements[0]!.creditSum).toBeNull();
  });

  it('reports the arithmetic mismatch of statement 2 as a warning, never an error', () => {
    const f = find(r, 'BALANCE_MISMATCH');
    expect(f).toMatchObject({ severity: 'warning', basis: 'consistency-check', recordType: 'Statement 2', value: '1250.00' });
    expect(f.message).toContain('1,150.00');
    expect(f.message).toContain('1,250.00');
    expect(f.message).toContain('difference is 100.00');
    expect(f.message).toContain('none of the specifications read for this tool states it as a rule');
    expect(f.message).not.toMatch(/invalid|must equal|violat/i);
    expect(lines[f.line! - 1]).toContain('<Bal>');
    expect(r.summary.statements[1]!.balanceCheck).toEqual({
      status: 'mismatch',
      reason: '',
      openingCode: 'PRCD',
      opening: '1000.00',
      closing: '1250.00',
      computedClosing: '1150.00',
      difference: '-100.00',
      currency: 'EUR',
    });
  });

  it('reports the summary mismatch of statement 2 as a warning', () => {
    const f = find(r, 'SUMMARY_MISMATCH');
    expect(f).toMatchObject({ severity: 'warning', basis: 'consistency-check', recordType: 'Statement 2' });
    expect(f.message).toContain('the summary says 3, the statement has 2');
    expect(f.message).toContain('the summary says 350.00, the entries add up to 250.00');
    expect(f.path).toBe('Document/BkToCstmrStmt/Stmt[2]/TxsSummry');
  });

  it('notes that there are several statements', () => {
    expect(find(r, 'MULTIPLE_STATEMENTS')).toMatchObject({ severity: 'info', basis: 'bank-practice' });
    expect(has(validateCamt(V08), 'MULTIPLE_STATEMENTS')).toBe(false);
    expect(r.summary.statementCount).toBe(2);
    expect(r.summary.statements.map((s) => s.account)).toEqual(['DE57000000000000010001', 'DE10000000000000080008']);
  });

  it('still lists every entry in the table', () => {
    const rows = camtToRows(parseCamt(xml));
    expect(rows.map((row) => [row.statement, row.entry, row.amount, row.creditDebit])).toEqual([
      [1, 1, '1.500,00', 'CRDT'],
      [1, 2, '250.00', 'CREDIT'],
      [1, 3, '500.00', 'DBIT'],
      [1, 4, '-250.00', 'DBIT'],
      [2, 1, '200.00', 'CRDT'],
      [2, 2, '50.00', 'DBIT'],
    ]);
    expect(rows[2]!.bookingDate).toBe('2030-02-30');
    expect(rows[2]!.valueDate).toBe('28.02.2030');
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: well-formedness', () => {
  it('turns XML problems into error findings with line and column', () => {
    const broken = swap(V08, '</CdtDbtInd>', '</CdtDbtInd', 4);
    const r = validateCamt(broken);
    const f = r.findings[0]!;
    expect(f.severity).toBe('error');
    expect(f.code).toMatch(/^XML_/);
    expect(f.recordType).toBe('XML');
    expect(f.line).toBeGreaterThan(60);
    expect(f.message).toContain('Reading stopped here');
    expect(r.noErrors).toBe(false);
  });

  it('reports a bare ampersand and still checks the rest', () => {
    const r = validateCamt(swap(V08, 'Blake Sample &amp; Partners', 'Blake Sample & Partners'));
    expect(codes(r, 'error')).toEqual(['XML_BAD_ENTITY']);
    expect(find(r, 'XML_BAD_ENTITY').fix).toContain('&amp;');
    expect(has(r, 'BALANCE_CHECK_OK')).toBe(true);
    expect(camtToRows(parseCamt(swap(V08, 'Blake Sample &amp; Partners', 'Blake Sample & Partners')))[0]!.debtorName).toBe('Blake Sample & Partners');
  });

  it('shows the part of a cut-off file that was read, and skips the balance check', () => {
    const cut = V08.slice(0, V08.indexOf('<NtryRef>E0004'));
    const r = validateCamt(cut);
    expect(codes(r, 'error')).toEqual(['XML_UNCLOSED_ELEMENT']);
    expect(r.summary.statements[0]!.entryCount).toBe(4);
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('skipped');
    expect(find(r, 'BALANCE_CHECK_SKIPPED').message).toContain('could not be read to the end');
    expect(has(r, 'BALANCE_MISMATCH')).toBe(false);
    expect(has(r, 'SUMMARY_MISMATCH')).toBe(false);
    // Three complete entries (1 + 1 + 3 rows) and the entry that was cut off.
    expect(camtToRows(parseCamt(cut)).length).toBe(6);
    expect(parseCamt(cut).statements[0]!.entries.map((e) => e.closed)).toEqual([true, true, true, false]);
    expect(parseCamt(cut).statements[0]!.closed).toBe(false);
  });

  it('rejects a DOCTYPE and reads nothing', () => {
    const r = validateCamt(swap(V08, '<Document ', '<!DOCTYPE Document [<!ENTITY a "aaaaaaaaaa">]>\n<Document '));
    expect(codes(r)).toEqual(['XML_DOCTYPE']);
    expect(find(r, 'XML_DOCTYPE').line).toBe(2);
    expect(r.summary.statementCount).toBe(0);
  });

  it('handles empty, binary and non-XML input', () => {
    expect(codes(validateCamt(''))).toEqual(['XML_EMPTY']);
    expect(codes(validateCamt('   \n  '))).toEqual(['XML_EMPTY']);
    expect(validateCamt('PK\u0003\u0004\u0014\u0000\u0008\u0000zipzipzip').noErrors).toBe(false);
    expect(validateCamt('%PDF-1.7 binary').noErrors).toBe(false);
    expect(validateCamt(':20:STMT\n:25:12345\n:60F:C300115EUR100,00').noErrors).toBe(false);
    expect(codes(validateCamt('{"statement": []}'), 'error')).toContain('XML_TEXT_OUTSIDE_ROOT');
  });

  it('reports two documents pasted into one file', () => {
    const r = validateCamt(V08 + V08.replace(/^<\?xml[^>]*\?>\n/, ''));
    expect(codes(r, 'error')).toEqual(['XML_MULTIPLE_ROOTS']);
    expect(r.summary.statements[0]!.entryCount).toBe(5);
  });

  it('warns when the declaration names an encoding other than UTF-8', () => {
    const r = validateCamt(swap(V08, 'encoding="UTF-8"', 'encoding="ISO-8859-1"'));
    expect(find(r, 'ENCODING_NOT_UTF8')).toMatchObject({ severity: 'warning', basis: 'bank-practice', value: 'ISO-8859-1', line: 1 });
    expect(has(validateCamt(swap(V08, 'encoding="UTF-8"', 'encoding="utf-8"')), 'ENCODING_NOT_UTF8')).toBe(false);
    expect(has(validateCamt(swap(V08, ' encoding="UTF-8"', '')), 'ENCODING_NOT_UTF8')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: required elements', () => {
  const missing = (xml: string): string[] =>
    validateCamt(xml)
      .findings.filter((f) => f.code === 'REQUIRED_ELEMENT_MISSING')
      .map((f) => f.path!);

  it('passes when everything required is there', () => {
    expect(missing(V08)).toEqual([]);
    expect(missing(V02)).toEqual([]);
    expect(missing(mini())).toEqual([]);
  });

  it('group header and its two fields', () => {
    expect(missing(mini({ header: '' }))).toEqual(['Document/BkToCstmrStmt/GrpHdr']);
    expect(missing(mini({ header: '<GrpHdr><CreDtTm>2030-01-15T10:00:00</CreDtTm></GrpHdr>' }))).toEqual(['Document/BkToCstmrStmt/GrpHdr/MsgId']);
    expect(missing(mini({ header: '<GrpHdr><MsgId>M1</MsgId></GrpHdr>' }))).toEqual(['Document/BkToCstmrStmt/GrpHdr/CreDtTm']);
    const f = find(validateCamt(mini({ header: '<GrpHdr><CreDtTm>2030-01-15T10:00:00</CreDtTm></GrpHdr>' })), 'REQUIRED_ELEMENT_MISSING');
    expect(f).toMatchObject({ severity: 'error', basis: 'camt-format', recordType: 'Group header', field: 'Message identification', line: 4 });
  });

  it('at least one statement', () => {
    const none = mini().replace(/<Stmt>[\s\S]*<\/Stmt>\n/, '');
    const f = onlyError(none, 'NO_STATEMENTS');
    expect(f.path).toBe('Document/BkToCstmrStmt/Stmt');
    expect(has(validateCamt(mini()), 'NO_STATEMENTS')).toBe(false);
    expect(validateCamt(none).summary.statementCount).toBe(0);
  });

  it('statement identification and account', () => {
    expect(missing(swap(mini(), '<Id>S1</Id>\n', ''))).toEqual(['Document/BkToCstmrStmt/Stmt[1]/Id']);
    const noAcct = missing(drop(mini(), 'Acct'));
    expect(noAcct).toEqual(['Document/BkToCstmrStmt/Stmt[1]/Acct/Id/IBAN']);
    const f = find(validateCamt(drop(mini(), 'Acct')), 'REQUIRED_ELEMENT_MISSING');
    expect(f.message).toContain('one of Acct/Id/IBAN, Acct/Id/Othr/Id');
    // An account without an IBAN is fine.
    const other = swap(mini(), '<IBAN>DE57000000000000010001</IBAN>', '<Othr><Id>0012345678</Id></Othr>');
    expect(missing(other)).toEqual([]);
    expect(validateCamt(other).summary.statements[0]).toMatchObject({ account: '0012345678', accountIsIban: false });
  });

  it('statement creation time: mandatory in 02 and 04, optional from 08', () => {
    expect(missing(mini({ version: '02', statementExtras: '' }))).toEqual(['Document/BkToCstmrStmt/Stmt[1]/CreDtTm']);
    expect(missing(mini({ version: '04', statementExtras: '' }))).toEqual(['Document/BkToCstmrStmt/Stmt[1]/CreDtTm']);
    expect(find(validateCamt(mini({ version: '02', statementExtras: '' })), 'REQUIRED_ELEMENT_MISSING').message).toContain('in version 02');
    expect(missing(mini({ version: '08', statementExtras: '' }))).toEqual([]);
    expect(missing(mini({ version: '13', statementExtras: '' }))).toEqual([]);
    expect(missing(mini({ type: '052', version: '02', statementExtras: '' }))).toEqual(['Document/BkToCstmrAcctRpt/Rpt[1]/CreDtTm']);
  });

  it('a balance in camt.053, but not in camt.052 or camt.054', () => {
    expect(missing(mini({ balances: '' }))).toEqual(['Document/BkToCstmrStmt/Stmt[1]/Bal']);
    expect(missing(mini({ type: '052', balances: '' }))).toEqual([]);
    expect(missing(mini({ type: '054' }))).toEqual([]);
  });

  it('every part of a balance', () => {
    const b = bal('CLBD', '100.00');
    const base = mini({ balances: bal('OPBD', '100.00') + b });
    const P = 'Document/BkToCstmrStmt/Stmt[1]/Bal[2]';
    expect(missing(base)).toEqual([]);
    expect(missing(swap(base, '<Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>', ''))).toEqual([`${P}/Tp/CdOrPrtry/Cd`]);
    expect(missing(swap(base, '<Amt Ccy="EUR">100.00</Amt>', '', 2))).toEqual([`${P}/Amt`]);
    expect(missing(swap(base, '<CdtDbtInd>CRDT</CdtDbtInd>', '', 2))).toEqual([`${P}/CdtDbtInd`]);
    expect(missing(swap(base, '<Dt><Dt>2030-01-15</Dt></Dt>', '', 2))).toEqual([`${P}/Dt/Dt`]);
    expect(find(validateCamt(swap(base, '<CdtDbtInd>CRDT</CdtDbtInd>', '', 2)), 'REQUIRED_ELEMENT_MISSING').recordType).toBe('Statement 1, balance 2');
    // A proprietary balance type satisfies the choice.
    expect(missing(swap(base, '<Cd>CLBD</Cd>', '<Prtry>BANK-SPECIAL</Prtry>'))).toEqual([]);
    // A date-time satisfies the date choice.
    expect(missing(swap(base, '<Dt><Dt>2030-01-15</Dt></Dt>', '<Dt><DtTm>2030-01-15T10:00:00</DtTm></Dt>', 2))).toEqual([]);
  });

  it('every required part of an entry', () => {
    const base = mini({ entries: ntry('0.00') });
    const P = 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]';
    expect(missing(base)).toEqual([]);
    expect(missing(swap(base, '<Amt Ccy="EUR">0.00</Amt>', ''))).toEqual([`${P}/Amt`]);
    expect(missing(swap(base, '<CdtDbtInd>CRDT</CdtDbtInd>', '', 3))).toEqual([`${P}/CdtDbtInd`]);
    expect(missing(swap(base, '<Sts><Cd>BOOK</Cd></Sts>', ''))).toEqual([`${P}/Sts/Cd`]);
    expect(missing(swap(base, '<BkTxCd><Prtry><Cd>X</Cd></Prtry></BkTxCd>', ''))).toEqual([`${P}/BkTxCd`]);
    // In version 02 the status path named in the finding is the version 02 one.
    const v02 = mini({ version: '02', entries: ntry('0.00', 'CRDT', { sts: 'text' }) });
    expect(missing(v02)).toEqual([]);
    expect(missing(swap(v02, '<Sts>BOOK</Sts>', ''))).toEqual([`${P}/Sts`]);
    // Booking date, value date and details are optional.
    expect(missing(swap(base, '<BookgDt><Dt>2030-01-15</Dt></BookgDt>', ''))).toEqual([]);
    // An empty BkTxCd element is present; that is all the schema asks.
    expect(missing(swap(base, '<BkTxCd><Prtry><Cd>X</Cd></Prtry></BkTxCd>', '<BkTxCd/>'))).toEqual([]);
  });

  it('transaction amount and indicator in version 04 only', () => {
    const noAmount = '<NtryDtls><TxDtls><Refs><EndToEndId>E1</EndToEndId></Refs></TxDtls></NtryDtls>';
    const withAmount = '<NtryDtls><TxDtls><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></TxDtls></NtryDtls>';
    const underDetails = '<NtryDtls><TxDtls><CdtDbtInd>CRDT</CdtDbtInd><AmtDtls><TxAmt><Amt Ccy="EUR">1.00</Amt></TxAmt></AmtDtls></TxDtls></NtryDtls>';
    const P = 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/NtryDtls[1]/TxDtls[1]';
    const v = (version: string, details: string): string[] => missing(mini({ version, entries: ntry('1.00', 'CRDT', { sts: version === '08' ? 'cd' : 'text', details }) }));
    expect(v('04', noAmount)).toEqual([`${P}/Amt`, `${P}/CdtDbtInd`]);
    expect(v('04', withAmount)).toEqual([]);
    expect(v('04', underDetails)).toEqual([`${P}/Amt`]);
    expect(v('02', noAmount)).toEqual([]);
    expect(v('08', noAmount)).toEqual([]);
  });

  it('is only a warning in a version whose schema was not read', () => {
    for (const version of ['03', '06', '14', '27']) {
      const r = validateCamt(swap(mini({ version }), '<Id>S1</Id>\n', ''));
      expect(codes(r, 'error'), version).toEqual([]);
      const f = find(r, 'REQUIRED_ELEMENT_MISSING');
      expect(f.severity).toBe('warning');
      expect(f.message).toContain('was not read, so this is a warning');
    }
    const noNs = validateCamt(swap(mini({ namespace: null, entries: ntry('0.00') }), '<CdtDbtInd>CRDT</CdtDbtInd>', '<CdtDbtInd/>', 3));
    expect(codes(noNs, 'error')).toEqual(['CAMT_NAMESPACE_MISSING']);
    expect(find(noNs, 'ELEMENT_EMPTY').severity).toBe('warning');
    // In a compared version it is an error, without the caveat.
    const reviewed = find(validateCamt(swap(mini({ version: '13' }), '<Id>S1</Id>\n', '')), 'REQUIRED_ELEMENT_MISSING');
    expect(reviewed.severity).toBe('error');
    expect(reviewed.message).not.toContain('was not read');
    // Format errors stay errors whatever the version.
    expect(codes(validateCamt(mini({ version: '06', entries: ntry('1,00') })), 'error')).toEqual(['AMOUNT_FORMAT']);
  });

  it('reports a required element that is present but empty', () => {
    const r = validateCamt(swap(mini(), '<MsgId>M1</MsgId>', '<MsgId>  </MsgId>'));
    expect(codes(r, 'error')).toEqual(['ELEMENT_EMPTY']);
    expect(find(r, 'ELEMENT_EMPTY')).toMatchObject({ field: 'Message identification', value: '' });
    expect(codes(validateCamt(swap(mini({ entries: ntry('1.00') }), '<CdtDbtInd>CRDT</CdtDbtInd>', '<CdtDbtInd/>', 3)), 'error')).toEqual(['ELEMENT_EMPTY']);
    // An empty optional element is not reported.
    expect(codes(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { extra: '<NtryRef></NtryRef><ValDt><Dt></Dt></ValDt>' }) })), 'error')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: value formats', () => {
  const entryWith = (from: string, to: string): string => swap(mini({ entries: ntry('0.00') }), from, to);

  it('amounts', () => {
    const amount = (text: string): string => entryWith('<Amt Ccy="EUR">0.00</Amt>', `<Amt Ccy="EUR">${text}</Amt>`);
    for (const good of ['0', '0.00', '12', '12.5', '12.50', '12.34567', '+12.50', '.5', '999999999999999999']) {
      // "0.00" keeps the balance check quiet; other values only matter for the format here.
      expect(codes(validateCamt(amount(good)), 'error'), good).toEqual([]);
    }
    const cases: [string, RegExp][] = [
      ['12,50', /contains a comma/],
      ['1.234,56', /contains a comma/],
      ['1,234.56', /contains a comma/],
      ['-12.50', /is negative/],
      ['12.345678', /more than five decimal places/],
      ['1234567890123456789', /more than 18 digits/],
      ['1.2E3', /scientific notation/],
      ['EUR 12.50', /is not a number/],
      ['12.50 EUR', /is not a number/],
      ['twelve', /is not a number/],
    ];
    for (const [bad, pattern] of cases) {
      const f = onlyError(amount(bad), 'AMOUNT_FORMAT');
      expect(f.message, bad).toMatch(pattern);
      expect(f).toMatchObject({ value: bad, field: 'Entry amount', basis: 'camt-format', path: 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/Amt' });
    }
    expect(onlyError(amount('12,50'), 'AMOUNT_FORMAT').fix).toContain('12.50');
    expect(onlyError(amount('1.234,56'), 'AMOUNT_FORMAT').fix).toContain('1234.56');
  });

  it('amounts in balances, batches and transaction details', () => {
    expect(onlyError(mini({ balances: bal('OPBD', '1,00') + bal('CLBD', '1.00') }), 'AMOUNT_FORMAT').field).toBe('Balance amount');
    const batch = '<NtryDtls><Btch><NbOfTxs>2</NbOfTxs><TtlAmt Ccy="EUR">-5</TtlAmt></Btch></NtryDtls>';
    expect(onlyError(mini({ entries: ntry('0.00', 'CRDT', { details: batch }) }), 'AMOUNT_FORMAT').field).toBe('Batch: total amount');
    const tx = '<NtryDtls><TxDtls><Amt Ccy="EUR">abc</Amt></TxDtls></NtryDtls>';
    const f = onlyError(mini({ entries: ntry('0.00', 'CRDT', { details: tx }) }), 'AMOUNT_FORMAT');
    expect([f.field, f.recordType]).toEqual(['Transaction amount', 'Statement 1, entry 1, transaction 1']);
    const instructed = '<NtryDtls><TxDtls><AmtDtls><InstdAmt><Amt Ccy="USD">1,5</Amt></InstdAmt></AmtDtls></TxDtls></NtryDtls>';
    expect(onlyError(mini({ entries: ntry('0.00', 'CRDT', { details: instructed }) }), 'AMOUNT_FORMAT').field).toBe('Instructed amount');
  });

  it('currency attribute: present and three capital letters', () => {
    expect(onlyError(entryWith('<Amt Ccy="EUR">0.00</Amt>', '<Amt>0.00</Amt>'), 'CURRENCY_MISSING')).toMatchObject({
      path: 'Document/BkToCstmrStmt/Stmt[1]/Ntry[1]/Amt/@Ccy',
      field: 'Entry currency',
    });
    for (const bad of ['eur', 'EU', 'EURO', '€', '978', '']) {
      const f = onlyError(entryWith('<Amt Ccy="EUR">0.00</Amt>', `<Amt Ccy="${bad}">0.00</Amt>`), bad === '' ? 'ELEMENT_EMPTY' : 'CURRENCY_FORMAT');
      expect(f.value, bad).toBe(bad);
    }
    expect(onlyError(entryWith('<Amt Ccy="EUR">0.00</Amt>', '<Amt Ccy="eur">0.00</Amt>'), 'CURRENCY_FORMAT').fix).toContain('EUR');
    expect(onlyError(mini({ balances: bal('OPBD', '1.00', 'CRDT', 'Eur') + bal('CLBD', '1.00') }), 'CURRENCY_FORMAT').field).toBe('Balance currency');
    expect(onlyError(swap(mini(), '<Amt Ccy="EUR">100.00</Amt>', '<Amt>100.00</Amt>'), 'CURRENCY_MISSING').field).toBe('Balance currency');
    expect(onlyError(swap(mini(), '</Id></Acct>', '</Id><Ccy>euro</Ccy></Acct>'), 'CURRENCY_FORMAT').field).toBe('Account currency');
    // A missing amount is reported once, not also as a missing currency.
    expect(codes(validateCamt(entryWith('<Amt Ccy="EUR">0.00</Amt>', '')), 'error')).toEqual(['REQUIRED_ELEMENT_MISSING']);
    // Transaction and batch amounts need a currency too.
    const tx = '<NtryDtls><Btch><TtlAmt>0.00</TtlAmt></Btch><TxDtls><Amt>0.00</Amt></TxDtls></NtryDtls>';
    expect(codes(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: tx }) })), 'error')).toEqual(['CURRENCY_MISSING', 'CURRENCY_MISSING']);
  });

  it('credit/debit indicator', () => {
    for (const good of ['CRDT', 'DBIT']) {
      expect(codes(validateCamt(mini({ entries: ntry('0.00', good) })), 'error')).toEqual([]);
    }
    const fixes: [string, string][] = [
      ['crdt', 'Write CRDT.'],
      ['C', 'Write CRDT.'],
      ['Credit', 'Write CRDT.'],
      ['dbit', 'Write DBIT.'],
      ['D', 'Write DBIT.'],
      ['DEBIT', 'Write DBIT.'],
      ['+', 'Write CRDT or DBIT.'],
      ['RC', 'Write CRDT or DBIT.'],
    ];
    for (const [bad, fix] of fixes) {
      const f = onlyError(mini({ entries: ntry('0.00', bad) }), 'CREDIT_DEBIT_INVALID');
      expect(f.fix, bad).toBe(fix);
      expect(f).toMatchObject({ value: bad, field: 'Credit/debit indicator' });
    }
    expect(onlyError(mini({ balances: bal('OPBD', '1.00', 'credit') + bal('CLBD', '1.00') }), 'CREDIT_DEBIT_INVALID').field).toBe('Balance credit/debit indicator');
    const tx = '<NtryDtls><TxDtls><Amt Ccy="EUR">0.00</Amt><CdtDbtInd>Cr</CdtDbtInd></TxDtls></NtryDtls>';
    expect(onlyError(mini({ entries: ntry('0.00', 'CRDT', { details: tx }) }), 'CREDIT_DEBIT_INVALID').field).toBe('Transaction credit/debit indicator');
  });

  it('dates', () => {
    const date = (xml: string): string => entryWith('<BookgDt><Dt>2030-01-15</Dt></BookgDt>', `<BookgDt>${xml}</BookgDt><ValDt>${xml}</ValDt>`);
    for (const good of ['<Dt>2030-01-15</Dt>', '<Dt>2028-02-29</Dt>', '<Dt>2030-01-15+01:00</Dt>', '<DtTm>2030-01-15T10:00:00</DtTm>', '<DtTm>2030-01-15T10:00:00.5Z</DtTm>']) {
      expect(codes(validateCamt(date(good)), 'error'), good).toEqual([]);
    }
    for (const bad of ['2030-02-30', '2030-13-01', '15.01.2030', '01/15/2030', '20300115', '2030-1-5', 'yesterday']) {
      const r = validateCamt(date(`<Dt>${bad}</Dt>`));
      expect(codes(r, 'error'), bad).toEqual(['DATE_FORMAT', 'DATE_FORMAT']);
      expect(r.findings.slice(0, 2).map((f) => f.field)).toEqual(['Booking date', 'Value date']);
      expect(r.findings[0]!.value).toBe(bad);
    }
    expect(onlyError(entryWith('<Dt>2030-01-15</Dt></BookgDt>', '<Dt>2030-01-15T10:00:00</Dt></BookgDt>'), 'DATE_FORMAT').message).toContain('date with a time');
    expect(onlyError(entryWith('<BookgDt><Dt>2030-01-15</Dt></BookgDt>', '<BookgDt><DtTm>2030-01-15</DtTm></BookgDt>'), 'DATE_TIME_FORMAT').message).toContain('without a time');
    expect(onlyError(entryWith('<BookgDt><Dt>2030-01-15</Dt></BookgDt>', '<BookgDt><DtTm>2030-01-15T25:00:00</DtTm></BookgDt>'), 'DATE_TIME_FORMAT').field).toBe('Booking date');
    expect(onlyError(mini({ balances: bal('OPBD', '1.00', 'CRDT', 'EUR', '2030-02-31') + bal('CLBD', '1.00') }), 'DATE_FORMAT').field).toBe('Balance date');
  });

  it('date-times in the header and statement', () => {
    expect(onlyError(swap(mini(), '<CreDtTm>2030-01-15T10:00:00</CreDtTm>', '<CreDtTm>2030-01-15</CreDtTm>'), 'DATE_TIME_FORMAT')).toMatchObject({
      field: 'Message creation date and time',
      recordType: 'Group header',
    });
    expect(onlyError(swap(mini(), '<CreDtTm>2030-01-15T10:00:00</CreDtTm>', '<CreDtTm>15.01.2030 10:00</CreDtTm>', 2), 'DATE_TIME_FORMAT').field).toBe('Statement creation date and time');
    const period = (from: string): string => mini({ statementExtras: `<FrToDt><FrDtTm>${from}</FrDtTm><ToDtTm>2030-01-15T23:59:59</ToDtTm></FrToDt>` });
    expect(codes(validateCamt(period('2030-01-15T00:00:00')), 'error')).toEqual([]);
    expect(onlyError(period('2030-01-15T00:00'), 'DATE_TIME_FORMAT').field).toBe('Period from');
  });

  it('reversal indicator and other booleans', () => {
    for (const good of ['true', 'false', '1', '0']) {
      expect(codes(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { extra: `<RvslInd>${good}</RvslInd>` }) })), 'error'), good).toEqual([]);
    }
    for (const bad of ['TRUE', 'yes', 'Y', 'X']) {
      const f = onlyError(mini({ entries: ntry('0.00', 'CRDT', { extra: `<RvslInd>${bad}</RvslInd>` }) }), 'BOOLEAN_FORMAT');
      expect(f).toMatchObject({ field: 'Reversal indicator', value: bad });
    }
    const paged = mini({ header: '<GrpHdr><MsgId>M1</MsgId><CreDtTm>2030-01-15T10:00:00</CreDtTm><MsgPgntn><PgNb>one</PgNb><LastPgInd>ja</LastPgInd></MsgPgntn></GrpHdr>' });
    expect(codes(validateCamt(paged), 'error')).toEqual(['NUMBER_FORMAT', 'BOOLEAN_FORMAT']);
  });

  it('numeric text and decimal numbers', () => {
    const summary = (inner: string): string => mini({ statementExtras: `<CreDtTm>2030-01-15T10:00:00</CreDtTm>`, balances: `${bal('OPBD', '100.00')}${bal('CLBD', '100.00')}<TxsSummry><TtlNtries>${inner}</TtlNtries></TxsSummry>` });
    expect(codes(validateCamt(summary('<NbOfNtries>0</NbOfNtries><Sum>0</Sum>')), 'error')).toEqual([]);
    expect(onlyError(summary('<NbOfNtries>1.0</NbOfNtries>'), 'NUMBER_FORMAT').field).toBe('Summary: number of entries');
    expect(onlyError(summary('<Sum>1,00</Sum>'), 'DECIMAL_FORMAT').field).toBe('Summary: sum of entries');
    expect(onlyError(swap(mini(), '<Id>S1</Id>', '<Id>S1</Id><ElctrncSeqNb>eleven</ElctrncSeqNb>'), 'DECIMAL_FORMAT').field).toBe('Electronic sequence number');
    const batch = '<NtryDtls><Btch><NbOfTxs>three</NbOfTxs></Btch></NtryDtls>';
    expect(onlyError(mini({ entries: ntry('0.00', 'CRDT', { details: batch }) }), 'NUMBER_FORMAT').field).toBe('Batch: number of transactions');
  });

  it('IBAN shape is an error, check digits a warning', () => {
    const iban = (value: string): string => swap(mini(), '<IBAN>DE57000000000000010001</IBAN>', `<IBAN>${value}</IBAN>`);
    expect(codes(validateCamt(iban('DE57000000000000010001')))).not.toContain('IBAN_CHECK_DIGITS');
    const spaced = onlyError(iban('DE57 0000 0000 0000 0100 01'), 'IBAN_FORMAT');
    expect(spaced.fix).toBe('Remove the spaces from the IBAN.');
    expect(onlyError(iban('0012345678'), 'IBAN_FORMAT').fix).toContain('Othr/Id');
    const r = validateCamt(iban('DE58000000000000010001'));
    expect(codes(r, 'error')).toEqual([]);
    expect(find(r, 'IBAN_CHECK_DIGITS')).toMatchObject({ severity: 'warning', basis: 'consistency-check', value: 'DE58000000000000010001' });
    // Counterparty accounts are checked the same way; non-IBAN identifiers are not.
    const tx = (acct: string): string => `<NtryDtls><TxDtls><RltdPties><DbtrAcct><Id>${acct}</Id></DbtrAcct></RltdPties></TxDtls></NtryDtls>`;
    expect(codes(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: tx('<IBAN>XX00</IBAN>') }) })), 'error')).toEqual(['IBAN_FORMAT']);
    expect(codes(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: tx('<Othr><Id>12-345 678</Id></Othr>') }) })), 'error')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: code lists and version shapes', () => {
  it('balance type: closed list in 02 and 04, open from 08', () => {
    const b = (code: string): string => bal('OPBD', '1.00') + bal('CLBD', '1.00') + bal(code, '1.00');
    for (const t of CAMT_BALANCE_TYPES) {
      expect(codes(validateCamt(mini({ version: '02', balances: b(t.code) })), 'error'), t.code).toEqual([]);
    }
    const f = onlyError(mini({ version: '02', balances: b('OPAB') }), 'BALANCE_TYPE_INVALID');
    expect(f).toMatchObject({ value: 'OPAB', recordType: 'Statement 1, balance 3', basis: 'camt-format' });
    expect(onlyError(mini({ version: '04', balances: b('clbd') }), 'BALANCE_TYPE_INVALID').value).toBe('clbd');
    expect(codes(validateCamt(mini({ version: '08', balances: b('NOTE') })), 'error')).toEqual([]);
    expect(codes(validateCamt(mini({ version: '13', balances: b('NOTE') })), 'error')).toEqual([]);
    expect(codes(validateCamt(mini({ version: '03', balances: b('NOTE') })), 'error')).toEqual([]);
    // A proprietary type is never checked against the list.
    expect(codes(validateCamt(mini({ version: '02', balances: bal('OPBD', '1.00') + bal('CLBD', '1.00').replace('<Cd>CLBD</Cd>', '<Prtry>HOUSE</Prtry>') })), 'error')).toEqual([]);
  });

  it('entry status: closed list in 02 and 04', () => {
    const v02 = (status: string): string => mini({ version: '02', entries: ntry('0.00', 'CRDT', { sts: 'text', status }) });
    for (const good of ['BOOK', 'PDNG', 'INFO']) expect(codes(validateCamt(v02(good)), 'error'), good).toEqual([]);
    const f = onlyError(v02('BOOKED'), 'ENTRY_STATUS_INVALID');
    expect(f).toMatchObject({ value: 'BOOKED', field: 'Entry status', recordType: 'Statement 1, entry 1' });
    expect(onlyError(v02('book'), 'ENTRY_STATUS_INVALID').value).toBe('book');
  });

  it('entry status: an external code from 08, so an unknown code is only a note', () => {
    const v08 = (status: string, sts: 'cd' | 'prtry' = 'cd'): string => mini({ entries: ntry('0.00', 'CRDT', { status, sts }) });
    expect(has(validateCamt(v08('BOOK')), 'ENTRY_STATUS_UNKNOWN')).toBe(false);
    const r = validateCamt(v08('FUTR'));
    expect(codes(r, 'error')).toEqual([]);
    expect(find(r, 'ENTRY_STATUS_UNKNOWN')).toMatchObject({ severity: 'info', basis: 'tool', value: 'FUTR' });
    expect(r.summary.statements[0]!.notBookedCount).toBe(1);
    // A proprietary status is not judged at all, and is not counted as booked.
    const prtry = validateCamt(v08('BOOK', 'prtry'));
    expect(has(prtry, 'ENTRY_STATUS_UNKNOWN')).toBe(false);
    expect(prtry.summary.statements[0]!.notBookedCount).toBe(1);
  });

  it('warns when a value sits where the stated version does not have the element', () => {
    const oldParty = '<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Alex Example</Nm></Dbtr></RltdPties></TxDtls></NtryDtls>';
    const newParty = '<NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>Alex Example</Nm></Pty></Dbtr></RltdPties></TxDtls></NtryDtls>';
    const warn = (xml: string) => validateCamt(xml).findings.filter((f) => f.code === 'ELEMENT_NOT_IN_VERSION');

    expect(warn(mini({ version: '08', entries: ntry('0.00', 'CRDT', { details: newParty }) }))).toEqual([]);
    expect(warn(mini({ version: '02', entries: ntry('0.00', 'CRDT', { sts: 'text', details: oldParty }) }))).toEqual([]);

    const a = warn(mini({ version: '08', entries: ntry('0.00', 'CRDT', { details: oldParty }) }));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ severity: 'warning', basis: 'camt-format', field: 'Debtor name', value: 'Alex Example' });
    expect(a[0]!.message).toContain('RltdPties/Dbtr/Nm');
    expect(a[0]!.message).toContain('belongs at RltdPties/Dbtr/Pty/Nm');
    // The value is read all the same.
    expect(camtToRows(parseCamt(mini({ version: '08', entries: ntry('0.00', 'CRDT', { details: oldParty }) })))[0]!.debtorName).toBe('Alex Example');

    const b = warn(mini({ version: '02', entries: ntry('0.00', 'CRDT', { sts: 'text', details: newParty }) }));
    expect(b.map((f) => f.field)).toEqual(['Debtor name']);

    // Status shape.
    expect(warn(mini({ version: '02', entries: ntry('0.00') })).map((f) => f.field)).toEqual(['Entry status']);
    expect(warn(mini({ version: '08', entries: ntry('0.00', 'CRDT', { sts: 'text' }) })).map((f) => f.field)).toEqual(['Entry status']);
    expect(warn(mini({ version: '04', entries: ntry('0.00', 'CRDT', { sts: 'text', details: '<NtryDtls><TxDtls><Amt Ccy="EUR">0.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></TxDtls></NtryDtls>' }) }))).toEqual([]);

    // BIC / BICFI.
    const bic = (el: string): string => `</Id><Svcr><FinInstnId><${el}>TESTDE00XXX</${el}></FinInstnId></Svcr></Acct>`;
    expect(warn(swap(mini({ version: '08' }), '</Id></Acct>', bic('BIC'))).map((f) => f.field)).toEqual(['Account servicer BIC']);
    expect(warn(swap(mini({ version: '02' }), '</Id></Acct>', bic('BICFI'))).map((f) => f.field)).toEqual(['Account servicer BIC']);
    expect(warn(swap(mini({ version: '04' }), '</Id></Acct>', bic('BICFI')))).toEqual([]);
    expect(warn(swap(mini({ version: '02' }), '</Id></Acct>', bic('BIC')))).toEqual([]);

    // TxDtls/Amt, UETR and statement pagination do not exist in version 02.
    const tx02 = '<NtryDtls><TxDtls><Refs><UETR>00000000-0000-4000-8000-000000000001</UETR></Refs><Amt Ccy="EUR">0.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></TxDtls></NtryDtls>';
    expect(warn(mini({ version: '02', entries: ntry('0.00', 'CRDT', { sts: 'text', details: tx02 }) })).map((f) => f.field)).toEqual([
      'UETR',
      'Transaction amount',
      'Transaction currency',
      'Transaction credit/debit indicator',
    ]);
    expect(warn(mini({ version: '08', entries: ntry('0.00', 'CRDT', { details: tx02 }) }))).toEqual([]);
    const paged = '<StmtPgntn><PgNb>1</PgNb><LastPgInd>true</LastPgInd></StmtPgntn><CreDtTm>2030-01-15T10:00:00</CreDtTm>';
    expect(warn(mini({ version: '02', statementExtras: paged })).map((f) => f.field)).toEqual(['Statement page number', 'Statement last page indicator']);
    expect(warn(mini({ version: '04', statementExtras: paged }))).toEqual([]);
  });

  it('warns about a balance in a camt.054', () => {
    const r = validateCamt(mini({ type: '054', balances: bal('CLBD', '1.00') }));
    expect(find(r, 'BALANCE_NOT_IN_MESSAGE')).toMatchObject({ severity: 'warning', recordType: 'Notification 1' });
    expect(has(validateCamt(sampleCamt054()), 'BALANCE_NOT_IN_MESSAGE')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: opening + entries = closing', () => {
  const stmt = (balances: string, entries: string, extra: Parameters<typeof mini>[0] = {}): string => mini({ balances, entries, ...extra });
  const check = (xml: string) => validateCamt(xml).summary.statements[0]!.balanceCheck;
  const skippedBecause = (xml: string): string => {
    const r = validateCamt(xml);
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('skipped');
    expect(has(r, 'BALANCE_MISMATCH')).toBe(false);
    expect(has(r, 'BALANCE_CHECK_OK')).toBe(false);
    const f = find(r, 'BALANCE_CHECK_SKIPPED');
    expect(f).toMatchObject({ severity: 'info', basis: 'tool' });
    return f.message;
  };

  it('agrees for the clean samples, with OPBD and with PRCD', () => {
    const a = validateCamt(V08);
    expect(a.summary.statements[0]!.balanceCheck).toEqual({
      status: 'ok',
      reason: '',
      openingCode: 'PRCD',
      opening: '12500.00',
      closing: '10707.94',
      computedClosing: '10707.94',
      difference: '0.00',
      currency: 'EUR',
    });
    expect(find(a, 'BALANCE_CHECK_OK')).toMatchObject({ severity: 'info', basis: 'consistency-check' });
    const b = validateCamt(V02);
    expect(b.summary.statements[0]!.balanceCheck).toMatchObject({ status: 'ok', openingCode: 'OPBD', opening: '5000.00', computedClosing: '6670.80', currency: 'CHF' });
    expect(b.summary.statements[0]!.openingBalance!.code).toBe('OPBD');
    expect(b.summary.statements[0]!.closingBalance!.amount).toBe('6670.80');
  });

  it('uses the entry amounts, never the transaction details', () => {
    // Entry of 100.00 whose two details say 60.00 + 30.00 (10.00 of charges kept by the bank).
    const details = '<NtryDtls><TxDtls><Amt Ccy="EUR">60.00</Amt></TxDtls><TxDtls><Amt Ccy="EUR">30.00</Amt></TxDtls></NtryDtls>';
    const r = validateCamt(stmt(bal('OPBD', '0.00') + bal('CLBD', '100.00'), ntry('100.00', 'CRDT', { details })));
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('ok');
    expect(codes(r, 'warning')).toEqual([]);
    expect(find(r, 'DETAIL_SUM_DIFFERS')).toMatchObject({ severity: 'info', basis: 'tool' });
    expect(find(r, 'DETAIL_SUM_DIFFERS').message).toContain('90.00');
  });

  it('signs balances by their indicator (overdrawn accounts)', () => {
    // -500.00 + 800.00 - 100.00 = 200.00
    expect(check(stmt(bal('OPBD', '500.00', 'DBIT') + bal('CLBD', '200.00', 'CRDT'), ntry('800.00', 'CRDT') + ntry('100.00', 'DBIT')))).toMatchObject({
      status: 'ok',
      opening: '-500.00',
      closing: '200.00',
    });
    // 100.00 - 250.00 = -150.00
    expect(check(stmt(bal('PRCD', '100.00') + bal('CLBD', '150.00', 'DBIT'), ntry('250.00', 'DBIT')))).toMatchObject({ status: 'ok', closing: '-150.00', computedClosing: '-150.00' });
    // Same closing amount with the wrong sign is a mismatch of 300.00.
    expect(check(stmt(bal('PRCD', '100.00') + bal('CLBD', '150.00', 'CRDT'), ntry('250.00', 'DBIT')))).toMatchObject({ status: 'mismatch', difference: '-300.00' });
  });

  it('does not flip the sign of a reversal', () => {
    const reversal = ntry('40.00', 'DBIT', { extra: '<RvslInd>true</RvslInd>' });
    expect(check(stmt(bal('OPBD', '100.00') + bal('CLBD', '60.00'), reversal)).status).toBe('ok');
    expect(check(stmt(bal('OPBD', '100.00') + bal('CLBD', '140.00'), reversal)).status).toBe('mismatch');
  });

  it('is exact with five decimals and with large amounts', () => {
    expect(check(stmt(bal('OPBD', '0.1') + bal('CLBD', '0.3'), ntry('0.2')))).toMatchObject({ status: 'ok', computedClosing: '0.30' });
    expect(check(stmt(bal('OPBD', '0.00001') + bal('CLBD', '0.00003'), ntry('0.00002')))).toMatchObject({ status: 'ok', computedClosing: '0.00003' });
    expect(check(stmt(bal('OPBD', '0.00001') + bal('CLBD', '0.00004'), ntry('0.00002')))).toMatchObject({ status: 'mismatch', difference: '-0.00001' });
    expect(check(stmt(bal('OPBD', '9007199254740993.01') + bal('CLBD', '9007199254740994.02'), ntry('1.01')))).toMatchObject({
      status: 'ok',
      computedClosing: '9007199254740994.02',
    });
    expect(check(stmt(bal('OPBD', '9007199254740993.01') + bal('CLBD', '9007199254740994.03'), ntry('1.01'))).status).toBe('mismatch');
  });

  it('agrees for a statement with no entries when the balances are equal', () => {
    expect(check(stmt(bal('OPBD', '100.00') + bal('CLBD', '100.00'), '')).status).toBe('ok');
    expect(check(stmt(bal('OPBD', '100.00') + bal('CLBD', '100.01'), '')).status).toBe('mismatch');
  });

  it('a mismatch is a warning worded as a hint, and the file still has no errors', () => {
    const r = validateCamt(swap(V08, '<Amt Ccy="EUR">10707.94</Amt>', '<Amt Ccy="EUR">10707.95</Amt>'));
    expect(r.noErrors).toBe(true);
    expect(codes(r, 'warning')).toEqual(['BALANCE_MISMATCH']);
    const f = find(r, 'BALANCE_MISMATCH');
    expect(f.basis).toBe('consistency-check');
    expect(f.message).toContain('difference is 0.01');
    expect(f.message).toContain('not as proof');
    expect(r.verdict).toContain('1 warning to review');
  });

  it('leaves entries that are not booked out, and says so', () => {
    const entries = ntry('50.00', 'CRDT') + ntry('20.00', 'DBIT', { status: 'PDNG' }) + ntry('7.00', 'CRDT', { status: 'INFO' });
    const r = validateCamt(stmt(bal('OPBD', '100.00') + bal('CLBD', '150.00'), entries));
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('ok');
    expect(r.summary.statements[0]).toMatchObject({ entryCount: 3, notBookedCount: 2, creditSum: '57.00', debitSum: '20.00', bookedCreditSum: '50.00', bookedDebitSum: '0.00' });
    const note = find(r, 'ENTRIES_NOT_BOOKED');
    expect(note).toMatchObject({ severity: 'info', basis: 'bank-practice' });
    expect(note.message).toContain('2 entries are not booked');
    expect(has(validateCamt(V08), 'ENTRIES_NOT_BOOKED')).toBe(false);
    // Counting the pending entries would not agree.
    expect(check(stmt(bal('OPBD', '100.00') + bal('CLBD', '137.00'), entries)).status).toBe('mismatch');
  });

  it('is skipped, with a note, when the opening balance is absent', () => {
    expect(skippedBecause(stmt(bal('CLBD', '100.00'), ntry('1.00')))).toContain('no opening balance (type OPBD or PRCD)');
    expect(skippedBecause(stmt(bal('CLAV', '100.00') + bal('CLBD', '100.00'), ''))).toContain('no opening balance');
  });

  it('is skipped when the closing balance is absent', () => {
    expect(skippedBecause(stmt(bal('OPBD', '100.00'), ntry('1.00')))).toContain('no closing balance (type CLBD)');
    expect(skippedBecause(stmt(bal('PRCD', '100.00') + bal('CLAV', '101.00'), ntry('1.00')))).toContain('no closing balance');
  });

  it('is skipped for intermediate balances (ITBD), naming them', () => {
    // First part of a split statement: PRCD + ITBD.
    expect(skippedBecause(stmt(bal('PRCD', '100.00') + bal('ITBD', '999.00'), ntry('1.00')))).toContain('interim balances (ITBD)');
    // Middle part: ITBD + ITBD.
    expect(skippedBecause(stmt(bal('ITBD', '100.00') + bal('ITBD', '999.00'), ntry('1.00')))).toContain('interim balances (ITBD)');
    // Last part: ITBD + CLBD.
    expect(skippedBecause(stmt(bal('ITBD', '100.00') + bal('CLBD', '999.00'), ntry('1.00')))).toContain('interim balances (ITBD)');
  });

  it('is skipped for a paginated statement, whatever the balances say', () => {
    const page = (pg: string, last: string): string => `<StmtPgntn><PgNb>${pg}</PgNb><LastPgInd>${last}</LastPgInd></StmtPgntn><CreDtTm>2030-01-15T10:00:00</CreDtTm>`;
    const wrong = bal('OPBD', '100.00') + bal('CLBD', '999.00');
    expect(skippedBecause(stmt(wrong, ntry('1.00'), { statementExtras: page('1', 'false') }))).toContain('page 1, more pages follow');
    expect(skippedBecause(stmt(wrong, ntry('1.00'), { statementExtras: page('2', 'false') }))).toContain('page 2, more pages follow');
    expect(skippedBecause(stmt(wrong, ntry('1.00'), { statementExtras: page('3', 'true') }))).toContain('one page of a split statement (page 3)');
    expect(validateCamt(stmt(wrong, ntry('1.00'), { statementExtras: page('2', 'false') })).summary.statements[0]).toMatchObject({ partial: true, pageNumber: '2' });
    // Page 1 of 1 is a whole statement: the check runs.
    const whole = validateCamt(stmt(wrong, ntry('1.00'), { statementExtras: page('1', 'true') }));
    expect(whole.summary.statements[0]).toMatchObject({ partial: false, pageNumber: '1' });
    expect(whole.summary.statements[0]!.balanceCheck.status).toBe('mismatch');
  });

  it('is skipped when the message itself is paginated', () => {
    const header = (pg: string, last: string): string => `<GrpHdr><MsgId>M1</MsgId><CreDtTm>2030-01-15T10:00:00</CreDtTm><MsgPgntn><PgNb>${pg}</PgNb><LastPgInd>${last}</LastPgInd></MsgPgntn></GrpHdr>`;
    const wrong = bal('OPBD', '100.00') + bal('CLBD', '999.00');
    expect(skippedBecause(stmt(wrong, '', { header: header('1', 'false') }))).toContain('more pages follow');
    expect(skippedBecause(stmt(wrong, '', { header: header('4', 'true') }))).toContain('page 4');
    expect(check(stmt(wrong, '', { header: header('1', 'true') })).status).toBe('mismatch');
    expect(check(stmt(wrong, '', { header: header('001', '1') })).status).toBe('mismatch');
  });

  it('is skipped when a balance or an entry cannot be read', () => {
    expect(skippedBecause(stmt(bal('OPBD', 'abc') + bal('CLBD', '1.00'), ''))).toContain('opening or closing balance has an amount, currency or credit/debit indicator that cannot be read');
    expect(skippedBecause(stmt(bal('OPBD', '1.00', 'PLUS') + bal('CLBD', '1.00'), ''))).toContain('cannot be read');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('CLBD', '1.00'), ntry('1,00')))).toContain('1 entry has an amount or credit/debit indicator that cannot be read');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('CLBD', '1.00'), ntry('1.00', 'X') + ntry('x')))).toContain('2 entries have');
  });

  it('is skipped when currencies differ', () => {
    expect(skippedBecause(stmt(bal('OPBD', '1.00', 'CRDT', 'EUR') + bal('CLBD', '1.00', 'CRDT', 'USD'), ''))).toContain('different currencies');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('CLBD', '2.00'), ntry('1.00', 'CRDT', { ccy: 'USD' })))).toContain('not all in the currency of the balances (EUR)');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('CLBD', '3.00'), ntry('1.00') + ntry('1.00', 'CRDT', { ccy: 'CHF' })))).toContain('not all in the currency');
  });

  it('is skipped when it is unclear which balance to use', () => {
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('OPBD', '2.00') + bal('CLBD', '1.00'), ''))).toContain('several opening or closing balances of the same type');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + bal('PRCD', '2.00') + bal('CLBD', '1.00'), ''))).toContain('both an OPBD and a PRCD balance and they differ');
    // The same balance given twice, or OPBD and PRCD that agree, are not ambiguous.
    expect(check(stmt(bal('OPBD', '1.00') + bal('OPBD', '1.00') + bal('CLBD', '1.00'), '')).status).toBe('ok');
    expect(check(stmt(bal('OPBD', '1.00') + bal('PRCD', '1.00') + bal('CLBD', '1.00'), ''))).toMatchObject({ status: 'ok', openingCode: 'OPBD' });
  });

  it('ignores a proprietary balance that happens to be named like a code', () => {
    const prtry = bal('CLBD', '5.00').replace('<Cd>CLBD</Cd>', '<Prtry>CLBD</Prtry>');
    expect(skippedBecause(stmt(bal('OPBD', '1.00') + prtry, ''))).toContain('no closing balance');
  });

  it('runs on camt.052 when it has opening and closing balances, and is skipped otherwise', () => {
    expect(check(mini({ type: '052', balances: bal('OPBD', '1.00') + bal('CLBD', '3.00'), entries: ntry('2.00') })).status).toBe('ok');
    expect(skippedBecause(mini({ type: '052', balances: '', entries: ntry('2.00') }))).toContain('The report has no balances.');
    expect(skippedBecause(sampleCamt052())).toContain('The report has interim balances (ITBD)');
  });

  it('does not apply to camt.054: one note for the file, none per notification', () => {
    const r = validateCamt(sampleCamt054());
    const notes = r.findings.filter((f) => f.code === 'BALANCE_CHECK_SKIPPED');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ recordType: 'File', line: null });
    expect(notes[0]!.message).toContain('a camt.054 notification carries no balances');
    expect(r.summary.statements[0]!.balanceCheck.status).toBe('skipped');
    expect(r.summary.statements[0]!.balanceCheck.reason).toContain('carries no balances');
  });

  it('checks each statement of a file on its own', () => {
    const two = mini({ balances: bal('OPBD', '1.00') + bal('CLBD', '2.00'), entries: ntry('1.00') });
    const second = two.slice(two.indexOf('<Stmt>'), two.indexOf('</Stmt>') + 8).replace('<Amt Ccy="EUR">2.00</Amt>', '<Amt Ccy="EUR">5.00</Amt>');
    const r = validateCamt(two.replace('</Stmt>\n', `</Stmt>\n${second}`));
    expect(r.summary.statements.map((s) => s.balanceCheck.status)).toEqual(['ok', 'mismatch']);
    expect(find(r, 'BALANCE_MISMATCH').recordType).toBe('Statement 2');
    expect(find(r, 'BALANCE_CHECK_OK').recordType).toBe('Statement 1');
  });
});

/* ------------------------------------------------------------------ */
describe('validateCamt: transactions summary and batches', () => {
  const summary = (inner: string, entries: string, extra: Parameters<typeof mini>[0] = {}): string =>
    mini({ balances: `${bal('ITBD', '0.00')}<TxsSummry>${inner}</TxsSummry>`, entries, ...extra });
  const entries = ntry('10.00') + ntry('5.50') + ntry('2.25', 'DBIT');
  const good =
    '<TtlNtries><NbOfNtries>3</NbOfNtries><Sum>17.75</Sum></TtlNtries><TtlCdtNtries><NbOfNtries>2</NbOfNtries><Sum>15.50</Sum></TtlCdtNtries><TtlDbtNtries><NbOfNtries>1</NbOfNtries><Sum>2.25</Sum></TtlDbtNtries>';

  it('passes when counts and sums agree', () => {
    expect(has(validateCamt(summary(good, entries)), 'SUMMARY_MISMATCH')).toBe(false);
    expect(has(validateCamt(V08), 'SUMMARY_MISMATCH')).toBe(false);
    // Numerically equal is enough: 17.750 and 003.
    expect(has(validateCamt(summary(good.replace('17.75', '17.750').replace('<NbOfNtries>3<', '<NbOfNtries>003<'), entries)), 'SUMMARY_MISMATCH')).toBe(false);
  });

  it('warns for each figure that disagrees', () => {
    const cases: [string, string, string][] = [
      ['<NbOfNtries>3</NbOfNtries>', '<NbOfNtries>4</NbOfNtries>', 'number of entries: the summary says 4, the statement has 3'],
      ['<Sum>17.75</Sum>', '<Sum>17.76</Sum>', 'sum of entries: the summary says 17.76, the entries add up to 17.75'],
      ['<NbOfNtries>2</NbOfNtries>', '<NbOfNtries>1</NbOfNtries>', 'number of credit entries: the summary says 1, the statement has 2'],
      ['<Sum>15.50</Sum>', '<Sum>15.00</Sum>', 'sum of credit entries: the summary says 15.00, the entries add up to 15.50'],
      ['<NbOfNtries>1</NbOfNtries>', '<NbOfNtries>0</NbOfNtries>', 'number of debit entries: the summary says 0, the statement has 1'],
      ['<Sum>2.25</Sum>', '<Sum>-2.25</Sum>', 'sum of debit entries: the summary says -2.25, the entries add up to 2.25'],
    ];
    for (const [from, to, text] of cases) {
      const r = validateCamt(summary(good.replace(from, to), entries));
      expect(codes(r, 'error')).toEqual([]);
      const f = find(r, 'SUMMARY_MISMATCH');
      expect(f).toMatchObject({ severity: 'warning', basis: 'consistency-check' });
      expect(f.message, to).toContain(text);
    }
  });

  it('downgrades to a note on one page of a split statement', () => {
    const paged = '<StmtPgntn><PgNb>1</PgNb><LastPgInd>false</LastPgInd></StmtPgntn>';
    const f = find(validateCamt(summary(good.replace('>3<', '>9<'), entries, { statementExtras: paged })), 'SUMMARY_MISMATCH');
    expect(f.severity).toBe('info');
    expect(f.message).toContain('may cover all pages');
  });

  it('does not compare sums it cannot compute', () => {
    const r = validateCamt(summary(good, ntry('10.00') + ntry('5.50', 'CRDT', { ccy: 'USD' }) + ntry('2.25', 'DBIT')));
    expect(has(r, 'SUMMARY_MISMATCH')).toBe(false);
    expect(r.summary.statements[0]).toMatchObject({ currency: '', creditSum: null, debitSum: null });
  });

  it('notes a batch count that differs from the details listed', () => {
    const batch = (n: string, txs: number): string => `<NtryDtls><Btch><NbOfTxs>${n}</NbOfTxs></Btch>${'<TxDtls><Refs><EndToEndId>E</EndToEndId></Refs></TxDtls>'.repeat(txs)}</NtryDtls>`;
    const r = validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: batch('5', 2) }) }));
    expect(find(r, 'BATCH_COUNT_DIFFERS')).toMatchObject({ severity: 'info', basis: 'tool', value: '5' });
    expect(r.counts.error + r.counts.warning).toBe(0);
    expect(has(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: batch('2', 2) }) })), 'BATCH_COUNT_DIFFERS')).toBe(false);
    // A batch with no breakdown at all (delivered elsewhere) is normal.
    expect(has(validateCamt(mini({ entries: ntry('0.00', 'CRDT', { details: batch('40', 0) }) })), 'BATCH_COUNT_DIFFERS')).toBe(false);
  });

  it('notes a detail sum that differs from the entry, only when every detail has an amount', () => {
    const tx = (amounts: (string | null)[]): string => `<NtryDtls>${amounts.map((a) => `<TxDtls>${a === null ? '' : `<Amt Ccy="EUR">${a}</Amt>`}</TxDtls>`).join('')}</NtryDtls>`;
    const run = (amounts: (string | null)[]) => validateCamt(mini({ balances: bal('ITBD', '0.00'), entries: ntry('100.00', 'CRDT', { details: tx(amounts) }) }));
    expect(has(run(['60.00', '40.00']), 'DETAIL_SUM_DIFFERS')).toBe(false);
    expect(has(run(['60.00', '39.99']), 'DETAIL_SUM_DIFFERS')).toBe(true);
    expect(has(run(['60.00', null]), 'DETAIL_SUM_DIFFERS')).toBe(false);
    expect(has(run([]), 'DETAIL_SUM_DIFFERS')).toBe(false);
    expect(has(validateCamt(V08), 'DETAIL_SUM_DIFFERS')).toBe(false);
    expect(has(validateCamt(V02), 'DETAIL_SUM_DIFFERS')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
describe('summary object', () => {
  it('summarises the version 08 sample', () => {
    const s = validateCamt(V08).summary;
    expect(s).toMatchObject({
      messageType: 'camt.053',
      messageName: 'Bank to Customer Statement',
      version: '08',
      versionStatus: 'reviewed',
      namespace: 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.08',
      messageId: 'SAMPLE-053-08-MSG-0001',
      created: '2030-01-15T20:15:00+01:00',
      statementCount: 1,
      entryCount: 5,
      creditCount: 1,
      debitCount: 4,
      transactionCount: 6,
      currencies: ['EUR'],
    });
    const st = s.statements[0]!;
    expect(st).toMatchObject({
      index: 1,
      id: 'SAMPLE-STMT-2030-011',
      account: 'DE57000000000000010001',
      accountIsIban: true,
      accountCurrency: 'EUR',
      accountName: 'Current account',
      accountOwner: 'Example Trading GmbH',
      servicerBic: 'TESTDE00XXX',
      created: '2030-01-15T20:15:00+01:00',
      fromDateTime: '2030-01-15T00:00:00+01:00',
      toDateTime: '2030-01-15T23:59:59+01:00',
      electronicSequenceNumber: '11',
      legalSequenceNumber: '11',
      pageNumber: '1',
      partial: false,
      entryCount: 5,
      creditCount: 1,
      debitCount: 4,
      notBookedCount: 0,
      transactionCount: 6,
      currency: 'EUR',
      creditSum: '1500.00',
      debitSum: '3292.06',
      bookedCreditSum: '1500.00',
      bookedDebitSum: '3292.06',
      firstBookingDate: '2030-01-15',
      lastBookingDate: '2030-01-15',
    });
    expect(st.balances.map((b) => [b.code, b.name, b.signedAmount, b.currency, b.date])).toEqual([
      ['PRCD', 'Previously closed booked', '12500.00', 'EUR', '2030-01-14'],
      ['CLBD', 'Closing booked', '10707.94', 'EUR', '2030-01-15'],
      ['CLAV', 'Closing available', '10707.94', 'EUR', '2030-01-15'],
    ]);
    expect(st.openingBalance!.code).toBe('PRCD');
    expect(st.closingBalance!.code).toBe('CLBD');
  });

  it('recomputes the sample totals from the raw text independently of the parser', () => {
    // A second, deliberately crude reading of the file: regular expressions over the text.
    for (const [xml, openCode] of [
      [V08, 'PRCD'],
      [V02, 'OPBD'],
    ] as const) {
      const cents = (s: string): number => Math.round(Number(s) * 100);
      const balance = (code: string): number => {
        const m = new RegExp(`<Cd>${code}</Cd>[\\s\\S]*?<Amt Ccy="[A-Z]{3}">([0-9.]+)</Amt>\\s*<CdtDbtInd>(CRDT|DBIT)</CdtDbtInd>`).exec(xml)!;
        return m[2] === 'CRDT' ? cents(m[1]!) : -cents(m[1]!);
      };
      let credit = 0;
      let debit = 0;
      let count = 0;
      for (const m of xml.matchAll(/<Ntry>\s*(?:<NtryRef>[^<]*<\/NtryRef>\s*)?<Amt Ccy="[A-Z]{3}">([0-9.]+)<\/Amt>\s*<CdtDbtInd>(CRDT|DBIT)<\/CdtDbtInd>/g)) {
        count++;
        if (m[2] === 'CRDT') credit += cents(m[1]!);
        else debit += cents(m[1]!);
      }
      const st = validateCamt(xml).summary.statements[0]!;
      expect(count).toBe(st.entryCount);
      expect(credit).toBe(cents(st.creditSum!));
      expect(debit).toBe(cents(st.debitSum!));
      expect(balance(openCode) + credit - debit).toBe(balance('CLBD'));
      expect(balance('CLBD')).toBe(cents(st.balanceCheck.computedClosing!));
    }
  });

  it('summarises unusual balances without throwing', () => {
    const r = validateCamt(mini({ balances: bal('CLBD', 'x', 'DBIT') + bal('CLBD', '2.50', 'DBIT').replace('<Cd>CLBD</Cd>', '<Prtry>House balance</Prtry>') + '<Bal/>' }));
    expect(r.summary.statements[0]!.balances.map((b) => [b.code, b.proprietary, b.name, b.signedAmount, b.amount])).toEqual([
      ['CLBD', false, 'Closing booked', null, 'x'],
      ['House balance', true, '', '-2.50', '2.50'],
      ['', false, '', null, ''],
    ]);
  });

  it('gives booking date range across entries, including date-times', () => {
    const e = (d: string): string => ntry('0.00').replace('<Dt>2030-01-15</Dt>', d);
    const r = validateCamt(mini({ entries: e('<Dt>2030-01-17</Dt>') + e('<DtTm>2030-01-03T23:59:00+01:00</DtTm>') + e('<Dt>garbage</Dt>') + e('<Dt>2030-01-10</Dt>') }));
    expect(r.summary.statements[0]).toMatchObject({ firstBookingDate: '2030-01-03', lastBookingDate: '2030-01-17' });
    expect(validateCamt(mini()).summary.statements[0]).toMatchObject({ firstBookingDate: '', lastBookingDate: '', entryCount: 0, creditSum: '0.00' });
  });
});

/* ------------------------------------------------------------------ */
describe('transactions table and CSV', () => {
  it('gives one row per transaction detail, or per entry when there are none', () => {
    const rows = camtToRows(parseCamt(V08));
    expect(rows.map((r) => [r.entry, r.rowType, r.detail, r.detailCount, r.firstOfEntry, r.amount, r.amountSource, r.entryAmount])).toEqual([
      [1, 'detail', 1, 1, true, '1500.00', 'transaction', '1500.00'],
      [2, 'detail', 1, 1, true, '234.56', 'transaction', '234.56'],
      [3, 'detail', 1, 3, true, '1200.00', 'transaction', '3000.00'],
      [3, 'detail', 2, 3, false, '1000.00', 'transaction', '3000.00'],
      [3, 'detail', 3, 3, false, '800.00', 'transaction', '3000.00'],
      [4, 'detail', 1, 1, true, '45.00', 'transaction', '45.00'],
      [5, 'entry', 0, 0, true, '12.50', 'entry', '12.50'],
    ]);
    const lines = V08.split('\n');
    for (const r of rows) expect(lines[r.line - 1]).toMatch(r.rowType === 'detail' ? /<TxDtls>/ : /<Ntry>/);
  });

  it('fills every column the viewer needs', () => {
    const [r1, r2, r3, , , r6, r7] = camtToRows(parseCamt(V08));
    expect(r1).toMatchObject({
      statement: 1,
      statementId: 'SAMPLE-STMT-2030-011',
      account: 'DE57000000000000010001',
      bookingDate: '2030-01-15',
      valueDate: '2030-01-15',
      creditDebit: 'CRDT',
      amount: '1500.00',
      currency: 'EUR',
      counterpartyName: 'Blake Sample & Partners',
      counterpartyAccount: 'DE78000000000000020002',
      debtorName: 'Blake Sample & Partners',
      creditorName: 'Example Trading GmbH',
      creditorAccount: 'DE57000000000000010001',
      remittanceUnstructured: 'INVOICE 1001 DATED 2030-01-02',
      remittanceStructured: '',
      endToEndId: 'INV-1001',
      bankTransactionCode: 'PMNT-RCDT-ESCT',
      proprietaryCode: 'NTRF+166',
      entryReference: 'E0001',
      servicerReference: 'SB-2030-000101',
      reversal: null,
      status: 'BOOK',
    });
    // A debit: the counterparty is the creditor.
    expect(r2).toMatchObject({ creditDebit: 'DBIT', counterpartyName: 'Sample Supplies AG', counterpartyAccount: 'DE02000000000000030003', debtorName: 'Example Trading GmbH' });
    expect(r2).toMatchObject({ remittanceUnstructured: '', remittanceStructured: 'SUPPLY-2030-0042; OFFICE SUPPLIES JANUARY', creditorReference: 'SUPPLY-2030-0042' });
    expect(r3).toMatchObject({ counterpartyName: 'Alex Example', endToEndId: 'SALARY-0001', bankTransactionCode: 'PMNT-ICDT-SALA' });
    // A return: only the debtor is given, so it is offered as the counterparty of this debit.
    expect(r6).toMatchObject({ reversal: true, creditDebit: 'DBIT', valueDate: '2030-01-13', counterpartyName: 'Evan Mockup', creditorName: '', returnReason: 'AC04' });
    expect(r7).toMatchObject({ rowType: 'entry', counterpartyName: '', additionalInfo: 'ACCOUNT FEE JANUARY 2030', bankTransactionCode: 'ACMT-MDOP-CHRG', endToEndId: '' });
  });

  it('does not offer the account holder as its own counterparty', () => {
    // A credit where only the creditor (the account itself) is named.
    const own = '<NtryDtls><TxDtls><RltdPties><Cdtr><Pty><Nm>Example Trading GmbH</Nm></Pty></Cdtr><CdtrAcct><Id><IBAN>DE57000000000000010001</IBAN></Id></CdtrAcct></RltdPties></TxDtls></NtryDtls>';
    const row = camtToRows(parseCamt(mini({ entries: ntry('1.00', 'CRDT', { details: own }) })))[0]!;
    expect([row.counterpartyName, row.counterpartyAccount, row.creditorName]).toEqual(['', '', 'Example Trading GmbH']);
    // With an unreadable indicator no counterparty is guessed.
    const both = '<NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>A</Nm></Pty></Dbtr><Cdtr><Pty><Nm>B</Nm></Pty></Cdtr></RltdPties></TxDtls></NtryDtls>';
    const unknown = camtToRows(parseCamt(mini({ entries: ntry('1.00', 'XXXX', { details: both }) })))[0]!;
    expect([unknown.counterpartyName, unknown.debtorName, unknown.creditorName]).toEqual(['', 'A', 'B']);
  });

  it('handles version 02: amounts from AmtDtls, or none for a batch detail without one', () => {
    const rows = camtToRows(parseCamt(V02));
    expect(rows.map((r) => [r.entry, r.amount, r.currency, r.amountSource, r.counterpartyName, r.status])).toEqual([
      [1, '1150.75', 'CHF', 'transaction-details', 'Finley Specimen', 'BOOK'],
      [1, '1000.00', 'CHF', 'transaction-details', 'Gray Placeholder GmbH', 'BOOK'],
      [2, '480.00', 'CHF', 'entry', 'Harper Demo Immobilien', 'BOOK'],
      [3, '0.05', 'CHF', 'entry', '', 'BOOK'],
    ]);
    expect(rows[0]!.creditorReference).toBe('000000000000000000000010017');
    expect(rows[2]!.remittanceUnstructured).toBe('RENT WORKSHOP MARCH 2030 CONTRACT 77-1');
    expect(rows[3]!.proprietaryCode).toBe('INTEREST');

    // A batch whose details carry no amounts: the rows have none, and say so. The total is never divided.
    const noAmounts = swapAll(V02, '<AmtDtls>', '<X>').split('</AmtDtls>').join('</X>');
    const batch = camtToRows(parseCamt(noAmounts)).slice(0, 2);
    expect(batch.map((r) => [r.amount, r.currency, r.amountSource, r.entryAmount])).toEqual([
      ['', '', 'none', '2150.75'],
      ['', '', 'none', '2150.75'],
    ]);
  });

  it('joins unstructured remittance with a chosen separator', () => {
    const parsed = parseCamt(V02);
    expect(camtToRows(parsed, { remittanceSeparator: '' })[2]!.remittanceUnstructured).toBe('RENT WORKSHOP MARCH 2030CONTRACT 77-1');
    expect(camtToRows(parsed, { remittanceSeparator: ' / ' })[2]!.remittanceUnstructured).toBe('RENT WORKSHOP MARCH 2030 / CONTRACT 77-1');
  });

  it('offers one row per entry as a second shape', () => {
    const rows = camtToRows(parseCamt(V08), { shape: 'entries' });
    expect(rows.map((r) => [r.entry, r.rowType, r.amount, r.amountSource, r.counterpartyName, r.detailCount])).toEqual([
      [1, 'entry', '1500.00', 'transaction', 'Blake Sample & Partners', 1],
      [2, 'entry', '234.56', 'transaction', 'Sample Supplies AG', 1],
      [3, 'entry', '3000.00', 'entry', '', 3],
      [4, 'entry', '45.00', 'transaction', 'Evan Mockup', 1],
      [5, 'entry', '12.50', 'entry', '', 0],
    ]);
    expect(rows.every((r) => r.firstOfEntry && r.detail === 0)).toBe(true);
    // Either shape sums to the same booked totals through entryAmount.
    const sum = (list: typeof rows): number => list.filter((r) => r.firstOfEntry).reduce((n, r) => n + Math.round(Number(r.entryAmount) * 100), 0);
    expect(sum(rows)).toBe(sum(camtToRows(parseCamt(V08))));
    expect(sum(rows)).toBe(479206);
  });

  it('keeps amounts exact and never rounds five decimals', () => {
    const rows = camtToRows(parseCamt(mini({ entries: ntry('0.12345') + ntry('1') + ntry('007.5') + ntry('123456789012.34') })));
    expect(rows.map((r) => r.amount)).toEqual(['0.12345', '1.00', '7.50', '123456789012.34']);
  });

  it('distinguishes statements in a multi-statement file', () => {
    const rows = camtToRows(parseCamt(sampleCamt053WithErrors()));
    expect(rows.map((r) => [r.statement, r.statementId, r.account, r.entry])).toEqual([
      [1, 'SAMPLE-ERR-STMT-1', 'DE57000000000000010001', 1],
      [1, 'SAMPLE-ERR-STMT-1', 'DE57000000000000010001', 2],
      [1, 'SAMPLE-ERR-STMT-1', 'DE57000000000000010001', 3],
      [1, 'SAMPLE-ERR-STMT-1', 'DE57000000000000010001', 4],
      [2, 'SAMPLE-ERR-STMT-2', 'DE10000000000000080008', 1],
      [2, 'SAMPLE-ERR-STMT-2', 'DE10000000000000080008', 2],
    ]);
  });

  it('reads camt.052 and camt.054 rows', () => {
    const r052 = camtToRows(parseCamt(sampleCamt052()));
    expect(r052.map((r) => [r.status, r.bookingDate, r.valueDate, r.amount, r.creditDebit])).toEqual([
      ['BOOK', '2030-01-16', '2030-01-16', '300.00', 'CRDT'],
      ['PDNG', '', '2030-01-17', '75.25', 'DBIT'],
    ]);
    const r054 = camtToRows(parseCamt(sampleCamt054()));
    expect(r054.map((r) => [r.amount, r.entryAmount, r.counterpartyName, r.remittanceUnstructured])).toEqual([
      ['200.00', '350.00', 'Blake Sample & Partners', 'INVOICE 1003'],
      ['150.00', '350.00', 'Evan Mockup', 'INVOICE 1004'],
    ]);
  });

  it('writes a CSV that parses back to the same cells', () => {
    const parsed = parseCamt(V08);
    const csv = camtToCsv(parsed);
    expect(csv.endsWith('\r\n')).toBe(true);
    const back = parseDelimited(csv, ',');
    expect(back.rows[0]).toEqual([...CAMT_CSV_COLUMNS]);
    expect(back.rows).toHaveLength(8);
    const rows = camtToRows(parsed);
    for (let i = 0; i < rows.length; i++) {
      expect(back.rows[i + 1]).toEqual(camtRowToCsvCells(rows[i]!, false));
      expect(back.rows[i + 1]).toHaveLength(CAMT_CSV_COLUMNS.length);
    }
    const col = (name: (typeof CAMT_CSV_COLUMNS)[number]): string[] => back.rows.slice(1).map((r) => r[CAMT_CSV_COLUMNS.indexOf(name)]!);
    expect(col('Detail')).toEqual(['1 of 1', '1 of 1', '1 of 3', '2 of 3', '3 of 3', '1 of 1', '']);
    expect(col('Row Type')).toEqual(['detail', 'detail', 'detail', 'detail', 'detail', 'detail', 'entry']);
    expect(col('Reversal')).toEqual(['', '', '', '', '', 'true', '']);
    expect(col('Counterparty Name')[0]).toBe('Blake Sample & Partners');
  });

  it('writes the entry amount once per entry so the column can be summed', () => {
    const back = parseDelimited(camtToCsv(parseCamt(V08)), ',');
    const idx = CAMT_CSV_COLUMNS.indexOf('Entry Amount');
    const cells = back.rows.slice(1).map((r) => r[idx]!);
    expect(cells).toEqual(['1500.00', '234.56', '3000.00', '', '', '45.00', '12.50']);
    expect(cells.reduce((n, c) => n + Math.round(Number(c || '0') * 100), 0)).toBe(150000 + 329206);
    const amountIdx = CAMT_CSV_COLUMNS.indexOf('Amount');
    expect(back.rows.slice(1).map((r) => r[amountIdx])).toEqual(['1500.00', '234.56', '1200.00', '1000.00', '800.00', '45.00', '12.50']);
  });

  it('masks every account on request', () => {
    const rows = camtToRows(parseCamt(V08));
    const masked = camtRowToCsvCells(rows[0]!, true);
    const plain = camtRowToCsvCells(rows[0]!, false);
    const at = (name: (typeof CAMT_CSV_COLUMNS)[number]): number => CAMT_CSV_COLUMNS.indexOf(name);
    for (const name of ['Account', 'Counterparty Account', 'Debtor Account', 'Creditor Account'] as const) {
      expect(plain[at(name)], name).toMatch(/^DE\d{20}$/);
      expect(masked[at(name)], name).toMatch(/^\*{18}\d{4}$/);
    }
    const csv = camtToCsv(parseCamt(V08), { maskAccounts: true });
    expect(csv).not.toMatch(/DE\d{20}/);
    expect(csv).toContain('******************0001');
    expect(camtToCsv(parseCamt(V08))).toMatch(/DE57000000000000010001/);
  });

  it('neutralises spreadsheet formulas in text taken from the file', () => {
    const evil =
      '<NtryDtls><TxDtls><Refs><EndToEndId>+49 30 000000</EndToEndId></Refs><RltdPties><Dbtr><Pty><Nm>=HYPERLINK("http://example.invalid","x")</Nm></Pty></Dbtr></RltdPties><RmtInf><Ustrd>@SUM(A1:A9)</Ustrd><Strd><AddtlRmtInf>-2+3</AddtlRmtInf></Strd></RmtInf></TxDtls></NtryDtls>';
    const parsed = parseCamt(mini({ entries: ntry('1.00', 'CRDT', { details: evil, extra: '<NtryRef>=1+1</NtryRef>' }) }));
    const back = parseDelimited(camtToCsv(parsed), ',').rows[1]!;
    const cell = (name: (typeof CAMT_CSV_COLUMNS)[number]): string => back[CAMT_CSV_COLUMNS.indexOf(name)]!;
    expect(cell('Counterparty Name')).toBe(`'=HYPERLINK("http://example.invalid","x")`);
    expect(cell('Debtor Name')).toBe(`'=HYPERLINK("http://example.invalid","x")`);
    expect(cell('Remittance Information')).toBe("'@SUM(A1:A9)");
    expect(cell('Structured Remittance')).toBe("'-2+3");
    expect(cell('End-to-End ID')).toBe("'+49 30 000000");
    expect(cell('Entry Reference')).toBe("'=1+1");
    // Amounts are never negative or signed, so they are never prefixed.
    expect(cell('Amount')).toBe('1.00');
    // It can be switched off for machine consumers.
    const raw = parseDelimited(camtToCsv(parsed, { neutraliseFormulas: false }), ',').rows[1]!;
    expect(raw[CAMT_CSV_COLUMNS.indexOf('Entry Reference')]).toBe('=1+1');
  });

  it('quotes delimiters, quotes and line breaks', () => {
    const tricky = '<NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>Sample, "Quoted" &amp; Co</Nm></Pty></Dbtr></RltdPties><RmtInf><Ustrd>line one\nline two</Ustrd></RmtInf></TxDtls></NtryDtls>';
    const parsed = parseCamt(mini({ entries: ntry('1.00', 'CRDT', { details: tricky }) }));
    const csv = camtToCsv(parsed);
    expect(csv).toContain('"Sample, ""Quoted"" & Co"');
    const back = parseDelimited(csv, ',').rows[1]!;
    expect(back[CAMT_CSV_COLUMNS.indexOf('Debtor Name')]).toBe('Sample, "Quoted" & Co');
    // Whitespace inside a value is collapsed when it is read, so no line break reaches the CSV.
    expect(back[CAMT_CSV_COLUMNS.indexOf('Remittance Information')]).toBe('line one line two');
  });

  it('supports tab output, no header, and ready-made rows', () => {
    const parsed = parseCamt(V02);
    const tsv = camtToCsv(parsed, { delimiter: '\t', eol: '\n', header: false });
    expect(tsv.split('\n')).toHaveLength(5);
    expect(tsv.split('\n')[0]!.split('\t')).toHaveLength(CAMT_CSV_COLUMNS.length);
    const rows = camtToRows(parsed, { shape: 'entries' });
    expect(camtToCsv(rows).split('\r\n')).toHaveLength(5);
    expect(camtToCsv([])).toBe(`${CAMT_CSV_COLUMNS.join(',')}\r\n`);
    expect(camtToCsv(parseCamt(''))).toBe(`${CAMT_CSV_COLUMNS.join(',')}\r\n`);
  });
});

/* ------------------------------------------------------------------ */
describe('hostile and large input', () => {
  it('never throws on garbage', () => {
    const inputs = [
      '',
      '\u0000\u0001\u0002',
      '<',
      '<<<<>>>>',
      '<Document',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt/></Document>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt/><Stmt><Bal/><Ntry/><Ntry><NtryDtls/><NtryDtls><TxDtls/><Btch/></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>',
      '<Document xmlns=""><BkToCstmrStmt><Stmt><Ntry><Amt Ccy="">x</Amt><Sts><Cd/></Sts></Ntry></Stmt></BkToCstmrStmt></Document>',
      '<a:Document xmlns:a="urn:iso:std:iso:20022:tech:xsd:camt.053.001.99999"/>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Stmt><Stmt/></Stmt></Stmt></BkToCstmrStmt></Document>',
      'x'.repeat(100_000),
      '<a>'.repeat(50_000),
      `<Document xmlns="${'u'.repeat(1_000_000)}"/>`,
    ];
    for (const input of inputs) {
      expect(() => {
        const parsed = parseCamt(input);
        const result = validateCamt(parsed);
        camtToRows(parsed);
        camtToRows(parsed, { shape: 'entries' });
        camtToCsv(parsed, { maskAccounts: true });
        expect(typeof result.verdict).toBe('string');
        expect(structuredClone(result.summary)).toEqual(result.summary);
      }, input.slice(0, 60)).not.toThrow();
    }
  });

  it('reports an empty skeleton rather than accepting it', () => {
    const r = validateCamt('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Bal/><Ntry/></Stmt></BkToCstmrStmt></Document>');
    expect(r.noErrors).toBe(false);
    expect(r.counts.error).toBeGreaterThanOrEqual(10);
    expect(r.summary.statements[0]).toMatchObject({ entryCount: 1, creditSum: null });
  });

  it('never throws on mutated samples (deterministic fuzz)', () => {
    let seed = 987654321;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const junk = ['<', '>', '&', '"', '/', '<Ntry>', '</Stmt>', '<Amt>', 'Ccy=""', '<Sts>', '<![CDATA[', '-1', ',', '<Bal>', '<TxDtls>', 'xmlns="x"', '\u0000'];
    for (const base of [V08, V02, sampleCamt052(), sampleCamt054()]) {
      for (let i = 0; i < 300; i++) {
        const at = rnd(base.length);
        const j = junk[rnd(junk.length)]!;
        const mutated = base.slice(0, at) + j + base.slice(at + rnd(30));
        expect(() => {
          const parsed = parseCamt(mutated);
          validateCamt(parsed);
          camtToCsv(parsed);
        }).not.toThrow();
      }
    }
  });

  it('caps the number of findings and says how many were left out', () => {
    const many = mini({ entries: ntry('x', 'y').repeat(3000) });
    const r = validateCamt(many, { maxFindings: 100 });
    expect(r.findings).toHaveLength(101);
    const note = find(r, 'FINDINGS_TRUNCATED');
    expect(note.severity).toBe('info');
    expect(note.message).toMatch(/first 100 findings.*5,9\d\d more/);
    expect(has(validateCamt(V08), 'FINDINGS_TRUNCATED')).toBe(false);
    expect(validateCamt(many).findings.length).toBe(2001);
  });

  it('passes XML limits through', () => {
    expect(codes(validateCamt(V08, { xmlLimits: { maxLength: 1000 } }))).toEqual(['XML_TOO_LARGE']);
    expect(codes(validateCamt(V08, { xmlLimits: { maxDepth: 5 } }), 'error')).toEqual(['XML_TOO_DEEP']);
    expect(parseCamt(V08, { xmlLimits: { maxElements: 50 } }).truncated).toBe(true);
  });

  it('handles a statement with 50,000 entries and 100,000 details in reasonable time', () => {
    const details = (i: number): string =>
      `<NtryDtls><TxDtls><Refs><EndToEndId>E2E-${i}-1</EndToEndId></Refs><Amt Ccy="EUR">0.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><RltdPties><Dbtr><Pty><Nm>Payer ${i}</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>DE57000000000000010001</IBAN></Id></DbtrAcct></RltdPties><RmtInf><Ustrd>INVOICE ${i}</Ustrd></RmtInf></TxDtls><TxDtls><Refs><EndToEndId>E2E-${i}-2</EndToEndId></Refs><Amt Ccy="EUR">0.51</Amt><CdtDbtInd>CRDT</CdtDbtInd></TxDtls></NtryDtls>`;
    const parts: string[] = [];
    const N = 50_000;
    for (let i = 0; i < N; i++) parts.push(ntry('1.01', 'CRDT', { details: details(i) }));
    // 50,000 x 1.01 = 50,500.00
    const xml = mini({ balances: bal('OPBD', '0.00') + bal('CLBD', '50500.00'), entries: parts.join('') });
    expect(xml.length).toBeGreaterThan(25_000_000);
    const started = Date.now();
    const parsed = parseCamt(xml);
    const result = validateCamt(parsed);
    const rows = camtToRows(parsed);
    const csv = camtToCsv(rows);
    const elapsed = Date.now() - started;
    expect(result.counts.error).toBe(0);
    expect(result.counts.warning).toBe(0);
    expect(result.summary.statements[0]).toMatchObject({ entryCount: N, transactionCount: 2 * N, creditSum: '50500.00' });
    expect(result.summary.statements[0]!.balanceCheck.status).toBe('ok');
    expect(rows).toHaveLength(2 * N);
    expect(csv.length).toBeGreaterThan(5_000_000);
    expect(elapsed).toBeLessThan(20_000);
  }, 60_000);
});

/* ------------------------------------------------------------------ */
describe('samples', () => {
  it('are stable, well-formed and use only invented identifiers', () => {
    for (const make of [sampleCamt053, sampleCamt053V02, sampleCamt053WithErrors, sampleCamt052, sampleCamt054]) {
      const xml = make();
      expect(make()).toBe(xml);
      expect(parseCamt(xml).wellFormed).toBe(true);
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.05')).toBe(true);
      expect(xml.endsWith('</Document>\n')).toBe(true);
      // Every IBAN uses the all-zero bank code and has valid check digits; every BIC starts with TEST.
      for (const m of xml.matchAll(/<IBAN>([^<]+)<\/IBAN>/g)) {
        expect(m[1]).toMatch(/^(DE\d{2}0{12}\d{6}|CH\d{2}0{12}\d{5})$/);
        expect(isIbanChecksumValid(m[1]!), m[1]).toBe(true);
      }
      for (const m of xml.matchAll(/<BIC(?:FI)?>([^<]+)<\/BIC(?:FI)?>/g)) expect(m[1]).toMatch(/^TEST[A-Z]{2}0\dXXX$/);
      expect(xml).not.toMatch(/@|https?:\/\/(?!www\.w3\.org)/);
    }
  });

  it('cover two schema versions', () => {
    expect(parseCamt(sampleCamt053()).version).toBe('08');
    expect(parseCamt(sampleCamt053V02()).version).toBe('02');
    expect(getCamtBalanceType(parseCamt(sampleCamt053()).statements[0]!.balances[0]!.f.type!.text)!.code).toBe('PRCD');
    expect(parseCamt(sampleCamt053V02()).statements[0]!.balances[0]!.f.type!.text).toBe('OPBD');
  });
});
