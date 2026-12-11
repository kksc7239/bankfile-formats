/**
 * Guess the format of a bank file from its content (never from its name).
 *
 * This is a quick look at the first records only, meant for choosing which
 * validator to run. It is not a validation: a file detected as NACHA can still
 * be full of NACHA errors, and a broken file may not be detected at all
 * (`format: null`). When you know the format, use its entry point directly.
 */

/** Every format this package reads. */
export const FORMAT_IDS = ['nacha', 'aba', 'cpa005', 'bacs', 'sepa', 'bai2', 'camt', 'mt940'] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

/** Human-readable name of each format. */
export const FORMAT_NAMES: Readonly<Record<FormatId, string>> = {
  nacha: 'NACHA (US ACH)',
  aba: 'ABA (Australian Direct Entry / Cemtex)',
  cpa005: 'CPA 005 (Canadian EFT / AFT)',
  bacs: 'Bacs Standard 18 (UK)',
  sepa: 'SEPA XML (pain.001 / pain.008)',
  bai2: 'BAI2 (US balance and transaction reporting)',
  camt: 'ISO 20022 camt.052 / camt.053 / camt.054',
  mt940: 'MT940 / MT942',
};

export interface DetectResult {
  /** The detected format, or null when the content matches none of them. */
  readonly format: FormatId | null;
  /** One sentence saying what was recognised. */
  readonly reason: string;
}

export function isFormatId(value: string): value is FormatId {
  return (FORMAT_IDS as readonly string[]).includes(value);
}

const ISO_NS = /urn:iso:std:iso:20022:tech:xsd:(pain\.00[18]|camt\.05[234])\./;

/** Detect the format of `text` (already decoded) from its content. Never throws. */
export function detectFormat(text: string): DetectResult {
  const body = text.replace(/^﻿/, '').replace(/^\s+/, '');
  if (body === '') return { format: null, reason: 'The file is empty.' };

  if (body.startsWith('<')) {
    const head = body.slice(0, 4096);
    const ns = ISO_NS.exec(head)?.[1];
    if (ns !== undefined) {
      return ns.startsWith('pain')
        ? { format: 'sepa', reason: `XML with the ISO 20022 ${ns} namespace.` }
        : { format: 'camt', reason: `XML with the ISO 20022 ${ns} namespace.` };
    }
    if (/<(?:\w+:)?(?:CstmrCdtTrfInitn|CstmrDrctDbtInitn)[\s>]/.test(head)) return { format: 'sepa', reason: 'XML with a pain.001 or pain.008 message element.' };
    if (/<(?:\w+:)?(?:BkToCstmrStmt|BkToCstmrAcctRpt|BkToCstmrDbtCdtNtfctn)[\s>]/.test(head)) return { format: 'camt', reason: 'XML with a camt.052, camt.053 or camt.054 message element.' };
    return { format: null, reason: 'XML, but not a pain.001, pain.008 or camt message.' };
  }

  const firstLine = body.split(/\r\n|\r|\n/, 1)[0] ?? '';

  if (/^01,/.test(firstLine)) return { format: 'bai2', reason: 'The first record starts with "01," (a BAI2 file header).' };

  if (/^\{1:/.test(body) || (/(^|[\r\n]):20:/.test(body.slice(0, 4096)) && /(^|[\r\n]):(25|28C|60[FM]|61|13D|34F):/.test(body))) {
    return { format: 'mt940', reason: 'SWIFT-style tagged lines (:20:, :25:, :60F:, :61: ...).' };
  }

  if (/^(VOL1|HDR1)/.test(firstLine)) return { format: 'bacs', reason: 'The file starts with a Standard 18 label (VOL1 / HDR1).' };

  if (/^101/.test(firstLine) && (firstLine.length <= 100 || firstLine.length % 94 === 0)) {
    return { format: 'nacha', reason: 'The first record is a NACHA file header (record type 1, priority code 01).' };
  }

  if (/^0 {17}/.test(firstLine)) return { format: 'aba', reason: 'The first record is an ABA descriptive record (type 0 followed by blanks).' };

  // A CPA 005 file may start with a bank routing line of the form $$...$$.
  if (/^(?:\$\$[^\r\n]*\$\$\r?\n)?A000000001/.test(body)) {
    return { format: 'cpa005', reason: 'The first record is a CPA 005 header (type A, logical record count 000000001).' };
  }

  const lines = body.split(/\r\n|\r|\n/).filter((l) => l !== '');
  const bacsData = (l: string): boolean => (l.length === 100 || l.length === 106) && /^\d{6}\d{8}\d[0-9A-Z]{2}/.test(l);
  if (lines.length > 0 && lines.slice(0, 20).every(bacsData)) {
    return { format: 'bacs', reason: 'Every record is a 100- or 106-character Standard 18 data record (no labels).' };
  }
  if (lines.length === 1 && (firstLine.length % 100 === 0 || firstLine.length % 106 === 0) && bacsData(firstLine.slice(0, firstLine.length % 100 === 0 ? 100 : 106))) {
    return { format: 'bacs', reason: 'Fixed-length Standard 18 data records without line terminators.' };
  }

  return { format: null, reason: 'The content does not match any supported format.' };
}
