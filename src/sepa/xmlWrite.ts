/**
 * Building and writing XML for the generators and the version converter.
 * Children are put in schema order from the grammar tables, so a generator
 * cannot emit elements in the wrong order.
 */

import { SEPA_SCHEMAS } from './schemas.generated.js';
import { isAnyParticle, isChoiceParticle, type SepaSchemaId } from './schemaTypes.js';
import { escapeXml } from './xml.js';

export interface XmlNode {
  readonly name: string;
  readonly attrs?: readonly (readonly [string, string])[];
  /** Text content; ignored when there are children. */
  readonly text?: string;
  readonly children?: readonly XmlNode[];
}

/** Element with text. Returns null for an empty or missing value so that optional elements are simply left out. */
export function leaf(name: string, value: string | null | undefined, attrs?: readonly (readonly [string, string])[]): XmlNode | null {
  if (value === null || value === undefined || value === '') return null;
  return attrs ? { name, text: value, attrs } : { name, text: value };
}

/** Element with children. Null children are dropped; returns null when nothing is left. */
export function branch(name: string, children: readonly (XmlNode | null)[]): XmlNode | null {
  const kept = children.filter((c): c is XmlNode => c !== null);
  return kept.length === 0 ? null : { name, children: kept };
}

/**
 * Sort the children of every element into the order the schema prescribes.
 * Returns the names of elements the schema does not know at that place
 * (always empty for a correct generator).
 */
export function orderBySchema(document: XmlNode, schemaId: SepaSchemaId): { node: XmlNode; unknown: string[] } {
  const schema = SEPA_SCHEMAS[schemaId];
  const unknown: string[] = [];
  const order = (node: XmlNode, typeName: string, path: string): XmlNode => {
    const complex = schema.complex[typeName];
    if (!node.children || !complex?.p) return node;
    const index = new Map<string, readonly [number, string]>();
    let wildcard = false;
    complex.p.forEach((p, k) => {
      if (isAnyParticle(p)) {
        wildcard = true;
        return;
      }
      for (const e of isChoiceParticle(p) ? p.choice : [p]) index.set(e[0], [k, e[1]]);
    });
    const decorated = node.children.map((c, i) => {
      const hit = index.get(c.name);
      if (!hit && !wildcard) unknown.push(`${path}/${c.name}`);
      return { c: hit ? order(c, hit[1], `${path}/${c.name}`) : c, k: hit ? hit[0] : Number.MAX_SAFE_INTEGER, i };
    });
    decorated.sort((a, b) => a.k - b.k || a.i - b.i);
    return { ...node, children: decorated.map((d) => d.c) };
  };
  const node = order(document, schema.documentType, document.name);
  return { node, unknown };
}

export interface XmlWriteOptions {
  /** Indentation per level. Default two spaces. */
  readonly indent?: string;
  readonly lineEnding?: 'LF' | 'CRLF';
  /** Write <?xml version="1.0" encoding="UTF-8"?> first. Default true. */
  readonly declaration?: boolean;
}

export function writeXml(root: XmlNode, options: XmlWriteOptions = {}): string {
  const indent = options.indent ?? '  ';
  const eol = options.lineEnding === 'CRLF' ? '\r\n' : '\n';
  const out: string[] = [];
  if (options.declaration ?? true) out.push('<?xml version="1.0" encoding="UTF-8"?>');
  const write = (node: XmlNode, depth: number): void => {
    const pad = indent.repeat(depth);
    const attrs = (node.attrs ?? []).map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join('');
    if (node.children && node.children.length > 0) {
      out.push(`${pad}<${node.name}${attrs}>`);
      for (const c of node.children) write(c, depth + 1);
      out.push(`${pad}</${node.name}>`);
    } else {
      out.push(`${pad}<${node.name}${attrs}>${escapeXml(node.text ?? '')}</${node.name}>`);
    }
  };
  write(root, 0);
  return out.join(eol) + eol;
}
