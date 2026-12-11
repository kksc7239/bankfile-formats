import { describe, expect, it } from 'vitest';
import {
  MT940_BALANCE_SUBFIELDS,
  MT940_CSV_COLUMNS,
  MT940_GERMAN_INFO_SUBFIELDS,
  MT940_INFO_CODE_WORDS,
  MT940_MARKS,
  MT940_NOTATION,
  MT940_REQUIRED_GROUPS,
  MT940_SEPA_IDENTIFIERS,
  MT940_STATEMENT_LINE_SUBFIELDS,
  MT940_TAG_DEFS,
  compareDecimals,
  decimalToUnits,
  decodeMt940Bytes,
  describeMt940TypeCode,
  firstNonSwiftCharacter,
  getGermanInfoSubfield,
  getInfoCodeWord,
  getMt940Mark,
  getMt940Tag,
  inferEntryDate,
  isSwiftText,
  maskIbansInText,
  mt940RowToCsvCells,
  mt940SampleClean,
  mt940SampleEnvelope,
  mt940SampleWithErrors,
  mt940TagLabel,
  mt940TagsFor,
  mt940ToCsv,
  mt940ToRows,
  mt940VerdictText,
  mt942SampleClean,
  negateDecimal,
  parse,
  parseMt940,
  parseMt940Amount,
  parseMt940Date,
  parseMt940Information,
  parseSupplementaryDetails,
  splitMt940Lines,
  subtractDecimals,
  sumDecimals,
  unitsToDecimal,
  validate,
  validateMt940,
  type Mt940Entry,
  type Mt940Finding,
} from '../src/mt940/index.js';
import { parseDelimited } from '../src/csv/csv.js';
import { base940, base942, before, check, codes, drop, find, swap, text } from './mt940-helpers.js';

function entryOf(line: string, more: string[] = []): Mt940Entry {
  const parsed = parseMt940(text([':20:X', ':25:A', ':28C:1', ':60F:C300101EUR0,', line, ...more, ':62F:C300101EUR0,']));
  return parsed.statements[0]!.entries[0]!;
}

