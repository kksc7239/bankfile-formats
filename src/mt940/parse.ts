/**
 * Tolerant MT940 / MT942 reader.
 *
 * parseMt940 never throws. It accepts files with or without SWIFT envelope
 * blocks, any line ending, several messages per file (separated by "-", "$",
 * "-}" or simply by the next ":20:"), and keeps the line and column of
 * everything it reads. Field contents are interpreted as far as they follow
 * the grammar in fields.ts; whatever does not is kept raw for the validator
 * to report.
 */

import type { CalendarDate } from '../nacha/format.js';
import type { LineEnding } from '../nacha/types.js';
import { getMt940Mark, type Mt940Mark } from './codes.js';
import type { Mt940MessageType } from './fields.js';
import { makeMt940Finding } from './findings.js';
import { inferEntryDate, negateDecimal, parseMt940Amount, parseMt940Date } from './format.js';
import { parseMt940Information, parseSupplementaryDetails } from './information.js';
import type {
  Mt940Balance,
  Mt940DateTime,
  Mt940Entry,
  Mt940EntryTotal,
  Mt940Envelope,
  Mt940Field,
  Mt940Finding,
  Mt940FloorLimit,
  Mt940Information,
  Mt940Line,
  Mt940Span,
  Mt940Statement,
  ParsedMt940File,
} from './types.js';

export interface Mt940PhysicalLines {
  readonly lines: string[];
  readonly lineEnding: LineEnding;
  readonly hadByteOrderMark: boolean;
}

/** Split text into physical lines on CRLF, LF or CR, and say which was used. */
export function splitMt940Lines(input: string): Mt940PhysicalLines {
  let text = input;
  let hadByteOrderMark = false;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    hadByteOrderMark = true;
  }
  if (text.length === 0) return { lines: [], lineEnding: 'none', hadByteOrderMark };
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  const lines: string[] = [];
  let lineStart = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      lines.push(text.slice(lineStart, i));
      if (text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else {
        cr++;
      }
      lineStart = i + 1;
    } else if (c === 10) {
      lines.push(text.slice(lineStart, i));
      lf++;
      lineStart = i + 1;
    }
  }
  if (lineStart < text.length) lines.push(text.slice(lineStart));
  const kinds = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0);
  const lineEnding: LineEnding = kinds > 1 ? 'mixed' : crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : cr > 0 ? 'CR' : 'none';
  return { lines, lineEnding, hadByteOrderMark };
}

const TAG = /^:(\d{2}[A-Za-z]?):/;

interface MutableField {
  tag: string;
  line: number;
  lines: Mt940Line[];
}

interface RawMessage {
  fields: MutableField[];
  envelope: Mt940Envelope | null;
  closedBy: Mt940Statement['closedBy'] | null;
}

function span(line: number, base: number, from: number, to: number): Mt940Span {
  // from/to are 0-based offsets into the text, `to` exclusive.
  return { line, start: base + from, end: base + Math.max(from, to - 1) };
}

function signed(mark: string, amount: string | null): string | null {
  if (amount === null) return null;
  if (mark === 'C') return amount;
  if (mark === 'D') return negateDecimal(amount);
  return null;
}

function finishField(f: MutableField): Mt940Field {
  return { tag: f.tag, line: f.line, lines: f.lines, value: f.lines.map((l) => l.text).join('\n') };
}

