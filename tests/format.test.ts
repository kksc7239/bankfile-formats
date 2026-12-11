import { describe, expect, it } from 'vitest';
import {
  computeBlockCount,
  computeCheckDigit,
  computeEntryHash,
  computePaddingCount,
  dayOfWeek,
  explainCheckDigit,
  formatAlphanumeric,
  formatCents,
  formatCentsGrouped,
  formatNumeric,
  formatYYMMDD,
  isValidHHMM,
  isValidRoutingNumber,
  parseIsoDate,
  parseYYMMDD,
  sumEntryHashes,
  toPrintableAscii,
} from '../src/nacha/index.js';

describe('formatNumeric', () => {
  it('right-justifies and zero-fills', () => {
    expect(formatNumeric(42, 6)).toBe('000042');
    expect(formatNumeric('42', 6)).toBe('000042');
    expect(formatNumeric(0, 10)).toBe('0000000000');
    expect(formatNumeric(9999999999, 10)).toBe('9999999999');
    expect(formatNumeric('', 3)).toBe('000');
  });
  it('throws instead of truncating', () => {
    expect(() => formatNumeric(10000000000, 10)).toThrow(RangeError);
    expect(() => formatNumeric('1234', 3)).toThrow(RangeError);
  });
  it('rejects negatives, fractions and non-digits', () => {
    expect(() => formatNumeric(-1, 4)).toThrow(RangeError);
    expect(() => formatNumeric(1.5, 4)).toThrow(RangeError);
    expect(() => formatNumeric(Number.NaN, 4)).toThrow(RangeError);
    expect(() => formatNumeric('12a', 4)).toThrow(RangeError);
    expect(() => formatNumeric(' 12', 4)).toThrow(RangeError);
  });
});

describe('formatAlphanumeric', () => {
  it('left-justifies and space-fills', () => {
    expect(formatAlphanumeric('ABC', 6)).toBe('ABC   ');
    expect(formatAlphanumeric('', 3)).toBe('   ');
    expect(formatAlphanumeric('EXACT', 5)).toBe('EXACT');
  });
  it('throws instead of truncating or writing non-ASCII', () => {
    expect(() => formatAlphanumeric('TOO LONG', 3)).toThrow(RangeError);
    expect(() => formatAlphanumeric('José', 10)).toThrow(RangeError);
    expect(() => formatAlphanumeric('A\tB', 10)).toThrow(RangeError);
  });
});

describe('toPrintableAscii', () => {
  it('removes accents and typographic punctuation', () => {
    expect(toPrintableAscii('José Núñez')).toBe('Jose Nunez');
    expect(toPrintableAscii('O’Brien – Smith')).toBe("O'Brien - Smith");
    expect(toPrintableAscii('PLAIN')).toBe('PLAIN');
  });
  it('returns null when nothing sensible can be done', () => {
    expect(toPrintableAscii('山田')).toBeNull();
    expect(toPrintableAscii('A\u0007B')).toBeNull();
  });
});

describe('routing number check digit', () => {
  it('computes the ninth digit', () => {
    expect(computeCheckDigit('11000000')).toBe(0);
    expect(computeCheckDigit('22222222')).toBe(6);
    expect(computeCheckDigit('12345678')).toBe(0);
    expect(computeCheckDigit('11111111')).toBe(8);
    expect(computeCheckDigit('99999999')).toBe(2);
    expect(computeCheckDigit('00000000')).toBe(0);
  });
  it('validates nine-digit numbers', () => {
    expect(isValidRoutingNumber('110000000')).toBe(true);
    expect(isValidRoutingNumber('222222226')).toBe(true);
    expect(isValidRoutingNumber('123456780')).toBe(true);
    expect(isValidRoutingNumber('123456789')).toBe(false);
    expect(isValidRoutingNumber('222222222')).toBe(false);
  });
  it('catches every single-digit error', () => {
    const good = '123456780';
    for (let i = 0; i < 9; i++) {
      for (let d = 0; d <= 9; d++) {
        if (String(d) === good[i]) continue;
        const bad = good.slice(0, i) + d + good.slice(i + 1);
        expect(isValidRoutingNumber(bad), bad).toBe(false);
      }
    }
  });
  it('rejects anything that is not nine digits', () => {
    for (const v of ['', '12345678', '1234567800', '12345678O', ' 23456780', '12345-780']) {
      expect(isValidRoutingNumber(v), v).toBe(false);
    }
    expect(() => computeCheckDigit('1234567')).toThrow(RangeError);
  });
  it('explains the working', () => {
    const e = explainCheckDigit('222222226')!;
    expect(e.steps.map((s) => s.product)).toEqual([6, 14, 2, 6, 14, 2, 6, 14]);
    expect(e.sum).toBe(64);
    expect(e.expectedCheckDigit).toBe(6);
    expect(e.valid).toBe(true);
    expect(explainCheckDigit('22222222')!.valid).toBeNull();
    expect(explainCheckDigit('222222220')!.valid).toBe(false);
    expect(explainCheckDigit('abc')).toBeNull();
  });
});

