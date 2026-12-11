/**
 * Code tables for MT940 / MT942: debit/credit marks and transaction type
 * identification codes. Sources: docs/mt940-sources.md.
 */

export type Mt940Mark = 'C' | 'D' | 'RC' | 'RD';

export interface Mt940MarkDef {
  readonly mark: Mt940Mark;
  readonly name: string;
  /** What the entry does to the account balance. */
  readonly direction: 'credit' | 'debit';
  readonly reversal: boolean;
}

/**
 * The four debit/credit marks of :61:. A reversal moves the balance the
 * opposite way to the entry it reverses: RC reduces it, RD increases it.
 */
export const MT940_MARKS: readonly Mt940MarkDef[] = [
  { mark: 'C', name: 'Credit', direction: 'credit', reversal: false },
  { mark: 'D', name: 'Debit', direction: 'debit', reversal: false },
  { mark: 'RC', name: 'Reversal of credit (debit entry)', direction: 'debit', reversal: true },
  { mark: 'RD', name: 'Reversal of debit (credit entry)', direction: 'credit', reversal: true },
];

export function getMt940Mark(mark: string): Mt940MarkDef | null {
  return MT940_MARKS.find((m) => m.mark === mark) ?? null;
}

export interface Mt940TypeLetterDef {
  readonly letter: 'S' | 'N' | 'F';
  readonly name: string;
  readonly status: 'confirmed' | 'single-source';
}

/** First letter of the transaction type identification code. */
export const MT940_TYPE_LETTERS: readonly Mt940TypeLetterDef[] = [
  { letter: 'S', name: 'Entry caused by a SWIFT message; the three digits are the message type', status: 'confirmed' },
  { letter: 'N', name: 'Entry not caused by a SWIFT message; a three-character code follows', status: 'confirmed' },
  { letter: 'F', name: 'Entry identified by a code of the bank’s own', status: 'single-source' },
];

export interface Mt940TransactionTypeDef {
  readonly code: string;
  readonly name: string;
}

/**
 * Three-character codes the bank guides read give as examples after "N" (or
 * "F"). This is not the full SWIFT list, which was not obtained. The names are
 * the commonly used meanings and are shown as a hint only; unknown codes are
 * never reported as wrong.
 */
export const MT940_TRANSACTION_TYPES: readonly Mt940TransactionTypeDef[] = [
  { code: 'TRF', name: 'Transfer' },
  { code: 'DDT', name: 'Direct debit' },
  { code: 'CHG', name: 'Charges' },
  { code: 'CHK', name: 'Cheque' },
  { code: 'INT', name: 'Interest' },
  { code: 'MSC', name: 'Miscellaneous' },
  { code: 'RTI', name: 'Returned item' },
  { code: 'STO', name: 'Standing order' },
];

/**
 * A short description of a four-character transaction type identification
 * code, or "" when the tool has nothing reliable to say.
 */
export function describeMt940TypeCode(typeCode: string): string {
  const letter = typeCode.charAt(0);
  const rest = typeCode.slice(1);
  if (letter === 'S' && /^\d{3}$/.test(rest)) return `SWIFT message MT${rest}`;
  if (letter === 'N' || letter === 'F') {
    const known = MT940_TRANSACTION_TYPES.find((t) => t.code === rest);
    if (known) return known.name;
  }
  return '';
}
