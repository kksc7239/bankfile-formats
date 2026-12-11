import { describe, expect, it } from 'vitest';
import {
  BAI2_SUMMARY_CSV_COLUMNS,
  BAI2_TRANSACTION_CSV_COLUMNS,
  bai2CleanSample,
  bai2ErrorSample,
  bai2SummaryRowToCsvCells,
  bai2SummaryToCsv,
  bai2ToRows,
  bai2ToSummaryRows,
  bai2TransactionRowToCsvCells,
  bai2TransactionsToCsv,
  describeBai2Funds,
  parseBai2,
  validateBai2,
} from '../src/bai2/index.js';
import { parseDelimited, toCsv } from '../src/csv/csv.js';
import { cleanLines, oneAccount } from './bai2-helpers.js';

const parsed = parseBai2(bai2CleanSample());
const rows = bai2ToRows(parsed);
const summary = bai2ToSummaryRows(parsed);
const one = (body: string[]) => parseBai2(oneAccount(['03,00123456,,010,-500,,/', ...body]).join('\n'));

describe('BAI2 transactions table', () => {
  it('has one row per 16 record, with account, date, direction and decoded funds type', () => {
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({
      line: 6,
      groupIndex: 0,
      accountIndex: 0,
      accountNumber: '000111222333',
      currency: 'USD',
      date: '2030-01-14',
      typeCode: '165',
      typeDescription: null,
      typeLabel: 'Type code 165',
      category: 'credit',
      direction: 'credit',
      amountMinor: '150000',
      amount: '1500.00',
      amountRaw: '150000',
      decimals: 2,
      fundsType: '0',
      fundsDetail: 'Immediate availability',
      valueDate: '',
      bankReference: 'BK0001',
      customerReference: 'CUST0001',
      text: 'ACH CREDIT EXAMPLE CUSTOMER ONE',
      textLines: ['ACH CREDIT EXAMPLE CUSTOMER ONE'],
      raw: ['16,165,150000,0,BK0001,CUST0001,ACH CREDIT EXAMPLE CUSTOMER ONE'],
    });
    expect(rows.map((r) => `${r.line} ${r.typeCode} ${r.direction} ${r.amount} ${r.fundsType}`)).toEqual([
      '6 165 credit 1500.00 0',
      '7 115 credit 1200.00 S',
      '9 195 credit 800.00 V',
      '10 475 debit 424.50 0',
      '11 455 debit 1250.00 1',
      '15 301 credit 1000.00 D',
      '17 890   ',
    ]);
  });

  it('decodes V, S and D funds types and keeps text lines apart', () => {
    expect(rows[1]).toMatchObject({
      fundsDetail: 'Distributed availability: immediate 1000.00, one-day 150.00, two-or-more-day 50.00',
      text: 'LOCKBOX DEPOSIT\nREMITTANCE BATCH 0001, 3 ITEMS',
      textLines: ['LOCKBOX DEPOSIT', 'REMITTANCE BATCH 0001, 3 ITEMS'],
      customerReference: '',
    });
    expect(rows[2]).toMatchObject({ fundsDetail: 'Value dated 2030-01-15 09:00', valueDate: '2030-01-15', text: 'INCOMING WIRE/REF 0001' });
    expect(rows[3]).toMatchObject({ customerReference: '1001', text: '', textLines: [] });
    expect(rows[5]).toMatchObject({ fundsDetail: 'Distributed availability: 0 days 600.00, 1 day 400.00', bankReference: 'BK0006', accountNumber: '000444555666', accountIndex: 1 });
    expect(rows[6]).toMatchObject({ typeDescription: 'Non-monetary information', category: 'nonMonetary', direction: '', amountMinor: null, amount: '', fundsType: '', fundsDetail: '' });
    expect(describeBai2Funds(null, 2)).toBe('');
  });

  it('shows unknown codes by number and never invents a description or a direction', () => {
    const r = bai2ToRows(one(['16,850,100,0,B,C,T', '16,720,100,0,B,C,T', '16,ABC,100,Q,B,C,T', '16']));
    expect(r.map((x) => [x.typeCode, x.typeDescription, x.typeLabel, x.direction, x.category])).toEqual([
      ['850', null, 'Type code 850', '', 'unknown'],
      ['720', null, 'Type code 720', '', 'loan'],
      ['ABC', null, 'Type code ABC', '', 'unknown'],
      ['', null, '', '', 'unknown'],
    ]);
    expect(r[2]!.fundsDetail).toBe('Funds type Q (not a BAI2 funds type)');
    expect(r[3]).toMatchObject({ amount: '', bankReference: '', text: '' });
  });

  it('keeps amounts that are not numbers out of the amount column but in amountRaw', () => {
    const r = bai2ToRows(one(['16,165,1.50,0,B,C,T']))[0]!;
    expect(r).toMatchObject({ amountMinor: null, amount: '', amountRaw: '1.50' });
  });

  it('applies decimal overrides', () => {
    expect(bai2ToRows(parsed, { decimalOverrides: { USD: 0 } })[0]!.amount).toBe('150000');
    expect(bai2ToSummaryRows(parsed, { decimalOverrides: { CAD: 3 } })[10]).toMatchObject({ currency: 'CAD', amount: '500.000', decimals: 3 });
  });

  it('still shows what could be read from the error sample', () => {
    const r = bai2ToRows(parseBai2(bai2ErrorSample()));
    expect(r).toHaveLength(7);
    expect(r[0]).toMatchObject({ amount: '', amountRaw: '1500.00' });
    expect(r[4]).toMatchObject({ amount: '-1250.00', direction: 'debit' });
  });
});

