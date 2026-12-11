/**
 * A small, safe XML reader for bank statement files.
 *
 * Why not DOMParser: this library runs in a Web Worker, where DOMParser does
 * not exist, and the project takes no dependencies.
 *
 * What it reads: elements, attributes, character data, CDATA sections, the
 * five predefined entities and numeric character references, namespace
 * declarations (each element carries its resolved namespace URI and its local
 * name). Comments and processing instructions are skipped.
 *
 * What it refuses, on purpose: any document type declaration (<!DOCTYPE ...>)
 * and therefore every custom entity. That removes entity-expansion attacks
 * ("billion laughs") and external entities by construction. ISO 20022 payment
 * messages never need a DOCTYPE.
 *
 * It never throws. Problems are returned as issues with a line and a column.
 * A fatal issue stops reading; whatever was read up to that point is still
 * returned so a viewer can show it. The reader is iterative (no recursion), so
 * deeply nested input cannot overflow the call stack; depth, element count,
 * input size, name length and attribute size are all limited.
 */

export interface XmlAttribute {
  /** Name as written, including any prefix. */
  readonly name: string;
  readonly local: string;
  readonly prefix: string;
  readonly value: string;
}

export interface XmlElement {
  /** Name as written, including any prefix, e.g. "ns2:Document". */
  readonly name: string;
  /** Name without the prefix, e.g. "Document". */
  readonly local: string;
  readonly prefix: string;
  /** Namespace URI in scope for this element's prefix, or null. */
  readonly ns: string | null;
  /** 1-based line of the "<" that opens the element. */
  readonly line: number;
  /** 1-based column (UTF-16 code units) of that "<". */
  readonly column: number;
  attrs: readonly XmlAttribute[];
  children: readonly XmlElement[];
  /** Character data directly inside the element (text and CDATA, entities resolved). */
  text: string;
  /** False if the input ended, or reading stopped, before the end tag. */
  closed: boolean;
}

export type XmlIssueCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_DOCTYPE'
  | 'XML_UNSUPPORTED_MARKUP'
  | 'XML_UNTERMINATED'
  | 'XML_BAD_TAG'
  | 'XML_BAD_NAME'
  | 'XML_BAD_ATTRIBUTE'
  | 'XML_DUPLICATE_ATTRIBUTE'
  | 'XML_BAD_ENTITY'
  | 'XML_INVALID_CHARACTER'
  | 'XML_MISMATCHED_TAG'
  | 'XML_UNCLOSED_ELEMENT'
  | 'XML_TEXT_OUTSIDE_ROOT'
  | 'XML_MULTIPLE_ROOTS'
  | 'XML_NO_ROOT'
  | 'XML_DECLARATION_MISPLACED'
  | 'XML_UNBOUND_PREFIX'
  | 'XML_TOO_DEEP'
  | 'XML_TOO_MANY_ELEMENTS'
  | 'XML_LIMIT';

export interface XmlIssue {
  readonly code: XmlIssueCode;
  /** True if reading stopped here. */
  readonly fatal: boolean;
  readonly line: number;
  readonly column: number;
  readonly message: string;
  /** A short piece of the input at the position, for display. */
  readonly found: string | null;
}

export interface XmlLimits {
  /** Maximum input length in UTF-16 code units. Default 64,000,000. */
  readonly maxLength: number;
  /** Maximum element nesting. Default 64 (a camt statement uses about 15). */
  readonly maxDepth: number;
  /** Maximum number of elements. Default 3,000,000. */
  readonly maxElements: number;
  /** Maximum attributes on one element. Default 64. */
  readonly maxAttributes: number;
  /** Maximum length of one attribute value. Default 4,096. */
  readonly maxAttributeLength: number;
  /** Maximum length of an element or attribute name. Default 256. */
  readonly maxNameLength: number;
  /** Maximum number of issues kept. Default 200. */
  readonly maxIssues: number;
}

