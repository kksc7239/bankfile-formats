/**
 * Tolerant ABA reader.
 *
 * parseAba never throws. It reads whatever it is given, groups the records
 * into descriptive record -> detail records -> file total record, and
 * reports structural problems as findings. Checking the content of the
 * records is the validator's job.
 */

import { splitPhysicalLines } from '../nacha/parse.js';
import type { Finding } from '../nacha/types.js';
import { ABA_LAYOUTS_BY_ID, ABA_RECORD_LENGTH, extractAbaFields, type AbaLayoutId } from './fields.js';
import { abaRecordTypeLabel, makeAbaFinding } from './findings.js';
import type { AbaBatch, AbaLineKind, AbaRecord, ParsedAbaFile } from './types.js';

/** Split ABA text into physical lines (an unbroken stream is cut every 120 characters). */
export function splitAbaLines(input: string): ReturnType<typeof splitPhysicalLines> {
  return splitPhysicalLines(input, ABA_RECORD_LENGTH);
}

function isBlank(s: string): boolean {
  return s.trim() === '';
}

const NON_PRINTABLE = /[^\x20-\x7E]/;

export function parseAba(input: string): ParsedAbaFile {
  const { lines, lineEnding, hadByteOrderMark } = splitAbaLines(input);
  const findings: Finding[] = [];
  const lineKinds: AbaLineKind[] = new Array<AbaLineKind>(lines.length);
  const batches: AbaBatch[] = [];
  let current: AbaBatch | null = null;
  let recordCount = 0;
  let trailingWhitespaceCount = 0;
  let trailingWhitespaceFirstLine = 0;
  let strayReported = false;

  // Blank lines after the last record are tolerated with a warning.
  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && isBlank(lines[lastContentIndex]!)) lastContentIndex--;

  if (lastContentIndex < 0) {
    findings.push(
      makeAbaFinding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: 'The file is empty.',
        fix: 'Choose an ABA file that contains a descriptive record (type 0), at least one detail record (type 1) and a file total record (type 7).',
      }),
    );
  }

  if (hadByteOrderMark) {
    findings.push(
      makeAbaFinding({
        code: 'BYTE_ORDER_MARK',
        severity: 'warning',
        line: 1,
        message:
          'The file starts with a Unicode byte order mark (BOM). It is invisible in most editors, but a bank system will read it as extra characters before the first record.',
        fix: 'Save the file as plain ASCII (or "ANSI") text, or as UTF-8 without BOM.',
      }),
    );
  }
  if (lineEnding === 'mixed') {
    findings.push(
      makeAbaFinding({
        code: 'MIXED_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file mixes different line endings (LF, CRLF or CR).',
        fix: 'Save the file with one consistent line ending. Most Australian bank guides ask for CRLF (carriage return and line feed) after every record.',
      }),
    );
  } else if (lineEnding === 'CR') {
    findings.push(
      makeAbaFinding({
        code: 'CR_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file uses bare carriage returns (CR) as line endings, which few systems still produce or accept.',
        fix: 'Save the file with CRLF line endings.',
      }),
    );
  } else if (lineEnding === 'none' && lines.length > 1) {
    findings.push(
      makeAbaFinding({
        code: 'NO_LINE_BREAKS',
        severity: 'info',
        basis: 'tool',
        message:
          'The file has no line breaks. It was read as a continuous stream of 120-character records; line numbers below refer to those records.',
        fix: 'Nothing to fix if your bank accepts unbroken files. Most bank guides ask for a CRLF after every record.',
      }),
    );
  }

  const orderError = (lineNumber: number, kind: AbaLineKind, text: string, message: string, fix: string): void => {
    findings.push(
      makeAbaFinding({
        code: 'RECORD_ORDER',
        severity: 'error',
        line: lineNumber,
        recordType: abaRecordTypeLabel(kind),
        field: 'Record Type',
        start: 1,
        end: 1,
        value: text.slice(0, 1),
        message,
        fix,
      }),
    );
  };

  const open = (): AbaBatch => {
    const batch: AbaBatch = { header: null, details: [], total: null };
    batches.push(batch);
    return batch;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNumber = i + 1;

    if (isBlank(raw)) {
      lineKinds[i] = 'blank';
      if (i < lastContentIndex) {
        findings.push(
          makeAbaFinding({
            code: 'BLANK_LINE',
            severity: 'error',
            line: lineNumber,
            message: 'Blank line inside the file. Every line must be a 120-character record.',
            fix: 'Delete the blank line.',
          }),
        );
      } else if (i === lastContentIndex + 1 && lastContentIndex >= 0) {
        findings.push(
          makeAbaFinding({
            code: 'TRAILING_BLANK_LINES',
            severity: 'warning',
            basis: 'bank-practice',
            line: lineNumber,
            message: `The file ends with ${lines.length - 1 - lastContentIndex} blank line(s) after the last record. They were ignored here, but some bank systems read them as invalid records.`,
            fix: 'Remove the blank lines at the end of the file, keeping a single line ending after the file total record.',
          }),
        );
      }
      continue;
    }

    recordCount++;

    // Tolerate whitespace after position 120, with a warning.
    let text = raw;
    if (raw.length > ABA_RECORD_LENGTH && isBlank(raw.slice(ABA_RECORD_LENGTH))) {
      text = raw.slice(0, ABA_RECORD_LENGTH);
      if (trailingWhitespaceCount === 0) trailingWhitespaceFirstLine = lineNumber;
      trailingWhitespaceCount++;
    }

    const typeChar = text.charAt(0);
    const kind: AbaLineKind = typeChar === '0' || typeChar === '1' || typeChar === '7' ? typeChar : 'unknown';
    lineKinds[i] = kind;

    if (text.length !== ABA_RECORD_LENGTH) {
      const tooLong = text.length > ABA_RECORD_LENGTH;
      findings.push(
        makeAbaFinding({
          code: 'RECORD_LENGTH',
          severity: 'error',
          line: lineNumber,
          recordType: abaRecordTypeLabel(kind),
          start: tooLong ? ABA_RECORD_LENGTH + 1 : text.length + 1,
          end: tooLong ? text.length : ABA_RECORD_LENGTH,
          value: `${text.length} characters`,
          message: `This record is ${text.length} characters long. Every record must be exactly ${ABA_RECORD_LENGTH} characters.${
            tooLong
              ? ''
              : ' Positions after the point where the line ends were read as blank, so if only trailing spaces are missing no other error is reported for this line.'
          }`,
          fix: tooLong
            ? 'Remove the extra characters. A field earlier in the record is probably too long and has pushed the rest to the right.'
            : 'Pad the record to 120 characters. A field is probably too short, or trailing spaces were stripped by an editor or email program (the header and trailer both end in forty spaces).',
        }),
      );
    }

    const bad = NON_PRINTABLE.exec(text);
    if (bad) {
      const code = text.charCodeAt(bad.index);
      findings.push(
        makeAbaFinding({
          code: 'INVALID_CHARACTER',
          severity: 'error',
          line: lineNumber,
          recordType: abaRecordTypeLabel(kind),
          start: bad.index + 1,
          end: bad.index + 1,
          value: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
          message:
            code === 9
              ? 'This record contains a tab character. Only plain letters, digits, spaces and a limited set of punctuation are allowed.'
              : 'This record contains a character outside plain ASCII, such as an accented letter, a typographic quote or a control character.',
          fix: 'Replace it with a plain character (for example e instead of é) or a space, keeping the record at 120 characters.',
        }),
      );
    }

    const record = (layout: AbaLayoutId): AbaRecord => ({
      line: lineNumber,
      text,
      layout,
      fields: extractAbaFields(ABA_LAYOUTS_BY_ID[layout], text),
    });

    if (kind === 'unknown') {
      findings.push(
        makeAbaFinding({
          code: 'UNKNOWN_RECORD_TYPE',
          severity: 'error',
          line: lineNumber,
          field: 'Record Type',
          start: 1,
          end: 1,
          value: typeChar,
          message: `The record starts with "${typeChar}", which is not an ABA record type. Valid record types are 0 (descriptive), 1 (detail) and 7 (file total).`,
          fix: 'Check that the line was not shifted by a missing or extra character, and that the file is an ABA file rather than a CSV or a bank report.',
        }),
      );
      continue;
    }

    if (kind === '0') {
      if (current && current.total === null) {
        orderError(
          lineNumber,
          kind,
          text,
          current.header
            ? `A second Descriptive Record (0) was found before the File Total Record (7) of the one on line ${current.header.line}.`
            : 'A Descriptive Record (0) was found after detail records. It must be the first record.',
          'Keep one descriptive record, as the first line of the file. If two files were joined together, close the first with its file total record or submit them separately.',
        );
      }
      current = open();
      current.header = record('descriptive');
      strayReported = false;
      continue;
    }

    // Records after the file total belong to nothing: reported once, then ignored.
    if (current && current.total !== null) {
      if (!strayReported) {
        strayReported = true;
        orderError(
          lineNumber,
          kind,
          text,
          `This record comes after the File Total Record (7) on line ${current.total.line}. The file total must be the last record; this record and any that follow it were not counted.`,
          'Move the record before the file total record, or remove it. If two files were joined together, submit them separately.',
        );
      }
      continue;
    }
    if (!current) {
      orderError(lineNumber, kind, text, 'The file does not start with a Descriptive Record (0).', 'Add a descriptive record as the first line of the file.');
      current = open();
    }

    if (kind === '1') {
      current.details.push(record('detail'));
    } else {
      current.total = record('fileTotal');
    }
  }

  if (lastContentIndex >= 0) {
    const last = batches[batches.length - 1];
    if (!last || last.total === null) {
      findings.push(
        makeAbaFinding({
          code: 'MISSING_FILE_TOTAL',
          severity: 'error',
          line: lastContentIndex + 1,
          message: 'The file has no File Total Record (7) at the end.',
          fix: 'Add the file total record as the last line. If the file ends abruptly, it may have been cut off during transfer.',
        }),
      );
    }
  }

  if (trailingWhitespaceCount > 0) {
    findings.push(
      makeAbaFinding({
        code: 'TRAILING_WHITESPACE',
        severity: 'warning',
        line: trailingWhitespaceFirstLine,
        start: ABA_RECORD_LENGTH + 1,
        end: null,
        value: `${trailingWhitespaceCount} record(s)`,
        message: `${trailingWhitespaceCount} record(s) have spaces or tabs after position 120 (first on line ${trailingWhitespaceFirstLine}). The extra whitespace was ignored here, but a bank system may count it and reject the record as too long.`,
        fix: 'Remove whitespace after the 120th character of each line.',
      }),
    );
  }

  return { lineEnding, lineCount: lines.length, recordCount, lineKinds, batches, findings };
}
