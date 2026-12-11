/**
 * Tolerant NACHA reader.
 *
 * parseNacha never throws. It reads whatever it is given, builds the
 * file -> batch -> entry -> addenda structure as far as the record order
 * allows, and reports structural problems as findings. Checking the content
 * of the records is the validator's job.
 */

import { ALL_LAYOUTS, extractFields, RECORD_LENGTH, type RecordLayoutId } from './fields.js';
import { makeFinding, recordTypeLabel } from './findings.js';
import type {
  Finding,
  LineEnding,
  LineKind,
  ParsedBatch,
  ParsedEntry,
  ParsedFile,
  ParsedRecord,
} from './types.js';

export interface PhysicalLines {
  readonly lines: string[];
  readonly lineEnding: LineEnding;
  readonly hadByteOrderMark: boolean;
}

/**
 * Split input into physical lines. Shared with the UI so that the line
 * numbers shown in the viewer are the line numbers used in findings.
 *
 * - LF, CRLF and CR line endings are all accepted.
 * - A single trailing line ending does not create an extra empty line.
 * - Input with no line endings at all is read as a stream of fixed-length
 *   records (94 characters for NACHA), which is how some mainframe systems
 *   write the file. Other fixed-width formats pass their own record length.
 */
export function splitPhysicalLines(input: string, recordLength: number = RECORD_LENGTH): PhysicalLines {
  let text = input;
  let hadByteOrderMark = false;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    hadByteOrderMark = true;
  }
  if (text.length === 0) return { lines: [], lineEnding: 'none', hadByteOrderMark };

  // A file written as one unbroken stream, possibly with a line ending at the very end.
  const body = text.replace(/[\r\n]+$/, '');
  if (!/[\r\n]/.test(body) && body.length > recordLength && body.length % recordLength === 0) {
    const lines: string[] = [];
    for (let i = 0; i < body.length; i += recordLength) {
      lines.push(body.slice(i, i + recordLength));
    }
    return { lines, lineEnding: 'none', hadByteOrderMark };
  }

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

function isBlank(s: string): boolean {
  return s.trim() === '';
}

const ALL_NINES = /^9+$/;
const NON_PRINTABLE = /[^\x20-\x7E]/;

type State = 'start' | 'afterFileHeader' | 'inBatch' | 'afterBatch' | 'afterFileControl';