/** Read a balance field: 1!a6!n3!a15d. Tolerant of anything; sub-fields are taken by position. */
export function parseMt940Balance(field: Mt940Field): Mt940Balance {
  const first = field.lines[0] ?? { line: field.line, col: 1, text: '' };
  const t = first.text.trimEnd();
  const mark = t.slice(0, 1);
  const dateRaw = t.slice(1, 7);
  const currency = t.slice(7, 10);
  const amountRaw = t.slice(10);
  const amount = parseMt940Amount(amountRaw).value;
  const tagKind = field.tag.slice(2);
  return {
    field,
    tag: field.tag,
    kind: tagKind === 'F' || tagKind === 'M' ? tagKind : '',
    mark,
    dateRaw,
    date: parseMt940Date(dateRaw),
    zeroDate: dateRaw === '000000',
    currency,
    amountRaw,
    amount,
    signedAmount: signed(mark, amount),
    spans: {
      mark: span(first.line, first.col, 0, 1),
      date: span(first.line, first.col, 1, 7),
      currency: span(first.line, first.col, 7, 10),
      amount: span(first.line, first.col, 10, Math.max(11, t.length)),
    },
  };
}

/**
 * Read a :61: statement line: 6!n[4!n]2a[1!a]15d1!a3!c16x[//16x] and an
 * optional second line. The mark is read as an optional R, then C or D, then
 * an optional funds-code letter, so "CR" is a credit with funds code R and
 * "RC" is a reversal of a credit.
 */
export function parseMt940Entry(field: Mt940Field): Mt940Entry {
  const first = field.lines[0] ?? { line: field.line, col: 1, text: '' };
  const t = first.text.trimEnd();
  const spans: Record<string, Mt940Span> = {};
  const at = (key: string, from: number, to: number): void => {
    spans[key] = span(first.line, first.col, from, to);
  };

  let failedAt: Mt940Entry['failedAt'] = null;
  let p = 0;

  // 1. Value date
  const valueDateRaw = t.slice(0, 6);
  at('valueDate', 0, 6);
  const valueDate: CalendarDate | null = parseMt940Date(valueDateRaw);
  if (!/^\d{6}$/.test(valueDateRaw)) failedAt = 'valueDate';
  p = 6;

  // 2. Entry date: four digits, or (seen in practice) spaces in their place.
  let entryDateRaw = '';
  let entryDate: CalendarDate | null = null;
  let mark: Mt940Mark | '' = '';
  let fundsCode = '';
  let amountRaw = '';
  let typeCode = '';
  let rest = '';

  if (failedAt === null) {
    const digits = /^\d{4}/.exec(t.slice(p));
    const spaces = /^ +/.exec(t.slice(p));
    if (digits) {
      entryDateRaw = digits[0];
      at('entryDate', p, p + 4);
      p += 4;
      if (valueDate) entryDate = inferEntryDate(valueDate, entryDateRaw);
    } else if (spaces) {
      entryDateRaw = spaces[0];
      at('entryDate', p, p + spaces[0].length);
      p += spaces[0].length;
    }

    // 3. Mark, 4. funds code
    const m = /^(R?[CD])([A-Z](?=[\d,.]))?/.exec(t.slice(p));
    if (!m) {
      failedAt = 'mark';
      at('mark', p, Math.min(t.length, p + 2));
    } else {
      mark = m[1] as Mt940Mark;
      at('mark', p, p + m[1]!.length);
      p += m[1]!.length;
      if (m[2]) {
        fundsCode = m[2];
        at('fundsCode', p, p + 1);
        p += 1;
      }
    }
  }

  if (failedAt === null) {
    // 5. Amount
    const m = /^\d*[.,]?\d*/.exec(t.slice(p))!;
    amountRaw = m[0];
    at('amount', p, p + Math.max(1, amountRaw.length));
    if (amountRaw === '' || !/\d/.test(amountRaw)) failedAt = 'amount';
    p += amountRaw.length;
  }

  if (failedAt === null) {
    // 6. Transaction type identification code
    typeCode = t.slice(p, p + 4);
    at('typeCode', p, p + Math.max(1, typeCode.length));
    if (!/^[A-Za-z][A-Za-z0-9 ]{3}$/.test(typeCode)) failedAt = 'typeCode';
    p += typeCode.length;
  }

  let customerReference = '';
  let bankReference = '';
  let hasBankReference = false;
  if (failedAt === null) {
    // 7. Customer reference, 8. bank reference after "//"
    rest = t.slice(p);
    const slashes = rest.indexOf('//');
    if (slashes < 0) {
      customerReference = rest;
      at('customerReference', p, p + Math.max(1, rest.length));
    } else {
      customerReference = rest.slice(0, slashes);
      bankReference = rest.slice(slashes + 2);
      hasBankReference = true;
      at('customerReference', p, p + Math.max(1, slashes));
      at('bankReference', p + slashes + 2, p + Math.max(slashes + 3, rest.length));
    }
  }

  // 9. Supplementary details: every further line of the field.
  const extra = field.lines.slice(1);
  const supplementaryDetails = extra.map((l) => l.text.trimEnd()).join('\n');
  if (extra[0]) {
    spans.supplementaryDetails = span(extra[0].line, extra[0].col, 0, Math.max(1, extra[0].text.length));
  }

  const amount = amountRaw === '' ? null : parseMt940Amount(amountRaw).value;
  const markDef = getMt940Mark(mark);
  const direction = markDef ? markDef.direction : '';
  return {
    field,
    line: field.line,
    failedAt,
    valueDateRaw,
    valueDate,
    entryDateRaw,
    entryDate,
    mark,
    reversal: markDef ? markDef.reversal : false,
    direction,
    fundsCode,
    amountRaw,
    amount,
    signedAmount: amount === null || direction === '' ? null : direction === 'credit' ? amount : negateDecimal(amount),
    typeCode,
    customerReference,
    bankReference,
    hasBankReference,
    supplementaryDetails,
    supplementaryParts: parseSupplementaryDetails(supplementaryDetails),
    information: null,
    spans,
  };
}

