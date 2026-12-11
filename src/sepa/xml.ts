/**
 * A small, safe XML reader and writer helpers.
 *
 * Why not DOMParser: this library runs in a Web Worker, where DOMParser does
 * not exist, and the project takes no dependencies.
 *
 * What it does: elements, attributes, character data, CDATA sections, the five
 * predefined entities, numeric character references, comments, processing
 * instructions and namespaces (each element carries its namespace URI and its
 * local name).
 *
 * What it refuses: a document type declaration (<!DOCTYPE ...>) and therefore
 * any entity declaration. That rules out entity-expansion and external-entity
 * attacks by construction; a payment file never needs a DOCTYPE.
 *
 * readXml never throws. Problems are returned with a line and a column, and
 * the tree built so far is returned with them. It is iterative, so deep
 * nesting cannot overflow the call stack, and it enforces limits on input
 * size, nesting depth and element count.
 *
 * It is not a validating parser and does not check every well-formedness
 * rule of XML 1.0 (for example the exact set of name characters).
 */

export interface XmlAttribute {
  /** Name as written, e.g. "xsi:schemaLocation". */
  readonly name: string;
  readonly prefix: string;
  readonly local: string;
  /** Value with entities decoded. */
  readonly value: string;
  /** Offset of the first character of the attribute name. */
  readonly pos: number;
}

export interface XmlElement {
  /** Name as written, e.g. "ns2:IBAN". */
  readonly name: string;
  readonly prefix: string;
  readonly local: string;
  /** Namespace URI, "" for no namespace, null when the prefix is not declared. */
  readonly ns: string | null;
  readonly attributes: XmlAttribute[];
  readonly children: XmlElement[];
  /** Character data directly inside this element (not inside children), entities decoded. */
  text: string;
  /** Offset of the "<" of the start tag. */
  readonly pos: number;
  /** Offset just after the ">" of the start tag. */
  startTagEnd: number;
  /** Offset of the first and after the last character of direct character data, or -1. */
  textPos: number;
  textEnd: number;
  /** Offset just after the end tag (or after the start tag when self-closing or never closed). */
  endPos: number;
  /** False when the input ended, or a parent was closed, before this element was closed. */
  closed: boolean;
}

export type XmlProblemCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_TOO_DEEP'
  | 'XML_TOO_MANY_ELEMENTS'
  | 'XML_DOCTYPE'
  | 'XML_NO_ROOT'
  | 'XML_MULTIPLE_ROOTS'
  | 'XML_TEXT_OUTSIDE_ROOT'
  | 'XML_UNCLOSED_TAG'
  | 'XML_MISMATCHED_TAG'
  | 'XML_UNEXPECTED_END_TAG'
  | 'XML_BAD_TAG'
  | 'XML_BAD_ATTRIBUTE'
  | 'XML_DUPLICATE_ATTRIBUTE'
  | 'XML_UNKNOWN_ENTITY'
  | 'XML_BAD_CHARACTER_REFERENCE'
  | 'XML_BARE_AMPERSAND'
  | 'XML_UNTERMINATED'
  | 'XML_UNBOUND_PREFIX'
  | 'XML_BAD_DECLARATION'
  | 'XML_INVALID_CHARACTER';

export interface XmlProblem {
  readonly code: XmlProblemCode;
  readonly message: string;
  readonly line: number;
  readonly column: number;
  /** True when reading stopped at this problem. */
  readonly fatal: boolean;
}

export interface XmlDeclaration {
  readonly version: string | null;
  readonly encoding: string | null;
  readonly standalone: string | null;
}

export interface XmlDocument {
  readonly root: XmlElement | null;
  readonly problems: XmlProblem[];
  /** True when reading stopped early (DOCTYPE, a limit, or input that could not be followed). */
  readonly fatal: boolean;
  readonly declaration: XmlDeclaration | null;
  readonly elementCount: number;
  readonly lineCount: number;
  /** Offsets at which each line starts; index 0 is line 1. */
  readonly lineStarts: readonly number[];
  readonly length: number;
}

export interface XmlReadOptions {
  /** Maximum input length in UTF-16 code units. Default 64 MiB of text. */
  readonly maxLength?: number;
  /** Maximum element nesting depth. Default 64. */
  readonly maxDepth?: number;
  /** Maximum number of elements. Default 5,000,000. */
  readonly maxElements?: number;
  /** Stop collecting problems after this many. Default 200. */
  readonly maxProblems?: number;
}

