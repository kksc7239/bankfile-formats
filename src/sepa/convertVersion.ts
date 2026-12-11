/**
 * pain.001.001.03 -> pain.001.001.09 converter.
 *
 * The 2009 and 2019 versions of the credit transfer initiation differ in a
 * small number of element names and structures. This converter rewrites a
 * 2009 file in the 2019 structure. It is driven by the two grammar tables:
 * every element of the source is matched against the 2019 schema, so anything
 * that has no place there is left out and reported rather than silently
 * written in a place where a bank would reject it.
 *
 * It changes structure only. It does not repair a file that was already
 * wrong, and it does not add information the 2009 file did not contain.
 */

import { parseSepa, type SepaParseOptions } from './parse.js';
import { SEPA_SCHEMAS } from './schemas.generated.js';
import { isAnyParticle, isChoiceParticle, type SchemaElementDef, type SepaSchemaDef } from './schemaTypes.js';
import type { SepaValidationResult } from './types.js';
import { validateSepa, type SepaValidateOptions } from './validate.js';
import type { XmlElement } from './xml.js';
import { writeXml, type XmlNode, type XmlWriteOptions } from './xmlWrite.js';

export interface SepaVersionChangeDef {
  readonly code: string;
  /** What the converter does, in plain English. */
  readonly description: string;
}

/** Everything the converter changes. Counts for a given file are in the result. */
export const PAIN001_V03_TO_V09_CHANGES: readonly SepaVersionChangeDef[] = [
  { code: 'NAMESPACE', description: 'The namespace on <Document> becomes urn:iso:std:iso:20022:tech:xsd:pain.001.001.09.' },
  { code: 'BIC_TO_BICFI', description: 'A bank’s <BIC> inside <FinInstnId> is renamed <BICFI>.' },
  { code: 'BICORBEI_TO_ANYBIC', description: 'An organisation’s <BICOrBEI> inside <OrgId> is renamed <AnyBIC>.' },
  { code: 'EXECUTION_DATE_WRAPPED', description: 'The requested execution date moves into a <Dt> element: <ReqdExctnDt><Dt>2030-01-15</Dt></ReqdExctnDt>.' },
  { code: 'ADDRESS_TYPE_WRAPPED', description: 'An address type code moves into a <Cd> element: <AdrTp><Cd>ADDR</Cd></AdrTp>.' },
  { code: 'TAX_ZONE_RENAMED', description: '<AdmstnZn> in tax information is renamed <AdmstnZone>.' },
  { code: 'REMITTANCE_LOCATION_REGROUPED', description: '<RmtLctnMtd>, <RmtLctnElctrncAdr> and <RmtLctnPstlAdr> are regrouped as <RmtLctnDtls> with <Mtd>, <ElctrncAdr> and <PstlAdr>.' },
  { code: 'REMITTANCE_AMOUNT_WRAPPED', description: 'Discount and tax amounts of a referred document move into an <Amt> element: <DscntApldAmt><Amt Ccy="EUR">1.00</Amt></DscntApldAmt>.' },
];

/** What the converter cannot do. */
export const PAIN001_V03_TO_V09_LIMITS: readonly SepaVersionChangeDef[] = [
  { code: 'CONTACT_OTHER_DROPPED', description: 'A contact’s free-text <Othr> cannot be carried over: the 2019 version needs a channel type with it, which the 2009 file does not have. It is left out.' },
  { code: 'REMITTANCE_LOCATION_DROPPED', description: 'A remittance location without a delivery method (<RmtLctnMtd>) cannot be carried over, because the 2019 version makes the method mandatory. It is left out.' },
  { code: 'ELEMENT_DROPPED', description: 'An element that has no place in the 2019 schema (for example one the 2009 schema did not allow either) is left out.' },
  { code: 'ADDRESSES_NOT_RESTRUCTURED', description: 'Unstructured addresses (address lines) stay as they are. Town, postcode and street cannot be separated reliably by a program; restructure them in your source system.' },
  { code: 'NOTHING_ADDED', description: 'New 2019 elements (UETR, LEI, proxy, the extra address elements) are not added, and existing identifiers (message id, payment information id, end-to-end ids) are kept unchanged. A file that was already sent keeps the same message id: change it if you send the converted file as well.' },
  { code: 'ERRORS_NOT_REPAIRED', description: 'Errors that were already in the 2009 file (wrong totals, invalid IBANs, missing elements) are not repaired. The converted file is checked and the findings are returned.' },
  { code: 'LAYOUT_NOT_KEPT', description: 'Comments, processing instructions, namespace prefixes and the original indentation are not kept. The output is re-indented.' },
  { code: 'OTHER_VARIANTS', description: 'Only the ISO pain.001.001.03 schema is accepted as input. National variants (for example pain.001.003.03 or the Swiss ch.02 variant) and pain.008 files are not converted.' },
];