function buildInformation(fields: Mt940Field[]): Mt940Information {
  const lines = fields.flatMap((f) => f.lines.map((l) => l.text));
  const parsed = parseMt940Information(lines);
  return {
    fields,
    line: fields[0]!.line,
    lines,
    raw: lines.join('\n'),
    joined: lines.join(''),
    layout: parsed.layout,
    parts: parsed.parts,
    subfields: parsed.subfields,
  };
}

function parseFloorLimit(field: Mt940Field): Mt940FloorLimit {
  const t = (field.lines[0]?.text ?? '').trimEnd();
  const m = /^([A-Z]{3})([DC])?(\d+,\d*)$/.exec(t);
  if (m) {
    return { field, currency: m[1]!, mark: m[2] ?? '', amountRaw: m[3]!, amount: parseMt940Amount(m[3]!).value, valid: true };
  }
  const loose = /^(.{0,3})([DC](?=\d))?(.*)$/.exec(t)!;
  return {
    field,
    currency: loose[1]!,
    mark: loose[2] ?? '',
    amountRaw: loose[3]!,
    amount: parseMt940Amount(loose[3]!).value,
    valid: false,
  };
}

function parseDateTime(field: Mt940Field): Mt940DateTime {
  const t = (field.lines[0]?.text ?? '').trimEnd();
  const m = /^(\d{6})(\d{2})(\d{2})([+-])(\d{2})(\d{2})$/.exec(t);
  const date = m ? parseMt940Date(m[1]!) : null;
  if (!m || !date || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[5]) > 23 || Number(m[6]) > 59) {
    return { field, date, time: '', offset: '', iso: '', valid: false };
  }
  const time = `${m[2]}:${m[3]}`;
  const offset = `${m[4]}${m[5]}:${m[6]}`;
  const pad = (n: number, w: number): string => String(n).padStart(w, '0');
  const iso = `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}T${time}${offset}`;
  return { field, date, time, offset, iso, valid: true };
}

