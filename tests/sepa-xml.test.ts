import { describe, expect, it } from 'vitest';
import { escapeXml, readXml, xmlChild, xmlChildren, xmlDescend, xmlPosition, xmlText, type XmlProblemCode } from '../src/sepa/index.js';

const problemCodes = (text: string, options = {}): XmlProblemCode[] => readXml(text, options).problems.map((p) => p.code);

describe('XML reader: well-formed input', () => {
  it('reads elements, attributes, text and nesting', () => {
    const doc = readXml('<?xml version="1.0" encoding="UTF-8"?>\n<a x="1" y=\'two\'>\n  <b>hello</b>\n  <c/>\n  <b>world</b>\n</a>\n');
    expect(doc.problems).toEqual([]);
    expect(doc.fatal).toBe(false);
    expect(doc.declaration).toEqual({ version: '1.0', encoding: 'UTF-8', standalone: null });
    const a = doc.root!;
    expect(a.name).toBe('a');
    expect(a.attributes.map((x) => [x.name, x.value])).toEqual([['x', '1'], ['y', 'two']]);
    expect(a.children.map((c) => c.name)).toEqual(['b', 'c', 'b']);
    expect(xmlChildren(a, 'b').map((b) => b.text)).toEqual(['hello', 'world']);
    expect(xmlChild(a, 'c')!.closed).toBe(true);
    expect(xmlText(a, 'b')).toBe('hello');
    expect(xmlDescend(a, 'b', 'nope')).toBeNull();
    expect(doc.elementCount).toBe(4);
    expect(doc.lineCount).toBe(7);
  });

  it('decodes the five predefined entities and numeric character references', () => {
    const doc = readXml('<a t="&quot;q&quot; &amp; &#65;">&lt;x&gt; &amp; &apos;y&apos; &#233;&#x20AC;&#x1F600;</a>');
    expect(doc.problems).toEqual([]);
    expect(doc.root!.text).toBe('<x> & \'y\' é€😀');
    expect(doc.root!.attributes[0]!.value).toBe('"q" & A');
  });

  it('reads CDATA as literal text and skips comments and processing instructions', () => {
    const doc = readXml('<a><!-- <b>not an element</b> --><?pi some data?>one<![CDATA[ <two> & ]]>three</a>');
    expect(doc.problems).toEqual([]);
    expect(doc.root!.children).toHaveLength(0);
    expect(doc.root!.text).toBe('one <two> & three');
  });

  it('resolves namespaces by prefix and exposes local names', () => {
    const doc = readXml('<p:Document xmlns:p="urn:one" xmlns="urn:default"><p:A><B/></p:A><C xmlns="urn:other"><D/></C></p:Document>');
    expect(doc.problems).toEqual([]);
    const root = doc.root!;
    expect([root.prefix, root.local, root.ns]).toEqual(['p', 'Document', 'urn:one']);
    const a = xmlChild(root, 'A')!;
    expect(a.ns).toBe('urn:one');
    expect(xmlChild(a, 'B')!.ns).toBe('urn:default');
    const c = xmlChild(root, 'C')!;
    expect(c.ns).toBe('urn:other');
    expect(xmlChild(c, 'D')!.ns).toBe('urn:other');
  });

  it('tracks lines and columns across LF, CRLF and CR line endings', () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = ['<a>', '  <b>value</b>', '</a>'].join(eol);
      const doc = readXml(text);
      const b = xmlChild(doc.root, 'b')!;
      expect(xmlPosition(doc, b.pos)).toEqual({ line: 2, column: 3 });
      expect(xmlPosition(doc, b.textPos)).toEqual({ line: 2, column: 6 });
      expect(xmlPosition(doc, b.textEnd - 1)).toEqual({ line: 2, column: 10 });
      expect(doc.lineCount).toBe(3);
    }
  });

  it('accepts a byte order mark before the declaration', () => {
    const doc = readXml('﻿<?xml version="1.0"?><a/>');
    expect(doc.problems).toEqual([]);
    expect(doc.root!.name).toBe('a');
  });
});

