import { describe, expect, it } from 'vitest';
import { DEFAULT_XML_LIMITS, parseXml, xmlAttr, xmlChild, xmlChildren, xmlDescend, xmlText, type XmlDocument } from '../src/camt/index.js';
import { V08 } from './camt-helpers.js';

function issueCodes(doc: XmlDocument): string[] {
  return doc.issues.map((i) => i.code);
}

describe('XML reader: well-formed input', () => {
  it('reads elements, attributes and text with line and column', () => {
    const doc = parseXml('<a x="1" y=\'two\'>\n  <b>hello</b>\n  <c/>\n</a>');
    expect(doc.wellFormed).toBe(true);
    expect(doc.stopped).toBe(false);
    const a = doc.root!;
    expect(a.name).toBe('a');
    expect(a.attrs.map((t) => [t.name, t.value])).toEqual([
      ['x', '1'],
      ['y', 'two'],
    ]);
    expect(xmlAttr(a, 'y')).toBe('two');
    expect(xmlAttr(a, 'z')).toBeNull();
    const b = xmlChild(a, 'b')!;
    expect(b.text).toBe('hello');
    expect([b.line, b.column]).toEqual([2, 3]);
    const c = xmlChild(a, 'c')!;
    expect([c.line, c.column, c.text, c.closed]).toEqual([3, 3, '', true]);
    expect(doc.elementCount).toBe(3);
    expect(doc.lineCount).toBe(4);
  });

  it('resolves the predefined entities and numeric character references', () => {
    const doc = parseXml('<a t="&quot;q&quot; &amp; &#65;">&lt;x&gt; &amp; &apos;y&apos; &#233;&#xE9;&#x1F600;</a>');
    expect(doc.wellFormed).toBe(true);
    expect(doc.root!.text).toBe("<x> & 'y' éé😀");
    expect(xmlAttr(doc.root!, 't')).toBe('"q" & A');
  });

  it('reads CDATA sections as literal text, joined with surrounding text', () => {
    const doc = parseXml('<a>one <![CDATA[<two> & &amp; ]]]]><![CDATA[>]]> three</a>');
    expect(doc.wellFormed).toBe(true);
    expect(doc.root!.text).toBe('one <two> & &amp; ]]> three');
  });

  it('skips comments and processing instructions, inside and outside the root', () => {
    const doc = parseXml('<?xml version="1.0"?>\n<!-- head <a> -->\n<?pi data?>\n<a><!-- <b>no</b> -->x<?pi y?>y</a>\n<!-- tail -->\n');
    expect(doc.wellFormed).toBe(true);
    expect(doc.root!.text).toBe('xy');
    expect(doc.root!.children).toHaveLength(0);
    expect(doc.root!.line).toBe(4);
  });

  it('reads the XML declaration', () => {
    const doc = parseXml('<?xml version="1.0" encoding="ISO-8859-1" standalone="yes"?><a/>');
    expect(doc.declaredEncoding).toBe('ISO-8859-1');
    expect(doc.declaredVersion).toBe('1.0');
    expect(parseXml('<a/>').declaredEncoding).toBeNull();
  });

  it('accepts a byte-order mark and does not count it as a column', () => {
    const doc = parseXml('﻿<?xml version="1.0"?><a/>');
    expect(doc.wellFormed).toBe(true);
    expect(doc.hasBom).toBe(true);
    expect(doc.root!.column).toBe(22);
  });

  it('handles default namespaces, prefixes and redeclaration', () => {
    const doc = parseXml('<Document xmlns="urn:a" xmlns:p="urn:p"><p:x><y xmlns="urn:b"><z/></y><w/></p:x><q xmlns=""><r/></q></Document>');
    expect(doc.wellFormed).toBe(true);
    const root = doc.root!;
    expect([root.local, root.prefix, root.ns]).toEqual(['Document', '', 'urn:a']);
    const x = xmlChild(root, 'x')!;
    expect([x.name, x.local, x.prefix, x.ns]).toEqual(['p:x', 'x', 'p', 'urn:p']);
    expect(xmlDescend(root, ['x', 'y', 'z'])!.ns).toBe('urn:b');
    expect(xmlDescend(root, ['x', 'w'])!.ns).toBe('urn:a');
    expect(xmlDescend(root, ['q', 'r'])!.ns).toBeNull();
  });

  it('matches by local name whatever the prefix', () => {
    const doc = parseXml('<n1:a xmlns:n1="urn:x" xmlns:n2="urn:x"><n1:b>1</n1:b><n2:b>2</n2:b><c>3</c></n1:a>');
    expect(xmlChildren(doc.root!, 'b').map((e) => e.text)).toEqual(['1', '2']);
    expect(xmlDescend(doc.root!, ['c'])!.ns).toBeNull();
    expect(xmlDescend(doc.root!, ['nope', 'c'])).toBeNull();
  });

  it('normalises line endings and collapses whitespace on request', () => {
    const doc = parseXml('<a>\r\n  one\r\n  two\r  three  </a>');
    expect(doc.root!.text).toBe('\n  one\n  two\n  three  ');
    expect(xmlText(doc.root!)).toBe('one two three');
    expect(xmlText(parseXml('<a></a>').root!)).toBe('');
  });

  it('normalises tabs and line breaks in attribute values to spaces', () => {
    expect(xmlAttr(parseXml('<a x="1\n2\t3"/>').root!, 'x')).toBe('1 2 3');
  });

  it('counts lines with CRLF and a missing final newline', () => {
    expect(parseXml('<a>\r\n<b/>\r\n</a>').lineCount).toBe(3);
    expect(parseXml('<a>\n<b/>\n</a>\n').lineCount).toBe(3);
    expect(xmlChild(parseXml('<a>\r\n<b/>\r\n</a>').root!, 'b')!.line).toBe(2);
  });

  it('reads the clean sample without issues', () => {
    const doc = parseXml(V08);
    expect(doc.issues).toEqual([]);
    expect(doc.root!.ns).toBe('urn:iso:std:iso:20022:tech:xsd:camt.053.001.08');
    expect(xmlAttr(xmlDescend(doc.root!, ['BkToCstmrStmt', 'Stmt', 'Bal', 'Amt'])!, 'Ccy')).toBe('EUR');
  });
});

