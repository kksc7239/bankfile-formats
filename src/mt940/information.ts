/**
 * Reading the inside of :86: (information to account owner).
 *
 * The message format says only "up to six lines of text". What is inside is a
 * national or bank convention. Two documented conventions are recognised, and
 * only when the text starts in the way that convention requires:
 *
 * - German structured layout: three digits (the business transaction code)
 *   followed directly by "?" and a two-digit key, e.g. "166?00...".
 * - Code words: the text starts with "/CODE/" where CODE is one of the known
 *   code words, e.g. "/EREF/...".
 *
 * Anything else is left as free text. The raw text is always kept. No name,
 * account number or reference is ever guessed from free text.
 */

import {
  MT940_SEPA_IDENTIFIERS,
  getGermanInfoSubfield,
  getInfoCodeWord,
} from './fields.js';
import type { Mt940InfoLayout, Mt940InfoPart } from './types.js';

export interface Mt940InfoParse {
  readonly layout: Mt940InfoLayout;
  readonly parts: Mt940InfoPart[];
  readonly subfields: { key: string; value: string }[];
}

const FREE: Mt940InfoParse = { layout: 'free', parts: [], subfields: [] };

const GERMAN_START = /^\d{3}\?\d{2}/;
const CODE_WORD_START = /^\/([A-Z]{3,4})\//;
const SEPA_ID = new RegExp(`^(${MT940_SEPA_IDENTIFIERS.map((i) => i.code).join('|')})\\+`);

const GERMAN_PART_LABELS: Readonly<Record<string, string>> = {
  gvc: 'Business transaction code (GVC)',
  bookingText: 'Booking text',
  primanota: 'Primanota number',
  remittance: 'Remittance information',
  bankCode: 'Counterparty bank code or BIC',
  account: 'Counterparty account number or IBAN',
  name: 'Counterparty name',
  textKeyExtension: 'Text key extension',
};

/**
 * Split the German structured layout. Lines are joined with nothing between
 * them first, because a line break may fall in the middle of a sub-field.
 * Only "?NN" with a key the rulebook defines starts a sub-field; any other
 * question mark is ordinary text.
 */
function parseGerman(joined: string): Mt940InfoParse {
  const gvc = joined.slice(0, 3);
  const body = joined.slice(3);
  const subfields: { key: string; value: string }[] = [];
  const marker = /\?(\d{2})/g;
  let current: { key: string; start: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = marker.exec(body)) !== null) {
    if (!getGermanInfoSubfield(m[1]!)) continue;
    if (current) subfields.push({ key: current.key, value: body.slice(current.start, m.index) });
    current = { key: m[1]!, start: m.index + 3 };
  }
  if (current) subfields.push({ key: current.key, value: body.slice(current.start) });
  if (subfields.length === 0) return FREE;

  const parts: Mt940InfoPart[] = [{ key: 'gvc', label: GERMAN_PART_LABELS.gvc!, value: gvc }];
  const simple: Record<string, string> = {};
  // Remittance sub-fields: text before any identifier, then one value per identifier.
  let plainRemittance = '';
  const identified: { code: string; value: string }[] = [];
  for (const sf of subfields) {
    const def = getGermanInfoSubfield(sf.key)!;
    if (def.part !== 'remittance') {
      // A value that overflows continues in the next sub-field; joined without a space (see sources doc).
      simple[def.part] = (simple[def.part] ?? '') + sf.value;
      continue;
    }
    const id = SEPA_ID.exec(sf.value);
    if (id) {
      identified.push({ code: id[1]!, value: sf.value.slice(id[0].length) });
    } else if (identified.length > 0) {
      identified[identified.length - 1]!.value += sf.value;
    } else {
      plainRemittance += sf.value;
    }
  }
  const push = (key: string, label: string, value: string | undefined): void => {
    if (value !== undefined && value !== '') parts.push({ key, label, value });
  };
  push('bookingText', GERMAN_PART_LABELS.bookingText!, simple.bookingText);
  push('primanota', GERMAN_PART_LABELS.primanota!, simple.primanota);
  push('remittance', GERMAN_PART_LABELS.remittance!, plainRemittance);
  for (const item of identified) {
    const def = MT940_SEPA_IDENTIFIERS.find((i) => i.code === item.code)!;
    push(item.code, def.name, item.value);
  }
  push('bankCode', GERMAN_PART_LABELS.bankCode!, simple.bankCode);
  push('account', GERMAN_PART_LABELS.account!, simple.account);
  push('name', GERMAN_PART_LABELS.name!, simple.name);
  push('textKeyExtension', GERMAN_PART_LABELS.textKeyExtension!, simple.textKeyExtension);
  return { layout: 'german', parts, subfields };
}

/**
 * Split "/CODE/value" text at known code words. A value runs to the next
 * known code word or the end; one closing slash is removed. Slashes inside a
 * value are kept, because banks differ on what they mean there.
 */
function parseCodeWords(joined: string): Mt940InfoParse {
  const first = CODE_WORD_START.exec(joined);
  if (!first || !getInfoCodeWord(first[1]!)) return FREE;
  const parts: Mt940InfoPart[] = [];
  const marker = /\/([A-Z]{3,4})\//g;
  let current: { code: string; start: number } | null = null;
  const close = (end: number): void => {
    if (!current) return;
    let value = joined.slice(current.start, end);
    if (value.endsWith('/')) value = value.slice(0, -1);
    parts.push({ key: current.code, label: getInfoCodeWord(current.code)!.name, value: value.trim() });
  };
  let m: RegExpExecArray | null;
  while ((m = marker.exec(joined)) !== null) {
    if (!getInfoCodeWord(m[1]!)) {
      // Not a code word: let the scan resume at this match's closing slash.
      marker.lastIndex = m.index + m[0].length - 1;
      continue;
    }
    close(m.index);
    current = { code: m[1]!, start: m.index + m[0].length };
    // The closing slash of this code word may open the next one only via "//",
    // so the scan continues after it.
  }
  close(joined.length);
  return { layout: 'codewords', parts, subfields: [] };
}

/** Recognise the layout of a :86: from its lines and split it when it is a documented one. */
export function parseMt940Information(lines: readonly string[]): Mt940InfoParse {
  const joined = lines.join('');
  if (GERMAN_START.test(joined)) return parseGerman(joined);
  if (CODE_WORD_START.test(joined)) return parseCodeWords(joined);
  return FREE;
}

/** Labelled parts of sub-field 9 of :61: when it uses /CODE/ words (e.g. /OCMT/, /CHGS/). */
export function parseSupplementaryDetails(text: string): Mt940InfoPart[] {
  const joined = text.replace(/\n/g, '');
  if (!CODE_WORD_START.test(joined)) return [];
  return parseCodeWords(joined).parts;
}
