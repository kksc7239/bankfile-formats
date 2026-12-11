/**
 * Structure check of a parsed XML tree against one of the grammar tables in
 * schemas.generated.ts: element names, order, cardinality, choices, and the
 * facets of simple types (length, pattern, code list, decimal digits, dates).
 *
 * This reproduces what an XSD validator reports for these four schemas. It is
 * not a general XSD implementation: it supports exactly the constructs these
 * schemas use (sequences, single choices, one wildcard, simple restrictions,
 * one simple-content type with a required attribute).
 */

import type { Severity } from '../nacha/types.js';
import { sepaElementLabel } from './codes.js';
import { parseDecimal, parseXsdDate, parseXsdDateTime } from './format.js';
import { SEPA_SCHEMAS } from './schemas.generated.js';
import {
  isAnyParticle,
  isChoiceParticle,
  type SchemaElementDef,
  type SchemaParticle,
  type SchemaSimpleType,
  type SepaSchemaDef,
  type SepaSchemaId,
} from './schemaTypes.js';
import { isXmlWhitespace, type XmlElement } from './xml.js';

export interface SchemaIssue {
  readonly code: string;
  readonly severity: Severity;
  readonly el: XmlElement;
  readonly path: string;
  /** Overrides the element's own text as the reported value. */
  readonly value?: string | null;
  readonly message: string;
  readonly fix: string;
  /** True for the one rule here that the XSD itself does not enforce (a value made of spaces only). */
  readonly notSchema?: boolean;
}

const patternCache = new Map<string, RegExp>();
function xsdPattern(pattern: string): RegExp {
  let re = patternCache.get(pattern);
  if (!re) {
    re = new RegExp(`^(?:${pattern})$`);
    patternCache.set(pattern, re);
  }
  return re;
}

const elementNameCache = new Map<SepaSchemaId, Set<string>>();
/** Every element name that occurs anywhere in a schema. */
export function schemaElementNames(id: SepaSchemaId): ReadonlySet<string> {
  let names = elementNameCache.get(id);
  if (!names) {
    names = new Set<string>();
    for (const ct of Object.values(SEPA_SCHEMAS[id].complex)) {
      for (const p of ct.p ?? []) {
        if (isAnyParticle(p)) continue;
        for (const e of isChoiceParticle(p) ? p.choice : [p]) names.add(e[0]);
      }
    }
    elementNameCache.set(id, names);
  }
  return names;
}

const SIBLING_VERSION: Readonly<Record<SepaSchemaId, SepaSchemaId>> = {
  'pain.001.001.03': 'pain.001.001.09',
  'pain.001.001.09': 'pain.001.001.03',
  'pain.008.001.02': 'pain.008.001.08',
  'pain.008.001.08': 'pain.008.001.02',
};

/** Element names that changed between the 2009 and 2019 versions: old name -> new name. */
export const SEPA_RENAMED_ELEMENTS: Readonly<Record<string, string>> = { BIC: 'BICFI', BICOrBEI: 'AnyBIC', AdmstnZn: 'AdmstnZone' };

function renameHint(schema: SepaSchemaDef, local: string): string | null {
  const is2019 = schema.id === 'pain.001.001.09' || schema.id === 'pain.008.001.08';
  if (is2019) {
    const to = SEPA_RENAMED_ELEMENTS[local];
    if (to) return `In ${schema.id} this element is called <${to}>; <${local}> is the name used in the 2009 version.`;
  } else {
    const from = Object.keys(SEPA_RENAMED_ELEMENTS).find((k) => SEPA_RENAMED_ELEMENTS[k] === local);
    if (from) return `In ${schema.id} this element is called <${from}>; <${local}> is the name used in the 2019 version.`;
  }
  const other = SIBLING_VERSION[schema.id];
  if (schemaElementNames(other).has(local) && !schemaElementNames(schema.id).has(local)) {
    return `<${local}> exists in ${other} but not in ${schema.id}, the version this file declares.`;
  }
  return null;
}

interface PatternNote {
  readonly code: string;
  readonly what: string;
  readonly fix: string;
}