function parseEntryTotal(field: Mt940Field): Mt940EntryTotal {
  const t = (field.lines[0]?.text ?? '').trimEnd();
  const m = /^(\d{1,5})([A-Z]{3})(\d+,\d*)$/.exec(t);
  if (m) {
    return {
      field,
      countRaw: m[1]!,
      count: Number(m[1]),
      currency: m[2]!,
      amountRaw: m[3]!,
      amount: parseMt940Amount(m[3]!).value,
      valid: true,
    };
  }
  const loose = /^(\d*)([A-Za-z]{0,3})(.*)$/.exec(t)!;
  return {
    field,
    countRaw: loose[1]!,
    count: loose[1] === '' ? null : Number(loose[1]),
    currency: loose[2]!,
    amountRaw: loose[3]!,
    amount: parseMt940Amount(loose[3]!).value,
    valid: false,
  };
}

function interpret(raw: RawMessage, index: number): Mt940Statement {
  const fields = raw.fields.map(finishField);
  const firstValue = (tag: string): string => (fields.find((f) => f.tag === tag)?.lines[0]?.text ?? '').trim();

  let opening: Mt940Balance | null = null;
  let closing: Mt940Balance | null = null;
  let available: Mt940Balance | null = null;
  const forward: Mt940Balance[] = [];
  const floorLimits: Mt940FloorLimit[] = [];
  let dateTime: Mt940DateTime | null = null;
  let debitTotal: Mt940EntryTotal | null = null;
  let creditTotal: Mt940EntryTotal | null = null;
  const entries: Mt940Entry[] = [];
  const statementInfo: Mt940Field[] = [];
  const entryInfo = new Map<Mt940Entry, Mt940Field[]>();
  /** Owner of the most recent :86:, so that a directly repeated :86: joins it. */
  let lastInfoOwner: Mt940Entry | 'statement' | null = null;
  let previousTag = '';

  for (const f of fields) {
    switch (f.tag) {
      case '60F':
      case '60M':
        opening ??= parseMt940Balance(f);
        break;
      case '62F':
      case '62M':
        closing ??= parseMt940Balance(f);
        break;
      case '64':
        available ??= parseMt940Balance(f);
        break;
      case '65':
        forward.push(parseMt940Balance(f));
        break;
      case '34F':
        floorLimits.push(parseFloorLimit(f));
        break;
      case '13D':
        dateTime ??= parseDateTime(f);
        break;
      case '90D':
        debitTotal ??= parseEntryTotal(f);
        break;
      case '90C':
        creditTotal ??= parseEntryTotal(f);
        break;
      case '61':
        entries.push(parseMt940Entry(f));
        break;
      case '86': {
        // Directly after a :61: it belongs to that transaction. Anywhere else
        // (after the closing balances, or before any entry) it is statement-level.
        let owner: Mt940Entry | 'statement';
        if (previousTag === '61') owner = entries[entries.length - 1]!;
        else if (previousTag === '86' && lastInfoOwner) owner = lastInfoOwner;
        else owner = 'statement';
        if (owner === 'statement') statementInfo.push(f);
        else entryInfo.set(owner, [...(entryInfo.get(owner) ?? []), f]);
        lastInfoOwner = owner;
        break;
      }
      default:
        break;
    }
    previousTag = f.tag;
  }
  for (const [entry, infoFields] of entryInfo) entry.information = buildInformation(infoFields);

  // Message type: block 2 of the envelope if it names 940 or 942, else from the tags.
  let messageType: Mt940MessageType;
  let messageTypeSource: Mt940Statement['messageTypeSource'] = 'tags';
  const block2 = /^[IO](\d{3})/.exec(raw.envelope?.block2 ?? '');
  if (block2 && (block2[1] === '940' || block2[1] === '942')) {
    messageType = block2[1];
    messageTypeSource = 'envelope';
  } else if (opening || closing) {
    messageType = '940';
  } else if (floorLimits.length > 0 || dateTime || debitTotal || creditTotal) {
    messageType = '942';
  } else {
    messageType = '940';
  }

  const accountField = fields.find((f) => f.tag === '25') ?? fields.find((f) => f.tag === '25P');
  const statementNo = firstValue('28C');
  const slash = statementNo.indexOf('/');
  const lastField = fields[fields.length - 1];
  const lastLine = lastField ? (lastField.lines[lastField.lines.length - 1]?.line ?? lastField.line) : 0;

  return {
    index,
    line: fields[0]?.line ?? raw.envelope?.line ?? 0,
    endLine: lastLine || (raw.envelope?.line ?? 0),
    messageType,
    messageTypeSource,
    envelope: raw.envelope,
    closedBy: raw.closedBy ?? 'end-of-file',
    fields,
    reference: firstValue('20'),
    relatedReference: firstValue('21'),
    account: (accountField?.lines[0]?.text ?? '').trim(),
    statementNumber: slash < 0 ? statementNo : statementNo.slice(0, slash),
    sequenceNumber: slash < 0 ? '' : statementNo.slice(slash + 1),
    opening,
    closing,
    available,
    forward,
    floorLimits,
    dateTime,
    debitTotal,
    creditTotal,
    entries,
    information: statementInfo.length > 0 ? buildInformation(statementInfo) : null,
  };
}