export const DEFAULT_XML_LIMITS: XmlLimits = {
  maxLength: 64_000_000,
  maxDepth: 64,
  maxElements: 3_000_000,
  maxAttributes: 64,
  maxAttributeLength: 4_096,
  maxNameLength: 256,
  maxIssues: 200,
};

export interface XmlDocument {
  /** The document element, or null if none was found. May be partial when wellFormed is false. */
  readonly root: XmlElement | null;
  readonly issues: readonly XmlIssue[];
  /** True when no issue of any kind was found. */
  readonly wellFormed: boolean;
  /** True when reading stopped before the end of the input. */
  readonly stopped: boolean;
  /** encoding="..." from the XML declaration, as written, or null. */
  readonly declaredEncoding: string | null;
  /** version="..." from the XML declaration, or null. */
  readonly declaredVersion: string | null;
  /** True if the text starts with a byte-order mark character. */
  readonly hasBom: boolean;
  readonly elementCount: number;
  readonly lineCount: number;
}

const EMPTY_ATTRS: readonly XmlAttribute[] = Object.freeze([]);
const EMPTY_CHILDREN: readonly XmlElement[] = Object.freeze([]);

const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** Characters that may not appear in XML 1.0 content at all. */
const INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;

function isWhitespaceCode(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

function isNameStartCode(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) || // a-z
    (c >= 0x41 && c <= 0x5a) || // A-Z
    c === 0x5f || // _
    c === 0x3a || // :
    c >= 0xc0 // rest of the name-start ranges, approximated
  );
}

function isNameCode(c: number): boolean {
  return isNameStartCode(c) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2e || c === 0xb7;
}

type Scope = ReadonlyMap<string, string>;

const ROOT_SCOPE: Scope = new Map([['xml', XML_NS]]);

interface OpenElement {
  readonly el: XmlElement;
  readonly scope: Scope;
  children: XmlElement[] | null;
  /** Text pieces, joined when the element closes. */
  parts: string[] | null;
}