describe('XML reader: broken and hostile input', () => {
  it('rejects a DOCTYPE and never expands entities', () => {
    const bomb = '<?xml version="1.0"?>\n<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>\n<a>&lol2;</a>';
    const doc = readXml(bomb);
    expect(doc.fatal).toBe(true);
    expect(doc.root).toBeNull();
    expect(doc.problems.map((p) => [p.code, p.line, p.fatal])).toEqual([['XML_DOCTYPE', 2, true]]);
    const xxe = readXml('<!DOCTYPE a [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><a>&xxe;</a>');
    expect(xxe.problems[0]!.code).toBe('XML_DOCTYPE');
    expect(xxe.root).toBeNull();
    expect(problemCodes('<!doctype html><html></html>')).toEqual(['XML_DOCTYPE']);
  });

  it('reports an undeclared entity instead of resolving it', () => {
    const doc = readXml('<a>&nbsp;&xxe;</a>');
    expect(doc.problems.map((p) => p.code)).toEqual(['XML_UNKNOWN_ENTITY', 'XML_UNKNOWN_ENTITY']);
    expect(doc.root!.text).toBe('&nbsp;&xxe;');
  });

  const cases: [string, string, XmlProblemCode][] = [
    ['empty input', '', 'XML_EMPTY'],
    ['whitespace only', '  \n\t ', 'XML_EMPTY'],
    ['plain text', 'this is not xml', 'XML_NO_ROOT'],
    ['two root elements', '<a/><b/>', 'XML_MULTIPLE_ROOTS'],
    ['text after the root', '<a/>trailing', 'XML_TEXT_OUTSIDE_ROOT'],
    ['an element that is never closed', '<a><b>text', 'XML_UNCLOSED_TAG'],
    ['a parent closed before its child', '<a><b>text</a>', 'XML_MISMATCHED_TAG'],
    ['an end tag with no start tag', '<a></b></a>', 'XML_UNEXPECTED_END_TAG'],
    ['a literal < in text', '<a>1 < 2</a>', 'XML_BAD_TAG'],
    ['an attribute without a value', '<a x></a>', 'XML_BAD_ATTRIBUTE'],
    ['an unquoted attribute value', '<a x=1></a>', 'XML_BAD_ATTRIBUTE'],
    ['a duplicate attribute', '<a x="1" x="2"/>', 'XML_DUPLICATE_ATTRIBUTE'],
    ['a bare ampersand', '<a>Smith & Sons</a>', 'XML_BARE_AMPERSAND'],
    ['a character reference to a control character', '<a>&#0;</a>', 'XML_BAD_CHARACTER_REFERENCE'],
    ['a malformed character reference', '<a>&#xZZ;</a>', 'XML_BAD_CHARACTER_REFERENCE'],
    ['an unterminated comment', '<a><!-- never closed</a>', 'XML_UNTERMINATED'],
    ['an unterminated CDATA section', '<a><![CDATA[never closed</a>', 'XML_UNTERMINATED'],
    ['an unterminated start tag', '<a x="1"', 'XML_UNTERMINATED'],
    ['an unterminated attribute value', '<a x="1></a>', 'XML_UNTERMINATED'],
    ['an undeclared prefix', '<p:a/>', 'XML_UNBOUND_PREFIX'],
    ['a declaration that is not first', '<!-- c --><?xml version="1.0"?><a/>', 'XML_BAD_DECLARATION'],
    ['a NUL character', '<a>x\u0000y</a>', 'XML_INVALID_CHARACTER'],
  ];
  for (const [name, text, code] of cases) {
    it(`reports ${code} for ${name}`, () => {
      expect(problemCodes(text)).toContain(code);
    });
  }

  it('gives the line and column of a problem', () => {
    const doc = readXml('<a>\n  <b>ok</b>\n  <c>Smith & Sons</c>\n</a>');
    expect(doc.problems).toHaveLength(1);
    expect(doc.problems[0]).toMatchObject({ code: 'XML_BARE_AMPERSAND', line: 3, column: 12, fatal: false });
    expect(xmlChild(doc.root, 'c')!.text).toBe('Smith & Sons');
  });

  it('keeps the tree built before a mismatched tag', () => {
    const doc = readXml('<a><b><c>1</c></b><d><e>2</d><f>3</f></a>');
    expect(doc.problems.map((p) => p.code)).toEqual(['XML_MISMATCHED_TAG']);
    expect(doc.root!.children.map((c) => c.name)).toEqual(['b', 'd', 'f']);
    expect(xmlDescend(doc.root, 'd', 'e')!.closed).toBe(false);
  });

  it('enforces the size, depth and element limits', () => {
    expect(readXml('<a>12345</a>', { maxLength: 5 }).problems[0]).toMatchObject({ code: 'XML_TOO_LARGE', fatal: true });
    const deep = '<a>'.repeat(10) + '</a>'.repeat(10);
    expect(problemCodes(deep, { maxDepth: 5 })).toEqual(['XML_TOO_DEEP']);
    expect(problemCodes(deep, { maxDepth: 10 })).toEqual([]);
    expect(problemCodes(`<a>${'<b/>'.repeat(10)}</a>`, { maxElements: 5 })).toEqual(['XML_TOO_MANY_ELEMENTS']);
  });

  it('handles 100,000 levels of nesting without overflowing the stack', () => {
    const deep = '<a>'.repeat(100_000);
    const doc = readXml(deep);
    expect(doc.fatal).toBe(true);
    expect(doc.problems.map((p) => p.code)).toEqual(['XML_TOO_DEEP']);
    const unlimited = readXml(deep, { maxDepth: 1_000_000 });
    expect(unlimited.problems.map((p) => p.code)).toEqual(['XML_UNCLOSED_TAG']);
    expect(unlimited.elementCount).toBe(100_000);
  });

  it('stops collecting problems at the limit but keeps reading', () => {
    const doc = readXml(`<a>${'<b>x & y</b>'.repeat(500)}</a>`, { maxProblems: 10 });
    expect(doc.problems).toHaveLength(10);
    expect(doc.root!.children).toHaveLength(500);
  });

  it('never throws on arbitrary input', () => {
    const inputs = [
      '<', '>', '</', '<>', '< a>', '<a', '<a/', '<a b', '<a b=', '<a b="', "<a b='", '<a></a', '<?', '<?xml', '<!', '<!-', '<!--', '<![CDATA[', '<![CDATA[]]>', ']]>', '&', '&;', '&#;', '&#x;',
      '<a>&#99999999999;</a>', '<a>&#x110000;</a>', '<a><a><a>', '</a></a>', '<a xmlns:p=""><p:b/></a>', '<a:b:c/>', '<:a/>', '<a ="1"/>', '<a b="1"c="2"/>', '﻿', '\uD800', '<a>\uDFFF</a>',
      '<a b="&lt;" c="<"/>', '<a>]]></a>', '<1a/>', '<a><?x ?></a><?y', '\u0000\u0001\u0002', 'PK\u0003\u0004binary', '%PDF-1.7',
    ];
    for (const text of inputs) expect(() => readXml(text)).not.toThrow();
    // @ts-expect-error: wrong type on purpose
    expect(() => readXml(undefined)).not.toThrow();
    // @ts-expect-error: wrong type on purpose
    expect(readXml(null).problems[0]!.code).toBe('XML_EMPTY');
  });

  it('never throws on random mutations of a valid document', () => {
    const base = '<?xml version="1.0"?><a x="1"><b>t &amp; u</b><!-- c --><c><![CDATA[d]]></c></a>';
    let seed = 42;
    const rand = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const alphabet = '<>/&;"\'=![]-? a\n\u0000é';
    for (let k = 0; k < 3000; k++) {
      const chars = [...base];
      const edits = 1 + Math.floor(rand() * 4);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(rand() * chars.length);
        const mode = Math.floor(rand() * 3);
        const ch = alphabet[Math.floor(rand() * alphabet.length)]!;
        if (mode === 0) chars.splice(at, 1);
        else if (mode === 1) chars.splice(at, 0, ch);
        else chars[at] = ch;
      }
      const text = chars.join('');
      expect(() => readXml(text)).not.toThrow();
    }
  });
});

describe('XML writing', () => {
  it('escapes all five special characters and drops control characters', () => {
    expect(escapeXml(`Smith & Sons <"O'Neil"> \u0001`)).toBe('Smith &amp; Sons &lt;&quot;O&apos;Neil&quot;&gt; ');
    const round = readXml(`<a b="${escapeXml(`x"y'z<&>`)}">${escapeXml(`</a><b>&amp;`)}</a>`);
    expect(round.problems).toEqual([]);
    expect(round.root!.attributes[0]!.value).toBe(`x"y'z<&>`);
    expect(round.root!.text).toBe('</a><b>&amp;');
    expect(round.root!.children).toHaveLength(0);
  });
});