describe('XML reader: rejected on purpose', () => {
  it('refuses any DOCTYPE', () => {
    const doc = parseXml('<?xml version="1.0"?>\n<!DOCTYPE Document SYSTEM "x.dtd">\n<Document/>');
    expect(issueCodes(doc)).toEqual(['XML_DOCTYPE']);
    expect(doc.issues[0]).toMatchObject({ fatal: true, line: 2, column: 1 });
    expect(doc.root).toBeNull();
    expect(doc.stopped).toBe(true);
  });

  it('refuses an entity-expansion ("billion laughs") document without expanding anything', () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE lolz [
 <!ENTITY lol "lol">
 <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
 <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
 <!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
]>
<lolz>&lol4;</lolz>`;
    const doc = parseXml(bomb);
    expect(issueCodes(doc)).toEqual(['XML_DOCTYPE']);
    expect(doc.root).toBeNull();
  });

  it('refuses an external-entity (XXE) document', () => {
    const doc = parseXml('<!DOCTYPE a [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><a>&xxe;</a>');
    expect(issueCodes(doc)).toEqual(['XML_DOCTYPE']);
    expect(doc.root).toBeNull();
  });

  it('refuses a lower-case doctype and stray declarations', () => {
    expect(issueCodes(parseXml('<!doctype a><a/>'))).toEqual(['XML_DOCTYPE']);
    expect(issueCodes(parseXml('<a><!ENTITY x "y"></a>'))).toEqual(['XML_UNSUPPORTED_MARKUP']);
    expect(issueCodes(parseXml('<!ELEMENT a ANY><a/>'))).toEqual(['XML_UNSUPPORTED_MARKUP']);
  });

  it('does not expand an undeclared entity; it reports it and keeps the text', () => {
    const doc = parseXml('<a>Smith &co; and &lol4; more</a>');
    expect(issueCodes(doc)).toEqual(['XML_BAD_ENTITY', 'XML_BAD_ENTITY']);
    expect(doc.issues[0]!.fatal).toBe(false);
    expect(doc.root!.text).toBe('Smith &co; and &lol4; more');
  });

  it('reports a bare ampersand, the classic mistake in company names', () => {
    const doc = parseXml('<a>\n<Nm>Smith & Sons</Nm></a>');
    expect(issueCodes(doc)).toEqual(['XML_BAD_ENTITY']);
    expect(doc.issues[0]).toMatchObject({ line: 2, column: 11 });
    expect(xmlChild(doc.root!, 'Nm')!.text).toBe('Smith & Sons');
  });

  it('rejects character references to characters XML forbids', () => {
    for (const ref of ['&#0;', '&#x0;', '&#8;', '&#xD800;', '&#xFFFE;', '&#x110000;', '&#99999999;', '&#xZZ;', '&#;']) {
      const doc = parseXml(`<a>${ref}</a>`);
      expect(issueCodes(doc), ref).toEqual(['XML_BAD_ENTITY']);
    }
    expect(parseXml('<a>&#9;&#10;&#13;&#x20;</a>').wellFormed).toBe(true);
  });

  it('reports a raw control character once', () => {
    const doc = parseXml('<a>x\u0001y\u0002z</a>');
    expect(issueCodes(doc)).toEqual(['XML_INVALID_CHARACTER']);
    expect(doc.issues[0]!.fatal).toBe(false);
  });
});

describe('XML reader: malformed input never throws', () => {
  const cases: [string, string, string][] = [
    ['empty', '', 'XML_EMPTY'],
    ['whitespace only', ' \n\t ', 'XML_EMPTY'],
    ['BOM only', '﻿', 'XML_EMPTY'],
    ['plain text', 'hello world', 'XML_TEXT_OUTSIDE_ROOT'],
    ['unterminated start tag', '<a><b', 'XML_UNTERMINATED'],
    ['start tag running into the next', '<a><b <c/></a>', 'XML_UNTERMINATED'],
    ['unterminated end tag', '<a></a', 'XML_UNTERMINATED'],
    ['unterminated comment', '<a><!-- never closed </a>', 'XML_UNTERMINATED'],
    ['unterminated CDATA', '<a><![CDATA[ never closed </a>', 'XML_UNTERMINATED'],
    ['unterminated processing instruction', '<?xml version="1.0"<a/>', 'XML_UNTERMINATED'],
    ['attribute value without closing quote', '<a x="1><b/></a>', 'XML_UNTERMINATED'],
    ['attribute value swallowing the next tag', '<a x="1><b y="2"/></a>', 'XML_BAD_ATTRIBUTE'],
    ['attribute value never closed', '<a x="1', 'XML_UNTERMINATED'],
    ['lone <', '<a>1 < 2</a>', 'XML_BAD_TAG'],
    ['< at end', '<a><', 'XML_UNTERMINATED'],
    ['mismatched end tag', '<a><b></a></b>', 'XML_MISMATCHED_TAG'],
    ['end tag without start', '</a>', 'XML_MISMATCHED_TAG'],
    ['extra end tag', '<a></a></a>', 'XML_MISMATCHED_TAG'],
    ['case mismatch', '<Amt></amt>', 'XML_MISMATCHED_TAG'],
    ['unclosed element', '<a><b>text', 'XML_UNCLOSED_ELEMENT'],
    ['two roots', '<a/><b/>', 'XML_MULTIPLE_ROOTS'],
    ['text after root', '<a/>trailing', 'XML_TEXT_OUTSIDE_ROOT'],
    ['CDATA outside root', '<![CDATA[x]]><a/>', 'XML_TEXT_OUTSIDE_ROOT'],
    ['attribute without value', '<a x></a>', 'XML_BAD_ATTRIBUTE'],
    ['unquoted attribute', '<a x=1></a>', 'XML_BAD_ATTRIBUTE'],
    ['< in attribute', '<a x="<"></a>', 'XML_BAD_ATTRIBUTE'],
    ['duplicate attribute', '<a x="1" x="2"></a>', 'XML_DUPLICATE_ATTRIBUTE'],
    ['no space between attributes', '<a x="1"y="2"/>', 'XML_BAD_TAG'],
    ['bad slash', '<a / >', 'XML_BAD_TAG'],
    ['junk in tag', '<a !></a>', 'XML_BAD_TAG'],
    ['name starting with a digit', '<1a/>', 'XML_BAD_TAG'],
    ['empty end tag', '<a></>', 'XML_BAD_TAG'],
    ['unbound prefix', '<x:a/>', 'XML_UNBOUND_PREFIX'],
    ['double colon', '<a:b:c xmlns:a="u"/>', 'XML_BAD_NAME'],
    ['declaration after a blank line', '\n<?xml version="1.0"?><a/>', 'XML_DECLARATION_MISPLACED'],
    ['declaration inside the document', '<a><?xml version="1.0"?></a>', 'XML_DECLARATION_MISPLACED'],
    ['only a comment', '<!-- nothing -->', 'XML_NO_ROOT'],
    ['only a declaration', '<?xml version="1.0"?>', 'XML_NO_ROOT'],
  ];
  for (const [name, input, code] of cases) {
    it(`${name} -> ${code}`, () => {
      let doc: XmlDocument | null = null;
      expect(() => {
        doc = parseXml(input);
      }).not.toThrow();
      expect(issueCodes(doc!)).toContain(code);
      expect(doc!.wellFormed).toBe(false);
      for (const i of doc!.issues) {
        expect(i.line).toBeGreaterThanOrEqual(1);
        expect(i.column).toBeGreaterThanOrEqual(1);
        expect(i.message.length).toBeGreaterThan(15);
      }
    });
  }

  it('says where a mismatched tag was opened, and keeps what was read before it', () => {
    const doc = parseXml('<a>\n <b>one</b>\n <c>\n  <d>two</e>\n </c>\n</a>');
    expect(doc.issues).toHaveLength(1);
    expect(doc.issues[0]).toMatchObject({ code: 'XML_MISMATCHED_TAG', line: 4, column: 9, fatal: true });
    expect(doc.issues[0]!.message).toContain('<d> from line 4');
    expect(doc.stopped).toBe(true);
    expect(xmlChild(doc.root!, 'b')!.text).toBe('one');
    expect(xmlDescend(doc.root!, ['c', 'd'])!.text).toBe('two');
    expect(xmlDescend(doc.root!, ['c', 'd'])!.closed).toBe(false);
    expect(doc.root!.closed).toBe(false);
  });

  it('reports a truncated file at its end, naming the innermost open element', () => {
    const cut = V08.slice(0, V08.indexOf('<NtryRef>E0003'));
    const doc = parseXml(cut);
    expect(issueCodes(doc)).toEqual(['XML_UNCLOSED_ELEMENT']);
    expect(doc.issues[0]!.message).toContain('<Ntry>');
    expect(doc.issues[0]!.message).toContain('4 elements are still open');
    expect(xmlChildren(xmlDescend(doc.root!, ['BkToCstmrStmt', 'Stmt'])!, 'Ntry')).toHaveLength(3);
  });

  it('never throws on any prefix of the sample', () => {
    for (let cut = 0; cut < V08.length; cut += 37) {
      expect(() => parseXml(V08.slice(0, cut))).not.toThrow();
    }
  });

  it('never throws on mutated samples (deterministic fuzz)', () => {
    let seed = 12345;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const junk = ['<', '>', '&', '"', "'", '/', '<!', '<?', ']]>', '<![CDATA[', '&#', '\u0000', '=', '<!--', '-->', '&lol;', '<!DOCTYPE', '￿', ':', 'xmlns='];
    const base = V08.slice(0, 4000);
    for (let i = 0; i < 1500; i++) {
      const at = rnd(base.length);
      const j = junk[rnd(junk.length)]!;
      const mutated = rnd(2) === 0 ? base.slice(0, at) + j + base.slice(at) : base.slice(0, at) + j + base.slice(at + rnd(20));
      let doc: XmlDocument | null = null;
      expect(() => {
        doc = parseXml(mutated);
      }).not.toThrow();
      expect(Array.isArray(doc!.issues)).toBe(true);
    }
  });

  it('never throws on non-string input', () => {
    for (const bad of [null, undefined, 42, {}, []] as unknown[]) {
      expect(() => parseXml(bad as string)).not.toThrow();
      expect(issueCodes(parseXml(bad as string))).toEqual(['XML_EMPTY']);
    }
  });
});

describe('XML reader: limits', () => {
  it('stops at the depth limit instead of overflowing the stack', () => {
    const deep = '<a>'.repeat(200_000);
    let doc: XmlDocument | null = null;
    expect(() => {
      doc = parseXml(deep);
    }).not.toThrow();
    expect(issueCodes(doc!)).toEqual(['XML_TOO_DEEP']);
    expect(doc!.elementCount).toBe(DEFAULT_XML_LIMITS.maxDepth);
    expect(doc!.stopped).toBe(true);
  });

  it('accepts nesting up to the limit', () => {
    const depth = DEFAULT_XML_LIMITS.maxDepth;
    const ok = '<a>'.repeat(depth) + '</a>'.repeat(depth);
    expect(parseXml(ok).wellFormed).toBe(true);
    expect(issueCodes(parseXml(`<a>${ok}</a>`))).toEqual(['XML_TOO_DEEP']);
    expect(parseXml('<a>'.repeat(300) + '</a>'.repeat(300), { maxDepth: 300 }).wellFormed).toBe(true);
  });

  it('truncates a huge attribute value and says so', () => {
    const doc = parseXml(`<a x="${'A'.repeat(2_000_000)}">text</a>`);
    expect(issueCodes(doc)).toEqual(['XML_LIMIT']);
    expect(doc.issues[0]!.fatal).toBe(false);
    expect(xmlAttr(doc.root!, 'x')!.length).toBe(DEFAULT_XML_LIMITS.maxAttributeLength);
    expect(doc.root!.text).toBe('text');
  });

  it('limits the number of attributes on one element', () => {
    const attrs = Array.from({ length: 500 }, (_, i) => `a${i}="1"`).join(' ');
    const doc = parseXml(`<a ${attrs}/>`);
    expect(issueCodes(doc)).toEqual(['XML_LIMIT']);
    expect(doc.stopped).toBe(true);
  });

  it('limits name length', () => {
    expect(issueCodes(parseXml(`<${'n'.repeat(5000)}/>`))).toEqual(['XML_LIMIT']);
    expect(issueCodes(parseXml(`<a ${'n'.repeat(5000)}="1"/>`))).toEqual(['XML_LIMIT']);
  });

  it('limits the number of elements', () => {
    const doc = parseXml(`<a>${'<b/>'.repeat(50)}</a>`, { maxElements: 10 });
    expect(issueCodes(doc)).toEqual(['XML_TOO_MANY_ELEMENTS']);
    expect(doc.elementCount).toBe(10);
  });

  it('limits the input size before reading anything', () => {
    const doc = parseXml(`<a>${'x'.repeat(1000)}</a>`, { maxLength: 100 });
    expect(issueCodes(doc)).toEqual(['XML_TOO_LARGE']);
    expect(doc.root).toBeNull();
  });

  it('caps the number of issues kept', () => {
    const doc = parseXml(`<a>${'<b x="1" x="2"/>'.repeat(1000)}</a>`);
    expect(doc.issues.length).toBe(DEFAULT_XML_LIMITS.maxIssues);
  });

  it('reads a very long text node and many siblings quickly', () => {
    const big = `<a><t>${'x'.repeat(5_000_000)}</t>${'<b>1</b>'.repeat(300_000)}</a>`;
    const started = Date.now();
    const doc = parseXml(big);
    expect(doc.wellFormed).toBe(true);
    expect(doc.elementCount).toBe(300_002);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('is not quadratic on many unterminated constructs', () => {
    const started = Date.now();
    parseXml('<a>' + '&'.repeat(200_000) + '</a>');
    parseXml('<a ' + 'x'.repeat(200) + '="'.repeat(1) + '<'.repeat(200_000));
    parseXml('<a>' + '<!--'.repeat(100_000));
    parseXml('<a>' + '<b '.repeat(100_000));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
