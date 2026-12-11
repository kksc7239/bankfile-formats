/**
 * ABA routing number check digit.
 *
 * The ninth digit makes this weighted sum a multiple of 10:
 *   3*(d1 + d4 + d7) + 7*(d2 + d5 + d8) + 1*(d3 + d6 + d9)
 */

export const ROUTING_WEIGHTS = [3, 7, 1, 3, 7, 1, 3, 7, 1] as const;

/** Compute the check digit for the first eight digits of a routing number. */
export function computeCheckDigit(firstEight: string): number {
  if (!/^\d{8}$/.test(firstEight)) {
    throw new RangeError('computeCheckDigit expects exactly eight digits');
  }
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += (firstEight.charCodeAt(i) - 48) * ROUTING_WEIGHTS[i]!;
  }
  return (10 - (sum % 10)) % 10;
}

/** True if the value is nine digits and its ninth digit is the correct check digit. */
export function isValidRoutingNumber(value: string): boolean {
  if (!/^\d{9}$/.test(value)) return false;
  return computeCheckDigit(value.slice(0, 8)) === value.charCodeAt(8) - 48;
}

export interface CheckDigitStep {
  readonly position: number;
  readonly digit: number;
  readonly weight: number;
  readonly product: number;
}

export interface CheckDigitExplanation {
  readonly steps: readonly CheckDigitStep[];
  /** Weighted sum of the first eight digits. */
  readonly sum: number;
  readonly expectedCheckDigit: number;
  /** The ninth digit supplied, if nine digits were given. */
  readonly actualCheckDigit: number | null;
  readonly valid: boolean | null;
}

/** Step-by-step working for the reference page and the in-page checker. */
export function explainCheckDigit(value: string): CheckDigitExplanation | null {
  if (!/^\d{8,9}$/.test(value)) return null;
  const steps: CheckDigitStep[] = [];
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const digit = value.charCodeAt(i) - 48;
    const weight = ROUTING_WEIGHTS[i]!;
    steps.push({ position: i + 1, digit, weight, product: digit * weight });
    sum += digit * weight;
  }
  const expectedCheckDigit = (10 - (sum % 10)) % 10;
  const actualCheckDigit = value.length === 9 ? value.charCodeAt(8) - 48 : null;
  return {
    steps,
    sum,
    expectedCheckDigit,
    actualCheckDigit,
    valid: actualCheckDigit === null ? null : actualCheckDigit === expectedCheckDigit,
  };
}

/**
 * First two digits of a routing number identify the Federal Reserve district
 * or a special range. Values outside these ranges are not issued.
 */
export function hasPlausibleRoutingPrefix(value: string): boolean {
  if (!/^\d{2}/.test(value)) return false;
  const p = Number(value.slice(0, 2));
  return (p >= 0 && p <= 12) || (p >= 21 && p <= 32) || (p >= 61 && p <= 72) || p === 80;
}