describe('MT940 grammar tables', () => {
  it('has unique tags with consistent definitions', () => {
    const tags = MT940_TAG_DEFS.map((t) => t.tag);
    expect(new Set(tags).size).toBe(tags.length);
    for (const t of MT940_TAG_DEFS) {
      expect(t.messages.length).toBeGreaterThan(0);
      expect(t.name.length).toBeGreaterThan(3);
      expect(t.format.length).toBeGreaterThan(0);
      expect(t.repeatable).toBe(t.maxOccurs !== 1);
      expect(getMt940Tag(t.tag)).toBe(t);
    }
    expect(getMt940Tag('99')).toBeNull();
    expect(mt940TagLabel('61')).toBe(':61: Statement line');
    expect(mt940TagLabel('99')).toBe(':99:');
  });

  it('lists the tags of each message type in order', () => {
    expect(mt940TagsFor('940').map((t) => t.tag)).toEqual(['20', '21', '25', '25P', '28C', '60F', '60M', '61', '86', '62F', '62M', '64', '65']);
    expect(mt940TagsFor('942').map((t) => t.tag)).toEqual(['20', '21', '25', '25P', '28C', '34F', '13D', '61', '86', '90D', '90C']);
    for (const type of ['940', '942'] as const) {
      const orders = mt940TagsFor(type).map((t) => t.order);
      expect([...orders].sort((a, b) => a - b)).toEqual(orders);
      for (const group of MT940_REQUIRED_GROUPS[type]) {
        expect(mt940TagsFor(type).some((t) => t.group === group && t.requirement === 'M')).toBe(true);
      }
    }
  });

  it('defines the nine sub-fields of :61: and the four of a balance', () => {
    expect(MT940_STATEMENT_LINE_SUBFIELDS.map((f) => f.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(MT940_STATEMENT_LINE_SUBFIELDS.map((f) => f.format).join('')).toBe('6!n[4!n]2a[1!a]15d1!a3!c16x[//16x][34x]');
    expect(MT940_STATEMENT_LINE_SUBFIELDS.filter((f) => f.optional).map((f) => f.key)).toEqual(['entryDate', 'fundsCode', 'bankReference', 'supplementaryDetails']);
    expect(MT940_BALANCE_SUBFIELDS.map((f) => f.format).join('')).toBe('1!a6!n3!a15d');
    expect(MT940_NOTATION.length).toBe(8);
  });

  it('defines marks, German sub-fields and code words', () => {
    expect(MT940_MARKS.map((m) => `${m.mark}:${m.direction}:${m.reversal}`)).toEqual(['C:credit:false', 'D:debit:false', 'RC:debit:true', 'RD:credit:true']);
    expect(getMt940Mark('RC')!.direction).toBe('debit');
    expect(getMt940Mark('X')).toBeNull();
    expect(getGermanInfoSubfield('00')!.part).toBe('bookingText');
    expect(getGermanInfoSubfield('25')!.part).toBe('remittance');
    expect(getGermanInfoSubfield('33')!.part).toBe('name');
    expect(getGermanInfoSubfield('62')!.part).toBe('remittance');
    expect(getGermanInfoSubfield('35')).toBeNull();
    expect(getGermanInfoSubfield('99')).toBeNull();
    expect(getGermanInfoSubfield('x')).toBeNull();
    expect(MT940_GERMAN_INFO_SUBFIELDS.length).toBe(8);
    expect(MT940_SEPA_IDENTIFIERS.map((i) => i.code)).toEqual(['EREF', 'KREF', 'MREF', 'CRED', 'DEBT', 'COAM', 'OAMT', 'SVWZ', 'ABWA', 'ABWE']);
    const words = MT940_INFO_CODE_WORDS.map((c) => c.code);
    expect(new Set(words).size).toBe(words.length);
    for (const w of words) expect(w).toMatch(/^[A-Z]{3,4}$/);
    expect(getInfoCodeWord('EREF')!.name).toBe('End-to-end reference');
    expect(getInfoCodeWord('ZZZZ')).toBeNull();
  });

  it('describes type codes only where it has something to say', () => {
    expect(describeMt940TypeCode('S103')).toBe('SWIFT message MT103');
    expect(describeMt940TypeCode('NTRF')).toBe('Transfer');
    expect(describeMt940TypeCode('FCHG')).toBe('Charges');
    expect(describeMt940TypeCode('N051')).toBe('');
    expect(describeMt940TypeCode('F050')).toBe('');
    expect(describeMt940TypeCode('')).toBe('');
  });
});

describe('MT940 field helpers', () => {
  it('reads YYMMDD with the 79/80 pivot', () => {
    expect(parseMt940Date('300115')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseMt940Date('790101')).toEqual({ year: 2079, month: 1, day: 1 });
    expect(parseMt940Date('800101')).toEqual({ year: 1980, month: 1, day: 1 });
    expect(parseMt940Date('991231')).toEqual({ year: 1999, month: 12, day: 31 });
    expect(parseMt940Date('280229')).toEqual({ year: 2028, month: 2, day: 29 });
    for (const bad of ['300230', '301301', '300100', '000000', '30011', '3001155', 'A00115', '']) {
      expect(parseMt940Date(bad), bad).toBeNull();
    }
  });

  it('infers the year of an entry date from the value date', () => {
    const d = (y: number, m: number, day: number) => ({ year: y, month: m, day });
    expect(inferEntryDate(d(2030, 1, 15), '0115')).toEqual(d(2030, 1, 15));
    expect(inferEntryDate(d(2030, 1, 15), '0116')).toEqual(d(2030, 1, 16));
    // Value date in early January, booked at the end of December: the year before.
    expect(inferEntryDate(d(2030, 1, 2), '1231')).toEqual(d(2029, 12, 31));
    // Value date at the end of December, booked in early January: the year after.
    expect(inferEntryDate(d(2029, 12, 31), '0102')).toEqual(d(2030, 1, 2));
    // 29 February exists only in a leap year.
    expect(inferEntryDate(d(2028, 3, 1), '0229')).toEqual(d(2028, 2, 29));
    expect(inferEntryDate(d(2029, 3, 1), '0229')).toEqual(d(2028, 2, 29));
    // Half a year apart: the value date's own year wins a tie-free comparison.
    expect(inferEntryDate(d(2030, 6, 30), '0101')).toEqual(d(2030, 1, 1));
    for (const bad of ['1301', '0001', '0100', '0132', '0431', '115', 'ABCD', '  15']) {
      expect(inferEntryDate(d(2030, 1, 15), bad), bad).toBeNull();
    }
  });

  it('reads amounts with a decimal comma and says what is wrong otherwise', () => {
    expect(parseMt940Amount('155,34')).toEqual({ value: '155.34', problem: null });
    expect(parseMt940Amount('17900,')).toEqual({ value: '17900', problem: null });
    expect(parseMt940Amount('0,5')).toEqual({ value: '0.5', problem: null });
    expect(parseMt940Amount('000123,40')).toEqual({ value: '123.40', problem: null });
    expect(parseMt940Amount('0,')).toEqual({ value: '0', problem: null });
    expect(parseMt940Amount('1,234')).toEqual({ value: '1.234', problem: null });
    expect(parseMt940Amount('100')).toEqual({ value: '100', problem: 'no-comma' });
    expect(parseMt940Amount('12.50')).toEqual({ value: '12.50', problem: 'point' });
    expect(parseMt940Amount(',50')).toEqual({ value: '0.50', problem: 'no-integer-digit' });
    expect(parseMt940Amount('')).toEqual({ value: null, problem: 'empty' });
    for (const bad of [',', '.', '1,2,3', '1.234,56', '-5,00', '12,5X', 'abc', ' 1,00']) {
      expect(parseMt940Amount(bad), bad).toEqual({ value: null, problem: 'not-numeric' });
    }
  });

  it('does exact decimal arithmetic beyond the range of a double', () => {
    expect(decimalToUnits('12.5', 2)).toBe(1250n);
    expect(decimalToUnits('-0.05', 2)).toBe(-5n);
    expect(decimalToUnits('7', 0)).toBe(7n);
    expect(() => decimalToUnits('1.234', 2)).toThrow(RangeError);
    expect(unitsToDecimal(1250n, 2)).toBe('12.50');
    expect(unitsToDecimal(-5n, 2)).toBe('-0.05');
    expect(unitsToDecimal(7n, 0)).toBe('7');
    expect(unitsToDecimal(0n, 3)).toBe('0.000');
    expect(sumDecimals([])).toBe('0');
    expect(sumDecimals(['0.10', '0.20'])).toBe('0.30');
    expect(sumDecimals(['1', '0.5', '-0.125'])).toBe('1.375');
    expect(sumDecimals(['99999999999999.99', '99999999999999.99', '0.02'])).toBe('200000000000000.00');
    expect(sumDecimals(['5'], 2)).toBe('5.00');
    expect(negateDecimal('12.50')).toBe('-12.50');
    expect(negateDecimal('-12.50')).toBe('12.50');
    expect(negateDecimal('0.00')).toBe('0.00');
    expect(negateDecimal('0')).toBe('0');
    expect(subtractDecimals('100.00', '99.99')).toBe('0.01');
    expect(subtractDecimals('1', '2.5')).toBe('-1.5');
    expect(compareDecimals('17900', '17900.00')).toBe(0);
    expect(compareDecimals('-1', '0.5')).toBe(-1);
    expect(compareDecimals('2.01', '2.001')).toBe(1);
  });

  it('knows the SWIFT x character set', () => {
    expect(isSwiftText("Abc 123 /-?:().,'+")).toBe(true);
    expect(isSwiftText('M\u00fcller')).toBe(false);
    expect(firstNonSwiftCharacter('AB_C')).toEqual({ index: 2, char: '_' });
    expect(firstNonSwiftCharacter('{x}')).toEqual({ index: 0, char: '{' });
    expect(firstNonSwiftCharacter('plain text')).toBeNull();
  });

  it('decodes bytes in the chosen or detected encoding', () => {
    const utf8 = new TextEncoder().encode(':86:M\u00fcller');
    expect(decodeMt940Bytes(utf8)).toEqual({ text: ':86:M\u00fcller', encoding: 'utf-8', note: null });
    const latin = new Uint8Array([0x3a, 0x38, 0x36, 0x3a, 0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72]);
    const auto = decodeMt940Bytes(latin);
    expect(auto.text).toBe(':86:M\u00fcller');
    expect(auto.encoding).toBe('windows-1252');
    expect(auto.note).toMatch(/Windows-1252/);
    expect(decodeMt940Bytes(latin, 'iso-8859-1')).toEqual({ text: ':86:M\u00fcller', encoding: 'iso-8859-1', note: null });
    expect(decodeMt940Bytes(latin, 'windows-1252').text).toBe(':86:M\u00fcller');
    const forced = decodeMt940Bytes(latin, 'utf-8');
    expect(forced.text).toContain('\uFFFD');
    expect(forced.note).toMatch(/not valid UTF-8/);
    // 0x80 is the euro sign in Windows-1252 and a control character in ISO-8859-1.
    expect(decodeMt940Bytes(new Uint8Array([0x80]), 'windows-1252').text).toBe('\u20ac');
    expect(decodeMt940Bytes(new Uint8Array([0x80]), 'iso-8859-1').text).toBe('\u0080');
    const utf16 = new Uint8Array([0xff, 0xfe, 0x3a, 0x00, 0x32, 0x00]);
    expect(decodeMt940Bytes(utf16).encoding).toBe('utf-16le');
    expect(decodeMt940Bytes(utf16).text.replace('\uFEFF', '')).toBe(':2');
    expect(decodeMt940Bytes(new Uint8Array([0xfe, 0xff, 0x00, 0x3a])).encoding).toBe('utf-16be');
    expect(decodeMt940Bytes(new Uint8Array(0))).toEqual({ text: '', encoding: 'utf-8', note: null });
    const big = new Uint8Array(200_000).fill(0x41);
    expect(decodeMt940Bytes(big, 'iso-8859-1').text.length).toBe(200_000);
  });
});

describe('MT940 parsing: framing', () => {
  it('splits lines on any line ending', () => {
    expect(splitMt940Lines('a\r\nb\r\n')).toEqual({ lines: ['a', 'b'], lineEnding: 'CRLF', hadByteOrderMark: false });
    expect(splitMt940Lines('a\nb').lineEnding).toBe('LF');
    expect(splitMt940Lines('a\rb\r').lines).toEqual(['a', 'b']);
    expect(splitMt940Lines('a\rb\r').lineEnding).toBe('CR');
    expect(splitMt940Lines('a\r\nb\nc').lineEnding).toBe('mixed');
    expect(splitMt940Lines('abc').lineEnding).toBe('none');
    expect(splitMt940Lines('')).toEqual({ lines: [], lineEnding: 'none', hadByteOrderMark: false });
    expect(splitMt940Lines('\uFEFFa\nb')).toEqual({ lines: ['a', 'b'], lineEnding: 'LF', hadByteOrderMark: true });
  });

  it('reads the plain sample: two statements ended by hyphen lines', () => {
    const p = parseMt940(mt940SampleClean());
    expect(p.findings).toEqual([]);
    expect(p.hasEnvelope).toBe(false);
    expect(p.lineEnding).toBe('CRLF');
    expect(p.statements.length).toBe(2);
    const [a, b] = p.statements as [(typeof p.statements)[0], (typeof p.statements)[0]];
    expect(a).toMatchObject({ index: 0, line: 1, endLine: 14, messageType: '940', messageTypeSource: 'tags', closedBy: 'hyphen', reference: 'STMT2030011501', account: 'DE00999999990000012345', statementNumber: '15', sequenceNumber: '1', envelope: null });
    expect(a.opening).toMatchObject({ tag: '60F', kind: 'F', mark: 'C', currency: 'EUR', amount: '1250.00', signedAmount: '1250.00', date: { year: 2030, month: 1, day: 14 } });
    expect(a.closing).toMatchObject({ tag: '62F', amount: '3087.50' });
    expect(a.available).toMatchObject({ tag: '64', kind: '', amount: '3087.50' });
    expect(a.entries.length).toBe(3);
    expect(a.entries[1]!.supplementaryDetails).toBe('Customer payment');
    expect(a.entries[1]!.information!.lines).toEqual(['Example Customer One', 'order 4711']);
    expect(a.entries[1]!.information!.raw).toBe('Example Customer One\norder 4711');
    expect(a.entries[1]!.information!.layout).toBe('free');
    expect(a.information).toBeNull();
    expect(b.line).toBe(16);
    expect(b.entries.map((e) => `${e.mark}${e.fundsCode ? `+${e.fundsCode}` : ''} ${e.signedAmount}`)).toEqual(['RC -2000.00', 'C+R 500.00', 'D -87.5']);
    expect(b.entries[2]).toMatchObject({ entryDateRaw: '', entryDate: null, typeCode: 'NDDT', customerReference: 'MANDATE-9', hasBankReference: false, bankReference: '' });
    expect(parse).toBe(parseMt940);
  });

  it('reads the envelope sample: SWIFT blocks, two pages, structured :86:', () => {
    const p = parseMt940(mt940SampleEnvelope());
    expect(p.findings).toEqual([]);
    expect(p.hasEnvelope).toBe(true);
    expect(p.statements.length).toBe(2);
    const [a, b] = p.statements as [(typeof p.statements)[0], (typeof p.statements)[0]];
    expect(a.envelope).toEqual({ line: 1, block1: 'F01EXMPDEFFAXXX0000000000', block2: 'O9400800300102EXMPDEFFAXXX00000000003001020800N', block3: null, block5: '{CHK:000000000000}' });
    expect(a).toMatchObject({ messageType: '940', messageTypeSource: 'envelope', closedBy: 'envelope', line: 2, statementNumber: '1', sequenceNumber: '1' });
    expect(a.opening!.kind).toBe('F');
    expect(a.closing!.kind).toBe('M');
    expect(b.opening!.kind).toBe('M');
    expect(b.closing!.kind).toBe('F');
    expect(b.forward.length).toBe(1);
    expect(b.forward[0]!.date).toEqual({ year: 2030, month: 1, day: 6 });
    // Entry date 1231 next to value date 2030-01-02 is read as 2029-12-31.
    expect(a.entries[0]!.entryDate).toEqual({ year: 2029, month: 12, day: 31 });
    expect(a.entries[0]!.information!.layout).toBe('german');
    expect(a.entries[1]!.information!.layout).toBe('codewords');
    expect(a.entries[1]!.supplementaryParts).toEqual([
      { key: 'OCMT', label: 'Original amount', value: 'USD275,00' },
      { key: 'CHGS', label: 'Charges', value: 'EUR1,20' },
    ]);
    // The :86: after the balances is statement-level, not part of the last transaction.
    expect(b.information!.raw).toBe('Statement prepared for Example Trading GmbH');
    expect(b.entries[1]!.information!.raw).toBe('Quarterly account charges');
  });

  it('splits messages at :20:, "$", "-" and "-}" alike', () => {
    const one = base940().slice(0, 9);
    for (const [name, sep, closedBy] of [
      ['next :20:', [], 'next-message'],
      ['dollar', ['$'], 'dollar'],
      ['hyphen', ['-'], 'hyphen'],
      ['blank lines', ['', '  '], 'next-message'],
    ] as const) {
      const p = parseMt940(text([...one, ...sep, ...one]));
      expect(p.statements.length, name).toBe(2);
      expect(p.statements[0]!.closedBy, name).toBe(closedBy);
      expect(p.statements[1]!.closedBy, name).toBe('end-of-file');
      expect(p.statements[1]!.entries.length, name).toBe(2);
      expect(p.strayLines, name).toEqual([]);
    }
  });

  it('gives the same result for CRLF, LF and CR line endings and with a byte order mark', () => {
    const lines = mt940SampleEnvelope().split('\r\n');
    const reference = JSON.stringify(parseMt940(lines.join('\r\n')).statements);
    expect(JSON.stringify(parseMt940(lines.join('\n')).statements)).toBe(reference);
    expect(JSON.stringify(parseMt940(lines.join('\r')).statements)).toBe(reference);
    const bom = parseMt940('\uFEFF' + lines.join('\r\n'));
    expect(bom.hadByteOrderMark).toBe(true);
    expect(JSON.stringify(bom.statements)).toBe(reference);
  });

  it('accepts envelope variants: tag on the {4: line, "-}" after content, blocks on separate lines, block 3', () => {
    const body = base940().slice(1, 9);
    const sameLine = parseMt940(text(['{1:F01EXMPDEFFAXXX0000000000}{2:I940EXMPDEFFXXXXN}{3:{108:REF}}{4::20:REF1', ...body.slice(0, -1), ':62F:C300115EUR130,00-}']));
    expect(sameLine.findings).toEqual([]);
    expect(sameLine.statements.length).toBe(1);
    const s = sameLine.statements[0]!;
    expect(s.reference).toBe('REF1');
    expect(s.fields[0]!.lines[0]).toEqual({ line: 1, col: 71, text: 'REF1' });
    expect(s.envelope).toMatchObject({ block2: 'I940EXMPDEFFXXXXN', block3: '{108:REF}', block5: null });
    expect(s.closing!.amount).toBe('130.00');
    expect(s.closedBy).toBe('envelope');

    const separate = parseMt940(text(['{1:F01EXMPDEFFAXXX0000000000}', '{2:O942EXMPDEFFXXXXN}', '{4:', ':20:REF1', ...body, '-}', '{5:{CHK:ABC}}']));
    expect(separate.findings).toEqual([]);
    expect(separate.statements.length).toBe(1);
    expect(separate.statements[0]!.envelope).toMatchObject({ line: 1, block1: 'F01EXMPDEFFAXXX0000000000', block2: 'O942EXMPDEFFXXXXN', block5: '{CHK:ABC}' });
    // Block 2 says 942, so the message type comes from the envelope.
    expect(separate.statements[0]!).toMatchObject({ messageType: '942', messageTypeSource: 'envelope' });

    const next = parseMt940(text(['{1:A}{2:O940X}{4:', ':20:REF1', ...body, '-}{5:{CHK:1}}{1:B}{2:O940Y}{4:', ':20:REF2', ...body, '-}']));
    expect(next.statements.map((x) => [x.reference, x.envelope!.block1, x.envelope!.block5])).toEqual([
      ['REF1', 'A', '{CHK:1}'],
      ['REF2', 'B', null],
    ]);
  });

  it('ignores a block 2 that names another message type and infers from the tags', () => {
    const p = parseMt940(text(['{1:A}{2:O950X}{4:', ...base940().slice(0, 9), '-}']));
    expect(p.statements[0]).toMatchObject({ messageType: '940', messageTypeSource: 'tags' });
    const q = parseMt940(text(base942()));
    expect(q.statements[0]).toMatchObject({ messageType: '942', messageTypeSource: 'tags' });
    expect(q.statements[0]!.dateTime).toMatchObject({ iso: '2030-01-15T12:00+01:00', time: '12:00', offset: '+01:00', valid: true });
    expect(q.statements[0]!.floorLimits[0]).toMatchObject({ currency: 'EUR', mark: '', amount: '0', valid: true });
    expect(q.statements[0]!.debitTotal).toMatchObject({ count: 2, currency: 'EUR', amount: '20.50', valid: true });
    expect(q.statements[0]!.creditTotal).toMatchObject({ count: 1, amount: '50.00' });
  });

  it('keeps lines outside any field as stray lines', () => {
    const p = parseMt940(text(['BANK HEADER', '940', ...base940(), 'trailing note']));
    expect(p.statements.length).toBe(1);
    expect(p.strayLines.map((l) => l.line)).toEqual([1, 2, 13]);
    expect(p.findings.map((f) => `${f.code}@${f.line}`)).toEqual(['UNRECOGNISED_LINE@1', 'UNRECOGNISED_LINE@2', 'UNRECOGNISED_LINE@13']);
    expect(p.findings[0]).toMatchObject({ severity: 'warning', basis: 'tool', start: 1, end: 11, value: 'BANK HEADER' });
    const many = parseMt940(Array.from({ length: 50 }, (_, i) => `junk ${i}`).join('\n'));
    expect(many.findings.length).toBe(21);
    expect(many.findings[20]!.message).toMatch(/^30 more lines/);
  });

  it('reads :25P:, lower-case tags and keeps unknown tags as fields', () => {
    const p = parseMt940(text([':20:R', ':25P:DE00999999990000012345', 'EXMPDEFFXXX', ':28c:7', ':99Z:something', ':60F:C300101EUR1,', ':62F:C300101EUR1,']));
    const s = p.statements[0]!;
    expect(s.account).toBe('DE00999999990000012345');
    expect(s.statementNumber).toBe('7');
    expect(s.sequenceNumber).toBe('');
    expect(s.fields.map((f) => f.tag)).toEqual(['20', '25P', '28C', '99Z', '60F', '62F']);
    expect(s.fields[1]!.value).toBe('DE00999999990000012345\nEXMPDEFFXXX');
  });
});

describe('MT940 parsing: :61: statement line', () => {
  const cases: [line: string, expected: Partial<Mt940Entry>][] = [
    [':61:3001150115C50,00NTRFNONREF//BR1', { valueDateRaw: '300115', entryDateRaw: '0115', mark: 'C', reversal: false, direction: 'credit', fundsCode: '', amountRaw: '50,00', amount: '50.00', signedAmount: '50.00', typeCode: 'NTRF', customerReference: 'NONREF', bankReference: 'BR1', hasBankReference: true }],
    [':61:3001150115D20,00NTRFNONREF', { mark: 'D', direction: 'debit', signedAmount: '-20.00', bankReference: '', hasBankReference: false }],
    // Funds code versus reversal: CR and DR are C and D with funds code R.
    [':61:3001150115CR155,34NTRFNONREF//55555', { mark: 'C', fundsCode: 'R', reversal: false, direction: 'credit', signedAmount: '155.34' }],
    [':61:3001150115DR20,50NDDTNONREF//55555', { mark: 'D', fundsCode: 'R', reversal: false, direction: 'debit', signedAmount: '-20.50', typeCode: 'NDDT' }],
    [':61:3001150115RC20,50NTRFNONREF', { mark: 'RC', fundsCode: '', reversal: true, direction: 'debit', signedAmount: '-20.50' }],
    [':61:3001150115RD20,50NTRFNONREF', { mark: 'RD', fundsCode: '', reversal: true, direction: 'credit', signedAmount: '20.50' }],
    [':61:3001150115RCR20,50NTRFNONREF', { mark: 'RC', fundsCode: 'R', reversal: true, direction: 'debit' }],
    [':61:3001150115RDD20,50NTRFNONREF', { mark: 'RD', fundsCode: 'D', reversal: true, direction: 'credit' }],
    [':61:3001150115CD20,50NTRFNONREF', { mark: 'C', fundsCode: 'D', direction: 'credit' }],
    [':61:3001150115DC20,50NTRFNONREF', { mark: 'D', fundsCode: 'C', direction: 'debit' }],
    // No entry date.
    [':61:300115C20,50NTRFNONREF', { entryDateRaw: '', entryDate: null, mark: 'C', amount: '20.50' }],
    [':61:300115RD20,50S103REF//B', { entryDateRaw: '', mark: 'RD', typeCode: 'S103', customerReference: 'REF', bankReference: 'B' }],
    // Spaces where the entry date would be.
    [':61:300115  D20,50NTRFNONREF', { entryDateRaw: '  ', entryDate: null, mark: 'D', amount: '20.50' }],
    [':61:300115    D20,50NTRFNONREF', { entryDateRaw: '    ', mark: 'D' }],
    // Amount ending in the comma, and an amount with three decimals.
    [':61:3001150115C17900,NTRFNONREF', { amountRaw: '17900,', amount: '17900', typeCode: 'NTRF' }],
    [':61:3001150115C1,234N051NONREF', { amount: '1.234', typeCode: 'N051' }],
    [':61:3001150115C5,F050REF', { amount: '5', typeCode: 'F050', customerReference: 'REF' }],
    // References: long, containing single slashes, empty bank reference.
    [':61:3001150115C5,00NTRFA/B-C.D 1234567890123456//BANK-REF-LONGER-THAN-SIXTEEN', { customerReference: 'A/B-C.D 1234567890123456', bankReference: 'BANK-REF-LONGER-THAN-SIXTEEN' }],
    [':61:3001150115C5,00NTRFREF//', { customerReference: 'REF', bankReference: '', hasBankReference: true }],
    [':61:3001150115C5,00NTRF//ONLYBANK', { customerReference: '', bankReference: 'ONLYBANK' }],
    [':61:3001150115C5,00NTRF', { customerReference: '', hasBankReference: false, failedAt: null }],
    // Tolerated amount problems still give a value.
    [':61:3001150115C5.25NTRFNONREF', { amountRaw: '5.25', amount: '5.25', failedAt: null }],
    [':61:3001150115C100NTRFNONREF', { amountRaw: '100', amount: '100', typeCode: 'NTRF', failedAt: null }],
    [':61:3001150115C100S103NONREF', { amountRaw: '100', typeCode: 'S103', failedAt: null }],
  ];
  for (const [line, expected] of cases) {
    it(`reads ${line}`, () => {
      const e = entryOf(line);
      expect(e.failedAt).toBeNull();
      expect(e).toMatchObject(expected);
    });
  }

  const failing: [line: string, failedAt: Mt940Entry['failedAt'], expected: Partial<Mt940Entry>][] = [
    [':61:', 'valueDate', { amount: null, signedAmount: null }],
    [':61:30011', 'valueDate', {}],
    [':61:3O01150115C5,00NTRFNONREF', 'valueDate', { mark: '' }],
    [':61:3001150115X5,00NTRFNONREF', 'mark', { valueDateRaw: '300115', entryDateRaw: '0115', mark: '', amount: null }],
    [':61:300115011C5,00NTRFNONREF', 'mark', {}],
    [':61:3001150115c5,00NTRFNONREF', 'mark', {}],
    [':61:3001150115CNTRFNONREF', 'amount', { mark: 'C', amount: null, signedAmount: null }],
    [':61:3001150115C,NTRFNONREF', 'amount', { mark: 'C', amount: null }],
    [':61:3001150115C5,00', 'typeCode', { amount: '5.00', signedAmount: '5.00', typeCode: '' }],
    [':61:3001150115C5,00N1', 'typeCode', { typeCode: 'N1' }],
    [':61:3001150115C5,00-TRFNONREF', 'typeCode', { typeCode: '-TRF' }],
  ];
  for (const [line, failedAt, expected] of failing) {
    it(`stops at ${failedAt} for ${line}`, () => {
      const e = entryOf(line);
      expect(e.failedAt).toBe(failedAt);
      expect(e).toMatchObject(expected);
    });
  }

  it('records the column range of every sub-field', () => {
    const e = entryOf(':61:3001150115RCR1234,56NTRFCUSTREF//BANKREF', ['supplementary']);
    const cols = Object.fromEntries(Object.entries(e.spans).map(([k, s]) => [k, `${s.line}:${s.start}-${s.end}`]));
    expect(cols).toEqual({
      valueDate: '5:5-10',
      entryDate: '5:11-14',
      mark: '5:15-16',
      fundsCode: '5:17-17',
      amount: '5:18-24',
      typeCode: '5:25-28',
      customerReference: '5:29-35',
      bankReference: '5:38-44',
      supplementaryDetails: '6:1-13',
    });
    const raw = ':61:3001150115RCR1234,56NTRFCUSTREF//BANKREF';
    expect(raw.slice(17, 24)).toBe('1234,56');
    expect(raw.slice(37, 44)).toBe('BANKREF');
  });

  it('keeps supplementary details, also when a bank sends more than one line', () => {
    expect(entryOf(':61:3001150115C5,00NTRFNONREF//B', ['BATCHBOOKING']).supplementaryDetails).toBe('BATCHBOOKING');
    const e = entryOf(':61:3001150115C5,00NTRFNONREF//B', ['line one', 'line two']);
    expect(e.supplementaryDetails).toBe('line one\nline two');
    expect(e.supplementaryParts).toEqual([]);
    expect(e.information).toBeNull();
  });

  it('attaches :86: to the :61: before it and keeps any other :86: at statement level', () => {
    const lines = [
      ':20:R', ':25:A', ':28C:1',
      ':86:before any entry',
      ':60F:C300101EUR0,',
      ':61:3001010101C1,00NTRFA', ':86:first', 'more',
      ':61:3001010101C2,00NTRFB',
      ':61:3001010101C3,00NTRFC', ':86:third', ':86:third again',
      ':62F:C300101EUR6,00',
      ':64:C300101EUR6,00',
      ':86:statement', ':86:level',
    ];
    const s = parseMt940(text(lines)).statements[0]!;
    expect(s.entries.map((e) => e.information?.raw ?? null)).toEqual(['first\nmore', null, 'third\nthird again']);
    expect(s.entries[2]!.information!.fields.length).toBe(2);
    expect(s.information!.lines).toEqual(['before any entry', 'statement', 'level']);
  });
});

describe('MT940 :86: layouts', () => {
  it('leaves free text alone', () => {
    for (const lines of [['Payment invoice 12'], ['166 no question mark'], ['?20text'], ['12?20text'], ['EREF/abc'], ['/eref/abc'], ['/NOPE/abc'], ['/TOOLONG/abc'], ['//EREF/abc'], ['']]) {
      expect(parseMt940Information(lines), lines[0]).toEqual({ layout: 'free', parts: [], subfields: [] });
    }
    // Three digits and "?NN" with a key the layout does not define: not recognised.
    expect(parseMt940Information(['123?99 what']).layout).toBe('free');
  });

  it('splits the German structured layout, joining wrapped lines without a space', () => {
    const info = parseMt940Information([
      '177?00SEPA LASTSCHRIFT?10931?20EREF+ABC-123?21MREF+MANDATE-00',
      '7?22CRED+XX00ZZZ00000000001?23SVWZ+Monthly fee Janu',
      'ary?24 and February?30EXMPDEFFXXX?31XX00999999990000099999?3',
      '2Example Sports Club?33 e.V.?34992',
    ]);
    expect(info.layout).toBe('german');
    expect(info.subfields.map((s) => s.key)).toEqual(['00', '10', '20', '21', '22', '23', '24', '30', '31', '32', '33', '34']);
    expect(Object.fromEntries(info.parts.map((p) => [p.key, p.value]))).toEqual({
      gvc: '177',
      bookingText: 'SEPA LASTSCHRIFT',
      primanota: '931',
      EREF: 'ABC-123',
      MREF: 'MANDATE-007',
      CRED: 'XX00ZZZ00000000001',
      SVWZ: 'Monthly fee January and February',
      bankCode: 'EXMPDEFFXXX',
      account: 'XX00999999990000099999',
      name: 'Example Sports Club e.V.',
      textKeyExtension: '992',
    });
    expect(info.parts.find((p) => p.key === 'name')!.label).toBe('Counterparty name');
    expect(info.parts.find((p) => p.key === 'EREF')!.label).toBe('End-to-end reference');
  });

  it('keeps remittance text without identifiers and continuation sub-fields ?60-?63', () => {
    const info = parseMt940Information(['051?00UEBERWEISUNG?20Invoice 1?21 and 2?32Example Ltd?60 continued']);
    expect(Object.fromEntries(info.parts.map((p) => [p.key, p.value]))).toEqual({
      gvc: '051',
      bookingText: 'UEBERWEISUNG',
      remittance: 'Invoice 1 and 2 continued',
      name: 'Example Ltd',
    });
    const mixed = parseMt940Information(['166?20leading text?21EREF+E1?22SVWZ+one?60 two']);
    expect(Object.fromEntries(mixed.parts.map((p) => [p.key, p.value]))).toEqual({ gvc: '166', remittance: 'leading text', EREF: 'E1', SVWZ: 'one two' });
  });

  it('treats a question mark that is not a defined key as text, and skips empty sub-fields', () => {
    const info = parseMt940Information(['166?00TEXT?20Is it 5?99 or more? Yes?30?32Name']);
    expect(info.layout).toBe('german');
    expect(Object.fromEntries(info.parts.map((p) => [p.key, p.value]))).toEqual({ gvc: '166', bookingText: 'TEXT', remittance: 'Is it 5?99 or more? Yes', name: 'Name' });
    expect(info.subfields.find((s) => s.key === '30')!.value).toBe('');
  });

  it('splits code words closed by a slash (adjacent code words show "//")', () => {
    const info = parseMt940Information(['/EREF/E2E-1//MARF/M-77//CSID/XX00ZZZ0001//CNTP/XX00FAKE00012345/EXMPNL00/Example B', 'V/Amsterdam//REMI/USTD//Invoice 5/2030/', '/PURP/OTHR/']);
    expect(info.layout).toBe('codewords');
    expect(info.parts.map((p) => [p.key, p.value])).toEqual([
      ['EREF', 'E2E-1'],
      ['MARF', 'M-77'],
      ['CSID', 'XX00ZZZ0001'],
      // Bank-specific inner layout: kept whole, never split into name and account.
      ['CNTP', 'XX00FAKE00012345/EXMPNL00/Example BV/Amsterdam'],
      ['REMI', 'USTD//Invoice 5/2030'],
      ['PURP', 'OTHR'],
    ]);
    expect(info.parts[3]!.label).toBe('Counterparty details (bank-specific layout)');
  });

  it('splits code words that are not closed by a slash, and ignores unknown words inside values', () => {
    const info = parseMt940Information(['/ORDP/Example Ltd/REMI/Invoice 7/ABCD/x/EREF/NOTPROVIDED']);
    expect(info.parts.map((p) => [p.key, p.value])).toEqual([
      ['ORDP', 'Example Ltd'],
      ['REMI', 'Invoice 7/ABCD/x'],
      ['EREF', 'NOTPROVIDED'],
    ]);
    expect(parseMt940Information(['/EREF//MARF/x']).parts.map((p) => [p.key, p.value])).toEqual([['EREF', ''], ['MARF', 'x']]);
    expect(parseMt940Information(['/NAME/Example Trading//BIC/EXMPDEFF//SUM/2/3/100,00/250,50/']).parts.map((p) => [p.key, p.value])).toEqual([
      ['NAME', 'Example Trading'],
      ['BIC', 'EXMPDEFF'],
      ['SUM', '2/3/100,00/250,50'],
    ]);
  });

  it('reads /OCMT/ and /CHGS/ in the supplementary details, and nothing from other text', () => {
    expect(parseSupplementaryDetails('/OCMT/USD100,00//CHGS/EUR2,50/').map((p) => `${p.key}=${p.value}`)).toEqual(['OCMT=USD100,00', 'CHGS=EUR2,50']);
    expect(parseSupplementaryDetails('/TRCD/00100/').map((p) => `${p.key}=${p.value}`)).toEqual(['TRCD=00100']);
    expect(parseSupplementaryDetails('BATCHBOOKING')).toEqual([]);
    expect(parseSupplementaryDetails('Example Beneficiary Ltd')).toEqual([]);
    expect(parseSupplementaryDetails('')).toEqual([]);
  });

  it('reads the structured :86: of the envelope sample', () => {
    const p = parseMt940(mt940SampleEnvelope());
    const german = p.statements[0]!.entries[0]!.information!;
    expect(Object.fromEntries(german.parts.map((x) => [x.key, x.value]))).toEqual({
      gvc: '166',
      bookingText: 'SEPA-UEBERWEISUNG',
      primanota: '9315',
      EREF: 'E2E-0001',
      SVWZ: 'Invoice 2030-17 and 2030-18',
      bankCode: 'EXMPDEFFXXX',
      account: 'DE00999999990000099999',
      name: 'Example Supplies GmbH',
    });
    expect(german.lines.length).toBe(3);
    const words = p.statements[0]!.entries[1]!.information!;
    expect(words.parts.map((x) => [x.key, x.value])).toEqual([
      ['EREF', 'E2E-778899'],
      ['CNTP', 'XX00FAKE0000001234/EXMPGB00/Example Imports Ltd/London'],
      ['REMI', 'USTD//Order 5566'],
    ]);
    expect(p.statements[1]!.entries[0]!.information!.parts.map((x) => [x.key, x.value])).toEqual([
      ['gvc', '166'],
      ['bookingText', 'STORNO'],
      ['SVWZ', 'Return of transfer E2E-0001'],
      ['name', 'Example Supplies GmbH'],
    ]);
  });
});

describe('MT940 validation: clean input', () => {
  it('finds nothing in the base statements', () => {
    const a = check(base940());
    expect(a.findings).toEqual([]);
    expect(a.noErrors).toBe(true);
    expect(a.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(a.summary.balanceChecks).toEqual({ passed: 1, failed: 0, notCheckable: 0 });
    const b = check(base942());
    expect(b.findings).toEqual([]);
    expect(b.summary.statements[0]!.balanceCheck).toBe('passed');
    expect(validate).toBe(validateMt940);
    expect(validateMt940(parseMt940(text(base940()))).findings).toEqual([]);
  });

  it('finds no errors or warnings in the clean samples', () => {
    const plain = validateMt940(mt940SampleClean());
    expect(plain.findings).toEqual([]);
    expect(plain.summary.balanceChecks).toEqual({ passed: 2, failed: 0, notCheckable: 0 });

    // The samples stay within the nominal six lines of 65 characters.
    for (const sample of [mt940SampleClean(), mt940SampleEnvelope(), mt942SampleClean()]) {
      for (const st of parseMt940(sample).statements) {
        for (const f of st.fields) for (const l of f.lines) expect(l.text.length, l.text).toBeLessThanOrEqual(65);
      }
    }

    const env = validateMt940(mt940SampleEnvelope());
    expect(codes(env, 'error')).toEqual([]);
    expect(codes(env, 'warning')).toEqual([]);
    expect(codes(env, 'info').sort()).toEqual(['ENTRY_DATE_YEAR_INFERRED', 'ENVELOPE_NOT_CHECKED']);
    expect(env.summary.balanceChecks).toEqual({ passed: 2, failed: 0, notCheckable: 0 });

    const interim = validateMt940(mt942SampleClean());
    expect(interim.findings).toEqual([]);
    expect(interim.summary).toMatchObject({ mt940Count: 0, mt942Count: 1, transactionCount: 3 });
    expect(interim.summary.statements[0]).toMatchObject({ balanceCheck: 'passed', totalCredits: '399.99', totalDebits: '40.00', dateTime: '2030-01-15T12:00+01:00' });
  });

  it('reports the planted problems of the error sample', () => {
    const r = validateMt940(mt940SampleWithErrors());
    expect(r.noErrors).toBe(false);
    expect(r.findings.filter((f) => f.severity === 'error').map((f) => `${f.code}@${f.line}`)).toEqual([
      'AMOUNT_FORMAT@11',
      'BALANCE_MISMATCH@13',
      'ENTRY_VALUE_DATE@21',
      'ENTRY_TYPE_CODE@23',
    ]);
    expect(r.findings.filter((f) => f.severity === 'warning').map((f) => `${f.code}@${f.line}`)).toEqual(['MISSING_TAG@16']);
    expect(codes(r, 'info')).toEqual(['STATEMENT_CHAIN_GAP']);
    expect(r.summary.statements.map((s) => [s.balanceCheck, s.balanceDifference])).toEqual([
      ['failed', '-100.00'],
      ['passed', ''],
    ]);
    expect(r.verdict).toMatch(/^4 errors found and 1 warning\. Of 2 messages, 1 adds up, 1 does not add up\./);
  });
});

/** One failing input per rule. The passing case for every rule is the clean base, checked above. */
interface RuleCase {
  code: string;
  severity: Mt940Finding['severity'];
  basis: Mt940Finding['basis'];
  input: string[] | string;
  line?: number;
  start?: number;
  end?: number;
  message?: RegExp;
}

const b = base940;
const m = base942;

const RULES: RuleCase[] = [
  { code: 'EMPTY_FILE', severity: 'error', basis: 'mt940-format', input: '' },
  { code: 'EMPTY_FILE', severity: 'error', basis: 'mt940-format', input: '\r\n  \r\n\r\n' },
  { code: 'NO_TAGS_FOUND', severity: 'error', basis: 'mt940-format', input: 'Date,Amount\r\n2030-01-15,10.00\r\n' },
  { code: 'UNRECOGNISED_LINE', severity: 'warning', basis: 'tool', input: ['HEADER LINE', ...b()], line: 1 },
  { code: 'ENVELOPE_MALFORMED', severity: 'warning', basis: 'tool', input: ['{1:F01EXMPDEFFAXXX', ...b()], line: 1 },
  { code: 'ENVELOPE_UNCLOSED', severity: 'warning', basis: 'tool', input: ['{1:A}{2:O940X}{4:', ...b().slice(0, 9)], line: 10 },
  { code: 'ENVELOPE_NOT_CHECKED', severity: 'info', basis: 'tool', input: ['{1:A}{2:O940X}{4:', ...b().slice(0, 9), '-}'], line: 1 },
  { code: 'EMPTY_MESSAGE', severity: 'warning', basis: 'mt940-format', input: ['{1:A}{2:O940X}{4:', '-}', ...b()], line: 1 },
  { code: 'UNKNOWN_TAG', severity: 'warning', basis: 'tool', input: before(b(), ':60F:', ':99A:whatever'), line: 4, start: 6, end: 13 },
  { code: 'TAG_NOT_EXPECTED', severity: 'warning', basis: 'mt940-format', input: before(b(), ':60F:', ':13D:3001151200+0100'), line: 4, message: /belongs to MT942.*read as an MT940 \(judging by its other tags\)/ },
  { code: 'TAG_NOT_EXPECTED', severity: 'warning', basis: 'mt940-format', input: ['{1:A}{2:O942X}{4:', ...b().slice(0, 9), '-}'], line: 5, message: /according to its SWIFT header/ },
  { code: 'DUPLICATE_TAG', severity: 'warning', basis: 'mt940-format', input: before(b(), ':28C:', ':25:OTHER'), line: 3, message: /at most once/ },
  { code: 'DUPLICATE_TAG', severity: 'warning', basis: 'mt940-format', input: before(b(), ':61:', ':60M:C300114EUR100,00'), line: 5 },
  { code: 'DUPLICATE_TAG', severity: 'warning', basis: 'mt940-format', input: before(m(), ':13D:', [':34F:EURD1,', ':34F:EURC1,']), line: 6, message: /at most 2 times/ },
  { code: 'INFORMATION_POSITION', severity: 'warning', basis: 'mt940-format', input: before(b(), ':60F:', ':86:misplaced'), line: 4 },
  { code: 'INFORMATION_REPEATED', severity: 'info', basis: 'tool', input: before(b(), ':61:300115011' + '5D', ':86:again'), line: 7 },
  { code: 'TAG_ORDER', severity: 'warning', basis: 'mt940-format', input: [b()[0]!, b()[2]!, b()[1]!, ...b().slice(3)], line: 3, message: /:25: Account identification comes after :28C:/ },
  { code: 'TAG_ORDER', severity: 'warning', basis: 'mt940-format', input: [...b().slice(0, 4), b()[8]!, ...b().slice(4, 8), '-'], line: 6 },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: [':25:ACC', ...b().slice(2)], line: 1, message: /no :20: / },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: drop(b(), ':25:'), line: 1, message: /no :25: / },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: drop(b(), ':28C:'), line: 1, message: /no :28C: / },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: drop(b(), ':60F:'), line: 1, message: /no :60F: or :60M: / },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: drop(b(), ':62F:'), line: 1, message: /no :62F: or :62M: / },
  { code: 'MISSING_TAG', severity: 'warning', basis: 'mt940-format', input: drop(m(), ':28C:'), line: 1 },
  { code: 'FIELD_EMPTY', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':20:', ':20:'), line: 1 },
  { code: 'FIELD_EMPTY', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':25:', ':25:  '), line: 2 },
  { code: 'REFERENCE_SLASHES', severity: 'warning', basis: 'bank-practice', input: swap(b(), ':20:', ':20:/REF1'), line: 1 },
  { code: 'REFERENCE_SLASHES', severity: 'warning', basis: 'bank-practice', input: swap(b(), ':20:', ':20:REF1/'), line: 1 },
  { code: 'REFERENCE_SLASHES', severity: 'warning', basis: 'bank-practice', input: swap(b(), ':20:', ':20:RE//F1'), line: 1 },
  { code: 'STATEMENT_NUMBER_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':28C:', ':28C:A1/1'), line: 3, start: 6, end: 9 },
  { code: 'STATEMENT_NUMBER_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':28C:', ':28C:1/'), line: 3 },
  { code: 'STATEMENT_NUMBER_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':28C:', ':28C:'), line: 3 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':20:', ':20:12345678901234567'), line: 1, message: /17 characters long; the format nominally allows 16/ },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':25:', `:25:${'A'.repeat(36)}`), line: 2 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':28C:', ':28C:123456/1'), line: 3 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':61:', ':61:3001150115C50,00NTRF12345678901234567//BR1'), line: 5, start: 25, end: 41 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':61:', ':61:3001150115C50,00NTRFNONREF//12345678901234567'), line: 5, start: 33, end: 49 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(b(), ':61:', [':61:3001150115C50,00NTRFNONREF//BR1', 'S'.repeat(35)]), line: 6, start: 1, end: 35 },
  { code: 'LONGER_THAN_NOMINAL', severity: 'info', basis: 'tool', input: swap(swap(b(), ':60F:', ':60F:C300114EUR0000000000100,00'), ':62F:', ':62F:C300115EUR130,00'), line: 4, message: /amount is 16 characters/ },
  { code: 'SUPPLEMENTARY_DETAILS_LINES', severity: 'info', basis: 'tool', input: swap(b(), ':61:', [':61:3001150115C50,00NTRFNONREF//BR1', 'one', 'two']), line: 6 },
  { code: 'LINE_STARTS_WITH_RESERVED', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':86:', [':86:Text one', '-continued']), line: 7, start: 1, end: 1 },
  { code: 'LINE_STARTS_WITH_RESERVED', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':86:', [':86:Text one', ':continued']), line: 7 },
  { code: 'ENCODING_DAMAGED', severity: 'warning', basis: 'tool', input: swap(b(), ':86:', ':86:M\uFFFDller'), line: 6, start: 6, end: 6 },
  { code: 'NON_SWIFT_CHARACTER', severity: 'info', basis: 'tool', input: swap(b(), ':86:', ':86:M\u00fcller & Co'), line: 6, start: 6, end: 6 },
  { code: 'INFORMATION_LENGTH', severity: 'info', basis: 'tool', input: swap(b(), ':86:', `:86:${'x'.repeat(66)}`), line: 6 },
  { code: 'INFORMATION_LENGTH', severity: 'info', basis: 'tool', input: swap(b(), ':86:', [':86:1', '2', '3', '4', '5', '6', '7']), line: 6, message: /has 7 lines/ },
  { code: 'FLOOR_LIMIT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':34F:', ':34F:EUR100'), line: 4 },
  { code: 'FLOOR_LIMIT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':34F:', ':34F:EU1,00'), line: 4 },
  { code: 'DATE_TIME_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':13D:', ':13D:3001151200'), line: 5 },
  { code: 'DATE_TIME_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':13D:', ':13D:3001152460+0100'), line: 5 },
  { code: 'DATE_TIME_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':13D:', ':13D:3002301200+0100'), line: 5 },
  { code: 'ENTRY_TOTAL_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':90D:', ':90D:EUR20,50'), line: 9 },
  { code: 'ENTRY_TOTAL_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(m(), ':90C:', ':90C:1EUR50.00'), line: 10 },
  { code: 'BALANCE_MARK', severity: 'error', basis: 'mt940-format', input: swap(b(), ':60F:', ':60F:X300114EUR100,00'), line: 4, start: 6, end: 6 },
  { code: 'BALANCE_DATE_ZERO', severity: 'info', basis: 'bank-practice', input: swap(b(), ':60F:', ':60F:C000000EUR100,00'), line: 4, start: 7, end: 12 },
  { code: 'BALANCE_DATE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':60F:', ':60F:C300230EUR100,00'), line: 4, start: 7, end: 12 },
  { code: 'BALANCE_DATE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:C000000EUR130,00'), line: 9 },
  { code: 'BALANCE_CURRENCY', severity: 'error', basis: 'mt940-format', input: swap(swap(b(), ':60F:', ':60F:C300114EU1100,00'), ':62F:', ':62F:C300115EU1130,00'), line: 4, start: 13, end: 15 },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':60F:', ':60F:C300114EUR100.00'), line: 4, start: 16, end: 21, message: /decimal point/ },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':60F:', ':60F:C300114EUR100'), line: 4, message: /no decimal comma/ },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:C300115EUR'), line: 9, message: /is missing/ },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:C300115EUR1.300,00'), line: 9, message: /is not a number/ },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50.00NTRFNONREF//BR1'), line: 5, start: 16, end: 20 },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50NTRFNONREF//BR1'), line: 5, start: 16, end: 17 },
  { code: 'AMOUNT_FORMAT', severity: 'error', basis: 'mt940-format', input: swap(swap(b(), ':61:', ':61:3001150115C,50NTRFNONREF//BR1'), ':62F:', ':62F:C300115EUR80,50'), line: 5, message: /no digit before the comma/ },
  { code: 'ENTRY_VALUE_DATE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3013150115C50,00NTRFNONREF//BR1'), line: 5, start: 5, end: 10, message: /not a real date/ },
  { code: 'ENTRY_VALUE_DATE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:C50,00NTRFNONREF//BR1'), line: 5, message: /could not be read/ },
  { code: 'ENTRY_MARK', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115X50,00NTRFNONREF//BR1'), line: 5, start: 15, end: 16 },
  { code: 'ENTRY_AMOUNT', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115CNTRFNONREF//BR1'), line: 5, start: 16, end: 16 },
  { code: 'ENTRY_TYPE_CODE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50,00'), line: 5, message: /could not be read/ },
  { code: 'ENTRY_TYPE_CODE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50,00ntrfNONREF//BR1'), line: 5, start: 21, end: 24, message: /is not a capital letter/ },
  { code: 'ENTRY_DATE', severity: 'error', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001151315C50,00NTRFNONREF//BR1'), line: 5, start: 11, end: 14 },
  { code: 'ENTRY_DATE_YEAR_INFERRED', severity: 'info', basis: 'tool', input: swap(b(), ':61:', ':61:3001021231C50,00NTRFNONREF//BR1'), line: 5, start: 11, end: 14, message: /read as 2029-12-31/ },
  { code: 'ENTRY_DATE_BLANK', severity: 'info', basis: 'tool', input: swap(b(), ':61:', ':61:300115  C50,00NTRFNONREF//BR1'), line: 5, start: 11, end: 12 },
  { code: 'TYPE_CODE_LETTER', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50,00XTRFNONREF//BR1'), line: 5, start: 21, end: 24 },
  { code: 'TYPE_CODE_SWIFT', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50,00STRFNONREF//BR1'), line: 5 },
  { code: 'ENTRY_REFERENCE_MISSING', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115C50,00NTRF//BR1'), line: 5 },
  { code: 'FUNDS_CODE_MISMATCH', severity: 'warning', basis: 'mt940-format', input: swap(b(), ':61:', ':61:3001150115CD50,00NTRFNONREF//BR1'), line: 5, start: 16, end: 16 },
  { code: 'BALANCE_NOT_CHECKED', severity: 'info', basis: 'tool', input: drop(b(), ':62F:'), line: 1, message: /no closing balance/ },
  { code: 'BALANCE_NOT_CHECKED', severity: 'info', basis: 'tool', input: drop(b(), ':60F:'), line: 1, message: /no opening balance/ },
  { code: 'BALANCE_NOT_CHECKED', severity: 'info', basis: 'tool', input: swap(b(), ':60F:', ':60F:X300114EUR100,00'), line: 1, message: /a balance could not be read/ },
  { code: 'BALANCE_NOT_CHECKED', severity: 'info', basis: 'tool', input: swap(b(), ':61:', ':61:3001150115X50,00NTRFNONREF//BR1'), line: 1, message: /1 statement line could not be read/ },
  { code: 'BALANCE_NOT_CHECKED', severity: 'info', basis: 'tool', input: drop(drop(m(), ':90D:'), ':90C:'), line: 1, message: /carries no balances/ },
  { code: 'BALANCE_CURRENCY_MISMATCH', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:C300115USD130,00'), line: 9, start: 13, end: 15 },
  { code: 'BALANCE_MISMATCH', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:C300115EUR130,01'), line: 9, start: 16, end: 21, message: /gives 130\.00 EUR, but the closing balance \(final\) says 130\.01\. The difference is -0\.01/ },
  { code: 'BALANCE_MISMATCH', severity: 'error', basis: 'mt940-format', input: swap(b(), ':62F:', ':62F:D300115EUR130,00'), line: 9, message: /says -130\.00\. The difference is 260\.00/ },
  { code: 'CURRENCY_MISMATCH', severity: 'warning', basis: 'mt940-format', input: before(b(), '-', ':64:C300115USD130,00'), line: 10 },
  { code: 'CURRENCY_MISMATCH', severity: 'warning', basis: 'mt940-format', input: before(b(), '-', ':65:C300116GBP130,00'), line: 10 },
  { code: 'ENTRY_TOTAL_MISMATCH', severity: 'error', basis: 'mt940-format', input: swap(m(), ':90D:', ':90D:2EUR20,51'), line: 9, message: /says 2 debit entries totalling 20\.51 EUR, but the message contains 2 totalling 20\.50/ },
  { code: 'ENTRY_TOTAL_MISMATCH', severity: 'error', basis: 'mt940-format', input: swap(m(), ':90C:', ':90C:2EUR50,00'), line: 10 },
  { code: 'ENTRY_TOTAL_MISMATCH', severity: 'warning', basis: 'tool', input: swap(swap(m(), ':61:', ':61:3001150115RD50,00NTRFNONREF//BR1'), ':90C:', ':90C:0EUR0,'), line: 10, message: /reversals/ },
  { code: 'STATEMENT_SUM_MISMATCH', severity: 'warning', basis: 'bank-practice', input: before(b(), '-', ':86:/NAME/Example Trading//SUM/1/1/20,00/55,00/'), line: 10 },
  { code: 'PAGES_INCOMPLETE', severity: 'info', basis: 'tool', input: swap(b(), ':60F:', ':60M:C300114EUR100,00'), line: 4, message: /earlier pages are not in this file/ },
  { code: 'PAGES_INCOMPLETE', severity: 'info', basis: 'tool', input: swap(b(), ':62F:', ':62M:C300115EUR130,00'), line: 9, message: /more pages of the statement should follow/ },
];

function twoPages(first: string[], second: string[]): string[] {
  return [...first, ...second];
}
const page1 = (): string[] => swap(b(), ':62F:', ':62M:C300115EUR130,00');
const page2 = (opening: string, closing: string = ':62F:C300115EUR130,00'): string[] => [':20:REF1B', ':25:DE00999999990000012345', ':28C:1/2', opening, closing, '-'];

RULES.push(
  { code: 'PAGE_CHAIN_MISMATCH', severity: 'warning', basis: 'mt940-format', input: twoPages(page1(), page2(':60M:C300115EUR129,00', ':62F:C300115EUR129,00')), line: 14, start: 16, end: 21 },
  { code: 'PAGE_CHAIN_MISMATCH', severity: 'warning', basis: 'mt940-format', input: twoPages(page1(), page2(':60M:D300115EUR130,00', ':62F:D300115EUR130,00')), line: 14 },
  { code: 'PAGE_SEQUENCE_BROKEN', severity: 'warning', basis: 'mt940-format', input: twoPages(page1(), page2(':60F:C300115EUR130,00')), line: 14, message: /another page should follow/ },
  { code: 'PAGE_SEQUENCE_BROKEN', severity: 'warning', basis: 'mt940-format', input: twoPages(b(), page2(':60M:C300115EUR130,00')), line: 14, message: /closes with a final balance/ },
  { code: 'STATEMENT_CHAIN_GAP', severity: 'info', basis: 'tool', input: twoPages(b(), page2(':60F:C300116EUR140,00', ':62F:C300116EUR140,00')), line: 14 },
);

describe('MT940 validation: one failing case per rule', () => {
  RULES.forEach((rule, i) => {
    it(`${rule.code} #${i}`, () => {
      const result = check(rule.input);
      const matches = result.findings.filter((f) => f.code === rule.code);
      expect(matches.length, `findings: ${result.findings.map((f) => f.code).join(', ')}`).toBeGreaterThan(0);
      const f = rule.message ? (matches.find((x) => rule.message!.test(x.message)) ?? matches[0]!) : matches[0]!;
      expect(f.severity).toBe(rule.severity);
      expect(f.basis).toBe(rule.basis);
      if (rule.line !== undefined) expect(f.line).toBe(rule.line);
      if (rule.start !== undefined) expect([f.start, f.end]).toEqual([rule.start, rule.end]);
      if (rule.message) expect(f.message).toMatch(rule.message);
      expect(f.message.length).toBeGreaterThan(20);
      expect(f.fix.length).toBeGreaterThan(10);
      expect(result.noErrors).toBe(result.counts.error === 0);
    });
  });

  it('never raises an error on the strength of a single bank guide', () => {
    for (const rule of RULES) {
      for (const f of check(rule.input).findings) {
        if (f.basis === 'bank-practice') expect(f.severity, f.code).not.toBe('error');
        if (f.severity === 'error') expect(f.basis, f.code).toBe('mt940-format');
      }
    }
  });

  it('covers every code the validator can produce', () => {
    const tested = new Set(RULES.map((r) => r.code));
    expect([...tested].sort()).toEqual([
      'AMOUNT_FORMAT', 'BALANCE_CURRENCY', 'BALANCE_CURRENCY_MISMATCH', 'BALANCE_DATE', 'BALANCE_DATE_ZERO', 'BALANCE_MARK', 'BALANCE_MISMATCH',
      'BALANCE_NOT_CHECKED', 'CURRENCY_MISMATCH', 'DATE_TIME_FORMAT', 'DUPLICATE_TAG', 'EMPTY_FILE', 'EMPTY_MESSAGE', 'ENCODING_DAMAGED',
      'ENTRY_AMOUNT', 'ENTRY_DATE', 'ENTRY_DATE_BLANK', 'ENTRY_DATE_YEAR_INFERRED', 'ENTRY_MARK', 'ENTRY_REFERENCE_MISSING', 'ENTRY_TOTAL_FORMAT',
      'ENTRY_TOTAL_MISMATCH', 'ENTRY_TYPE_CODE', 'ENTRY_VALUE_DATE', 'ENVELOPE_MALFORMED', 'ENVELOPE_NOT_CHECKED', 'ENVELOPE_UNCLOSED', 'FIELD_EMPTY',
      'FLOOR_LIMIT_FORMAT', 'FUNDS_CODE_MISMATCH', 'INFORMATION_LENGTH', 'INFORMATION_POSITION', 'INFORMATION_REPEATED', 'LINE_STARTS_WITH_RESERVED',
      'LONGER_THAN_NOMINAL', 'MISSING_TAG', 'NON_SWIFT_CHARACTER', 'NO_TAGS_FOUND', 'PAGES_INCOMPLETE', 'PAGE_CHAIN_MISMATCH', 'PAGE_SEQUENCE_BROKEN',
      'REFERENCE_SLASHES', 'STATEMENT_CHAIN_GAP', 'STATEMENT_NUMBER_FORMAT', 'STATEMENT_SUM_MISMATCH', 'SUPPLEMENTARY_DETAILS_LINES', 'TAG_NOT_EXPECTED',
      'TAG_ORDER', 'TYPE_CODE_LETTER', 'TYPE_CODE_SWIFT', 'UNKNOWN_TAG', 'UNRECOGNISED_LINE',
    ]);
  });
});

describe('MT940 validation: passing counterparts and tolerance', () => {
  const clean = (input: string[] | string, allowed: string[] = []): void => {
    const r = check(input);
    expect(r.findings.filter((f) => !allowed.includes(f.code)).map((f) => `${f.code}@${f.line}`)).toEqual([]);
  };

  it('accepts the documented variations without a finding', () => {
    clean(swap(b(), ':28C:', ':28C:0'));
    clean(swap(b(), ':28C:', ':28C:00000'));
    clean(swap(b(), ':28C:', ':28C:235/1'));
    clean(swap(b(), ':20:', ':20:A/B-C 1234567890'));
    clean(before(b(), ':25:', ':21:NONREF'));
    clean(swap(b(), ':25:', ':25:EXMPDEFF/DE00999999990000012345'));
    clean(swap(b(), ':25:', [':25P:DE00999999990000012345', 'EXMPDEFFXXX']));
    // Trailing comma, funds code R for EUR, S and F type codes, no entry date, no bank reference.
    clean(swap(swap(b(), ':60F:', ':60F:C300114EUR100,'), ':62F:', ':62F:C300115EUR130,'));
    clean(swap(b(), ':61:', ':61:3001150115CR50,00NTRFNONREF//BR1'));
    clean(swap(b(), ':61:', ':61:3001150115C50,00S103NONREF//BR1'));
    clean(swap(b(), ':61:', ':61:3001150115C50,00F050NONREF//BR1'));
    clean(swap(b(), ':61:', ':61:300115C50,00NTRFNONREF'));
    clean(swap(b(), ':61:', [':61:3001150115C50,00NTRFNONREF//BR1', '/OCMT/USD55,00//CHGS/EUR1,00/']));
    // Six lines of 65 characters is the nominal maximum of :86:.
    clean(swap(b(), ':86:', [`:86:${'x'.repeat(65)}`, 'x'.repeat(65), '3', '4', '5', '6']));
    // Balances after the closing balance, and a statement-level :86: at the very end.
    clean(before(b(), '-', [':64:C300115EUR130,00', ':65:C300116EUR130,00', ':65:C300117EUR130,00', ':86:Statement note']));
    clean(before(b(), '-', ':86:/NAME/Example Trading//SUM/1/1/20,00/50,00/'));
    // MT942 with two floor limits and only one of the totals.
    clean(swap(m(), ':34F:', [':34F:EURD0,', ':34F:EURC0,']));
    clean(drop(m(), ':90C:'));
    // A debit balance and an entry that takes it through zero.
    clean([':20:R', ':25:A', ':28C:1', ':60F:D300114EUR10,00', ':61:300115C25,00NTRFNONREF', ':62F:C300115EUR15,00']);
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR0,', ':62F:C300114EUR0,']);
  });

  it('checks the arithmetic with reversals, three decimals, no decimals and very large amounts', () => {
    // RC reduces, RD increases: 100 - 30 + 5 = 75.
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR100,00', ':61:300115RC30,00NTRFNONREF', ':61:300115RD5,00NTRFNONREF', ':62F:C300115EUR75,00']);
    const wrongSign = check([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR100,00', ':61:300115RC30,00NTRFNONREF', ':61:300115RD5,00NTRFNONREF', ':62F:C300115EUR125,00']);
    expect(find(wrongSign, 'BALANCE_MISMATCH').message).toMatch(/plus credits 5\.00 minus debits 30\.00 gives 75\.00 EUR/);
    // Three decimals (for example KWD) and none (for example JPY).
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114KWD1,500', ':61:300115D0,125NTRFNONREF', ':61:300115C10,NTRFNONREF', ':62F:C300115KWD11,375']);
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114JPY1000,', ':61:300115DY250,NTRFNONREF', ':62F:C300115JPY750,']);
    // Sums beyond 2^53 hundredths stay exact.
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR99999999999999,99', ':61:300115C99999999999999,99NTRFNONREF', ':61:300115C0,02NTRFNONREF', ':62F:C300115EUR200000000000000,00'], ['LONGER_THAN_NOMINAL']);
    const offByACent = check([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR99999999999999,99', ':61:300115C99999999999999,99NTRFNONREF', ':62F:C300115EUR199999999999999,99']);
    expect(find(offByACent, 'BALANCE_MISMATCH').message).toMatch(/The difference is -0\.01/);
    // 0.1 + 0.2 is exactly 0.3 here.
    clean([':20:R', ':25:A', ':28C:1', ':60F:C300114EUR0,10', ':61:300115C0,20NTRFNONREF', ':62F:C300115EUR0,30']);
  });

  it('checks each page of a multi-page statement and the chain between pages', () => {
    const ok = check(twoPages(page1(), page2(':60M:C300115EUR130,00')));
    expect(ok.findings).toEqual([]);
    expect(ok.summary.balanceChecks).toEqual({ passed: 2, failed: 0, notCheckable: 0 });
    // Consecutive statements whose balances connect give no finding.
    expect(check(twoPages(b(), page2(':60F:C300115EUR130,00'))).findings).toEqual([]);
    // Another account in between does not break the chain.
    const other = [':20:O', ':25:OTHER', ':28C:9', ':60F:C300101USD5,00', ':62F:C300101USD5,00', '-'];
    expect(check([...page1(), ...other, ...page2(':60M:C300115EUR130,00')]).findings).toEqual([]);
    // A page on its own: its arithmetic is still checked.
    const alone = check(swap(swap(b(), ':60F:', ':60M:C300114EUR100,00'), ':62F:', ':62M:C300115EUR131,00'));
    expect(codes(alone).sort()).toEqual(['BALANCE_MISMATCH', 'PAGES_INCOMPLETE', 'PAGES_INCOMPLETE']);
  });

  it('skips the MT942 totals check when entries are unreadable and the /SUM/ check when it cannot apply', () => {
    const r = check(swap(m(), ':61:', ':61:3001150115X50,00NTRFNONREF//BR1'));
    expect(codes(r).sort()).toEqual(['BALANCE_NOT_CHECKED', 'ENTRY_MARK']);
    expect(r.summary.statements[0]!.balanceCheck).toBe('not-checkable');
    // /SUM/ with reversals present, or not in the four-part form: no comparison.
    expect(codes(check(before(swap(b(), ':61:', ':61:3001150115RD50,00NTRFNONREF//BR1'), '-', ':86:/SUM/9/9/1,00/1,00/')))).toEqual([]);
    expect(codes(check(before(b(), '-', ':86:/SUM/9/9/')))).toEqual([]);
  });

  it('reports a repeated problem once, with a count', () => {
    const lines = swap(b(), ':86:', ':86:M\u00fcller');
    const r = check(swap(lines, ':86:Text two', ':86:Gr\u00fc\u00dfe'));
    const notes = r.findings.filter((f) => f.code === 'NON_SWIFT_CHARACTER');
    expect(notes.length).toBe(1);
    expect(notes[0]!.line).toBe(6);
    expect(notes[0]!.message).toMatch(/The same applies in 1 other place/);
  });

  it('sorts findings by severity and then by line', () => {
    const r = validateMt940(mt940SampleWithErrors());
    const order = { error: 0, warning: 1, info: 2 };
    for (let i = 1; i < r.findings.length; i++) {
      const a = r.findings[i - 1]!;
      const c = r.findings[i]!;
      expect(order[a.severity] < order[c.severity] || (a.severity === c.severity && (a.line ?? 0) <= (c.line ?? 0))).toBe(true);
    }
  });
});

describe('MT940 summary and verdict', () => {
  it('summarises the plain sample', () => {
    const s = validateMt940(mt940SampleClean()).summary;
    expect(s).toMatchObject({
      lineEnding: 'CRLF',
      lineCount: 27,
      hasEnvelope: false,
      statementCount: 2,
      mt940Count: 2,
      mt942Count: 0,
      accounts: ['DE00999999990000012345'],
      currencies: ['EUR'],
      transactionCount: 6,
      creditCount: 2,
      debitCount: 4,
      reversalCount: 1,
      firstValueDate: '2030-01-15',
      lastValueDate: '2030-01-18',
      totals: [{ currency: 'EUR', entryCount: 6, totalCredits: '2500.00', totalDebits: '2250.00' }],
    });
    expect(s.statements[0]).toMatchObject({
      index: 0,
      line: 1,
      messageType: '940',
      reference: 'STMT2030011501',
      account: 'DE00999999990000012345',
      statementNumber: '15',
      sequenceNumber: '1',
      currency: 'EUR',
      opening: { tag: '60F', kind: 'F', mark: 'C', date: '2030-01-14', currency: 'EUR', signedAmount: '1250.00' },
      closing: { tag: '62F', date: '2030-01-16', signedAmount: '3087.50' },
      available: { tag: '64', signedAmount: '3087.50' },
      forward: [],
      entryCount: 3,
      creditCount: 1,
      debitCount: 2,
      reversalCount: 0,
      unreadableCount: 0,
      totalCredits: '2000.00',
      totalDebits: '162.50',
      netMovement: '1837.50',
      firstValueDate: '2030-01-15',
      lastValueDate: '2030-01-16',
      balanceCheck: 'passed',
      balanceDifference: '',
      information: '',
    });
    expect(s.statements[1]).toMatchObject({ totalCredits: '500.00', totalDebits: '2087.50', netMovement: '-1587.50', reversalCount: 1 });
  });

  it('keeps currencies apart and shows a debit balance as negative', () => {
    const r = check([
      ':20:A', ':25:ACC1', ':28C:1', ':60F:D300114EUR10,00', ':61:300115C4,00NTRFNONREF', ':62F:D300115EUR6,00', '-',
      ':20:B', ':25:ACC2', ':28C:1', ':60F:C000000USD0,', ':61:300115C7,50NTRFNONREF', ':61:300115XX', ':62F:C300115USD7,50', '-',
    ]);
    expect(r.summary.accounts).toEqual(['ACC1', 'ACC2']);
    expect(r.summary.currencies).toEqual(['EUR', 'USD']);
    expect(r.summary.totals).toEqual([
      { currency: 'EUR', entryCount: 1, totalCredits: '4.00', totalDebits: '0' },
      { currency: 'USD', entryCount: 2, totalCredits: '7.50', totalDebits: '0' },
    ]);
    expect(r.summary.statements[0]!.opening).toMatchObject({ mark: 'D', signedAmount: '-10.00' });
    expect(r.summary.statements[0]!.closing!.signedAmount).toBe('-6.00');
    expect(r.summary.statements[1]!.opening!.date).toBe('');
    expect(r.summary.statements[1]).toMatchObject({ unreadableCount: 1, balanceCheck: 'not-checkable', entryCount: 2, creditCount: 1 });
    expect(r.summary.statements[1]!.balanceCheckNote).toMatch(/could not be read/);
    expect(r.summary.balanceChecks).toEqual({ passed: 1, failed: 0, notCheckable: 1 });
  });

  it('words the verdict without claiming compliance or completeness', () => {
    const none = { error: 0, warning: 0, info: 0 };
    expect(mt940VerdictText(none)).toMatch(/^No errors found\. This is a reading aid, not validation against the SWIFT standard\./);
    expect(mt940VerdictText({ ...none, warning: 2 })).toMatch(/^No errors found, with 2 warnings to review\./);
    expect(mt940VerdictText({ error: 1, warning: 1, info: 0 })).toMatch(/^1 error found and 1 warning\./);
    expect(mt940VerdictText(none, { statementCount: 3, balanceChecks: { passed: 1, failed: 1, notCheckable: 1 } })).toMatch(/Of 3 messages, 1 adds up, 1 does not add up, 1 could not be checked\./);
    expect(mt940VerdictText(none, { statementCount: 2, balanceChecks: { passed: 2, failed: 0, notCheckable: 0 } })).toMatch(/Of 2 messages, 2 add up\./);
    for (const v of [validateMt940(mt940SampleClean()).verdict, validateMt940(mt940SampleWithErrors()).verdict, validateMt940('').verdict]) {
      expect(v).not.toMatch(/compliant|valid file|is correct|will accept/i);
      expect(v).toMatch(/does not show that no transaction is missing/);
    }
  });
});

describe('MT940 table and CSV', () => {
  it('gives one row per :61: with the fields the table needs', () => {
    const rows = mt940ToRows(parseMt940(mt940SampleEnvelope()));
    expect(rows.length).toBe(4);
    expect(rows[0]).toMatchObject({
      line: 6,
      statementIndex: 0,
      messageType: '940',
      account: 'DE00999999990000054321',
      statementNumber: '1',
      sequenceNumber: '1',
      currency: 'EUR',
      valueDate: '2030-01-02',
      entryDate: '2029-12-31',
      entryDateYearInferred: true,
      mark: 'D',
      direction: 'debit',
      reversal: false,
      fundsCode: '',
      amount: '1234.56',
      signedAmount: '-1234.56',
      typeCode: 'NTRF',
      typeCodeMeaning: 'Transfer',
      customerReference: 'NONREF',
      bankReference: 'B2030010200001',
      supplementaryDetails: '',
      informationLayout: 'german',
    });
    expect(rows[0]!.information.split('\n').length).toBe(3);
    expect(rows[0]!.raw.split('\n')[0]).toBe(':61:3001021231D1234,56NTRFNONREF//B2030010200001');
    expect(rows[0]!.raw.split('\n')[1]).toMatch(/^:86:166\?00SEPA/);
    expect(rows[1]).toMatchObject({ direction: 'credit', signedAmount: '250.00', informationLayout: 'codewords', supplementaryDetails: '/OCMT/USD275,00//CHGS/EUR1,20/' });
    expect(rows[2]).toMatchObject({ mark: 'RD', direction: 'credit', reversal: true, signedAmount: '1234.56', statementIndex: 1, sequenceNumber: '2' });
    expect(rows[3]).toMatchObject({ informationLayout: 'free', information: 'Quarterly account charges', parts: [], entryDate: '2030-01-03' });
    // Unreadable lines still give a row.
    const broken = mt940ToRows(parseMt940(text(swap(b(), ':61:', ':61:30011X'))));
    expect(broken[0]).toMatchObject({ valueDate: '30011X', entryDate: '', entryDateYearInferred: false, mark: '', direction: '', amount: '', signedAmount: '', information: 'Text one' });
    expect(mt940ToRows(parseMt940(mt942SampleClean())).map((r) => [r.messageType, r.currency, r.informationLayout])).toEqual([
      ['942', 'EUR', 'free'],
      ['942', 'EUR', 'free'],
      ['942', 'EUR', ''],
    ]);
  });

  it('maps structured parts to columns and never guesses a counterparty', () => {
    const rows = mt940ToRows(parseMt940(mt940SampleEnvelope()));
    const col = (cells: string[], name: (typeof MT940_CSV_COLUMNS)[number]): string => cells[MT940_CSV_COLUMNS.indexOf(name)]!;
    const german = mt940RowToCsvCells(rows[0]!, false);
    expect(german.length).toBe(MT940_CSV_COLUMNS.length);
    expect(col(german, 'Information Layout')).toBe('German structured (?NN)');
    expect(col(german, 'Booking Text')).toBe('SEPA-UEBERWEISUNG');
    expect(col(german, 'Remittance Information')).toBe('Invoice 2030-17 and 2030-18');
    expect(col(german, 'End-to-End Reference')).toBe('E2E-0001');
    expect(col(german, 'Counterparty Name')).toBe('Example Supplies GmbH');
    expect(col(german, 'Counterparty Account')).toBe('DE00999999990000099999');
    expect(col(german, 'Counterparty Bank')).toBe('EXMPDEFFXXX');
    expect(col(german, 'Other Information Parts')).toBe('gvc=166; primanota=9315');
    expect(col(german, 'Statement Number')).toBe('1/1');
    expect(col(german, 'Credit/Debit')).toBe('debit');
    expect(col(german, 'Signed Amount')).toBe('-1234.56');
    expect(col(german, 'Line')).toBe('6');

    const words = mt940RowToCsvCells(rows[1]!, false);
    expect(col(words, 'Information Layout')).toBe('Code words (/CODE/)');
    expect(col(words, 'End-to-End Reference')).toBe('E2E-778899');
    expect(col(words, 'Remittance Information')).toBe('USTD//Order 5566');
    // The code-word layout is bank-specific: no name or account column is filled from it.
    expect(col(words, 'Counterparty Name')).toBe('');
    expect(col(words, 'Counterparty Account')).toBe('');
    expect(col(words, 'Counterparty Bank')).toBe('');
    expect(col(words, 'Other Information Parts')).toBe('CNTP=XX00FAKE0000001234/EXMPGB00/Example Imports Ltd/London');

    const free = mt940RowToCsvCells(rows[3]!, false);
    expect(col(free, 'Information Layout')).toBe('Free text');
    for (const name of ['Booking Text', 'Remittance Information', 'End-to-End Reference', 'Mandate Reference', 'Creditor Identifier', 'Counterparty Name', 'Counterparty Account', 'Counterparty Bank', 'Other Information Parts'] as const) {
      expect(col(free, name), name).toBe('');
    }
    expect(col(mt940RowToCsvCells(rows[2]!, false), 'Reversal')).toBe('yes');
    expect(col(free, 'Reversal')).toBe('');
  });

  it('masks accounts when asked, including IBAN-shaped text in the narrative', () => {
    const rows = mt940ToRows(parseMt940(mt940SampleEnvelope()));
    const col = (cells: string[], name: (typeof MT940_CSV_COLUMNS)[number]): string => cells[MT940_CSV_COLUMNS.indexOf(name)]!;
    const masked = mt940RowToCsvCells(rows[0]!, true);
    expect(col(masked, 'Account')).toBe('******************4321');
    expect(col(masked, 'Counterparty Account')).toBe('******************9999');
    expect(col(masked, 'Information (:86:)').replace(/\n/g, '')).not.toContain('DE00999999990000099999');
    expect(col(masked, 'Information (:86:)')).toContain('?31******************9999');
    expect(mt940ToCsv(rows, { maskAccounts: true }).replace(/[\r\n]/g, '')).not.toContain('0000099999');
    expect(mt940ToCsv(rows, { maskAccounts: true })).not.toMatch(/DE00999999990000054321|DE00999999990000099999|XX00FAKE0000001234/);
    expect(mt940ToCsv(rows)).toMatch(/DE00999999990000054321/);
    expect(maskIbansInText('pay XX00FAKE0000001234 now, ref AB12 and NONREF')).toBe('pay **************1234 now, ref AB12 and NONREF');
  });

  it('writes CSV that reads back, with formula cells neutralised and signed amounts left as numbers', () => {
    const lines = swap(swap(b(), ':86:', [':86:=HYPERLINK("http://example.invalid")', '+second, "quoted"']), ':61:', ':61:3001150115C50,00NTRF@SUM(A1)//-BR1');
    const parsed = parseMt940(text(lines));
    const csv = mt940ToCsv(parsed);
    const back = parseDelimited(csv, ',');
    expect(back.unterminatedQuote).toBe(false);
    expect(back.rows.length).toBe(3);
    expect(back.rows[0]).toEqual([...MT940_CSV_COLUMNS]);
    const col = (row: number, name: (typeof MT940_CSV_COLUMNS)[number]): string => back.rows[row]![MT940_CSV_COLUMNS.indexOf(name)]!;
    expect(col(1, 'Information (:86:)')).toBe('\'=HYPERLINK("http://example.invalid")\n+second, "quoted"');
    expect(col(1, 'Customer Reference')).toBe("'@SUM(A1)");
    expect(col(1, 'Bank Reference')).toBe("'-BR1");
    expect(col(1, 'Signed Amount')).toBe('50.00');
    expect(col(2, 'Signed Amount')).toBe('-20.00');
    expect(col(2, 'Amount')).toBe('20.00');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(mt940ToCsv(parsed, { neutraliseFormulas: false })).toContain('"=HYPERLINK(');
    expect(mt940ToCsv(parsed, { header: false }).startsWith('DE00999999990000012345,')).toBe(true);
  });

  it('offers delimiter, decimal separator and line-join options', () => {
    const parsed = parseMt940(mt940SampleClean());
    const semi = parseDelimited(mt940ToCsv(parsed, { delimiter: ';', decimalSeparator: ',', lineJoin: ' ', eol: '\n' }), ';');
    expect(semi.rows.length).toBe(7);
    const col = (row: number, name: (typeof MT940_CSV_COLUMNS)[number]): string => semi.rows[row]![MT940_CSV_COLUMNS.indexOf(name)]!;
    expect(col(1, 'Amount')).toBe('150,00');
    expect(col(1, 'Signed Amount')).toBe('-150,00');
    expect(col(2, 'Information (:86:)')).toBe('Example Customer One order 4711');
    expect(col(4, 'Reversal')).toBe('yes');
    expect(col(6, 'Entry Date (year inferred)')).toBe('');
    // A decimal comma in a comma-separated file is quoted, so the columns stay aligned.
    const comma = parseDelimited(mt940ToCsv(parsed, { decimalSeparator: ',' }), ',');
    expect(comma.rows.every((r) => r.length === MT940_CSV_COLUMNS.length)).toBe(true);
    expect(comma.rows[1]![MT940_CSV_COLUMNS.indexOf('Signed Amount')]).toBe('-150,00');
    const tab = mt940ToCsv(parsed, { delimiter: '\t' }).split('\r\n');
    expect(tab.length).toBe(8);
    expect(tab.slice(0, 7).every((l) => l.split('\t').length === MT940_CSV_COLUMNS.length)).toBe(true);
    expect(tab[2]).toContain('Example Customer One order 4711');
    expect(mt940ToCsv(parsed, { lineJoin: '' })).toContain('Example Customer Oneorder 4711');
    expect(mt940ToCsv(parseMt940(''))).toBe(MT940_CSV_COLUMNS.join(',') + '\r\n');
  });
});

describe('MT940 large and hostile input', () => {
  it('handles a file with 400 statements and 40,000 transactions', () => {
    const lines: string[] = [];
    let balance = 0n;
    for (let s = 0; s < 400; s++) {
      lines.push(`:20:S${s}`, ':25:DE00999999990000012345', `:28C:${s + 1}/1`, `:60F:C300101EUR${balance / 100n},${String(balance % 100n).padStart(2, '0')}`);
      for (let i = 0; i < 100; i++) {
        const cents = BigInt(100 + ((s * 100 + i) % 9973));
        balance += cents;
        lines.push(`:61:3001010101C${cents / 100n},${String(cents % 100n).padStart(2, '0')}NTRFREF${i}//B${s}-${i}`, `:86:166?00TRANSFER?20SVWZ+Invoice ${i}?32Example Payer ${i}`);
      }
      lines.push(`:62F:C300101EUR${balance / 100n},${String(balance % 100n).padStart(2, '0')}`, '-');
    }
    const input = lines.join('\r\n');
    const started = Date.now();
    const result = validateMt940(input);
    const csv = mt940ToCsv(parseMt940(input));
    const elapsed = Date.now() - started;
    expect(result.findings).toEqual([]);
    expect(result.summary.transactionCount).toBe(40_000);
    expect(result.summary.balanceChecks.passed).toBe(400);
    expect(result.summary.totals[0]!.totalCredits).toBe(`${balance / 100n}.${String(balance % 100n).padStart(2, '0')}`);
    expect(csv.split('\r\n').length).toBe(40_002);
    expect(elapsed).toBeLessThan(10_000);
  });

  it('never throws, whatever it is given', () => {
    let seed = 12345;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const alphabet = [':', '6', '1', '8', '2', '0', 'C', 'D', 'R', ',', '.', '/', '?', '{', '}', '-', '$', '\r', '\n', ' ', 'N', 'F', 'M', '4', '5', '\u0000', '\uFFFD', '\u00fc', '+', 'E', 'U'];
    const hostile: string[] = [
      '',
      '\uFEFF',
      '\n\n\n',
      '-',
      '$',
      '-}',
      '{',
      '}',
      '{4:',
      '{4:-}',
      '{1:{2:{3:{4:{5:',
      '{4:'.repeat(5000),
      '-}'.repeat(5000),
      '{1:}'.repeat(5000) + '{4:\n:20:X\n-}',
      '{'.repeat(100_000),
      ':'.repeat(100_000),
      ':20:'.repeat(20_000),
      ':20:\n'.repeat(20_000),
      ':61:\n:86:\n'.repeat(5000),
      ':61:' + '9'.repeat(100_000),
      ':61:300115C' + '1'.repeat(5000) + ',' + '1'.repeat(5000) + 'NTRFX',
      ':86:' + '?20'.repeat(50_000),
      ':86:166' + '?20EREF+'.repeat(20_000),
      ':86:' + '/EREF/'.repeat(50_000),
      ':86:/EREF' + '/'.repeat(100_000),
      ':60F:\n:62F:',
      ':60F:C\n:62F:D',
      ':60F:C300101EUR1,\n:61:\n:62F:C300101EUR1,',
      ':28C:/\n:34F:\n:13D:\n:90D:\n:90C:\n:64:\n:65:\n:25P:',
      ':20:A\n:60F:C300101EUR' + '9'.repeat(400) + ',99\n:61:300101C' + '9'.repeat(400) + ',99NTRFX\n:62F:C300101EUR1,',
      ':86:/SUM/1/2/3/4/\n:86:/SUM/////',
      '\u0000\u0001\u0002',
      'x'.repeat(1_000_000),
    ];
    for (let i = 0; i < 300; i++) {
      let s = '';
      const length = rnd(400);
      for (let j = 0; j < length; j++) s += alphabet[rnd(alphabet.length)];
      hostile.push(s);
    }
    // Mutations of a real file: cut anywhere, and with characters replaced.
    const sample = mt940SampleEnvelope() + mt940SampleClean() + mt942SampleClean();
    for (let i = 0; i < 200; i++) {
      const cut = rnd(sample.length);
      hostile.push(sample.slice(0, cut));
      hostile.push(sample.slice(0, cut) + alphabet[rnd(alphabet.length)] + sample.slice(cut + 1));
    }
    for (const input of hostile) {
      expect(() => {
        const parsed = parseMt940(input);
        const result = validateMt940(parsed);
        expect(result.counts.error + result.counts.warning + result.counts.info).toBe(result.findings.length);
        mt940ToCsv(parsed, { maskAccounts: true, lineJoin: ' ', decimalSeparator: ',' });
        JSON.stringify(result.summary);
      }, JSON.stringify(input.slice(0, 80))).not.toThrow();
    }
    // Not even for values that are not strings.
    for (const input of [null, undefined, 42, {}, []] as unknown as string[]) {
      expect(() => validateMt940(parseMt940(input))).not.toThrow();
      expect(validateMt940(parseMt940(input)).findings.map((f) => f.code)).toEqual(['EMPTY_FILE']);
    }
  });
});