describe('BAI2 account summary table', () => {
  it('has one row per status or summary amount', () => {
    expect(summary).toHaveLength(12);
    expect(summary[0]).toEqual({
      line: 3,
      groupIndex: 0,
      accountIndex: 0,
      accountNumber: '000111222333',
      currency: 'USD',
      asOfDate: '2030-01-14',
      typeCode: '010',
      typeDescription: 'Opening ledger balance',
      typeLabel: 'Opening ledger balance',
      category: 'status',
      kind: 'status',
      direction: '',
      amountMinor: '1250000',
      amount: '12500.00',
      amountRaw: '1250000',
      decimals: 2,
      itemCount: '',
      fundsType: '',
      fundsDetail: '',
    });
    expect(summary[4]).toMatchObject({ line: 5, typeCode: '100', kind: 'summary', direction: 'credit', itemCount: '3', fundsType: 'Z', amount: '3500.00' });
    expect(summary[6]).toMatchObject({ accountNumber: '000444555666', typeCode: '010', amount: '-250.00', amountMinor: '-25000' });
    expect(summary[8]).toMatchObject({ typeCode: '100', fundsType: 'D', fundsDetail: 'Distributed availability: 0 days 600.00, 1 day 400.00' });
    expect(summary[11]).toMatchObject({ groupIndex: 1, accountIndex: 0, currency: 'CAD', asOfDate: '2030-01-15', typeCode: '015' });
  });

  it('matches the items in the validation summary', () => {
    const s = validateBai2(parsed).summary;
    expect(s.groups.flatMap((g) => g.accounts.flatMap((a) => a.items))).toEqual(summary);
  });
});