/** Find the "}" that closes the "{" at `open`, allowing nested blocks. Returns -1 if there is none. */
function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123) depth++;
    else if (c === 125) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const MAX_STRAY_FINDINGS = 20;

export function parseMt940(input: string): ParsedMt940File {
  const { lines, lineEnding, hadByteOrderMark } = splitMt940Lines(typeof input === 'string' ? input : '');
  const findings: Mt940Finding[] = [];
  const messages: RawMessage[] = [];
  const strayLines: Mt940Line[] = [];

  let current: RawMessage | null = null;
  let currentField: MutableField | null = null;
  let lastClosed: RawMessage | null = null;
  let pending: { line: number; block1: string | null; block2: string | null; block3: string | null } | null = null;
  let malformedEnvelopeReported = false;

  const close = (how: NonNullable<RawMessage['closedBy']>): void => {
    if (current) {
      current.closedBy = how;
      lastClosed = current;
    }
    current = null;
    currentField = null;
  };

  const open = (envelope: Mt940Envelope | null): RawMessage => {
    const message: RawMessage = { fields: [], envelope, closedBy: null };
    messages.push(message);
    current = message;
    currentField = null;
    return message;
  };

  const content = (text: string, line: number, col: number): void => {
    const tag = TAG.exec(text);
    if (tag) {
      const name = tag[1]!.toUpperCase();
      if (name === '20' && current && current.fields.length > 0) close('next-message');
      const message = current ?? open(null);
      currentField = { tag: name, line, lines: [{ line, col: col + tag[0].length, text: text.slice(tag[0].length) }] };
      message.fields.push(currentField);
      return;
    }
    if (current && currentField) {
      currentField.lines.push({ line, col, text });
      return;
    }
    strayLines.push({ line, col, text });
  };

  const segment = (text: string, line: number, col: number, depth: number = 0): void => {
    if (text.trim() === '') return;
    // A real line holds at most a handful of blocks. Anything deeper is not a statement file.
    if (depth > 16) {
      strayLines.push({ line, col, text });
      return;
    }

    // Envelope blocks: {1:...}{2:...}{3:...}{4: at the start, {5:...} after "-}".
    const lead = text.length - text.trimStart().length;
    if (text.charCodeAt(lead) === 123 && /^\{\d:/.test(text.slice(lead))) {
      let p = lead;
      while (p < text.length && text.charCodeAt(p) === 123) {
        const id = text.charAt(p + 1);
        if (!/^\{\d:/.test(text.slice(p, p + 3))) break;
        if (id === '4') {
          if (current) close('next-message');
          open({
            line: pending?.line ?? line,
            block1: pending?.block1 ?? null,
            block2: pending?.block2 ?? null,
            block3: pending?.block3 ?? null,
            block5: null,
          });
          pending = null;
          segment(text.slice(p + 3), line, col + p + 3, depth + 1);
          return;
        }
        const end = matchingBrace(text, p);
        if (end < 0) {
          if (!malformedEnvelopeReported) {
            malformedEnvelopeReported = true;
            findings.push(
              makeMt940Finding({
                code: 'ENVELOPE_MALFORMED',
                severity: 'warning',
                basis: 'tool',
                line,
                start: col + p,
                end: col + text.length - 1,
                value: text.slice(p, p + 40),
                message: 'A SWIFT envelope block opens with "{" but is not closed with "}" on the same line. The rest of this line was ignored.',
                fix: 'If statements are missing below, the file may have been cut off or edited. Ask the bank for the file again.',
              }),
            );
          }
          return;
        }
        const body = text.slice(p + 3, end);
        if (id === '5') {
          const target: RawMessage | null = lastClosed;
          if (target?.envelope) target.envelope.block5 = body;
        } else {
          if (current && id === '1') close('next-message');
          pending ??= { line, block1: null, block2: null, block3: null };
          if (id === '1') pending.block1 = body;
          else if (id === '2') pending.block2 = body;
          else if (id === '3') pending.block3 = body;
        }
        p = end + 1;
      }
      if (p === lead) {
        content(text, line, col);
        return;
      }
      segment(text.slice(p), line, col + p, depth + 1);
      return;
    }

    // End of the text block: "-}" on its own, after content, or followed by more blocks.
    const endAt = text.indexOf('-}');
    if (endAt >= 0) {
      const before = text.slice(0, endAt);
      const after = text.slice(endAt + 2);
      const inEnvelope = (current as RawMessage | null)?.envelope != null;
      if ((after.trim() === '' || after.trimStart().startsWith('{')) && (before.trim() === '' || inEnvelope)) {
        if (before.trim() !== '') content(before, line, col);
        close('envelope');
        segment(after, line, col + endAt + 2, depth + 1);
        return;
      }
    }

    const trimmed = text.trim();
    if (trimmed === '-') {
      close('hyphen');
      return;
    }
    if (trimmed === '$') {
      close('dollar');
      return;
    }
    content(text, line, col);
  };

  for (let i = 0; i < lines.length; i++) segment(lines[i]!, i + 1, 1);
  if (current) close('end-of-file');

  // A message opened by an envelope but holding no field is kept (the validator
  // reports its missing tags); nothing else can produce an empty message.
  const statements = messages.map((m, i) => interpret(m, i));

  strayLines.slice(0, MAX_STRAY_FINDINGS).forEach((s) => {
    findings.push(
      makeMt940Finding({
        code: 'UNRECOGNISED_LINE',
        severity: 'warning',
        basis: 'tool',
        line: s.line,
        start: s.col,
        end: s.col + Math.max(0, s.text.length - 1),
        value: s.text.length > 80 ? `${s.text.slice(0, 80)}\u2026` : s.text,
        message: 'This line is not part of any field: it stands before the first tag of a message or after a message has ended. It was ignored.',
        fix: 'Some banks add their own header lines, which is harmless. If the line looks like statement data, the file may be damaged.',
      }),
    );
  });
  if (strayLines.length > MAX_STRAY_FINDINGS) {
    findings.push(
      makeMt940Finding({
        code: 'UNRECOGNISED_LINE',
        severity: 'warning',
        basis: 'tool',
        line: strayLines[MAX_STRAY_FINDINGS]!.line,
        message: `${strayLines.length - MAX_STRAY_FINDINGS} more lines are not part of any field and were ignored.`,
        fix: 'Check that this is an MT940 or MT942 file.',
      }),
    );
  }

  return {
    lineEnding,
    lineCount: lines.length,
    hadByteOrderMark,
    hasEnvelope: statements.some((s) => s.envelope !== null),
    statements,
    strayLines,
    findings,
  };
}
