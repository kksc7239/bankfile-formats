import { describe, expect, it } from 'vitest';
import { columnHasDecimals, parseAmountToCents } from '../src/csv/amount.js';
import { detectDelimiter, neutraliseFormula, parseDelimited, quoteCell, toCsv } from '../src/csv/csv.js';

describe('parseAmountToCents', () => {
  const ok = (s: string, ctx = false): number => {
    const r = parseAmountToCents(s, { columnHasDecimals: ctx });
    if (!r.ok) throw new Error(`expected "${s}" to parse: ${r.error}`);
    return r.cents;
  };
  const bad = (s: string, ctx = false): string => {
    const r = parseAmountToCents(s, { columnHasDecimals: ctx });
    if (r.ok) throw new Error(`expected "${s}" to be rejected, got ${r.cents}`);
    return r.error;
  };

  it('parses plain amounts exactly', () => {
    expect(ok('1234.56')).toBe(123456);
    expect(ok('0.01')).toBe(1);
    expect(ok('.5')).toBe(50);
    expect(ok('.05')).toBe(5);
    expect(ok('12')).toBe(1200);
    expect(ok('12.5')).toBe(1250);
    expect(ok('  42.10  ')).toBe(4210);
    expect(ok('0')).toBe(0);
    expect(ok('0.00')).toBe(0);
    expect(ok('007.10')).toBe(710);
  });

  it('is exact where floating point is not', () => {
    // 0.1 + 0.2 !== 0.3, 1.15 * 100 = 114.99999999999999, 4.35 * 100 = 434.99999999999994 in binary floating point
    expect(ok('0.1') + ok('0.2')).toBe(ok('0.3'));
    expect(ok('1.15')).toBe(115);
    expect(ok('4.35')).toBe(435);
    expect(ok('8.2')).toBe(820);
    expect(ok('19.99')).toBe(1999);
    expect(ok('1001.10')).toBe(100110);
    expect(ok('99999999.99')).toBe(9999999999);
    expect(ok('16777217.01')).toBe(1677721701);
  });

  it('accepts a dollar sign and valid thousands separators', () => {
    expect(ok('$1,234.56')).toBe(123456);
    expect(ok('$ 12.00')).toBe(1200);
    expect(ok('1,234,567.89')).toBe(123456789);
    expect(ok('USD 5.00')).toBe(500);
    expect(ok('5.00 USD')).toBe(500);
  });

  it('rejects more than two decimals rather than rounding', () => {
    expect(bad('1.234')).toMatch(/unclear/);
    expect(bad('10.999')).toMatch(/unclear|more than two/);
    expect(bad('1.2345')).toMatch(/more than two decimal places/);
    expect(bad('1,234.567')).toMatch(/more than two decimal places/);
  });

  it('rejects "1,234" in a column that otherwise has decimals, and accepts it when unambiguous', () => {
    expect(bad('1,234', true)).toMatch(/ambiguous/);
    expect(bad('12,345', true)).toMatch(/ambiguous/);
    expect(ok('1,234', false)).toBe(123400);
    expect(ok('1,234.00', true)).toBe(123400);
    expect(ok('1234', true)).toBe(123400);
  });

  it('rejects decimal commas and European formats', () => {
    expect(bad('12,50')).toMatch(/comma as the decimal separator/);
    expect(bad('1.234,56')).toMatch(/comma after the decimal point/);
    expect(bad('1.234.567,89')).toMatch(/more than one decimal point/);
    expect(bad('1,23,456')).toMatch(/not valid thousands separators/);
    expect(bad('1,2345')).toMatch(/not valid thousands separators/);
    expect(bad(',123')).toMatch(/thousands separators/);
  });

  it('rejects negatives, signs, text, blanks and scientific notation', () => {
    expect(bad('-5.00')).toMatch(/Negative/);
    expect(bad('(5.00)')).toMatch(/Negative/);
    expect(bad('5.00-')).toMatch(/Negative/);
    expect(bad('+5.00')).toMatch(/plus sign/);
    expect(bad('')).toMatch(/empty/);
    expect(bad('   ')).toMatch(/empty/);
    expect(bad('$')).toMatch(/empty/);
    expect(bad('abc')).toMatch(/not a number/);
    expect(bad('12.5O')).toMatch(/not a number/);
    expect(bad('1.2E+05')).toMatch(/scientific notation/);
    expect(bad('1e3')).toMatch(/scientific notation/);
    expect(bad('1 234.56')).toMatch(/spaces/);
    expect(bad('12.')).toMatch(/ends with a decimal point/);
    expect(bad('1.2.3')).toMatch(/more than one decimal point/);
    expect(bad('£12.00')).toMatch(/not a number/);
  });

  it('rejects amounts larger than an entry can carry', () => {
    expect(bad('100000000.00')).toMatch(/exceeds/);
    expect(bad('99999999999')).toMatch(/exceeds/);
    expect(ok('99,999,999.99')).toBe(9999999999);
  });

  it('detects whether a column uses decimals', () => {
    expect(columnHasDecimals(['100', '200.50', '300'])).toBe(true);
    expect(columnHasDecimals(['100', '1,200', '300'])).toBe(false);
    expect(columnHasDecimals([])).toBe(false);
  });
});