describe('BAI2 CSV export', () => {
  it('writes the transactions with a header row, and round-trips through the CSV reader', () => {
    const csv = bai2TransactionsToCsv(rows);
    const back = parseDelimited(csv, ',');
    expect(back.rows[0]).toEqual([...BAI2_TRANSACTION_CSV_COLUMNS]);
    expect(back.rows).toHaveLength(8);
    expect(back.rows[1]).toEqual(['000111222333', 'USD', '2030-01-14', '165', '', 'credit', '1500.00', '0', 'Immediate availability', '', 'BK0001', 'CUST0001', 'ACH CREDIT EXAMPLE CUSTOMER ONE']);
    expect(back.rows[2]![12]).toBe('LOCKBOX DEPOSIT\nREMITTANCE BATCH 0001, 3 ITEMS');
    expect(back.rows[7]![4]).toBe('Non-monetary information');
    expect(csv.endsWith('\r\n')).toBe(true);
    for (const r of rows) expect(bai2TransactionRowToCsvCells(r)).toHaveLength(BAI2_TRANSACTION_CSV_COLUMNS.length);
    for (const r of summary) expect(bai2SummaryRowToCsvCells(r)).toHaveLength(BAI2_SUMMARY_CSV_COLUMNS.length);
  });

  it('lets the user choose how text from continuation records is joined', () => {
    expect(bai2TransactionRowToCsvCells(rows[1]!)[12]).toBe('LOCKBOX DEPOSIT\nREMITTANCE BATCH 0001, 3 ITEMS');
    expect(bai2TransactionRowToCsvCells(rows[1]!, { textJoin: ' ' })[12]).toBe('LOCKBOX DEPOSIT REMITTANCE BATCH 0001, 3 ITEMS');
    expect(bai2TransactionRowToCsvCells(rows[1]!, { textJoin: '' })[12]).toBe('LOCKBOX DEPOSITREMITTANCE BATCH 0001, 3 ITEMS');
  });

  it('masks account numbers on request', () => {
    expect(bai2TransactionRowToCsvCells(rows[0]!, { maskAccounts: true })[0]).toBe('********2333');
    expect(bai2SummaryRowToCsvCells(summary[0]!, { maskAccounts: true })[0]).toBe('********2333');
    expect(bai2SummaryRowToCsvCells(summary[0]!)[0]).toBe('000111222333');
    expect(bai2SummaryToCsv(summary, { maskAccounts: true })).not.toContain('000111222333');
  });

  it('keeps a negative balance a number while neutralising formulas everywhere else', () => {
    const p = one(['16,165,100,0,=HYPERLINK("x"),+CMD,-2+3', '88,@SUM(A1)', '16,475,100,0,B,C,=1+1']);
    const csv = bai2TransactionsToCsv(bai2ToRows(p));
    const back = parseDelimited(csv, ',').rows;
    expect(back[1]!.slice(10)).toEqual([`'=HYPERLINK("x")`, `'+CMD`, `'-2+3\n@SUM(A1)`]);
    expect(back[2]![12]).toBe(`'=1+1`);
    expect(back[1]![6]).toBe('1.00');
    const s = parseDelimited(bai2SummaryToCsv(bai2ToSummaryRows(p)), ',').rows;
    expect(s[1]).toEqual(['00123456', 'USD', '2030-01-14', '010', 'Opening ledger balance', 'status', '-5.00', '', '', '']);
    // An account number that looks like a formula is neutralised too.
    const evil = parseBai2(oneAccount(['03,=1+1,,010,500,,/']).join('\n'));
    expect(parseDelimited(bai2SummaryToCsv(bai2ToSummaryRows(evil)), ',').rows[1]![0]).toBe(`'=1+1`);
    // Cells passed through the shared writer are safe as well (there a negative amount gets the apostrophe).
    const shared = parseDelimited(toCsv(bai2ToRows(p).map((r) => bai2TransactionRowToCsvCells(r))), ',').rows;
    expect(shared[0]![10]).toBe(`'=HYPERLINK("x")`);
  });

  it('supports semicolon and tab delimiters, a decimal comma, LF and no header', () => {
    const semi = bai2SummaryToCsv(summary, { delimiter: ';', decimalSeparator: ',', eol: '\n' });
    expect(semi.split('\n')[0]).toBe(BAI2_SUMMARY_CSV_COLUMNS.join(';'));
    expect(semi.split('\n')[1]).toBe('000111222333;USD;2030-01-14;010;Opening ledger balance;status;12500,00;;;');
    expect(semi.split('\n')[7]).toContain(';-250,00;');
    const comma = bai2SummaryToCsv(summary, { decimalSeparator: ',' });
    expect(comma.split('\r\n')[1]).toContain(',"12500,00",');
    const tab = bai2TransactionsToCsv(rows, { delimiter: '\t', header: false, eol: '\n' });
    const tabLines = tab.trimEnd().split('\n');
    expect(tabLines).toHaveLength(7);
    expect(tabLines[1]!.split('\t')[12]).toBe('LOCKBOX DEPOSIT REMITTANCE BATCH 0001, 3 ITEMS');
    expect(bai2TransactionsToCsv([], { header: false })).toBe('');
    expect(bai2TransactionsToCsv([])).toBe(BAI2_TRANSACTION_CSV_COLUMNS.join(',') + '\r\n');
  });

  it('quotes text that contains commas, quotes and line breaks', () => {
    const p = one(['16,165,100,0,B,C,SAID "HELLO", THEN LEFT']);
    const csv = bai2TransactionsToCsv(bai2ToRows(p), { header: false });
    expect(csv).toContain('"SAID ""HELLO"", THEN LEFT"');
    expect(parseDelimited(csv, ',').rows[0]![12]).toBe('SAID "HELLO", THEN LEFT');
  });
});

