/**
 * Tolerant CPA 005 reader.
 *
 * parseCpa005 never throws. It reads whatever it is given, splits each
 * 1464-character transaction record into its six 240-character segments and
 * reports structural problems as findings. Checking the content of the
 * records is the validator's job.
 *
 * Variants that could not be confirmed against a public specification
 * (records of 1484 characters, lines of 80 characters) and EBCDIC-encoded
 * files are detected and reported as unsupported. They are not guessed at.
 */

import { splitPhysicalLines } from '../nacha/parse.js';
import type { LineEnding } from '../nacha/types.js';
import { CPA005_NOTICE_OF_CHANGE_TYPES } from './codes.js';
import {
  CPA005_HEADER_RECORD,
  CPA005_RECORD_LENGTH,
  CPA005_SEGMENTS_PER_RECORD,
  CPA005_SEGMENT_LENGTH,
  CPA005_TRAILER_RECORD,
  CPA005_TRANSACTION_COMMON,
  cpa005SegmentStart,
  extractCpa005Fields,
  extractCpa005SegmentFields,
  type Cpa005RecordType,
  type Cpa005TransactionRecordType,
} from './fields.js';
import { cpa005RecordTypeLabel, makeCpa005Finding } from './findings.js';
import { utf8ByteLength } from './format.js';
import type {
  Cpa005Finding,
  Cpa005LineKind,
  Cpa005Record,
  Cpa005Segment,
  Cpa005TransactionRecord,
  Cpa005Variant,
  ParsedCpa005File,
} from './types.js';

const VARIANT_1484_LENGTH = 1484;
const VARIANT_80_LENGTH = 80;

export interface Cpa005PhysicalLines {
  readonly lines: string[];
  readonly lineEnding: LineEnding;
  readonly hadByteOrderMark: boolean;
  /** True when a file without line breaks was cut into records although its length is not a whole number of records. */
  readonly unevenStream: boolean;
}

function chunk(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/**
 * Split CPA 005 text into physical lines. A file without line breaks is cut
 * every 1464 characters (after a leading "$$...$$" routing line, if any).
 */
export function splitCpa005Lines(input: string): Cpa005PhysicalLines {
  let text = input;
  let hadByteOrderMark = false;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    hadByteOrderMark = true;
  }
  const body = text.replace(/[\r\n]+$/, '');
  if (body.length === 0) {
    const empty = splitPhysicalLines(text, CPA005_RECORD_LENGTH);
    return { lines: empty.lines, lineEnding: empty.lineEnding, hadByteOrderMark, unevenStream: false };
  }
  if (/[\r\n]/.test(body)) {
    const split = splitPhysicalLines(text, CPA005_RECORD_LENGTH);
    return { lines: split.lines, lineEnding: split.lineEnding, hadByteOrderMark, unevenStream: false };
  }

  // No line breaks inside: one record, or an unbroken stream of records.
  const lines: string[] = [];
  let rest = body;
  if (rest.startsWith('$$')) {
    const close = rest.indexOf('$$', 2);
    if (close > 0 && close < 200) {
      lines.push(rest.slice(0, close + 2));
      rest = rest.slice(close + 2);
    }
  }
  let unevenStream = false;
  if (rest.length <= CPA005_RECORD_LENGTH || rest.length === VARIANT_1484_LENGTH) {
    if (rest.length > 0) lines.push(rest);
  } else if (rest.length % CPA005_RECORD_LENGTH === 0) {
    lines.push(...chunk(rest, CPA005_RECORD_LENGTH));
  } else if (rest.length % VARIANT_1484_LENGTH === 0) {
    lines.push(...chunk(rest, VARIANT_1484_LENGTH));
  } else {
    lines.push(...chunk(rest, CPA005_RECORD_LENGTH));
    unevenStream = true;
  }
  return { lines, lineEnding: 'none', hadByteOrderMark, unevenStream };
}

function isBlank(s: string): boolean {
  return s.trim() === '';
}

const RECORD_TYPES: ReadonlySet<string> = new Set(['A', 'C', 'D', 'E', 'F', 'I', 'J', 'Z']);
const NON_PRINTABLE = /[^\x20-\x7E]/g;