export const XML_DEFAULT_LIMITS = {
  maxLength: 64 * 1024 * 1024,
  maxDepth: 64,
  maxElements: 5_000_000,
  maxProblems: 200,
} as const;

export interface XmlPosition {
  readonly line: number;
  readonly column: number;
}

/** 1-based line and column of an offset. */
export function xmlPosition(doc: Pick<XmlDocument, 'lineStarts'>, offset: number): XmlPosition {
  const starts = doc.lineStarts;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: offset - (starts[lo] ?? 0) + 1 };
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) starts.push(i + 1);
    else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    }
  }
  return starts;
}

const PREDEFINED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function isXmlChar(cp: number): boolean {
  return cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
}

function isWhitespaceCode(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function isNameStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 58 || c >= 0x80;
}

function isNameChar(c: number): boolean {
  return isNameStart(c) || (c >= 48 && c <= 57) || c === 45 || c === 46;
}

export function isXmlWhitespace(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (!isWhitespaceCode(s.charCodeAt(i))) return false;
  return true;
}

export function readXml(input: string, options: XmlReadOptions = {}): XmlDocument {
  const maxLength = options.maxLength ?? XML_DEFAULT_LIMITS.maxLength;
  const maxDepth = options.maxDepth ?? XML_DEFAULT_LIMITS.maxDepth;
  const maxElements = options.maxElements ?? XML_DEFAULT_LIMITS.maxElements;
  const maxProblems = options.maxProblems ?? XML_DEFAULT_LIMITS.maxProblems;

  const text = typeof input === 'string' ? input : '';
  const n = text.length;
  const problems: XmlProblem[] = [];

  if (n > maxLength) {
    return {
      root: null,
      problems: [{ code: 'XML_TOO_LARGE', message: `The input is ${n} characters long; the limit is ${maxLength}.`, line: 1, column: 1, fatal: true }],
      fatal: true,
      declaration: null,
      elementCount: 0,
      lineCount: 1,
      lineStarts: [0],
      length: n,
    };
  }

  const lineStarts = computeLineStarts(text);
  const located = { lineStarts };
  let fatal = false;
  const problem = (code: XmlProblemCode, offset: number, message: string, isFatal = false): void => {
    if (isFatal) fatal = true;
    if (problems.length >= maxProblems && !isFatal) return;
    const p = xmlPosition(located, Math.max(0, Math.min(offset, n)));
    problems.push({ code, message, line: p.line, column: p.column, fatal: isFatal });
  };

  /** Decode entity and character references in raw character data or an attribute value. */
  const decode = (raw: string, offset: number): string => {
    if (raw.indexOf('&') < 0) return raw;
    let out = '';
    let i = 0;
    while (i < raw.length) {
      const amp = raw.indexOf('&', i);
      if (amp < 0) {
        out += raw.slice(i);
        break;
      }
      out += raw.slice(i, amp);
      const semi = raw.indexOf(';', amp + 1);
      const body = semi > amp && semi - amp <= 12 ? raw.slice(amp + 1, semi) : null;
      if (body === null || body === '' || /[\s&<]/.test(body)) {
        problem('XML_BARE_AMPERSAND', offset + amp, 'An ampersand (&) must be written as &amp;.');
        out += '&';
        i = amp + 1;
        continue;
      }
      if (body.charCodeAt(0) === 35) {
        const hex = body.charCodeAt(1) === 120;
        const digits = body.slice(hex ? 2 : 1);
        const ok = hex ? /^[0-9a-fA-F]{1,6}$/.test(digits) : /^[0-9]{1,7}$/.test(digits);
        const cp = ok ? parseInt(digits, hex ? 16 : 10) : -1;
        if (!ok || !isXmlChar(cp)) {
          problem('XML_BAD_CHARACTER_REFERENCE', offset + amp, `"&${body};" is not a valid character reference.`);
          out += `&${body};`;
        } else {
          out += String.fromCodePoint(cp);
        }
      } else {
        const rep = Object.prototype.hasOwnProperty.call(PREDEFINED, body) ? PREDEFINED[body] : undefined;
        if (rep === undefined) {
          problem('XML_UNKNOWN_ENTITY', offset + amp, `"&${body};" is not one of the five entities XML defines (&amp; &lt; &gt; &quot; &apos;). Other entities need a DOCTYPE, which is not accepted.`);
          out += `&${body};`;
        } else {
          out += rep;
        }
      }
      i = semi + 1;
    }
    return out;
  };

  let root: XmlElement | null = null;
  let rootClosed = false;
  let declaration: XmlDeclaration | null = null;
  let elementCount = 0;
  const stack: XmlElement[] = [];
  /** Namespace scopes parallel to the element stack; a scope is shared with the parent unless the element declares a namespace. */
  const DEFAULT_SCOPE: ReadonlyMap<string, string> = new Map([['xml', 'http://www.w3.org/XML/1998/namespace']]);
  const scopes: ReadonlyMap<string, string>[] = [];

  const addText = (raw: string, start: number, isCdata: boolean): void => {
    const top = stack[stack.length - 1];
    if (!top) {
      if (!isCdata && isXmlWhitespace(raw)) return;
      problem('XML_TEXT_OUTSIDE_ROOT', start, root ? 'There is text after the end of the document element.' : 'There is text before the document element.');
      return;
    }
    const value = isCdata ? raw : decode(raw, start);
    if (!isCdata && raw.indexOf(']]>') >= 0) problem('XML_BAD_TAG', start + raw.indexOf(']]>'), 'The sequence "]]>" may only end a CDATA section.');
    top.text += value;
    if (top.textPos < 0) top.textPos = isCdata ? start - 9 : start;
    top.textEnd = isCdata ? start + raw.length + 3 : start + raw.length;
  };

  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const contentStart = i;

  if (n - i === 0 || isXmlWhitespace(text.slice(i, Math.min(n, i + 4096))) && isXmlWhitespace(text.slice(i))) {
    problem('XML_EMPTY', 0, 'The input is empty.', true);
  }

  // Control characters that XML does not allow anywhere.
  if (!fatal) {
    const bad = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.exec(text);
    if (bad) problem('XML_INVALID_CHARACTER', bad.index, `The file contains a control character (U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}) that XML does not allow.`);
  }

  while (!fatal && i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      addText(text.slice(i), i, false);
      i = n;
      break;
    }
    if (lt > i) addText(text.slice(i, lt), i, false);
    i = lt;
    const c1 = text.charCodeAt(i + 1);

    if (c1 === 33 /* ! */) {
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4);
        if (end < 0) {
          problem('XML_UNTERMINATED', i, 'A comment is opened with <!-- but never closed with -->.', true);
          break;
        }
        i = end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i + 9);
        if (end < 0) {
          problem('XML_UNTERMINATED', i, 'A CDATA section is opened with <![CDATA[ but never closed with ]]>.', true);
          break;
        }
        addText(text.slice(i + 9, end), i + 9, true);
        i = end + 3;
        continue;
      }
      if (/^<!doctype/i.test(text.slice(i, i + 9))) {
        problem('XML_DOCTYPE', i, 'The file contains a document type declaration (<!DOCTYPE ...>). It is not read, because a DOCTYPE can define entities that expand or load other files. A payment file does not need one.', true);
        break;
      }
      problem('XML_BAD_TAG', i, 'A "<!" markup declaration is not allowed here.', true);
      break;
    }

    if (c1 === 63 /* ? */) {
      const end = text.indexOf('?>', i + 2);
      if (end < 0) {
        problem('XML_UNTERMINATED', i, 'A processing instruction is opened with <? but never closed with ?>.', true);
        break;
      }
      const body = text.slice(i + 2, end);
      if (/^xml(\s|$)/i.test(body)) {
        if (i !== contentStart) {
          problem('XML_BAD_DECLARATION', i, 'The XML declaration (<?xml ... ?>) must be the very first thing in the file, with nothing before it.');
        } else {
          const get = (name: string): string | null => {
            const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(body);
            return m ? (m[1] ?? m[2] ?? null) : null;
          };
          declaration = { version: get('version'), encoding: get('encoding'), standalone: get('standalone') };
          if (declaration.version === null) problem('XML_BAD_DECLARATION', i, 'The XML declaration has no version, e.g. <?xml version="1.0" encoding="UTF-8"?>.');
        }
      }
      i = end + 2;
      continue;
    }

    if (c1 === 47 /* / */) {
      const end = text.indexOf('>', i + 2);
      if (end < 0) {
        problem('XML_UNTERMINATED', i, 'An end tag is not closed with ">".', true);
        break;
      }
      const name = text.slice(i + 2, end).trim();
      const top = stack[stack.length - 1];
      if (top && top.name === name) {
        top.endPos = end + 1;
        top.closed = true;
        stack.pop();
        scopes.pop();
        if (stack.length === 0) rootClosed = true;
      } else {
        let depth = -1;
        for (let k = stack.length - 2; k >= 0; k--) {
          if (stack[k]!.name === name) {
            depth = k;
            break;
          }
        }
        if (depth >= 0) {
          problem('XML_MISMATCHED_TAG', i, `</${name}> closes <${name}>, but <${top!.name}> opened inside it is still open. Every element must be closed before its parent.`);
          while (stack.length > depth + 1) {
            const open = stack.pop()!;
            scopes.pop();
            open.endPos = i;
          }
          const match = stack.pop()!;
          scopes.pop();
          match.endPos = end + 1;
          match.closed = true;
          if (stack.length === 0) rootClosed = true;
        } else {
          problem('XML_UNEXPECTED_END_TAG', i, top ? `</${name}> does not match the open element <${top.name}>.` : `</${name}> has no matching start tag.`);
        }
      }
      i = end + 1;
      continue;
    }

    /* Start tag */
    let j = i + 1;
    if (!(j < n) || !isNameStart(text.charCodeAt(j))) {
      problem('XML_BAD_TAG', i, 'A "<" is not followed by an element name. A literal "<" in text must be written as &lt;.');
      const top = stack[stack.length - 1];
      if (top) top.text += '<';
      i += 1;
      continue;
    }
    while (j < n && isNameChar(text.charCodeAt(j))) j++;
    const name = text.slice(i + 1, j);
    const attributes: XmlAttribute[] = [];
    let selfClosing = false;
    let tagOk = true;
    let declaresNs = false;
    for (;;) {
      const before = j;
      while (j < n && isWhitespaceCode(text.charCodeAt(j))) j++;
      if (j >= n) {
        problem('XML_UNTERMINATED', i, `The start tag <${name} is not closed with ">".`, true);
        tagOk = false;
        break;
      }
      const c = text.charCodeAt(j);
      if (c === 62 /* > */) {
        j++;
        break;
      }
      if (c === 47 /* / */ && text.charCodeAt(j + 1) === 62) {
        selfClosing = true;
        j += 2;
        break;
      }
      if (!isNameStart(c) || before === j) {
        problem('XML_BAD_TAG', j, `Unexpected character "${text[j]}" in the start tag <${name}>.`, true);
        tagOk = false;
        break;
      }
      const aStart = j;
      while (j < n && isNameChar(text.charCodeAt(j))) j++;
      const aName = text.slice(aStart, j);
      while (j < n && isWhitespaceCode(text.charCodeAt(j))) j++;
      if (text.charCodeAt(j) !== 61 /* = */) {
        problem('XML_BAD_ATTRIBUTE', aStart, `Attribute "${aName}" of <${name}> has no value. Write ${aName}="...".`, true);
        tagOk = false;
        break;
      }
      j++;
      while (j < n && isWhitespaceCode(text.charCodeAt(j))) j++;
      const q = text.charCodeAt(j);
      if (q !== 34 && q !== 39) {
        problem('XML_BAD_ATTRIBUTE', aStart, `The value of attribute "${aName}" of <${name}> must be in quotes.`, true);
        tagOk = false;
        break;
      }
      const close = text.indexOf(q === 34 ? '"' : "'", j + 1);
      if (close < 0) {
        problem('XML_UNTERMINATED', aStart, `The value of attribute "${aName}" of <${name}> has no closing quote.`, true);
        tagOk = false;
        break;
      }
      const rawValue = text.slice(j + 1, close);
      if (rawValue.indexOf('<') >= 0) problem('XML_BAD_ATTRIBUTE', j + 1 + rawValue.indexOf('<'), `The value of attribute "${aName}" contains "<", which must be written as &lt;.`);
      if (attributes.some((a) => a.name === aName)) {
        problem('XML_DUPLICATE_ATTRIBUTE', aStart, `Attribute "${aName}" appears twice on <${name}>.`);
      } else {
        const colon = aName.indexOf(':');
        const value = decode(rawValue, j + 1).replace(/[\t\r\n]/g, ' ');
        attributes.push({ name: aName, prefix: colon > 0 ? aName.slice(0, colon) : '', local: colon > 0 ? aName.slice(colon + 1) : aName, value, pos: aStart });
        if (aName === 'xmlns' || aName.startsWith('xmlns:')) declaresNs = true;
      }
      j = close + 1;
    }
    if (!tagOk) break;

    if (stack.length === 0 && root) {
      problem('XML_MULTIPLE_ROOTS', i, `A second top-level element <${name}> follows the document element <${root.name}>. An XML file has exactly one outermost element.`, true);
      break;
    }
    if (stack.length >= maxDepth) {
      problem('XML_TOO_DEEP', i, `Elements are nested more than ${maxDepth} levels deep. A payment file is never that deep.`, true);
      break;
    }
    if (elementCount >= maxElements) {
      problem('XML_TOO_MANY_ELEMENTS', i, `The file has more than ${maxElements} elements.`, true);
      break;
    }

    const parentScope = scopes[scopes.length - 1] ?? DEFAULT_SCOPE;
    let scope = parentScope;
    if (declaresNs) {
      const own = new Map(parentScope);
      for (const a of attributes) {
        if (a.name === 'xmlns') own.set('', a.value);
        else if (a.prefix === 'xmlns') own.set(a.local, a.value);
      }
      scope = own;
    }
    const colon = name.indexOf(':');
    const prefix = colon > 0 ? name.slice(0, colon) : '';
    const local = colon > 0 ? name.slice(colon + 1) : name;
    let ns: string | null;
    if (prefix === '') ns = scope.get('') ?? '';
    else {
      ns = scope.get(prefix) ?? null;
      if (ns === null) problem('XML_UNBOUND_PREFIX', i, `The prefix "${prefix}" of <${name}> is not declared with xmlns:${prefix}="...".`);
    }

    const el: XmlElement = { name, prefix, local, ns, attributes, children: [], text: '', pos: i, startTagEnd: j, textPos: -1, textEnd: -1, endPos: j, closed: selfClosing };
    elementCount++;
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(el);
    else root = el;
    if (!selfClosing) {
      stack.push(el);
      scopes.push(scope);
    } else if (!parent) {
      rootClosed = true;
    }
    i = j;
  }

  if (!fatal) {
    if (!root) {
      problem('XML_NO_ROOT', 0, 'The file contains no XML element.', true);
    } else if (stack.length > 0) {
      const open = stack[stack.length - 1]!;
      problem('XML_UNCLOSED_TAG', open.pos, `<${open.name}> is never closed${stack.length > 1 ? ` (${stack.length} elements are still open at the end of the file)` : ''}. The file may be cut off.`);
    }
  }
  for (const open of stack) if (!open.closed) open.endPos = n;
  void rootClosed;

  return { root, problems, fatal, declaration, elementCount, lineCount: lineStarts.length, lineStarts, length: n };
}

/* --------------------------------- Writing --------------------------------- */

/** Escape character data. All five special characters are escaped (EPC217-08 section 6.2 asks senders to escape all five). */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Find the first direct child with this local name. */
export function xmlChild(el: XmlElement | null | undefined, local: string): XmlElement | null {
  if (!el) return null;
  for (const c of el.children) if (c.local === local) return c;
  return null;
}

/** All direct children with this local name. */
export function xmlChildren(el: XmlElement | null | undefined, local: string): XmlElement[] {
  if (!el) return [];
  return el.children.filter((c) => c.local === local);
}

/** Follow a chain of local names, taking the first match at each step. */
export function xmlDescend(el: XmlElement | null | undefined, ...locals: readonly string[]): XmlElement | null {
  let cur: XmlElement | null = el ?? null;
  for (const l of locals) {
    cur = xmlChild(cur, l);
    if (!cur) return null;
  }
  return cur;
}

/** Trimmed text of a descendant, or null if the element is absent. */
export function xmlText(el: XmlElement | null | undefined, ...locals: readonly string[]): string | null {
  const target = locals.length === 0 ? (el ?? null) : xmlDescend(el, ...locals);
  return target ? target.text.trim() : null;
}