describe('entry hash', () => {
  it('sums the eight-digit RDFI identifications', () => {
    expect(computeEntryHash(['22222222', '12345678', '11111111'])).toBe(45679011);
    expect(computeEntryHash([])).toBe(0);
  });
  it('keeps only the rightmost ten digits when the sum overflows', () => {
    const rdfis = new Array<string>(150).fill('99999999');
    // 150 * 99,999,999 = 14,999,999,850 -> rightmost ten digits 4,999,999,850
    expect(computeEntryHash(rdfis)).toBe(4999999850);
  });
  it('gives the same answer whether truncated per batch or once at the end', () => {
    const batch = new Array<string>(120).fill('99999999');
    const perBatch = computeEntryHash(batch);
    expect(perBatch).toBe(1999999880);
    expect(sumEntryHashes([perBatch, perBatch, perBatch])).toBe(computeEntryHash([...batch, ...batch, ...batch]));
    expect(sumEntryHashes([perBatch, perBatch, perBatch])).toBe(5999999640);
  });
  it('rejects malformed identifications', () => {
    expect(() => computeEntryHash(['1234567'])).toThrow(RangeError);
    expect(() => computeEntryHash(['123456789'])).toThrow(RangeError);
  });
});

describe('blocking', () => {
  it('counts blocks of ten, rounding up', () => {
    expect(computeBlockCount(1)).toBe(1);
    expect(computeBlockCount(10)).toBe(1);
    expect(computeBlockCount(11)).toBe(2);
    expect(computeBlockCount(20)).toBe(2);
  });
  it('computes how many padding records complete the block', () => {
    expect(computePaddingCount(8)).toBe(2);
    expect(computePaddingCount(10)).toBe(0);
    expect(computePaddingCount(11)).toBe(9);
    expect(computePaddingCount(19)).toBe(1);
  });
});

describe('dates and times', () => {
  it('parses YYMMDD as 20YY and rejects impossible dates', () => {
    expect(parseYYMMDD('270115')).toEqual({ year: 2027, month: 1, day: 15 });
    expect(parseYYMMDD('280229')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseYYMMDD('270229')).toBeNull();
    expect(parseYYMMDD('271301')).toBeNull();
    expect(parseYYMMDD('270431')).toBeNull();
    expect(parseYYMMDD('270100')).toBeNull();
    expect(parseYYMMDD('000000')).toBeNull();
    expect(parseYYMMDD('27011')).toBeNull();
    expect(parseYYMMDD('2701 5')).toBeNull();
  });
  it('formats YYMMDD', () => {
    expect(formatYYMMDD({ year: 2027, month: 1, day: 5 })).toBe('270105');
    expect(formatYYMMDD({ year: 2030, month: 12, day: 31 })).toBe('301231');
  });
  it('parses ISO dates', () => {
    expect(parseIsoDate('2027-01-15')).toEqual({ year: 2027, month: 1, day: 15 });
    expect(parseIsoDate('2027-02-30')).toBeNull();
    expect(parseIsoDate('01/15/2027')).toBeNull();
  });
  it('computes the day of the week', () => {
    expect(dayOfWeek({ year: 2027, month: 1, day: 15 })).toBe(5); // Friday
    expect(dayOfWeek({ year: 2027, month: 1, day: 16 })).toBe(6); // Saturday
    expect(dayOfWeek({ year: 2027, month: 1, day: 17 })).toBe(0); // Sunday
  });
  it('validates HHMM', () => {
    expect(isValidHHMM('0000')).toBe(true);
    expect(isValidHHMM('2359')).toBe(true);
    expect(isValidHHMM('2400')).toBe(false);
    expect(isValidHHMM('1260')).toBe(false);
    expect(isValidHHMM('930')).toBe(false);
  });
});

describe('formatCents', () => {
  it('formats integer cents without floating point', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(5)).toBe('0.05');
    expect(formatCents(123456)).toBe('1234.56');
    expect(formatCents(999999999999)).toBe('9999999999.99');
    expect(formatCentsGrouped(123456789)).toBe('1,234,567.89');
    expect(formatCentsGrouped(99)).toBe('0.99');
  });
  it('rejects non-integers', () => {
    expect(() => formatCents(1.5)).toThrow(RangeError);
    expect(() => formatCents(-1)).toThrow(RangeError);
  });
});