function buildSegments(text: string): Cpa005Segment[] {
  const padded = text.length >= CPA005_RECORD_LENGTH ? text : text.padEnd(CPA005_RECORD_LENGTH, ' ');
  const segments: Cpa005Segment[] = [];
  for (let n = 1; n <= CPA005_SEGMENTS_PER_RECORD; n++) {
    const start = cpa005SegmentStart(n);
    const end = start + CPA005_SEGMENT_LENGTH - 1;
    const segmentText = padded.slice(start - 1, end);
    const blank = isBlank(segmentText);
    segments.push({
      index: n,
      start,
      end,
      text: segmentText,
      blank,
      zeroFilled: !blank && /^[0 ]+$/.test(segmentText),
      fields: blank ? {} : extractCpa005SegmentFields(padded, n),
    });
  }
  return segments;
}

/** Decide whether the text is the 1464-character format at all. */
function detectVariant(contentLines: readonly string[]): Cpa005Variant {
  const first = contentLines[0];
  if (first === undefined) return 'cpa005-1464';

  // EBCDIC bytes shown one character per byte: "A" is 0xC1 and the digits are 0xF0-0xF9.
  if (first.charCodeAt(0) === 0xc1 && first.length >= 10) {
    let digits = true;
    for (let i = 1; i < 10; i++) {
      const c = first.charCodeAt(i);
      if (c < 0xf0 || c > 0xf9) digits = false;
    }
    if (digits) return 'unsupported-ebcdic';
  }

  const count = (length: number): number => contentLines.reduce((n, l) => n + (l.length === length ? 1 : 0), 0);
  if (first.length === VARIANT_1484_LENGTH && count(VARIANT_1484_LENGTH) * 2 >= contentLines.length) return 'unsupported-1484';
  if (contentLines.length >= 3 && first.length === VARIANT_80_LENGTH && count(VARIANT_80_LENGTH) * 10 >= contentLines.length * 9) {
    return 'unsupported-80';
  }
  return 'cpa005-1464';
}

const VARIANT_MESSAGES: Readonly<Record<Exclude<Cpa005Variant, 'cpa005-1464'>, { message: string; fix: string }>> = {
  'unsupported-1484': {
    message:
      'The records in this file are 1484 characters long. A 1484-character variant of the CPA 005 file is mentioned by some users, but no public specification for it could be found, so this tool does not know its layout. Nothing in the file was checked.',
    fix: 'Ask your bank for its file specification. If your bank expects the standard 1464-character records, the records in this file are 20 characters too long.',
  },
  'unsupported-80': {
    message:
      'The lines in this file are 80 characters long. Some banks have transmission modes or older formats built on 80-character lines, but no public specification for them could be confirmed, so this tool does not know how the lines map to records. Nothing in the file was checked.',
    fix: 'If your bank expects the standard format, export the file with one 1464-character record per line. Otherwise ask your bank for its file specification.',
  },
  'unsupported-ebcdic': {
    message:
      'This file appears to be encoded in EBCDIC, the mainframe character code named in the national standard. This tool reads ASCII text only, which is what banks accept from customers through their online channels. Nothing in the file was checked.',
    fix: 'Export the file as plain ASCII text, or check it with the system that produced it.',
  },
};