describe('BAI2: large and hostile input', () => {
  it('reads a file of 100,000 transactions quickly and gets its totals right', () => {
    const body = ['03,123,,010,0,,/'];
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      body.push(`16,${i % 2 === 0 ? '165' : '475'},${i + 1},0,BK${i},CU${i},PAYMENT ${i}`);
      if (i % 10 === 0) body.push('88,SECOND LINE, WITH COMMA');
    }
    const total = (n * (n + 1)) / 2;
    const text = oneAccount(body, { total }).join('\n');
    const started = Date.now();
    const r = validateBai2(text);
    const table = bai2ToRows(parseBai2(text));
    const csv = bai2TransactionsToCsv(table);
    const elapsed = Date.now() - started;
    expect(r.findings).toEqual([]);
    expect(r.summary.transactionCount).toBe(n);
    expect(r.summary.recordCount).toBe(body.length + 5);
    expect(r.summary.groups[0]!.accounts[0]!.computedControlTotal).toBe(String(total));
    expect(table).toHaveLength(n);
    expect(csv.length).toBeGreaterThan(n * 40);
    expect(elapsed).toBeLessThan(10_000);
  });

  it('never throws, whatever it is given', () => {
    const hostile: string[] = [
      '',
      '﻿',
      '\n\r\n\r',
      '/',
      ',',
      '////,,,,',
      '88',
      '88,',
      '88/',
      '01',
      '01/',
      '01,',
      '99,',
      '16',
      '03',
      '03,',
      '03,,,',
      '01,a/\n02/\n03/\n16/\n49/\n98/\n99/',
      '01,a,b,c,d,e,f,g,h,i,j,k/\n02,,,,,,,,,,/\n03,,,,,,,,,,,,,/\n16,,,,,,,,,,,,\n49,,,,/\n98,,,,,/\n99,,,,,/',
      '16,165,100,D,999999999999999999999,1,2\n88,3,4',
      '16,165,100,D,1000000\n88,1,2,3,4,5',
      '03,1,,100,5,,D,5,1/',
      '03,1,,100,5,,S/\n03,1,,100,5,,V/',
      '49,1,1/\n98,1,1,1/\n99,1,1,1/\n01,x/',
      '99,1,1,1/\n99,1,1,1/',
      '01,' + 'x'.repeat(100_000),
      '16,' + ','.repeat(50_000),
      '03,1,,' + '010,1,,,'.repeat(20_000) + '/',
      '88,'.repeat(10_000),
      Array.from({ length: 5000 }, () => '88,x').join('\n'),
      Array.from({ length: 5000 }, () => '02,a,b,1,300114,,,/').join('\n'),
      '\u0000\u0001\u0002,￿/\n01,\u0000/',
      '01,💥,💥,300115,0600,1,,,2/\n02,é,ü,1,300114,,,/\n03,ß,,010,5,,/\n49,5,2/\n98,5,1,4/\n99,5,1,6/',
      '__proto__,constructor/\n02,__proto__,toString,1,300114,,hasOwnProperty,/\n03,__proto__,constructor,010,1,,/\n16,toString,1,__proto__,,,/',
      '<?xml version="1.0"?><Document><BkToCstmrStmt/></Document>',
      ':20:STARTUMS\n:25:10010010/1234567890\n:60F:C300114EUR1000,00',
      '101 000000000 0000000003001150600A094101EXAMPLE',
      '01,0,0,300115,0600,1,5,,2/' + 'x'.repeat(4),
      cleanLines().join(''),
      cleanLines().reverse().join('\n'),
      cleanLines().join('\n').replace(/,/g, ';'),
      cleanLines().join('\n').replace(/\//g, ''),
      cleanLines().join('\n').slice(0, 333),
    ];
    for (const input of hostile) {
      const label = JSON.stringify(input.slice(0, 40));
      expect(() => {
        const p = parseBai2(input);
        const r = validateBai2(p);
        const t = bai2ToRows(p);
        const s = bai2ToSummaryRows(p);
        bai2TransactionsToCsv(t, { maskAccounts: true });
        bai2SummaryToCsv(s, { delimiter: '\t' });
        expect(r.counts.error + r.counts.warning + r.counts.info, label).toBe(r.findings.length);
        for (const f of r.findings) {
          expect(typeof f.message, label).toBe('string');
          if (f.start !== null && f.end !== null) expect(f.end, label).toBeGreaterThanOrEqual(f.start);
        }
        JSON.stringify(r);
      }, label).not.toThrow();
    }
    // Not a string at all: treated as empty rather than throwing.
    expect(() => validateBai2(undefined as unknown as string)).not.toThrow();
    expect(() => parseBai2(null as unknown as string)).not.toThrow();
  });

  it('treats every non-BAI2 file as an error, not as a clean result', () => {
    for (const input of ['<?xml version="1.0"?><Document/>', ':20:STARTUMS\n:25:1/2', 'Date,Amount\n2030-01-15,100.00', 'hello']) {
      expect(validateBai2(input).noErrors, input).toBe(false);
    }
  });
});