export interface SepaVersionChangeCount extends SepaVersionChangeDef {
  readonly count: number;
  /** Paths of the first few places it applied to. */
  readonly examples: readonly string[];
}

export interface Pain001ConversionResult {
  readonly ok: boolean;
  /** The pain.001.001.09 file, or null when the input could not be converted. */
  readonly text: string | null;
  /** Why the input could not be converted (empty when ok). */
  readonly errors: readonly string[];
  /** Changes made, with how many times each applied. */
  readonly changes: readonly SepaVersionChangeCount[];
  /** Content that was left out because it could not be carried over. */
  readonly notCarriedOver: readonly SepaVersionChangeCount[];
  /** The converted file checked by the validator. */
  readonly validation: SepaValidationResult | null;
}

export interface Pain001ConvertOptions extends XmlWriteOptions, SepaParseOptions {
  /** Passed to the validator that checks the output. */
  readonly validate?: SepaValidateOptions;
}

/** A value in the 2009 schema that the 2019 schema wraps in a child element. */
const WRAPPERS: Readonly<Record<string, { readonly child: string; readonly change: string }>> = {
  ReqdExctnDt: { child: 'Dt', change: 'EXECUTION_DATE_WRAPPED' },
  AdrTp: { child: 'Cd', change: 'ADDRESS_TYPE_WRAPPED' },
  DscntApldAmt: { child: 'Amt', change: 'REMITTANCE_AMOUNT_WRAPPED' },
  TaxAmt: { child: 'Amt', change: 'REMITTANCE_AMOUNT_WRAPPED' },
};

const RENAMES: Readonly<Record<string, { readonly parent: string; readonly to: string; readonly change: string }>> = {
  BIC: { parent: 'FinInstnId', to: 'BICFI', change: 'BIC_TO_BICFI' },
  BICOrBEI: { parent: 'OrgId', to: 'AnyBIC', change: 'BICORBEI_TO_ANYBIC' },
  AdmstnZn: { parent: 'Tax', to: 'AdmstnZone', change: 'TAX_ZONE_RENAMED' },
};

function elementDefs(schema: SepaSchemaDef, typeName: string): Map<string, SchemaElementDef> | 'any' | null {
  const complex = schema.complex[typeName];
  if (!complex?.p) return null;
  const map = new Map<string, SchemaElementDef>();
  for (const p of complex.p) {
    if (isAnyParticle(p)) return 'any';
    for (const e of isChoiceParticle(p) ? p.choice : [p]) map.set(e[0], e);
  }
  return map;
}

function isLeafType(schema: SepaSchemaDef, typeName: string): boolean {
  return schema.simple[typeName] !== undefined || schema.complex[typeName]?.text !== undefined;
}

function copyAttrs(el: XmlElement): (readonly [string, string])[] {
  return el.attributes.filter((a) => a.name !== 'xmlns' && a.prefix !== 'xmlns' && a.prefix === '').map((a) => [a.name, a.value] as const);
}