export function parseNacha(input: string): ParsedFile {
  const { lines, lineEnding, hadByteOrderMark } = splitPhysicalLines(input);
  const findings: Finding[] = [];
  const lineKinds: LineKind[] = new Array<LineKind>(lines.length);
  const batches: ParsedBatch[] = [];
  const paddingLines: number[] = [];
  let fileHeader: ParsedRecord | null = null;
  let fileControl: ParsedRecord | null = null;
  let currentBatch: ParsedBatch | null = null;
  let previousKind: LineKind | null = null;
  let state: State = 'start';
  let recordCount = 0;
  let missingFileHeaderReported = false;

  let trailingWhitespaceCount = 0;
  let trailingWhitespaceFirstLine = 0;

  // Blank lines after the last record are tolerated with a warning.
  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && isBlank(lines[lastContentIndex]!)) lastContentIndex--;

  if (lastContentIndex < 0) {
    findings.push(
      makeFinding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: 'The file is empty.',
        fix: 'Choose a NACHA file that contains at least a file header, one batch and a file control record.',
      }),
    );
  }

  if (hadByteOrderMark) {
    findings.push(
      makeFinding({
        code: 'BYTE_ORDER_MARK',
        severity: 'warning',
        line: 1,
        message:
          'The file starts with a Unicode byte order mark (BOM). It is invisible in most editors, but a bank system will read it as extra characters before the first record.',
        fix: 'Save the file as plain ASCII or as UTF-8 without BOM.',
      }),
    );
  }
  if (lineEnding === 'mixed') {
    findings.push(
      makeFinding({
        code: 'MIXED_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file mixes different line endings (LF, CRLF or CR).',
        fix: 'Save the file with one consistent line ending. Ask your bank whether it expects CRLF (Windows) or LF (Unix).',
      }),
    );
  } else if (lineEnding === 'CR') {
    findings.push(
      makeFinding({
        code: 'CR_LINE_ENDINGS',
        severity: 'warning',
        basis: 'bank-practice',
        message: 'The file uses bare carriage returns (CR) as line endings, which few systems still produce or accept.',
        fix: 'Save the file with CRLF (Windows) or LF (Unix) line endings.',
      }),
    );
  } else if (lineEnding === 'none' && lines.length > 1) {
    findings.push(
      makeFinding({
        code: 'NO_LINE_BREAKS',
        severity: 'info',
        basis: 'tool',
        message:
          'The file has no line breaks. It was read as a continuous stream of 94-character records; line numbers below refer to those records.',
        fix: 'Nothing to fix if your bank accepts unbroken files. Most banks expect one record per line.',
      }),
    );
  }

  const unexpected = (lineNumber: number, kind: LineKind, text: string, message: string, fix: string): void => {
    findings.push(
      makeFinding({
        code: 'RECORD_ORDER',
        severity: 'error',
        line: lineNumber,
        recordType: recordTypeLabel(kind),
        field: 'Record Type Code',
        start: 1,
        end: 1,
        value: text.slice(0, 1),
        message,
        fix,
      }),
    );
  };

  const closeUnterminatedBatch = (lineNumber: number, kind: LineKind, text: string): void => {
    if (state === 'inBatch' && currentBatch) {
      unexpected(
        lineNumber,
        kind,
        text,
        `The batch that starts on line ${currentBatch.header.line} has no Batch Control (8) record before this record.`,
        'Add a Batch Control (8) record after the last entry of the batch.',
      );
      currentBatch = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNumber = i + 1;

    if (isBlank(raw)) {
      lineKinds[i] = 'blank';
      if (i < lastContentIndex) {
        findings.push(
          makeFinding({
            code: 'BLANK_LINE',
            severity: 'error',
            line: lineNumber,
            message: 'Blank line inside the file. Every line must be a 94-character record.',
            fix: 'Delete the blank line.',
          }),
        );
      } else if (raw.length > 0 || i > lastContentIndex) {
        // Reported once, for the first trailing blank line.
        if (i === lastContentIndex + 1) {
          findings.push(
            makeFinding({
              code: 'TRAILING_BLANK_LINES',
              severity: 'warning',
              basis: 'bank-practice',
              line: lineNumber,
              message: `The file ends with ${lines.length - 1 - lastContentIndex} blank line(s) after the last record. They were ignored here, but some bank systems count them as invalid records.`,
              fix: 'Remove the blank lines at the end of the file.',
            }),
          );
        }
      }
      continue;
    }

    recordCount++;

    // Tolerate whitespace after position 94, with a warning.
    let text = raw;
    if (raw.length > RECORD_LENGTH && isBlank(raw.slice(RECORD_LENGTH))) {
      text = raw.slice(0, RECORD_LENGTH);
      if (trailingWhitespaceCount === 0) trailingWhitespaceFirstLine = lineNumber;
      trailingWhitespaceCount++;
    }

    const allNines = ALL_NINES.test(text);
    const typeChar = text.charAt(0);
    let kind: LineKind;
    if (allNines) kind = 'padding';
    else if ('156789'.includes(typeChar)) kind = typeChar as LineKind;
    else kind = 'unknown';
    lineKinds[i] = kind;

    if (text.length !== RECORD_LENGTH) {
      const tooLong = text.length > RECORD_LENGTH;
      findings.push(
        makeFinding({
          code: 'RECORD_LENGTH',
          severity: 'error',
          line: lineNumber,
          recordType: recordTypeLabel(kind),
          start: tooLong ? RECORD_LENGTH + 1 : text.length + 1,
          end: tooLong ? text.length : RECORD_LENGTH,
          value: `${text.length} characters`,
          message: `This record is ${text.length} characters long. Every record must be exactly ${RECORD_LENGTH} characters.${
            tooLong
              ? ''
              : ' Positions after the point where the line ends were read as blank, so if only trailing spaces are missing no other error is reported for this line.'
          }`,
          fix: tooLong
            ? 'Remove the extra characters. A field earlier in the record is probably too long and has pushed the rest to the right.'
            : 'Pad the record to 94 characters. A field is probably too short, or trailing spaces were stripped by an editor or email program.',
        }),
      );
    }

    const bad = NON_PRINTABLE.exec(text);
    if (bad) {
      const code = text.charCodeAt(bad.index);
      findings.push(
        makeFinding({
          code: 'INVALID_CHARACTER',
          severity: 'error',
          line: lineNumber,
          recordType: recordTypeLabel(kind),
          start: bad.index + 1,
          end: bad.index + 1,
          value: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
          message:
            code === 9
              ? 'This record contains a tab character. Only printable ASCII characters (letters, digits, spaces and common punctuation) are allowed.'
              : 'This record contains a character outside printable ASCII, such as an accented letter, a typographic quote or a control character.',
          fix: 'Replace it with a plain ASCII character (for example e instead of é) or a space, keeping the record at 94 characters.',
        }),
      );
    }

    const record = (layout: RecordLayoutId): ParsedRecord => ({
      line: lineNumber,
      text,
      layout,
      fields: extractFields(ALL_LAYOUTS[layout], text),
    });

    if (kind === 'padding') {
      paddingLines.push(lineNumber);
      previousKind = kind;
      continue;
    }

    if (state === 'afterFileControl') {
      unexpected(
        lineNumber,
        kind,
        text,
        'This record comes after the File Control (9) record. Only all-9 padding records may follow the file control.',
        'Move the record before the file control, or remove it. A file contains exactly one file header and one file control.',
      );
      previousKind = kind;
      continue;
    }

    if (kind !== '1' && state === 'start' && !missingFileHeaderReported) {
      missingFileHeaderReported = true;
      unexpected(
        lineNumber,
        kind,
        text,
        'The file does not start with a File Header (1) record.',
        'Add a File Header record as the first line of the file.',
      );
    }

    switch (kind) {
      case '1': {
        if (state === 'start') {
          fileHeader = record('fileHeader');
          state = 'afterFileHeader';
        } else {
          unexpected(
            lineNumber,
            kind,
            text,
            'A second File Header (1) record was found. A file has exactly one, on the first line.',
            'Remove the extra file header. If two files were joined together, submit them separately or merge their batches under one header.',
          );
        }
        break;
      }
      case '5': {
        closeUnterminatedBatch(lineNumber, kind, text);
        const secCode = text.padEnd(RECORD_LENGTH, ' ').slice(50, 53);
        const header = record(secCode === 'IAT' ? 'iatBatchHeader' : 'batchHeader');
        currentBatch = { header, secCode, entries: [], control: null };
        batches.push(currentBatch);
        state = 'inBatch';
        break;
      }
      case '6': {
        if (state !== 'inBatch' || !currentBatch) {
          unexpected(
            lineNumber,
            kind,
            text,
            'This Entry Detail (6) record is not inside a batch. Entries must come after a Batch Header (5) and before its Batch Control (8).',
            'Add the missing Batch Header before this entry, or move the entry into a batch.',
          );
          break;
        }
        const layout: RecordLayoutId =
          currentBatch.secCode === 'IAT'
            ? 'iatEntryDetail'
            : currentBatch.secCode === 'CTX' || currentBatch.secCode === 'ATX'
              ? 'ctxEntryDetail'
              : 'entryDetail';
        const entry: ParsedEntry = { ...record(layout), addenda: [] };
        currentBatch.entries.push(entry);
        break;
      }
      case '7': {
        const lastEntry: ParsedEntry | undefined =
          state === 'inBatch' && currentBatch ? currentBatch.entries[currentBatch.entries.length - 1] : undefined;
        if (!lastEntry || (previousKind !== '6' && previousKind !== '7')) {
          unexpected(
            lineNumber,
            kind,
            text,
            'This Addenda (7) record does not follow an Entry Detail (6) record. An addenda record belongs to the entry directly above it.',
            'Move the addenda record so that it directly follows its entry, or remove it.',
          );
          break;
        }
        const typeCode = text.slice(1, 3);
        lastEntry.addenda.push(record(typeCode === '05' ? 'addenda' : 'otherAddenda'));
        break;
      }
      case '8': {
        if (state !== 'inBatch' || !currentBatch) {
          unexpected(
            lineNumber,
            kind,
            text,
            'This Batch Control (8) record does not close a batch. There is no open Batch Header (5) before it.',
            'Add the missing Batch Header and entries before it, or remove the record.',
          );
          break;
        }
        currentBatch.control = record('batchControl');
        currentBatch = null;
        state = 'afterBatch';
        break;
      }
      case '9': {
        closeUnterminatedBatch(lineNumber, kind, text);
        fileControl = record('fileControl');
        state = 'afterFileControl';
        break;
      }
      default: {
        findings.push(
          makeFinding({
            code: 'UNKNOWN_RECORD_TYPE',
            severity: 'error',
            line: lineNumber,
            field: 'Record Type Code',
            start: 1,
            end: 1,
            value: typeChar,
            message: `The record starts with "${typeChar}", which is not a NACHA record type. Valid record types are 1, 5, 6, 7, 8 and 9.`,
            fix: 'Check that the line was not shifted by a missing or extra character, and that the file is a NACHA file rather than a CSV or a bank report.',
          }),
        );
      }
    }
    previousKind = kind;
  }

  if (lastContentIndex >= 0) {
    const lastLine = lastContentIndex + 1;
    if (state === 'inBatch' && currentBatch !== null) {
      const open: ParsedBatch = currentBatch;
      findings.push(
        makeFinding({
          code: 'RECORD_ORDER',
          severity: 'error',
          line: lastLine,
          message: `The file ends inside the batch that starts on line ${open.header.line}: there is no Batch Control (8) record.`,
          fix: 'Add the Batch Control record and the File Control record. The file may have been cut off during transfer.',
        }),
      );
    }
    if (!fileControl) {
      findings.push(
        makeFinding({
          code: 'MISSING_FILE_CONTROL',
          severity: 'error',
          line: lastLine,
          message: 'The file has no File Control (9) record.',
          fix: 'Add a File Control record after the last batch. If the file ends abruptly, it may have been cut off during transfer.',
        }),
      );
    }
    if (!fileHeader && !missingFileHeaderReported) {
      findings.push(
        makeFinding({
          code: 'RECORD_ORDER',
          severity: 'error',
          line: 1,
          message: 'The file has no File Header (1) record.',
          fix: 'Add a File Header record as the first line of the file.',
        }),
      );
    }
  }

  if (trailingWhitespaceCount > 0) {
    findings.push(
      makeFinding({
        code: 'TRAILING_WHITESPACE',
        severity: 'warning',
        line: trailingWhitespaceFirstLine,
        start: RECORD_LENGTH + 1,
        end: null,
        value: `${trailingWhitespaceCount} record(s)`,
        message: `${trailingWhitespaceCount} record(s) have spaces or tabs after position 94 (first on line ${trailingWhitespaceFirstLine}). The extra whitespace was ignored here, but a bank system may count it and reject the record as too long.`,
        fix: 'Remove whitespace after the 94th character of each line.',
      }),
    );
  }

  return {
    lineEnding,
    lineCount: lines.length,
    recordCount,
    lineKinds,
    fileHeader,
    batches,
    fileControl,
    paddingLines,
    findings,
  };
}
