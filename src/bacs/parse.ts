/**
 * Tolerant Bacs Standard 18 reader.
 *
 * parseBacs never throws. It reads a full file (VOL1, HDR1, HDR2, UHL1, data
 * records, EOF1, EOF2, UTL1), a file of data records only, or anything in
 * between, with CRLF, LF or no line terminators at all, and reports
 * structural problems as findings. Checking the content of the records is
 * the validator's job.
 */

import { BACS_CONTRA_REFERENCE } from './codes.js';
import {
  BACS_DATA_LENGTH_MULTI,
  BACS_DATA_LENGTH_SINGLE,
  BACS_LABEL_LENGTH,
  BACS_LAYOUTS_BY_ID,
  bacsLabelIdOf,
  extractBacsFields,
  type BacsLabelId,
  type BacsLayoutId,
  type BacsRecordLength,
} from './fields.js';
import { bacsLayoutLabel, makeBacsFinding } from './findings.js';
import type { BacsFinding, BacsGroup, BacsLineKind, BacsRecord, LineEnding, ParsedBacsFile } from './types.js';

export interface BacsPhysicalLines {
  readonly lines: string[];
  readonly lineEnding: LineEnding;
  readonly hadByteOrderMark: boolean;
  /**
   * Set when the input had no line terminators and was cut into records by
   * length: the data record length that was used.
   */
  readonly streamRecordLength: BacsRecordLength | null;
}

/** Something that starts like a label: three capital letters and a digit. */
const LABEL_LIKE = /^[A-Z]{3}[0-9]/;
const FOURTEEN_DIGITS = /^\d{14}/;

function cutStream(body: string, dataLength: number): { records: string[]; exact: boolean; good: number } {
  const records: string[] = [];
  let good = 0;
  let pos = 0;
  let exact = true;
  while (pos < body.length) {
    const head = body.slice(pos, pos + 14);
    const isLabel = LABEL_LIKE.test(head);
    const length = isLabel ? BACS_LABEL_LENGTH : dataLength;
    const record = body.slice(pos, pos + length);
    if (record.length < length) exact = false;
    if (isLabel ? bacsLabelIdOf(head) !== null : FOURTEEN_DIGITS.test(head)) good++;
    records.push(record);
    pos += length;
  }
  return { records, exact, good };
}

/**
 * Split Standard 18 text into records. Text with line terminators is split
 * on them. Text without any is cut by length: 80 characters for each label,
 * and 100 or 106 for each data record, whichever fits the text better.
 */
export function splitBacsLines(input: string): BacsPhysicalLines {
  let text = input;
  let hadByteOrderMark = false;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    hadByteOrderMark = true;
  }
  if (text.length === 0) return { lines: [], lineEnding: 'none', hadByteOrderMark, streamRecordLength: null };

  const body = text.replace(/[\r\n]+$/, '');
  if (!/[\r\n]/.test(body) && body.length > BACS_DATA_LENGTH_MULTI) {
    const single = cutStream(body, BACS_DATA_LENGTH_SINGLE);
    const multi = cutStream(body, BACS_DATA_LENGTH_MULTI);
    const score = (c: { records: string[]; exact: boolean; good: number }): number =>
      (c.exact ? 1 : 0) + c.good / Math.max(1, c.records.length);
    const useMulti = score(multi) > score(single);
    return {
      lines: useMulti ? multi.records : single.records,
      lineEnding: 'none',
      hadByteOrderMark,
      streamRecordLength: useMulti ? BACS_DATA_LENGTH_MULTI : BACS_DATA_LENGTH_SINGLE,
    };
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
  return { lines, lineEnding, hadByteOrderMark, streamRecordLength: null };
}

function isBlank(s: string): boolean {
  return s.trim() === '';
}

/** True if the reference field marks the record as a contra. */
export function isBacsContraReference(reference: string): boolean {
  return reference.trim().toUpperCase() === BACS_CONTRA_REFERENCE;
}

const STAGE: Readonly<Record<Exclude<BacsLabelId, 'vol1'> | 'data', number>> = {
  hdr1: 1,
  hdr2: 2,
  uhl1: 3,
  data: 4,
  eof1: 5,
  eof2: 6,
  utl1: 7,
};