const PATTERN_NOTES: Readonly<Record<string, PatternNote>> = {
  IBAN: {
    code: 'IBAN_FORMAT',
    what: 'is not written as an IBAN: two capital letters, two digits, then up to 30 letters or digits, with no spaces',
    fix: 'Write the IBAN without spaces and with the country code in capitals, for example DE89370400440532013000.',
  },
  BIC: { code: 'BIC_FORMAT', what: 'is not a BIC: 8 or 11 capital letters and digits, with a two-letter country code in positions 5 and 6', fix: 'Correct the BIC, or leave the BIC out where the guideline allows it.' },
  BICFI: { code: 'BIC_FORMAT', what: 'is not a BIC: 8 or 11 capital letters and digits, with a two-letter country code in positions 5 and 6', fix: 'Correct the BIC, or leave the BIC out where the guideline allows it.' },
  AnyBIC: { code: 'BIC_FORMAT', what: 'is not a BIC: 8 or 11 capital letters and digits', fix: 'Correct the BIC.' },
  BICOrBEI: { code: 'BIC_FORMAT', what: 'is not a BIC or BEI: 8 or 11 capital letters and digits', fix: 'Correct the BIC.' },
  NbOfTxs: { code: 'NB_OF_TXS_FORMAT', what: 'is not a whole number of 1 to 15 digits', fix: 'Write the number of transactions as digits only, for example 12.' },
  Ctry: { code: 'COUNTRY_FORMAT', what: 'is not a two-letter country code in capitals', fix: 'Use the ISO 3166 two-letter code, for example DE or FR.' },
  CtryOfRes: { code: 'COUNTRY_FORMAT', what: 'is not a two-letter country code in capitals', fix: 'Use the ISO 3166 two-letter code, for example DE or FR.' },
  Ccy: { code: 'CURRENCY_FORMAT', what: 'is not a three-letter currency code in capitals', fix: 'Use the ISO 4217 code, for example EUR.' },
  UETR: { code: 'UETR_FORMAT', what: 'is not a version 4 UUID in lower case', fix: 'Use a UUID such as 8a562c67-ca16-48ba-b074-65581be6f011, or leave the element out.' },
  LEI: { code: 'LEI_FORMAT', what: 'is not a Legal Entity Identifier (18 capital letters or digits and 2 digits)', fix: 'Correct the LEI or leave the element out.' },
};

function particleNames(p: SchemaParticle): string[] {
  if (isAnyParticle(p)) return [];
  return isChoiceParticle(p) ? p.choice.map((e) => e[0]) : [p[0]];
}