export function parseXml(input: string, limits: Partial<XmlLimits> = {}): XmlDocument {
  const lim: XmlLimits = { ...DEFAULT_XML_LIMITS, ...limits };
  const text = typeof input === 'string' ? input : '';
  const n = text.length;
  const issues: XmlIssue[] = [];
  let stopped = false;
  let elementCount = 0;
  let root: XmlElement | null = null;
  let rootClosed = false;
  let declaredEncoding: string | null = null;
  let declaredVersion: string | null = null;
  const hasBom = n > 0 && text.charCodeAt(0) === 0xfeff;

  // Line starts are found lazily, in input order, so locating a position is cheap.
  // nextNewline caches the next line break at or after lineStart (NONE = not looked up yet).
  const NONE = -2;
  let lineNo = 1;
  let lineStart = 0;
  let nextNewline = NONE;
  const locate = (pos: number): { line: number; column: number } => {
    const target = Math.min(Math.max(pos, 0), n);
    if (target < lineStart) {
      // Rare (an issue reported for an earlier position): recount from the start.
      lineNo = 1;
      lineStart = 0;
      nextNewline = NONE;
    }
    while (true) {
      if (nextNewline === NONE) {
        const found = text.indexOf('\n', lineStart);
        nextNewline = found === -1 ? Number.POSITIVE_INFINITY : found;
      }
      if (nextNewline >= target) break;
      lineNo++;
      lineStart = nextNewline + 1;
      nextNewline = NONE;
    }
    // A BOM on line 1 is not counted as a column.
    const bomShift = lineNo === 1 && hasBom ? 1 : 0;
    return { line: lineNo, column: Math.max(1, target - lineStart + 1 - bomShift) };
  };

  const snippet = (pos: number): string | null => {
    if (pos >= n) return null;
    const s = text.slice(pos, pos + 40).replace(/[\r\n\t]+/g, ' ');
    return s === '' ? null : s;
  };

  const issue = (code: XmlIssueCode, pos: number, message: string, fatal: boolean): void => {
    if (fatal) stopped = true;
    if (issues.length >= lim.maxIssues) return;
    const at = locate(pos);
    issues.push({ code, fatal, line: at.line, column: at.column, message, found: snippet(pos) });
  };

  const finish = (lineCount: number): XmlDocument => ({
    root,
    issues,
    wellFormed: issues.length === 0,
    stopped,
    declaredEncoding,
    declaredVersion,
    hasBom,
    elementCount,
    lineCount,
  });

  const countLines = (): number => {
    if (n === 0) return 0;
    let count = 1;
    let i = text.indexOf('\n');
    while (i !== -1) {
      count++;
      i = text.indexOf('\n', i + 1);
    }
    if (text.charCodeAt(n - 1) === 0x0a) count--;
    return Math.max(count, 1);
  };

  if (n === 0 || text.trim() === '' || (hasBom && text.slice(1).trim() === '')) {
    issue('XML_EMPTY', 0, 'The file is empty.', true);
    return finish(countLines());
  }
  if (n > lim.maxLength) {
    issue(
      'XML_TOO_LARGE',
      0,
      `The file has ${n.toLocaleString('en-US')} characters, more than the ${lim.maxLength.toLocaleString('en-US')} this tool reads.`,
      true,
    );
    return finish(0);
  }

  const stack: OpenElement[] = [];
  let reportedOutsideText = false;
  let reportedInvalidChar = false;
  let reportedBadEntity = 0;

  /** Resolve entity and character references in a piece of text or an attribute value. */
  const decode = (raw: string, basePos: number): string => {
    if (!reportedInvalidChar && INVALID_CHARS.test(raw)) {
      reportedInvalidChar = true;
      const idx = raw.search(INVALID_CHARS);
      issue(
        'XML_INVALID_CHARACTER',
        basePos + idx,
        `The file contains a control character (code ${raw.charCodeAt(idx)}) that XML does not allow.`,
        false,
      );
    }
    let amp = raw.indexOf('&');
    if (amp === -1) return raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw;
    let out = '';
    let last = 0;
    while (amp !== -1) {
      out += raw.slice(last, amp);
      // Look for the ";" close by only: a reference is short, and a long search would be quadratic on hostile input.
      const near = raw.slice(amp + 1, amp + 13).indexOf(';');
      const semi = near === -1 ? -1 : amp + 1 + near;
      const body = semi === -1 ? null : raw.slice(amp + 1, semi);
      let replacement: string | null = null;
      if (body !== null) {
        if (body === 'lt') replacement = '<';
        else if (body === 'gt') replacement = '>';
        else if (body === 'amp') replacement = '&';
        else if (body === 'quot') replacement = '"';
        else if (body === 'apos') replacement = "'";
        else if (/^#[0-9]{1,8}$/.test(body) || /^#x[0-9a-fA-F]{1,6}$/.test(body)) {
          const cp = body.charAt(1) === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
          const legal =
            cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
          if (legal) replacement = String.fromCodePoint(cp);
        }
      }
      if (replacement === null) {
        if (reportedBadEntity < 5) {
          reportedBadEntity++;
          const named = body !== null && /^[A-Za-z_][\w.-]*$/.test(body);
          issue(
            'XML_BAD_ENTITY',
            basePos + amp,
            named
              ? `"&${body};" is not one of the five entities XML defines (&amp; &lt; &gt; &quot; &apos;). Custom entities are not supported.`
              : body !== null && body.startsWith('#')
                ? `"&${body};" is not a valid character reference.`
                : 'An "&" is not followed by an entity name and ";". Write a literal ampersand as &amp;.',
            false,
          );
        }
        // Keep the text as written so nothing is lost from the display.
        out += '&';
        last = amp + 1;
      } else {
        out += replacement;
        last = (semi as number) + 1;
      }
      amp = raw.indexOf('&', last);
    }
    out += raw.slice(last);
    return out.includes('\r') ? out.replace(/\r\n?/g, '\n') : out;
  };

  const appendText = (s: string): void => {
    const top = stack[stack.length - 1]!;
    if (top.parts === null) top.parts = [s];
    else top.parts.push(s);
  };

  const closeTop = (closed: boolean): void => {
    const top = stack.pop()!;
    if (top.parts !== null) top.el.text = top.parts.length === 1 ? top.parts[0]! : top.parts.join('');
    top.el.closed = closed;
    if (stack.length === 0) rootClosed = true;
  };

  let pos = hasBom ? 1 : 0;
  const docStart = pos;

  while (pos < n && !stopped) {
    if (text.charCodeAt(pos) !== 0x3c) {
      // Character data up to the next "<".
      let next = text.indexOf('<', pos);
      if (next === -1) next = n;
      if (stack.length === 0) {
        if (!reportedOutsideText) {
          for (let i = pos; i < next; i++) {
            if (!isWhitespaceCode(text.charCodeAt(i))) {
              reportedOutsideText = true;
              issue(
                'XML_TEXT_OUTSIDE_ROOT',
                i,
                root === null ? 'There is text before the first element. An XML file starts with "<".' : 'There is text after the end of the document element.',
                false,
              );
              break;
            }
          }
        }
      } else {
        appendText(decode(text.slice(pos, next), pos));
      }
      pos = next;
      continue;
    }

    const c1 = text.charCodeAt(pos + 1);

    // <!-- comment -->, <![CDATA[ ... ]]>, <!DOCTYPE ...>
    if (c1 === 0x21) {
      if (text.startsWith('<!--', pos)) {
        const end = text.indexOf('-->', pos + 4);
        if (end === -1) {
          issue('XML_UNTERMINATED', pos, 'A comment is opened with "<!--" but never closed with "-->".', true);
          break;
        }
        pos = end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', pos)) {
        const end = text.indexOf(']]>', pos + 9);
        if (end === -1) {
          issue('XML_UNTERMINATED', pos, 'A CDATA section is opened with "<![CDATA[" but never closed with "]]>".', true);
          break;
        }
        if (stack.length === 0) {
          issue('XML_TEXT_OUTSIDE_ROOT', pos, 'A CDATA section appears outside the document element.', false);
        } else {
          const raw = text.slice(pos + 9, end);
          if (!reportedInvalidChar && INVALID_CHARS.test(raw)) {
            reportedInvalidChar = true;
            issue('XML_INVALID_CHARACTER', pos + 9 + raw.search(INVALID_CHARS), 'The file contains a control character that XML does not allow.', false);
          }
          appendText(raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw);
        }
        pos = end + 3;
        continue;
      }
      if (/^<!DOCTYPE/i.test(text.slice(pos, pos + 9))) {
        issue(
          'XML_DOCTYPE',
          pos,
          'The file contains a document type declaration (<!DOCTYPE ...>). This tool does not read files with a DOCTYPE, because a DOCTYPE can define entities that expand to huge amounts of text or pull in other files. ISO 20022 bank messages do not use one.',
          true,
        );
        break;
      }
      issue(
        'XML_UNSUPPORTED_MARKUP',
        pos,
        'The file contains a markup declaration ("<!...") that is not a comment or a CDATA section. Entity and element declarations are not supported.',
        true,
      );
      break;
    }

    // <?xml ...?> and other processing instructions
    if (c1 === 0x3f) {
      const end = text.indexOf('?>', pos + 2);
      if (end === -1) {
        issue('XML_UNTERMINATED', pos, 'A processing instruction is opened with "<?" but never closed with "?>".', true);
        break;
      }
      const body = text.slice(pos + 2, end);
      if (/^xml(\s|$)/i.test(body)) {
        if (pos !== docStart) {
          issue(
            'XML_DECLARATION_MISPLACED',
            pos,
            'The XML declaration (<?xml ...?>) is not at the very start of the file. Nothing, not even a space or an empty line, may come before it.',
            false,
          );
        } else {
          const enc = /\sencoding\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(body);
          const ver = /\sversion\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(body);
          declaredEncoding = enc ? (enc[1] ?? enc[2] ?? null) : null;
          declaredVersion = ver ? (ver[1] ?? ver[2] ?? null) : null;
        }
      }
      pos = end + 2;
      continue;
    }

    // </name>
    if (c1 === 0x2f) {
      let i = pos + 2;
      const nameStart = i;
      while (i < n && isNameCode(text.charCodeAt(i)) && i - nameStart <= lim.maxNameLength) i++;
      const name = text.slice(nameStart, i);
      while (i < n && isWhitespaceCode(text.charCodeAt(i))) i++;
      if (name === '' || i >= n || text.charCodeAt(i) !== 0x3e) {
        issue(
          i >= n ? 'XML_UNTERMINATED' : 'XML_BAD_TAG',
          pos,
          i >= n ? 'The file ends in the middle of an end tag.' : 'An end tag is not written as "</Name>".',
          true,
        );
        break;
      }
      const top = stack[stack.length - 1];
      if (top === undefined) {
        issue('XML_MISMATCHED_TAG', pos, `The end tag </${name}> has no matching start tag.`, true);
        break;
      }
      if (top.el.name !== name) {
        issue(
          'XML_MISMATCHED_TAG',
          pos,
          `The end tag </${name}> does not match the element that is open, <${top.el.name}> from line ${top.el.line}. Elements must be closed in the reverse order they were opened.`,
          true,
        );
        break;
      }
      closeTop(true);
      pos = i + 1;
      continue;
    }

    // <name attr="value" ...> or <name ... />
    {
      let i = pos + 1;
      const nameStart = i;
      if (i >= n || !isNameStartCode(text.charCodeAt(i))) {
        issue(
          i >= n ? 'XML_UNTERMINATED' : 'XML_BAD_TAG',
          pos,
          i >= n
            ? 'The file ends with a "<" that starts nothing.'
            : 'A "<" is not followed by an element name. Inside text, a literal "<" must be written as &lt;.',
          true,
        );
        break;
      }
      while (i < n && isNameCode(text.charCodeAt(i))) i++;
      if (i - nameStart > lim.maxNameLength) {
        issue('XML_LIMIT', pos, `An element name is longer than ${lim.maxNameLength} characters.`, true);
        break;
      }
      const name = text.slice(nameStart, i);

      if (rootClosed) {
        issue(
          'XML_MULTIPLE_ROOTS',
          pos,
          `A second top-level element <${name}> follows the end of the document element. An XML file has exactly one. (Several statements concatenated into one file must be split first.)`,
          true,
        );
        break;
      }
      if (stack.length >= lim.maxDepth) {
        issue('XML_TOO_DEEP', pos, `Elements are nested more than ${lim.maxDepth} levels deep. A bank statement uses far fewer; this tool stops here.`, true);
        break;
      }
      if (elementCount >= lim.maxElements) {
        issue('XML_TOO_MANY_ELEMENTS', pos, `The file has more than ${lim.maxElements.toLocaleString('en-US')} elements; this tool stops here.`, true);
        break;
      }

      let attrs: XmlAttribute[] | null = null;
      let nsDecls: Map<string, string> | null = null;
      let selfClosing = false;
      let ok = false;

      while (true) {
        const before = i;
        while (i < n && isWhitespaceCode(text.charCodeAt(i))) i++;
        if (i >= n) {
          issue('XML_UNTERMINATED', pos, `The file ends inside the start tag <${name}. The closing ">" is missing.`, true);
          break;
        }
        const c = text.charCodeAt(i);
        if (c === 0x3e) {
          i++;
          ok = true;
          break;
        }
        if (c === 0x2f) {
          if (text.charCodeAt(i + 1) === 0x3e) {
            i += 2;
            selfClosing = true;
            ok = true;
          } else {
            issue('XML_BAD_TAG', i, `In the start tag <${name}>, a "/" is not followed by ">".`, true);
          }
          break;
        }
        if (!isNameStartCode(c)) {
          issue(
            c === 0x3c ? 'XML_UNTERMINATED' : 'XML_BAD_TAG',
            c === 0x3c ? pos : i,
            c === 0x3c ? `The start tag <${name} is not closed with ">" before the next "<".` : `Unexpected character "${text.charAt(i)}" in the start tag <${name}>.`,
            true,
          );
          break;
        }
        if (before === i) {
          issue('XML_BAD_TAG', i, `In the start tag <${name}>, a space is missing before an attribute.`, true);
          break;
        }
        const attrStart = i;
        while (i < n && isNameCode(text.charCodeAt(i))) i++;
        if (i - attrStart > lim.maxNameLength) {
          issue('XML_LIMIT', attrStart, `An attribute name is longer than ${lim.maxNameLength} characters.`, true);
          break;
        }
        const attrName = text.slice(attrStart, i);
        while (i < n && isWhitespaceCode(text.charCodeAt(i))) i++;
        if (i >= n || text.charCodeAt(i) !== 0x3d) {
          issue('XML_BAD_ATTRIBUTE', attrStart, `The attribute "${attrName}" in <${name}> has no value. Attributes are written name="value".`, true);
          break;
        }
        i++;
        while (i < n && isWhitespaceCode(text.charCodeAt(i))) i++;
        const quote = text.charCodeAt(i);
        if (i >= n || (quote !== 0x22 && quote !== 0x27)) {
          issue('XML_BAD_ATTRIBUTE', attrStart, `The value of the attribute "${attrName}" in <${name}> is not in quotes.`, true);
          break;
        }
        const valueStart = i + 1;
        const valueEnd = text.indexOf(quote === 0x22 ? '"' : "'", valueStart);
        if (valueEnd === -1) {
          issue('XML_UNTERMINATED', attrStart, `The value of the attribute "${attrName}" in <${name}> has an opening quote but no closing quote.`, true);
          break;
        }
        let raw = text.slice(valueStart, valueEnd);
        i = valueEnd + 1;
        if (raw.includes('<')) {
          issue('XML_BAD_ATTRIBUTE', valueStart + raw.indexOf('<'), `The value of the attribute "${attrName}" in <${name}> contains "<". Either a closing quote is missing or the "<" must be written as &lt;.`, true);
          break;
        }
        if (raw.length > lim.maxAttributeLength) {
          issue(
            'XML_LIMIT',
            attrStart,
            `The value of the attribute "${attrName}" in <${name}> is ${raw.length.toLocaleString('en-US')} characters long. Only the first ${lim.maxAttributeLength.toLocaleString('en-US')} are kept.`,
            false,
          );
          raw = raw.slice(0, lim.maxAttributeLength);
        }
        if (attrs !== null && attrs.length >= lim.maxAttributes) {
          issue('XML_LIMIT', attrStart, `The element <${name}> has more than ${lim.maxAttributes} attributes; this tool stops here.`, true);
          break;
        }
        // Attribute values: line breaks and tabs become spaces (XML attribute-value normalisation).
        const value = decode(raw, valueStart).replace(/[\t\n]/g, ' ');
        if (attrs !== null && attrs.some((a) => a.name === attrName)) {
          issue('XML_DUPLICATE_ATTRIBUTE', attrStart, `The attribute "${attrName}" appears twice in <${name}>.`, false);
          continue;
        }
        const colon = attrName.indexOf(':');
        const aPrefix = colon === -1 ? '' : attrName.slice(0, colon);
        const aLocal = colon === -1 ? attrName : attrName.slice(colon + 1);
        if (attrName === 'xmlns') (nsDecls ??= new Map()).set('', value);
        else if (aPrefix === 'xmlns') (nsDecls ??= new Map()).set(aLocal, value);
        (attrs ??= []).push({ name: attrName, local: aLocal, prefix: aPrefix, value });
      }
      if (!ok) {
        if (!stopped) stopped = true;
        break;
      }

      const parent = stack[stack.length - 1];
      let scope: Scope = parent ? parent.scope : ROOT_SCOPE;
      if (nsDecls !== null) {
        const merged = new Map(scope);
        for (const [k, v] of nsDecls) merged.set(k, v);
        scope = merged;
      }
      const colon = name.indexOf(':');
      const prefix = colon === -1 ? '' : name.slice(0, colon);
      const local = colon === -1 ? name : name.slice(colon + 1);
      let ns: string | null = scope.get(prefix) ?? null;
      if (ns === '') ns = null;
      if (local === '' || local.includes(':') || (colon !== -1 && prefix === '')) {
        issue('XML_BAD_NAME', pos, `"${name}" is not a valid element name (misplaced colon).`, false);
      } else if (prefix !== '' && ns === null) {
        issue('XML_UNBOUND_PREFIX', pos, `The element <${name}> uses the prefix "${prefix}", but no xmlns:${prefix}="..." declaration is in scope.`, false);
      }

      const at = locate(pos);
      const el: XmlElement = {
        name,
        local,
        prefix,
        ns,
        line: at.line,
        column: at.column,
        attrs: attrs ?? EMPTY_ATTRS,
        children: EMPTY_CHILDREN,
        text: '',
        closed: false,
      };
      elementCount++;
      if (parent) {
        if (parent.children === null) {
          parent.children = [el];
          parent.el.children = parent.children;
        } else {
          parent.children.push(el);
        }
      } else {
        root = el;
      }
      stack.push({ el, scope, children: null, parts: null });
      if (selfClosing) closeTop(true);
      pos = i;
    }
  }

  if (!stopped && stack.length > 0) {
    const top = stack[stack.length - 1]!;
    issue(
      'XML_UNCLOSED_ELEMENT',
      n,
      `The file ends before the element <${top.el.name}> from line ${top.el.line} is closed${stack.length > 1 ? ` (${stack.length} elements are still open)` : ''}. The file is probably cut off.`,
      true,
    );
  }
  // Keep the text of anything still open, so a partial file can be shown.
  while (stack.length > 0) closeTop(false);
  rootClosed = root !== null && (root as XmlElement).closed;

  if (root === null && !issues.some((x) => x.fatal)) {
    issue('XML_NO_ROOT', docStart, 'The file contains no XML element.', true);
  }

  return finish(countLines());
}