export function parseCpa005(input: string): ParsedCpa005File {
  const { lines, lineEnding, hadByteOrderMark, unevenStream } = splitCpa005Lines(input);
  const findings: Cpa005Finding[] = [];
  const lineKinds: Cpa005LineKind[] = new Array<Cpa005LineKind>(lines.length);

  // Blank lines after the last record are tolerated with a warning.
  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && isBlank(lines[lastContentIndex]!)) lastContentIndex--;
  let firstContentIndex = 0;
  while (firstContentIndex < lines.length && isBlank(lines[firstContentIndex]!)) firstContentIndex++;

  // A transmission routing line some bank channels put before the header.
  let routingLine: { line: number; text: string } | null = null;
  if (lastContentIndex >= 0 && lines[firstContentIndex]!.startsWith('$$')) {
    routingLine = { line: firstContentIndex + 1, text: lines[firstContentIndex]!.trimEnd() };
  }

  const contentLines: string[] = [];
  for (let i = 0; i <= lastContentIndex; i++) {
    if (routingLine && i === routingLine.line - 1) continue;
    if (!isBlank(lines[i]!)) contentLines.push(lines[i]!);
  }

  let firstRecordLine: number | null = null;
  for (let i = 0; i <= lastContentIndex && firstRecordLine === null; i++) {
    if (routingLine && i === routingLine.line - 1) continue;
    if (!isBlank(lines[i]!)) firstRecordLine = i + 1;
  }

  const variant = detectVariant(contentLines);
  if (variant !== 'cpa005-1464') {
    for (let i = 0; i < lines.length; i++) lineKinds[i] = isBlank(lines[i]!) ? 'blank' : 'unknown';
    if (routingLine) lineKinds[routingLine.line - 1] = 'routing';
    findings.push(
      makeCpa005Finding({
        code: 'UNSUPPORTED_VARIANT',
        severity: 'warning',
        basis: 'tool',
        line: firstRecordLine,
        value: variant === 'unsupported-1484' ? '1484 characters' : variant === 'unsupported-80' ? '80 characters' : 'EBCDIC',
        ...VARIANT_MESSAGES[variant],
      }),
    );
    return {
      lineEnding,
      lineCount: lines.length,
      recordCount: contentLines.length,
      lineKinds,
      variant,
      supported: false,
      routingLine,
      header: null,
      transactions: [],
      trailer: null,
      findings,
    };
  }

  if (contentLines.length === 0) {
    findings.push(
      makeCpa005Finding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: routingLine ? 'The file contains a routing line but no records.' : 'The file is empty.',
        fix: 'Choose a CPA 005 file that contains a header record (A), at least one credit (C) or debit (D) record and a trailer record (Z).',
      }),
    );
  }

  if (hadByteOrderMark) {
    findings.push(
      makeCpa005Finding({
        code: 'BYTE_ORDER_MARK',
        severity: 'warning',
        basis: 'bank-practice',
        line: 1,
        message:
          'The file starts with a Unicode byte order mark (BOM). It is invisible in most editors, but a bank system reads it as three extra bytes before the first record, which makes that record too long.',
        fix: 'Save the file as plain ASCII (or "ANSI") text, or as UTF-8 without BOM.',
      }),
    );
  }
  if (lineEnding === 'mixed') {
    findings.push(
      makeCpa005Finding({
        code: 'MIXED_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file mixes different line endings (LF, CRLF or CR).',
        fix: 'Save the file with one consistent line ending after every record. Which one is wanted depends on the bank: at least one institution asks for CRLF (carriage return and line feed).',
      }),
    );
  } else if (lineEnding === 'CR') {
    findings.push(
      makeCpa005Finding({
        code: 'CR_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file uses bare carriage returns (CR) as line endings, which few systems still produce or accept.',
        fix: 'Save the file with CRLF or LF line endings, as your bank’s guide asks.',
      }),
    );
  }
  if (unevenStream) {
    findings.push(
      makeCpa005Finding({
        code: 'STREAM_LENGTH',
        severity: 'error',
        value: `${input.length} characters`,
        message: `The file has no line breaks and its length is not a whole number of ${CPA005_RECORD_LENGTH}-character records. It was cut every ${CPA005_RECORD_LENGTH} characters, so one extra or missing character shifts every record after it.`,
        fix: `Make every record exactly ${CPA005_RECORD_LENGTH} characters. If the file has accented characters saved as UTF-8, each one takes two bytes: replace them with plain letters.`,
      }),
    );
  }
  if (routingLine) {
    lineKinds[routingLine.line - 1] = 'routing';
    findings.push(
      makeCpa005Finding({
        code: 'ROUTING_LINE',
        severity: 'info',
        basis: 'bank-practice',
        line: routingLine.line,
        recordType: cpa005RecordTypeLabel('routing'),
        value: routingLine.text.slice(0, 80),
        message:
          'The file starts with a transmission routing line ("$$...$$") before the header record. It is not part of the CPA 005 format; at least one bank requires such a line for some delivery channels. It was skipped and not checked.',
        fix: 'Keep the line only if your bank’s instructions for your delivery channel ask for it, and copy it exactly from those instructions.',
      }),
    );
  }

  let header: Cpa005Record | null = null;
  let trailer: Cpa005Record | null = null;
  const transactions: Cpa005TransactionRecord[] = [];
  let ordinal = 0;
  let trailingWhitespaceCount = 0;
  let trailingWhitespaceFirstLine = 0;
  let strayReported = false;
  let missingHeaderReported = false;

  const orderError = (code: string, lineNumber: number, kind: string, text: string, message: string, fix: string): void => {
    findings.push(
      makeCpa005Finding({
        code,
        severity: 'error',
        line: lineNumber,
        recordType: cpa005RecordTypeLabel(kind),
        field: 'Logical Record Type ID',
        start: 1,
        end: 1,
        value: text.slice(0, 1),
        message,
        fix,
      }),
    );
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNumber = i + 1;
    if (routingLine && lineNumber === routingLine.line) continue;

    if (isBlank(raw)) {
      lineKinds[i] = 'blank';
      if (i < lastContentIndex) {
        findings.push(
          makeCpa005Finding({
            code: 'BLANK_LINE',
            severity: 'error',
            line: lineNumber,
            message: `Blank line inside the file. Every line must be a ${CPA005_RECORD_LENGTH}-character record.`,
            fix: 'Delete the blank line.',
          }),
        );
      } else if (i === lastContentIndex + 1 && lastContentIndex >= 0) {
        findings.push(
          makeCpa005Finding({
            code: 'TRAILING_BLANK_LINES',
            severity: 'warning',
            basis: 'bank-practice',
            line: lineNumber,
            message: `The file ends with ${lines.length - 1 - lastContentIndex} blank line(s) after the last record. They were ignored here, but some bank systems read them as invalid records.`,
            fix: 'Remove the blank lines at the end of the file, keeping at most a single line ending after the trailer record.',
          }),
        );
      }
      continue;
    }

    ordinal++;

    // Tolerate whitespace after position 1464, with a warning.
    let text = raw;
    if (raw.length > CPA005_RECORD_LENGTH && isBlank(raw.slice(CPA005_RECORD_LENGTH))) {
      text = raw.slice(0, CPA005_RECORD_LENGTH);
      if (trailingWhitespaceCount === 0) trailingWhitespaceFirstLine = lineNumber;
      trailingWhitespaceCount++;
    }

    const typeChar = text.charAt(0);
    const kind: Cpa005LineKind = RECORD_TYPES.has(typeChar) ? (typeChar as Cpa005RecordType) : 'unknown';
    lineKinds[i] = kind;

    if (text.length !== CPA005_RECORD_LENGTH) {
      const tooLong = text.length > CPA005_RECORD_LENGTH;
      findings.push(
        makeCpa005Finding({
          code: 'RECORD_LENGTH',
          severity: 'error',
          line: lineNumber,
          recordType: cpa005RecordTypeLabel(kind),
          start: tooLong ? CPA005_RECORD_LENGTH + 1 : text.length + 1,
          end: tooLong ? text.length : CPA005_RECORD_LENGTH,
          value: `${text.length} characters`,
          message: `This record is ${text.length} characters long. Every record must be exactly ${CPA005_RECORD_LENGTH} characters.${
            tooLong
              ? ' A common cause is an accented letter saved as UTF-8, which takes two bytes and pushes the record to 1465.'
              : ' Positions after the point where the line ends were read as blank, so if only trailing spaces are missing no other error is reported for this line.'
          }`,
          fix: tooLong
            ? 'Remove the extra characters. Replace accented letters with plain ones, or check for a field that is too long and has pushed the rest of the record to the right.'
            : `Pad the record with spaces to ${CPA005_RECORD_LENGTH} characters. Trailing spaces are part of the record: an editor, an email program or a file transfer in text mode may have stripped them.`,
        }),
      );
    }

    NON_PRINTABLE.lastIndex = 0;
    const bad = NON_PRINTABLE.exec(text);
    if (bad) {
      const code = text.charCodeAt(bad.index);
      const matches = text.match(NON_PRINTABLE);
      const total = matches ? matches.length : 1;
      const bytes = utf8ByteLength(text);
      findings.push(
        makeCpa005Finding({
          code: 'NON_ASCII_CHARACTER',
          severity: 'warning',
          basis: 'bank-practice',
          line: lineNumber,
          recordType: cpa005RecordTypeLabel(kind),
          start: bad.index + 1,
          end: bad.index + 1,
          value: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
          message:
            code < 0x20 || code === 0x7f
              ? `This record contains ${total === 1 ? 'a control character (such as a tab)' : `${total} control characters (such as tabs)`}. Bank systems expect plain letters, digits, spaces and simple punctuation.`
              : `This record contains ${total === 1 ? 'a character' : `${total} characters`} outside plain ASCII, such as an accented letter or a typographic quote.${
                  text.length === CPA005_RECORD_LENGTH
                    ? ` Saved as UTF-8 the record would be ${bytes} bytes instead of ${CPA005_RECORD_LENGTH}, and banks that count bytes reject it.`
                    : ' Such a character takes more than one byte in UTF-8, and banks count bytes.'
                }`,
          fix: 'Replace it with a plain character (for example e instead of é), keeping the record at 1464 characters.',
        }),
      );
    }

    // Records after the trailer belong to nothing: reported once, then ignored.
    if (trailer !== null) {
      if (!strayReported) {
        strayReported = true;
        orderError(
          'RECORD_AFTER_TRAILER',
          lineNumber,
          kind,
          text,
          `This record comes after the trailer record (Z) on line ${trailer.line}. The trailer must be the last record and there is only one per file; this record and any that follow it were not counted.${
            kind === 'A' ? ' A second header suggests that two files were joined together.' : ''
          }`,
          'Move the record before the trailer, or remove it. If two files were joined together, send them separately.',
        );
      }
      continue;
    }

    if (kind === 'unknown') {
      const noticeOfChange = CPA005_NOTICE_OF_CHANGE_TYPES.includes(typeChar);
      findings.push(
        makeCpa005Finding({
          code: 'UNKNOWN_RECORD_TYPE',
          severity: 'error',
          line: lineNumber,
          field: 'Logical Record Type ID',
          start: 1,
          end: 1,
          value: typeChar,
          message: noticeOfChange
            ? `The record starts with "${typeChar}", a notice-of-change record type. Notice-of-change records (S, U, V) are 208 characters long and are exchanged in a file of their own, not in a 1464-character payment file.`
            : `The record starts with "${typeChar}", which is not a CPA 005 record type. A payment file starts with A, carries C (credit) or D (debit) records and ends with Z.${
                typeChar !== typeChar.toUpperCase() ? ' Record types are upper-case letters.' : ''
              }`,
          fix: noticeOfChange
            ? 'Remove the record from this file.'
            : 'Check that the line was not shifted by a missing or extra character, and that the file is a CPA 005 file rather than a CSV or a bank report.',
        }),
      );
      continue;
    }

    if (kind === 'A') {
      if (header !== null) {
        orderError(
          'DUPLICATE_HEADER',
          lineNumber,
          kind,
          text,
          `A second header record (A) was found; the first is on line ${header.line}. The header occurs only once, as the first record of the file.`,
          'Keep one header record. If two files were joined together, send them separately.',
        );
        continue;
      }
      if (ordinal !== 1) {
        orderError('HEADER_NOT_FIRST', lineNumber, kind, text, 'The header record (A) is not the first record of the file.', 'Move the header record to the first line.');
      }
      header = { line: lineNumber, ordinal, text, type: 'A', fields: extractCpa005Fields(CPA005_HEADER_RECORD, text), segments: [] };
      continue;
    }

    if (header === null && !missingHeaderReported) {
      missingHeaderReported = true;
      orderError('MISSING_HEADER', lineNumber, kind, text, 'The file does not start with a header record (A).', 'Add the header record as the first line of the file. If the file starts abruptly, its beginning may have been cut off.');
    }

    if (kind === 'Z') {
      trailer = { line: lineNumber, ordinal, text, type: 'Z', fields: extractCpa005Fields(CPA005_TRAILER_RECORD, text), segments: [] };
      continue;
    }

    transactions.push({
      line: lineNumber,
      ordinal,
      text,
      type: kind as Cpa005TransactionRecordType,
      fields: extractCpa005Fields(CPA005_TRANSACTION_COMMON, text),
      segments: buildSegments(text),
    });
  }

  if (contentLines.length > 0 && trailer === null) {
    findings.push(
      makeCpa005Finding({
        code: 'MISSING_TRAILER',
        severity: 'error',
        line: lastContentIndex + 1,
        message: 'The file has no trailer record (Z) at the end.',
        fix: 'Add the trailer record as the last line. If the file ends abruptly, it may have been cut off during transfer.',
      }),
    );
  }
  if (contentLines.length > 0 && header === null && !missingHeaderReported) {
    findings.push(
      makeCpa005Finding({
        code: 'MISSING_HEADER',
        severity: 'error',
        line: firstContentIndex + 1,
        message: 'The file has no header record (A).',
        fix: 'Add the header record as the first line of the file.',
      }),
    );
  }

  if (trailingWhitespaceCount > 0) {
    findings.push(
      makeCpa005Finding({
        code: 'TRAILING_WHITESPACE',
        severity: 'warning',
        basis: 'bank-practice',
        line: trailingWhitespaceFirstLine,
        start: CPA005_RECORD_LENGTH + 1,
        end: null,
        value: `${trailingWhitespaceCount} record(s)`,
        message: `${trailingWhitespaceCount} record(s) have spaces or tabs after position ${CPA005_RECORD_LENGTH} (first on line ${trailingWhitespaceFirstLine}). The extra whitespace was ignored here, but a bank system may count it and reject the record as too long.`,
        fix: `Remove whitespace after the ${CPA005_RECORD_LENGTH}th character of each line.`,
      }),
    );
  }

  return {
    lineEnding,
    lineCount: lines.length,
    recordCount: ordinal,
    lineKinds,
    variant,
    supported: true,
    routingLine,
    header,
    transactions,
    trailer,
    findings,
  };
}
