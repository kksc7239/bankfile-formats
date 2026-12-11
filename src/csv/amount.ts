/**
 * Exact amount parsing: text -> integer cents.
 *
 * No floating point is used anywhere: "0.1" + "0.2" style rounding cannot
 * occur because the digits are handled as text. Input that could be read in
 * more than one way is rejected with an explanation instead of guessed.
 */

export type AmountResult =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly error: string };

export interface AmountContext {
  /**
   * True if other values in the same column use a decimal point. In such a
   * column "1,234" is ambiguous (one thousand two hundred thirty-four dollars,
   * or 1.234 with a decimal comma?) and is rejected.
   */
  readonly columnHasDecimals: boolean;
  /**
   * Which currency markers may be stripped from the value. Default "USD"
   * ($, US$, USD). "AUD" accepts $, A$, AU$ and AUD instead.
   */
  readonly currency?: 'USD' | 'AUD';
}

/** Largest amount accepted: ten digits of cents, the amount field of both a NACHA entry and an ABA detail record. */
const MAX_CENTS = 9_999_999_999;

/** True if any value in the column has a decimal point followed by digits. */
export function columnHasDecimals(values: Iterable<string>): boolean {
  for (const v of values) {
    if (/\.\d/.test(v)) return true;
  }
  return false;
}

export function parseAmountToCents(input: string, context: AmountContext = { columnHasDecimals: false }): AmountResult {
  const fail = (error: string): AmountResult => ({ ok: false, error });
  let s = input.trim();
  if (s === '') return fail('Amount is empty.');

  if (/^\(.*\)$/.test(s) || s.startsWith('-') || s.endsWith('-') || s.startsWith('−')) {
    return fail('Negative amounts are not allowed. Whether an entry is a credit or a debit is chosen in the settings, not by the sign.');
  }
  if (s.startsWith('+')) return fail('Remove the plus sign from the amount.');

  // A single leading currency marker is unambiguous.
  s =
    context.currency === 'AUD'
      ? s.replace(/^(AUD|AU\$|A\$|\$)\s*/i, '').replace(/\s*AUD$/i, '')
      : s.replace(/^(USD|US\$|\$)\s*/i, '').replace(/\s*USD$/i, '');
  if (s === '') return fail('Amount is empty.');

  if (/[eE]/.test(s) && /^\d+(\.\d+)?[eE][+-]?\d+$/.test(s)) {
    return fail('Amount is in scientific notation (for example 1.2E+05). Format the spreadsheet column as Number with two decimals and export again.');
  }
  if (/\s/.test(s)) return fail('Amount contains spaces.');
  if (!/^[\d.,]+$/.test(s)) return fail(`"${input.trim()}" is not a number.`);

  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;

  if (dots > 1) {
    return fail('Amount has more than one decimal point. If periods are used as thousands separators (1.234.567,89), convert the column to the 1,234.56 format first.');
  }

  let whole: string;
  let fraction = '';

  if (dots === 1) {
    const idx = s.indexOf('.');
    whole = s.slice(0, idx);
    fraction = s.slice(idx + 1);
    if (fraction.includes(',')) {
      return fail('Amount has a comma after the decimal point. If a comma is the decimal separator (1.234,56), convert the column to the 1,234.56 format first.');
    }
    if (fraction.length === 0) return fail('Amount ends with a decimal point.');
    if (fraction.length > 2) {
      return fail(
        commas === 0 && fraction.length === 3
          ? `"${s}" has three digits after the period, so it is unclear whether the period is a decimal point or a thousands separator. Write amounts with exactly two decimals.`
          : 'Amount has more than two decimal places. Amounts in a payment file are whole cents.',
      );
    }
  } else {
    whole = s;
  }

  if (commas > 0) {
    if (!/^\d{1,3}(,\d{3})+$/.test(whole)) {
      return fail(
        dots === 0 && /^\d+,\d{1,2}$/.test(whole)
          ? `"${s}" looks like it uses a comma as the decimal separator. Use a period for decimals (for example ${whole.replace(',', '.')}).`
          : 'The commas in the amount are not valid thousands separators (expected groups of three digits, as in 1,234,567.89).',
      );
    }
    if (dots === 0 && context.columnHasDecimals) {
      return fail(
        `"${s}" is ambiguous: other amounts in this column have decimals, so this could mean ${whole.replace(/,/g, '')}.00 or ${whole.replace(',', '.')}. Write it with two decimals (for example ${whole}.00).`,
      );
    }
    whole = whole.replace(/,/g, '');
  }

  if (whole === '') whole = '0';
  if (!/^\d+$/.test(whole)) return fail(`"${input.trim()}" is not a number.`);

  const wholeTrimmed = whole.replace(/^0+(?=\d)/, '');
  if (wholeTrimmed.length > 8) return fail('Amount exceeds 99,999,999.99, the largest amount a single entry can carry.');
  const cents = Number(wholeTrimmed) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents > MAX_CENTS) return fail('Amount exceeds 99,999,999.99, the largest amount a single entry can carry.');
  return { ok: true, cents };
}