const STAGE_NAMES = ['', 'HDR1', 'HDR2', 'UHL1', 'the data records', 'EOF1', 'EOF2', 'UTL1'] as const;

const LINE_ENDING_TEXT: Readonly<Record<LineEnding, string>> = {
  CRLF: 'Every record ends with CRLF (carriage return and line feed).',
  LF: 'Every record ends with LF (a line feed on its own). Text pasted into a web page always arrives with LF, whatever the original file used.',
  CR: 'Every record ends with CR (a carriage return on its own).',
  mixed: 'The file mixes different line terminators (CRLF, LF or CR).',
  none: 'The file has no line terminators.',
};

export function parseBacs(input: string): ParsedBacsFile {
  const { lines, lineEnding, hadByteOrderMark, streamRecordLength } = splitBacsLines(input);
  const findings: BacsFinding[] = [];
  const lineKinds: BacsLineKind[] = new Array<BacsLineKind>(lines.length);
  const groups: BacsGroup[] = [];
  let vol1: BacsRecord | null = null;
  let recordCount = 0;
  let trailingWhitespaceCount = 0;
  let trailingWhitespaceFirstLine = 0;

  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && isBlank(lines[lastContentIndex]!)) lastContentIndex--;

  if (lastContentIndex < 0) {
    findings.push(
      makeBacsFinding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: 'The file is empty: it contains no records.',
        fix: 'Choose a Standard 18 file: either a full file that starts with a VOL1 label, or a file of 100- or 106-character data records.',
      }),
    );
  }

  if (hadByteOrderMark) {
    findings.push(
      makeBacsFinding({
        code: 'BYTE_ORDER_MARK',
        severity: 'warning',
        basis: 'bank-practice',
        line: 1,
        message:
          'The file starts with a Unicode byte order mark (BOM). It is invisible in most editors, but a bank system is likely to read it as extra characters before the first record. It was ignored here.',
        fix: 'Save the file as plain ASCII (or "ANSI") text, or as UTF-8 without BOM.',
      }),
    );
  }

  if (lastContentIndex >= 0) {
    const cut = lineEnding === 'none' && streamRecordLength !== null;
    findings.push(
      makeBacsFinding({
        code: 'LINE_TERMINATOR',
        severity: 'info',
        basis: 'tool',
        value: lineEnding === 'mixed' ? 'mixed' : lineEnding === 'none' ? 'none' : lineEnding,
        message: `${LINE_ENDING_TEXT[lineEnding]}${
          cut
            ? ` It was read as a continuous stream: 80 characters for each label and ${streamRecordLength} for each data record. Line numbers below are record numbers.`
            : ''
        } No published guide to the full Standard 18 file says which line terminator to use, if any.`,
        fix:
          lineEnding === 'mixed'
            ? 'Save the file with one consistent line terminator, and ask your bank or bureau which one it expects.'
            : 'Nothing to fix unless your bank or bureau asks for something else. Ask which it expects.',
      }),
    );
  }

  const hasLabels = lines.some((l) => bacsLabelIdOf(l) !== null);

  /* ------------------------------ Label order ------------------------------ */
  let current: BacsGroup | null = null;
  let stage = 0;
  let dataOrderReported = false;
  let strayReported = false;

  const orderError = (record: BacsRecord, message: string, fix: string): void => {
    findings.push(
      makeBacsFinding({
        code: 'LABEL_ORDER',
        severity: 'error',
        line: record.line,
        recordType: bacsLayoutLabel(record.layout),
        start: 1,
        end: record.layout === 'data' || record.layout === 'contra' ? null : 4,
        value: record.layout === 'data' || record.layout === 'contra' ? null : record.text.slice(0, 4),
        message,
        fix,
      }),
    );
  };

  const open = (): BacsGroup => {
    const group: BacsGroup = { hdr1: null, hdr2: null, uhl1: null, records: [], eof1: null, eof2: null, utl1: null };
    groups.push(group);
    dataOrderReported = false;
    return group;
  };

  const ORDER_FIX =
    'Put the records in the order VOL1, HDR1, HDR2, UHL1, data records, EOF1, EOF2, UTL1. If two files were joined together, submit them separately.';

  const place = (record: BacsRecord, kind: Exclude<BacsLabelId, 'vol1'> | 'data'): void => {
    if (!hasLabels) {
      current ??= open();
      current.records.push(record);
      return;
    }
    const s = STAGE[kind];
    const name = kind === 'data' ? 'A data record' : kind.toUpperCase();

    if (kind === 'hdr1') {
      if (current && stage < STAGE.utl1) {
        orderError(
          record,
          `A second HDR1 label was found before the UTL1 label of the file that starts on line ${current.hdr1?.line ?? current.records[0]?.line ?? record.line}.`,
          ORDER_FIX,
        );
      }
      current = open();
      current.hdr1 = record;
      stage = s;
      strayReported = false;
      return;
    }

    if (current && stage === STAGE.utl1) {
      if (!strayReported) {
        strayReported = true;
        orderError(
          record,
          `${name} comes after the UTL1 label on line ${current.utl1?.line ?? record.line}. UTL1 ends a file; a further file in the same submission must start with its own HDR1 label.`,
          ORDER_FIX,
        );
      }
      current = open();
      stage = 0;
    } else if (!current) {
      // Records before any HDR1: the missing label is reported at the end.
      current = open();
      stage = 0;
    }

    if (s < stage) {
      if (kind !== 'data' || !dataOrderReported) {
        if (kind === 'data') dataOrderReported = true;
        orderError(record, `${name} comes after ${STAGE_NAMES[stage]}. It belongs before it.`, ORDER_FIX);
      }
    } else if (kind !== 'data' && current[kind] !== null) {
      orderError(record, `A second ${name} label was found; the first is on line ${current[kind]!.line}.`, 'Remove the duplicate label.');
    }
    if (kind === 'data') current.records.push(record);
    else current[kind] ??= record;
    if (s > stage) stage = s;
  };

  /* --------------------------------- Records -------------------------------- */
  let count100 = 0;
  let count106 = 0;
  let first100 = 0;
  let first106 = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNumber = i + 1;

    if (isBlank(raw)) {
      lineKinds[i] = 'blank';
      if (i < lastContentIndex) {
        findings.push(
          makeBacsFinding({
            code: 'BLANK_LINE',
            severity: 'warning',
            basis: 'bank-practice',
            line: lineNumber,
            message: 'Blank line inside the file. It was skipped here, but a bank system is likely to read it as a record of the wrong length.',
            fix: 'Delete the blank line.',
          }),
        );
      } else if (i === lastContentIndex + 1 && lastContentIndex >= 0) {
        findings.push(
          makeBacsFinding({
            code: 'TRAILING_BLANK_LINES',
            severity: 'info',
            basis: 'tool',
            line: lineNumber,
            message: `The file ends with ${lines.length - 1 - lastContentIndex} blank line(s) after the last record. They were ignored.`,
            fix: 'Nothing to fix here. If your bank rejects the file, remove the blank lines at the end.',
          }),
        );
      }
      continue;
    }

    recordCount++;
    const labelId = bacsLabelIdOf(raw);

    if (labelId === null && LABEL_LIKE.test(raw)) {
      lineKinds[i] = 'unknown';
      findings.push(
        makeBacsFinding({
          code: 'UNKNOWN_LABEL',
          severity: 'error',
          line: lineNumber,
          field: 'Label Identifier',
          start: 1,
          end: 4,
          value: raw.slice(0, 4),
          message: `The record starts with "${raw.slice(0, 4)}", which is not a Standard 18 label. The labels are VOL1, HDR1, HDR2, UHL1, EOF1, EOF2 and UTL1; a data record starts with a six-digit sort code.`,
          fix: 'Correct the label identifier in positions 1-4, or remove the record if it does not belong in the file.',
        }),
      );
      continue;
    }

    const layout: BacsLayoutId = labelId ?? 'data';
    let text = raw;
    let lengthOk = true;

    if (labelId !== null) {
      if (raw.length > BACS_LABEL_LENGTH && isBlank(raw.slice(BACS_LABEL_LENGTH))) {
        text = raw.slice(0, BACS_LABEL_LENGTH);
        if (trailingWhitespaceCount === 0) trailingWhitespaceFirstLine = lineNumber;
        trailingWhitespaceCount++;
      }
      lengthOk = text.length === BACS_LABEL_LENGTH;
    } else {
      // Whitespace after the last position is tolerated. If everything after position 100 is blank,
      // the record is read as a 100-character record (a 106-character record ends in a date).
      if (raw.length !== BACS_DATA_LENGTH_SINGLE && raw.length !== BACS_DATA_LENGTH_MULTI) {
        if (raw.length > BACS_DATA_LENGTH_SINGLE && isBlank(raw.slice(BACS_DATA_LENGTH_SINGLE))) {
          text = raw.slice(0, BACS_DATA_LENGTH_SINGLE);
        } else if (raw.length > BACS_DATA_LENGTH_MULTI && isBlank(raw.slice(BACS_DATA_LENGTH_MULTI))) {
          text = raw.slice(0, BACS_DATA_LENGTH_MULTI);
        }
      }
      if (text !== raw) {
        if (trailingWhitespaceCount === 0) trailingWhitespaceFirstLine = lineNumber;
        trailingWhitespaceCount++;
      }
      if (text.length === BACS_DATA_LENGTH_SINGLE) {
        if (count100++ === 0) first100 = lineNumber;
      } else if (text.length === BACS_DATA_LENGTH_MULTI) {
        if (count106++ === 0) first106 = lineNumber;
      } else {
        lengthOk = false;
      }
    }

    const fields = extractBacsFields(BACS_LAYOUTS_BY_ID[layout], text);
    const contra = labelId === null && isBacsContraReference(fields.reference!);
    const record: BacsRecord = { line: lineNumber, text, layout: contra ? 'contra' : layout, fields };
    lineKinds[i] = record.layout;

    if (!lengthOk) {
      const isLabel = labelId !== null;
      const limit = isLabel ? BACS_LABEL_LENGTH : text.length > BACS_DATA_LENGTH_SINGLE ? BACS_DATA_LENGTH_MULTI : BACS_DATA_LENGTH_SINGLE;
      const tooLong = text.length > limit;
      findings.push(
        makeBacsFinding({
          code: 'RECORD_LENGTH',
          severity: 'error',
          line: lineNumber,
          recordType: bacsLayoutLabel(record.layout),
          start: tooLong ? limit + 1 : text.length + 1,
          end: tooLong ? text.length : limit,
          value: `${text.length} characters`,
          message: isLabel
            ? `This ${labelId.toUpperCase()} label is ${text.length} characters long. Every label must be exactly 80 characters.${
                tooLong ? '' : ' Positions after the point where the line ends were read as blank.'
              }`
            : `This data record is ${text.length} characters long. A data record is exactly 100 characters (single processing day) or 106 (multi processing day).${
                tooLong ? '' : ' Positions after the point where the line ends were read as blank.'
              }`,
          fix: tooLong
            ? 'Remove the extra characters. A field earlier in the record is probably too long and has pushed the rest to the right.'
            : `Pad the record with spaces to ${limit} characters. A field is probably too short, or an editor or email program has stripped the spaces at the end of the line.`,
        }),
      );
    }

    if (labelId === 'vol1') {
      if (recordCount > 1 || vol1 !== null) {
        orderError(
          record,
          vol1 !== null
            ? `A second VOL1 label was found; the first is on line ${vol1.line}. A submission has one VOL1 label.`
            : 'The VOL1 label is not the first record. It must come before everything else.',
          ORDER_FIX,
        );
      }
      vol1 ??= record;
      continue;
    }
    place(record, labelId ?? 'data');
  }

  /* ----------------------------- Missing labels ----------------------------- */
  if (hasLabels) {
    const missing = (label: string, line: number, required: boolean, where: string): void => {
      findings.push(
        makeBacsFinding({
          code: required ? 'MISSING_LABEL' : 'MISSING_OPTIONAL_LABEL',
          severity: required ? 'error' : 'warning',
          basis: required ? 'bacs-format' : 'bank-practice',
          line,
          value: label,
          message: required
            ? `The file has other labels but no ${label} label ${where}. A full Standard 18 file needs VOL1, HDR1, HDR2, UHL1, EOF1, EOF2 and UTL1 in that order.`
            : `There is no ${label} label ${where}. Two bank guides require it; one treats it as optional.`,
          fix: required
            ? `Add the ${label} label. If the file ends abruptly, it may have been cut off during transfer.`
            : `Add the ${label} label unless your bank’s guide says it may be left out.`,
        }),
      );
    };
    const firstLine = lines.findIndex((l) => !isBlank(l)) + 1;
    if (vol1 === null) missing('VOL1', firstLine, true, 'at the start');
    for (const g of groups) {
      const start = g.hdr1?.line ?? g.hdr2?.line ?? g.uhl1?.line ?? g.records[0]?.line ?? g.eof1?.line ?? g.eof2?.line ?? g.utl1?.line ?? firstLine;
      const end = g.utl1?.line ?? g.eof2?.line ?? g.eof1?.line ?? g.records[g.records.length - 1]?.line ?? g.uhl1?.line ?? g.hdr2?.line ?? start;
      if (!g.hdr1) missing('HDR1', start, true, 'before the data records');
      if (!g.hdr2) missing('HDR2', g.hdr1?.line ?? start, false, 'after HDR1');
      if (!g.uhl1) missing('UHL1', g.hdr2?.line ?? start, true, 'before the data records');
      if (!g.eof1) missing('EOF1', end, false, 'after the data records');
      if (!g.eof2) missing('EOF2', end, false, 'after EOF1');
      if (!g.utl1) missing('UTL1', end, true, 'at the end');
    }
  } else if (lastContentIndex >= 0 && groups.length > 0) {
    findings.push(
      makeBacsFinding({
        code: 'NO_LABELS',
        severity: 'info',
        basis: 'tool',
        message:
          'This file has data records only: no VOL1, HDR1, HDR2, UHL1, EOF1, EOF2 or UTL1 labels. Some banks take files in this form; others need the labels. Without a UTL1 label there are no totals in the file to check the records against.',
        fix: 'Nothing to fix if your bank accepts files without labels. If it needs a full Standard 18 file, the labels have to be added.',
      }),
    );
  }

  /* ------------------------------ Mixed lengths ----------------------------- */
  const recordLength: BacsRecordLength | null =
    count106 > count100 ? BACS_DATA_LENGTH_MULTI : count100 > 0 ? BACS_DATA_LENGTH_SINGLE : null;
  if (count100 > 0 && count106 > 0) {
    const minority = recordLength === BACS_DATA_LENGTH_MULTI ? BACS_DATA_LENGTH_SINGLE : BACS_DATA_LENGTH_MULTI;
    findings.push(
      makeBacsFinding({
        code: 'MIXED_RECORD_LENGTHS',
        severity: 'error',
        line: minority === BACS_DATA_LENGTH_SINGLE ? first100 : first106,
        recordType: 'Data Record',
        value: `${count100} of 100, ${count106} of 106`,
        message: `The data records are not all the same length: ${count100} are 100 characters and ${count106} are 106. A file is either single processing day (all 100) or multi processing day (all 106, each with a date in positions 101-106).`,
        fix: `Make every data record ${recordLength} characters, or the other length throughout, to match the HDR2 and UHL1 labels.`,
      }),
    );
  }

  if (trailingWhitespaceCount > 0) {
    findings.push(
      makeBacsFinding({
        code: 'TRAILING_WHITESPACE',
        severity: 'warning',
        basis: 'bank-practice',
        line: trailingWhitespaceFirstLine,
        value: `${trailingWhitespaceCount} record(s)`,
        message: `${trailingWhitespaceCount} record(s) have spaces or tabs after their last position (first on line ${trailingWhitespaceFirstLine}). The extra whitespace was ignored here, but a bank system may count it and reject the record as too long.`,
        fix: 'Remove the whitespace after the 80th character of each label and the 100th (or 106th) of each data record.',
      }),
    );
  }

  return { lineEnding, lineCount: lines.length, recordCount, lineKinds, hasLabels, recordLength, vol1, groups, findings };
}