export function convertPain001V03ToV09(input: string, options: Pain001ConvertOptions = {}): Pain001ConversionResult {
  const fail = (...errors: string[]): Pain001ConversionResult => ({ ok: false, text: null, errors, changes: [], notCarriedOver: [], validation: null });
  const parsed = parseSepa(input, options);
  if (parsed.xml.problems.length > 0) {
    const p = parsed.xml.problems[0]!;
    return fail(`The file is not well-formed XML (line ${p.line}: ${p.message}). Fix the file before converting it.`);
  }
  const root = parsed.xml.root;
  if (!root || root.local !== 'Document' || parsed.message === null) return fail('This is not a pain.001 file.');
  if (parsed.message !== 'pain.001') return fail('This is a direct debit file (pain.008). Only credit transfer files (pain.001.001.03) are converted.');
  if (parsed.schemaId === 'pain.001.001.09') return fail('This file is already pain.001.001.09; there is nothing to convert.');
  if (parsed.schemaId !== 'pain.001.001.03') {
    return fail(`This file is ${parsed.messageIdentifier ?? 'of an unknown version'}. Only the ISO version pain.001.001.03 can be converted.`);
  }

  const from = SEPA_SCHEMAS['pain.001.001.03'];
  const to = SEPA_SCHEMAS['pain.001.001.09'];
  const tally = new Map<string, { count: number; examples: string[] }>();
  const note = (code: string, path: string): void => {
    const t = tally.get(code) ?? { count: 0, examples: [] };
    t.count++;
    if (t.examples.length < 5) t.examples.push(path);
    tally.set(code, t);
  };
  note('NAMESPACE', 'Document');

  const leafNode = (name: string, el: XmlElement): XmlNode => {
    const attrs = copyAttrs(el);
    const text = el.text.trim();
    return attrs.length > 0 ? { name, text, attrs } : { name, text };
  };

  /** Convert `el` (of 2009 type fromType) into a node named `name` of 2019 type toType. Null when it must be dropped. */
  const convert = (el: XmlElement, name: string, fromType: string, toType: string, path: string): XmlNode | null => {
    const toIsLeaf = isLeafType(to, toType);
    if (el.children.length === 0) {
      if (toIsLeaf) return leafNode(name, el);
      const wrap = WRAPPERS[el.local];
      const toDefs = elementDefs(to, toType);
      if (wrap && toDefs instanceof Map && toDefs.has(wrap.child) && el.text.trim() !== '') {
        note(wrap.change, path);
        return { name, children: [leafNode(wrap.child, el)] };
      }
      note(el.local === 'Othr' ? 'CONTACT_OTHER_DROPPED' : 'ELEMENT_DROPPED', path);
      return null;
    }
    if (toIsLeaf) {
      note('ELEMENT_DROPPED', path);
      return null;
    }
    const toDefs = elementDefs(to, toType);
    const fromDefs = elementDefs(from, fromType);
    if (toDefs === null) return null;
    const children: XmlNode[] = [];
    const seen = new Map<string, number>();

    // Remittance location: three sibling elements become one group.
    let location: XmlNode | null = null;
    if (el.local === 'RltdRmtInf') {
      const method = el.children.find((c) => c.local === 'RmtLctnMtd');
      const electronic = el.children.find((c) => c.local === 'RmtLctnElctrncAdr');
      const postal = el.children.find((c) => c.local === 'RmtLctnPstlAdr');
      if (method || electronic || postal) {
        if (method && method.text.trim() !== '') {
          const parts: XmlNode[] = [leafNode('Mtd', method)];
          if (electronic) parts.push(leafNode('ElctrncAdr', electronic));
          if (postal) {
            const converted = convert(postal, 'PstlAdr', 'NameAndAddress10', 'NameAndAddress16', `${path}/RmtLctnPstlAdr`);
            if (converted) parts.push(converted);
          }
          location = { name: 'RmtLctnDtls', children: parts };
          note('REMITTANCE_LOCATION_REGROUPED', path);
        } else {
          note('REMITTANCE_LOCATION_DROPPED', path);
        }
      }
    }

    const totals = new Map<string, number>();
    for (const c of el.children) totals.set(c.local, (totals.get(c.local) ?? 0) + 1);
    for (const child of el.children) {
      const n = (seen.get(child.local) ?? 0) + 1;
      seen.set(child.local, n);
      const childPath = (totals.get(child.local) ?? 0) > 1 ? `${path}/${child.local}[${n}]` : `${path}/${child.local}`;
      if (el.local === 'RltdRmtInf' && ['RmtLctnMtd', 'RmtLctnElctrncAdr', 'RmtLctnPstlAdr'].includes(child.local)) {
        if (location) {
          children.push(location);
          location = null;
        }
        continue;
      }
      if (toDefs === 'any') continue;
      const rename = RENAMES[child.local];
      const targetName = rename && rename.parent === el.local && !toDefs.has(child.local) ? rename.to : child.local;
      const target = toDefs.get(targetName);
      const source = fromDefs instanceof Map ? fromDefs.get(child.local) : undefined;
      if (!target) {
        note('ELEMENT_DROPPED', childPath);
        continue;
      }
      if (targetName !== child.local && rename) note(rename.change, childPath);
      const node = convert(child, targetName, source ? source[1] : '', target[1], childPath);
      if (node) children.push(node);
    }
    if (children.length === 0) return { name, text: '' };
    return { name, children };
  };

  const body = convert(root, 'Document', from.documentType, to.documentType, 'Document');
  if (!body) return fail('The file could not be converted.');
  const document: XmlNode = { name: 'Document', attrs: [['xmlns', to.namespace]], ...(body.children ? { children: body.children } : {}) };
  const { declaration: _d, indent, lineEnding } = options;
  void _d;
  const text = writeXml(document, { ...(indent !== undefined ? { indent } : {}), ...(lineEnding !== undefined ? { lineEnding } : {}) });

  const counts = (defs: readonly SepaVersionChangeDef[]): SepaVersionChangeCount[] =>
    defs.filter((d) => tally.has(d.code)).map((d) => ({ ...d, count: tally.get(d.code)!.count, examples: tally.get(d.code)!.examples }));

  return {
    ok: true,
    text,
    errors: [],
    changes: counts(PAIN001_V03_TO_V09_CHANGES),
    notCarriedOver: counts(PAIN001_V03_TO_V09_LIMITS),
    validation: validateSepa(text, options.validate ?? {}),
  };
}