describe('parseDelimited', () => {
  it('parses comma-separated text with quotes', () => {
    const r = parseDelimited('name,amount\r\n"Example, Alex",12.50\r\n"She said ""hi""",1\r\n');
    expect(r.delimiter).toBe(',');
    expect(r.rows).toEqual([['name', 'amount'], ['Example, Alex', '12.50'], ['She said "hi"', '1']]);
    expect(r.rowLines).toEqual([1, 2, 3]);
    expect(r.unterminatedQuote).toBe(false);
  });

  it('parses a paste from Excel (tab-separated, amounts with commas)', () => {
    const pasted = 'Name\tRouting\tAccount\tAmount\r\nAlex Example\t222222226\t1001001\t"1,500.00"\r\nBlake Sample\t123456780\t2002002\t2345.67\r\n';
    const r = parseDelimited(pasted);
    expect(r.delimiter).toBe('\t');
    expect(r.rows[1]).toEqual(['Alex Example', '222222226', '1001001', '1,500.00']);
    expect(r.rows).toHaveLength(3);
  });

  it('handles semicolons, line breaks inside quotes, blank lines and a BOM', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    const r = parseDelimited('﻿a,b\n\n"line1\nline2",x\n\n');
    expect(r.rows).toEqual([['a', 'b'], ['line1\nline2', 'x']]);
    expect(r.rowLines).toEqual([1, 3]);
  });

  it('trims unquoted cells, keeps quoted whitespace, and handles a missing final newline', () => {
    expect(parseDelimited(' a , b \n" c ",d').rows).toEqual([['a', 'b'], [' c ', 'd']]);
    expect(parseDelimited('a,b\n1,').rows).toEqual([['a', 'b'], ['1', '']]);
  });

  it('reports an unterminated quote', () => {
    expect(parseDelimited('a,b\n"open,1\n2,3').unterminatedQuote).toBe(true);
  });
});

describe('formula injection', () => {
  it('prefixes cells that a spreadsheet would execute', () => {
    for (const v of ['=1+1', '=HYPERLINK("http://example.invalid","x")', '+1+1', '-1+1', '@SUM(A1)', '=cmd|\' /C calc\'!A0', '  =1+1', '\t=1+1', '\r=1+1', '-ACME CORP', '+15551234567']) {
      expect(neutraliseFormula(v), v).toBe(`'${v}`);
    }
  });
  it('leaves ordinary values alone', () => {
    for (const v of ['ALEX EXAMPLE', '1234.56', '222222226', '', 'A=B', 'user@example.com', 'O\'BRIEN', '2027-01-15', '001234']) {
      expect(neutraliseFormula(v), v).toBe(v);
    }
  });
  it('is applied by toCsv, together with quoting', () => {
    const csv = toCsv([
      ['Name', 'Amount', 'Addenda'],
      ['=HYPERLINK("http://example.invalid","click")', '10.00', 'ok'],
      ['Example, Alex', '1,500.00', '@SUM(1)'],
      ['"Quoted"', '-5', 'line1\nline2'],
    ]);
    expect(csv).toBe(
      [
        'Name,Amount,Addenda',
        '"\'=HYPERLINK(""http://example.invalid"",""click"")",10.00,ok',
        '"Example, Alex","1,500.00",\'@SUM(1)',
        '"""Quoted""",\'-5,"line1\nline2"',
        '',
      ].join('\r\n'),
    );
  });
  it('round-trips through parseDelimited', () => {
    const rows = [['a', 'b,c', 'd"e', ' padded ', 'multi\nline'], ['1', '2', '3', '4', '5']];
    expect(parseDelimited(toCsv(rows)).rows).toEqual(rows);
  });
  it('writes tab-separated text for the clipboard without breaking cells', () => {
    expect(toCsv([['a\tb', '=x', 'c\nd']], { delimiter: '\t', eol: '\n' })).toBe("a b\t'=x\tc d\n");
  });
  it('quotes cells only when needed', () => {
    expect(quoteCell('plain')).toBe('plain');
    expect(quoteCell('a,b')).toBe('"a,b"');
    expect(quoteCell('a"b')).toBe('"a""b"');
  });
});