/* ------------------------------------------------------------------ */
/* Navigation helpers (match on local name, as bank files mix prefixes) */
/* ------------------------------------------------------------------ */

/** First child element with this local name, or null. */
export function xmlChild(el: XmlElement, local: string): XmlElement | null {
  const c = el.children;
  for (let i = 0; i < c.length; i++) {
    if (c[i]!.local === local) return c[i]!;
  }
  return null;
}

/** All child elements with this local name. */
export function xmlChildren(el: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  const c = el.children;
  for (let i = 0; i < c.length; i++) {
    if (c[i]!.local === local) out.push(c[i]!);
  }
  return out;
}

/** Follow a list of local names downwards, taking the first match at each step. */
export function xmlDescend(el: XmlElement, steps: readonly string[]): XmlElement | null {
  let cur: XmlElement | null = el;
  for (let i = 0; i < steps.length && cur !== null; i++) cur = xmlChild(cur, steps[i]!);
  return cur;
}

/** Value of the attribute with this local name (no prefix), or null. */
export function xmlAttr(el: XmlElement, local: string): string | null {
  for (const a of el.attrs) {
    if (a.local === local && a.prefix === '') return a.value;
  }
  return null;
}

/** Element text with XML Schema "collapse" whitespace handling: trimmed, inner runs become one space. */
export function xmlText(el: XmlElement): string {
  const t = el.text;
  if (t === '') return '';
  return /^\S+$/.test(t) ? t : t.replace(/[ \t\r\n]+/g, ' ').trim();
}