function describeParticle(p: SchemaParticle): string {
  const names = particleNames(p).map((n) => `<${n}>`);
  if (names.length <= 1) return names[0] ?? 'an element';
  return `one of ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/** Returns a function giving each child its path; call it once per child, in document order. */
function childPaths(parentPath: string, children: readonly XmlElement[]): (child: XmlElement) => string {
  const totals = new Map<string, number>();
  for (const c of children) totals.set(c.local, (totals.get(c.local) ?? 0) + 1);
  const seen = new Map<string, number>();
  return (child) => {
    const n = (seen.get(child.local) ?? 0) + 1;
    seen.set(child.local, n);
    return (totals.get(child.local) ?? 0) > 1 ? `${parentPath}/${child.local}[${n}]` : `${parentPath}/${child.local}`;
  };
}

export interface SchemaCheckOptions {
  /** Called for every element after it has been checked, with its path. Lets the caller run its own rules in the same walk. */
  readonly visit?: (el: XmlElement, path: string, parent: XmlElement | null) => void;
}

/**
 * Check `document` (the <Document> element) against a schema. Issues are
 * passed to `emit` in document order.
 */
export function checkAgainstSchema(document: XmlElement, schemaId: SepaSchemaId, emit: (issue: SchemaIssue) => void, options: SchemaCheckOptions = {}): void {
  const schema = SEPA_SCHEMAS[schemaId];
  let namespaceReported = false;

  const checkValue = (el: XmlElement, path: string, raw: string, type: SchemaSimpleType, what: string): void => {
    const label = what;
    const isString = type.base === 'string';
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (isString && type.minLength === undefined && type.enum === undefined && type.pattern === undefined) return;
      if (isString && raw !== '' && type.enum === undefined && type.pattern === undefined && [...raw].length >= (type.minLength ?? 0) && [...raw].length <= (type.maxLength ?? Infinity)) {
        // Spaces only: the XSD accepts it (the length is counted), but the element carries no content.
        emit({
          code: 'BLANK_VALUE',
          severity: 'warning',
          el,
          path,
          value: raw,
          notSchema: true,
          message: `${label} contains only spaces. The schema accepts that, but the EPC guidelines do not allow elements without content.`,
          fix: `Give ${label} a value, or remove the element completely if it is optional.`,
        });
        return;
      }
      emit({
        code: 'EMPTY_ELEMENT',
        severity: 'error',
        el,
        path,
        value: '',
        message: `${label} is empty. Empty elements are not allowed.`,
        fix: `Give ${label} a value, or remove the element completely if it is optional.`,
      });
      return;
    }
    if (isString) {
      const constrained = type.enum !== undefined || type.pattern !== undefined;
      const value = raw;
      if (constrained && value !== trimmed) {
        emit({
          code: 'VALUE_WHITESPACE',
          severity: 'error',
          el,
          path,
          value: trimmed,
          message: `${label} has spaces or line breaks around its value. For this element the value must follow the start tag directly.`,
          fix: `Write it on one line with no spaces inside the tags: <${el.name}>${trimmed}</${el.name}>.`,
        });
        return;
      }
      const length = [...value].length;
      if (type.maxLength !== undefined && length > type.maxLength) {
        emit({
          code: 'VALUE_TOO_LONG',
          severity: 'error',
          el,
          path,
          message: `${label} is ${length} characters long; the maximum is ${type.maxLength}.`,
          fix: `Shorten it to ${type.maxLength} characters.`,
        });
      }
      // minLength is 1 wherever these schemas use it, and an empty value was handled above.
      if (type.enum !== undefined && !type.enum.includes(value)) {
        const shown = type.enum.length <= 12 ? type.enum.join(', ') : `${type.enum.slice(0, 12).join(', ')}, ...`;
        emit({
          code: 'VALUE_NOT_ALLOWED',
          severity: 'error',
          el,
          path,
          message: `"${value}" is not an allowed value for ${label}. The schema allows: ${shown}.`,
          fix: 'Use one of the allowed codes, exactly as written (capital letters).',
        });
      }
      if (type.pattern !== undefined && !xsdPattern(type.pattern).test(value)) {
        const note = PATTERN_NOTES[el.local] ?? (what.startsWith('Attribute') ? PATTERN_NOTES[what.split('"')[1] ?? ''] : undefined);
        emit({
          code: note?.code ?? 'VALUE_FORMAT',
          severity: 'error',
          el,
          path,
          value,
          message: note ? `"${value}" ${note.what}.` : `"${value}" does not have the format the schema requires for ${label} (pattern ${type.pattern}).`,
          fix: note?.fix ?? 'Correct the value so that it matches the required format.',
        });
      }
      return;
    }
    if (type.base === 'decimal') {
      const dec = parseDecimal(trimmed);
      if (!dec) {
        emit({
          code: 'VALUE_NOT_A_NUMBER',
          severity: 'error',
          el,
          path,
          value: trimmed,
          message: `"${trimmed}" is not a number. ${label} must be written with digits and a decimal point, with no thousands separators, currency signs or comma.`,
          fix: 'Write the amount like 1234.56.',
        });
        return;
      }
      if (type.minInclusive !== undefined && dec.scaled < 0n) {
        emit({ code: 'VALUE_NEGATIVE', severity: 'error', el, path, value: trimmed, message: `${label} is negative. Negative values are not allowed here.`, fix: 'Remove the minus sign; the direction of the payment is given by the message type, not by a sign.' });
      }
      if (type.fractionDigits !== undefined && dec.fractionDigits > type.fractionDigits) {
        emit({
          code: 'VALUE_TOO_MANY_DECIMALS',
          severity: 'error',
          el,
          path,
          value: trimmed,
          message: `${label} has ${dec.fractionDigits} digits after the decimal point; the schema allows ${type.fractionDigits}.`,
          fix: type.fractionDigits === 0 ? 'Write a whole number.' : 'Round the value to two decimals.',
        });
      }
      if (type.totalDigits !== undefined && dec.totalDigits > type.totalDigits) {
        emit({ code: 'VALUE_TOO_MANY_DIGITS', severity: 'error', el, path, value: trimmed, message: `${label} has ${dec.totalDigits} digits; the schema allows ${type.totalDigits} in total.`, fix: 'Check the value; it is larger than the format can carry.' });
      }
      return;
    }
    if (type.base === 'boolean') {
      if (!['true', 'false', '1', '0'].includes(trimmed)) {
        emit({ code: 'VALUE_NOT_BOOLEAN', severity: 'error', el, path, value: trimmed, message: `"${trimmed}" is not allowed for ${label}; it must be true or false.`, fix: 'Write true or false in lower case.' });
      }
      return;
    }
    if (type.base === 'date') {
      if (!parseXsdDate(trimmed)) {
        emit({
          code: 'DATE_FORMAT',
          severity: 'error',
          el,
          path,
          value: trimmed,
          message: `"${trimmed}" is not a valid date. ${label} must be a real calendar date written as YYYY-MM-DD.`,
          fix: 'Write the date as year-month-day, for example 2030-01-15.',
        });
      }
      return;
    }
    if (type.base === 'dateTime') {
      if (!parseXsdDateTime(trimmed)) {
        emit({
          code: 'DATETIME_FORMAT',
          severity: 'error',
          el,
          path,
          value: trimmed,
          message: `"${trimmed}" is not a valid date and time. ${label} must be written as YYYY-MM-DDThh:mm:ss.`,
          fix: 'Write it like 2030-01-14T09:30:00.',
        });
      }
    }
  };

  const checkNamespace = (el: XmlElement, path: string): void => {
    if (namespaceReported || el.ns === schema.namespace) return;
    namespaceReported = true;
    emit({
      code: 'WRONG_NAMESPACE',
      severity: 'error',
      el,
      path,
      value: el.ns ?? '',
      message: `<${el.name}> is not in the namespace of the message (${schema.namespace}). Every element of the message must be in that namespace.`,
      fix: 'Declare the namespace once on <Document> with xmlns="..." and do not override it on inner elements.',
    });
  };

  const checkNoAttributes = (el: XmlElement, path: string, allowed: readonly string[]): void => {
    for (const a of el.attributes) {
      if (a.name === 'xmlns' || a.prefix === 'xmlns' || a.prefix === 'xml') continue;
      // xsi:schemaLocation and friends are instance attributes every XSD processor accepts.
      if (a.prefix !== '' && a.prefix !== 'xmlns') {
        const isXsi = /^(schemaLocation|noNamespaceSchemaLocation|type|nil)$/.test(a.local);
        if (isXsi) continue;
      }
      if (allowed.includes(a.name)) continue;
      emit({
        code: 'UNEXPECTED_ATTRIBUTE',
        severity: 'error',
        el,
        path: `${path}/@${a.name}`,
        value: a.value,
        message: `<${el.name}> has an attribute "${a.name}" that the schema does not define.`,
        fix: `Remove the attribute "${a.name}".`,
      });
    }
  };

  const walk = (el: XmlElement, path: string, typeName: string, parent: XmlElement | null): void => {
    checkNamespace(el, path);
    const label = `<${el.name}> (${sepaElementLabel(el.local)})`;
    const simple = schema.simple[typeName];
    const complex = schema.complex[typeName];

    if (simple || complex?.text !== undefined) {
      if (el.children.length > 0) {
        emit({
          code: 'UNEXPECTED_CHILD_ELEMENTS',
          severity: 'error',
          el,
          path,
          value: null,
          message: `${label} must contain a value only, but it contains the element <${el.children[0]!.name}>.`,
          fix: `Put the value directly inside <${el.name}> and remove the inner elements.`,
        });
      } else {
        const textType = simple ?? schema.simple[complex!.text!];
        if (textType) checkValue(el, path, el.text, textType, label);
      }
      const attrs = complex?.attrs ?? [];
      checkNoAttributes(el, path, attrs.map((a) => a[0]));
      for (const [name, type, required] of attrs) {
        const attr = el.attributes.find((a) => a.name === name);
        if (!attr) {
          if (required) {
            emit({
              code: 'MISSING_ATTRIBUTE',
              severity: 'error',
              el,
              path: `${path}/@${name}`,
              message: `${label} has no "${name}" attribute.${name === 'Ccy' ? ' An amount must state its currency.' : ''}`,
              fix: name === 'Ccy' ? `Write the amount as <${el.name} Ccy="EUR">12.34</${el.name}>.` : `Add the attribute ${name}="...".`,
            });
          }
          continue;
        }
        const attrType = schema.simple[type];
        if (attrType) checkValue(el, `${path}/@${name}`, attr.value, attrType, `Attribute "${name}" of <${el.name}>`);
      }
      options.visit?.(el, path, parent);
      return;
    }

    if (!complex) {
      options.visit?.(el, path, parent);
      return;
    }

    checkNoAttributes(el, path, []);
    const particles = complex.p ?? [];
    const hasAny = particles.some(isAnyParticle);

    if (el.children.length === 0 && !hasAny) {
      const text = el.text.trim();
      if (text !== '') {
        const choice = particles.length === 1 && isChoiceParticle(particles[0]!) ? particles[0] : null;
        emit({
          code: 'TEXT_NOT_ALLOWED',
          severity: 'error',
          el,
          path,
          value: text,
          message:
            el.local === 'ReqdExctnDt' && choice
              ? `In ${schema.id} the requested execution date goes inside a <Dt> element; here the date is written directly inside <${el.name}>, which is how the 2009 version (pain.001.001.03) does it.`
              : `${label} contains the text "${text.length > 40 ? `${text.slice(0, 40)}...` : text}" directly, but it must contain ${particles.length === 1 ? describeParticle(particles[0]!) : 'child elements'}.`,
          fix: el.local === 'ReqdExctnDt' && choice ? `Write <${el.name}><Dt>${text}</Dt></${el.name}>.` : 'Put the value in the correct child element.',
        });
        options.visit?.(el, path, parent);
        return;
      }
      if (particles.some((p) => !isAnyParticle(p) && (isChoiceParticle(p) ? p.min : p[2]) > 0)) {
        emit({
          code: 'EMPTY_ELEMENT',
          severity: 'error',
          el,
          path,
          value: '',
          message: `${label} is empty. Empty elements are not allowed.`,
          fix: `Fill in ${label} (it needs ${describeParticle(particles.find((p) => !isAnyParticle(p) && (isChoiceParticle(p) ? p.min : p[2]) > 0)!)}), or remove it completely if it is optional.`,
        });
        options.visit?.(el, path, parent);
        return;
      }
      // Every child is optional, so the XSD accepts the empty element; the EPC guidelines do not.
      emit({
        code: 'BLANK_VALUE',
        severity: 'warning',
        el,
        path,
        value: '',
        notSchema: true,
        message: `${label} is empty. The schema accepts that, but the EPC guidelines do not allow elements without content.`,
        fix: `Fill in ${label}, or remove the element completely.`,
      });
      options.visit?.(el, path, parent);
      return;
    } else if (!isXmlWhitespace(el.text) && !hasAny) {
      const text = el.text.trim();
      emit({
        code: 'TEXT_NOT_ALLOWED',
        severity: 'error',
        el,
        path,
        value: text.length > 60 ? `${text.slice(0, 60)}...` : text,
        message: `${label} contains loose text between its child elements. Only the child elements may appear there.`,
        fix: 'Remove the text, or move it into the element it belongs to.',
      });
    }

    const index = new Map<string, number>();
    const defs = new Map<string, SchemaElementDef>();
    particles.forEach((p, k) => {
      if (isAnyParticle(p)) return;
      for (const e of isChoiceParticle(p) ? p.choice : [p]) {
        index.set(e[0], k);
        defs.set(e[0], e);
      }
    });
    const counts = new Array<number>(particles.length).fill(0);
    const chosen = new Array<string | null>(particles.length).fill(null);
    const missingReported = new Array<boolean>(particles.length).fill(false);
    const tooManyReported = new Array<boolean>(particles.length).fill(false);
    let cur = 0;
    let lastMatched: XmlElement | null = null;

    const reportMissing = (k: number, before: XmlElement | null): void => {
      const p = particles[k]!;
      if (isAnyParticle(p) || missingReported[k]) return;
      const min = isChoiceParticle(p) ? p.min : p[2];
      if (counts[k]! >= min) return;
      missingReported[k] = true;
      const names = particleNames(p);
      const single = names.length === 1 ? names[0]! : null;
      emit({
        code: 'MISSING_ELEMENT',
        severity: 'error',
        el,
        path: single ? `${path}/${single}` : path,
        value: null,
        message: `${label} has no ${single ? `<${single}> (${sepaElementLabel(single)})` : describeParticle(p).replace(/^one of /, '')}${single ? '' : ' element'}, which is required${before ? `; it belongs before <${before.name}>` : ''}.`,
        fix: `Add ${describeParticle(p)} inside <${el.name}>${before ? `, before <${before.name}>` : ''}.`,
      });
    };

    const pathOf = childPaths(path, el.children);
    for (const child of el.children) {
      const cPath = pathOf(child);
      const k = index.get(child.local);
      if (k === undefined) {
        if (hasAny) continue;
        checkNamespace(child, cPath);
        const hint = renameHint(schema, child.local);
        emit({
          code: 'UNKNOWN_ELEMENT',
          severity: 'error',
          el: child,
          path: cPath,
          value: null,
          message: `<${child.name}> is not allowed inside <${el.name}> in ${schema.id}.${hint ? ` ${hint}` : ''}`,
          fix: hint ? 'Rename the element, or change the namespace of the file to the version it was written for.' : `Remove <${child.name}>, or move it to where the schema expects it. Element names are case-sensitive.`,
        });
        continue;
      }
      if (k < cur) {
        emit({
          code: 'ELEMENT_ORDER',
          severity: 'error',
          el: child,
          path: cPath,
          value: null,
          message: `<${child.name}> is in the wrong place: inside <${el.name}> it must come before <${lastMatched?.name ?? ''}>. The schema fixes the order of elements.`,
          fix: `Move <${child.name}> up, to before <${lastMatched?.name ?? ''}>.`,
        });
      } else {
        for (let m = cur; m < k; m++) reportMissing(m, child);
        cur = k;
        lastMatched = child;
      }
      counts[k]!++;
      const p = particles[k]!;
      if (isChoiceParticle(p)) {
        if (chosen[k] !== null && chosen[k] !== child.local) {
          emit({
            code: 'CHOICE_CONFLICT',
            severity: 'error',
            el: child,
            path: cPath,
            value: null,
            message: `<${el.name}> contains both <${chosen[k]}> and <${child.name}>, but only one of them may be used.`,
            fix: `Keep either <${chosen[k]}> or <${child.name}> and remove the other.`,
          });
        } else if (chosen[k] === child.local && p.max !== -1 && counts[k]! > p.max && !tooManyReported[k]) {
          tooManyReported[k] = true;
          emit({ code: 'TOO_MANY_ELEMENTS', severity: 'error', el: child, path: cPath, value: null, message: `<${child.name}> appears more than once inside <${el.name}>; only one is allowed.`, fix: `Remove the extra <${child.name}>.` });
        }
        chosen[k] = chosen[k] ?? child.local;
      } else if (!isAnyParticle(p)) {
        const max = p[3];
        if (max !== -1 && counts[k]! > max && !tooManyReported[k]) {
          tooManyReported[k] = true;
          emit({
            code: 'TOO_MANY_ELEMENTS',
            severity: 'error',
            el: child,
            path: cPath,
            value: null,
            message: `<${child.name}> appears ${max === 1 ? 'more than once' : `more than ${max} times`} inside <${el.name}>; the schema allows ${max}.`,
            fix: `Remove the extra <${child.name}> element${max === 1 ? '' : 's'}.`,
          });
        }
      }
      walk(child, cPath, defs.get(child.local)![1], el);
    }
    for (let m = 0; m < particles.length; m++) reportMissing(m, null);
    options.visit?.(el, path, parent);
  };

  // <Document> itself.
  checkNamespace(document, 'Document');
  walk(document, 'Document', schema.documentType, null);
}

/** Walk a tree without a schema, giving every element its path. */
export function walkElements(root: XmlElement, rootPath: string, visit: (el: XmlElement, path: string, parent: XmlElement | null) => void): void {
  const go = (el: XmlElement, path: string, parent: XmlElement | null): void => {
    const pathOf = childPaths(path, el.children);
    for (const c of el.children) go(c, pathOf(c), el);
    visit(el, path, parent);
  };
  go(root, rootPath, null);
}
