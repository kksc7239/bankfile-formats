/**
 * Tolerant BAI2 reader.
 *
 * parseBai2 never throws. It reads whatever it is given, joins continuation
 * (88) records onto the record they continue, splits the logical records into
 * fields, nests them into file -> group -> account -> transaction, and reports
 * structural problems as findings. Checking the content of the fields is the
 * validator's job.
 *
 * Reading order matters in BAI2: logical records are joined first and split
 * into fields afterwards, and the fields of a 16 record are read from the
 * left (resolving the funds type, which has a variable number of fields)
 * before the remainder is taken as text. Text may contain commas and slashes,
 * so splitting each physical line on commas would be wrong.
 */

import { splitPhysicalLines } from '../nacha/parse.js';
import { BTRS_ONLY_RECORD_CODES } from './codes.js';
import { BAI2_CONTINUATION_CODE, BAI2_LAYOUTS_BY_CODE, isBai2RecordCode, type Bai2RecordCode } from './fields.js';
import { bai2RecordLabel, makeBai2Finding } from './findings.js';
import type {
  Bai2Account,
  Bai2Field,
  Bai2Finding,
  Bai2FundsType,
  Bai2Group,
  Bai2LineKind,
  Bai2Record,
  Bai2SummaryItem,
  Bai2Transaction,
  ParsedBai2File,
} from './types.js';

const NON_ASCII = /[^\x09\x20-\x7E]/;
const COMMA = 44;
const SLASH = 47;

/** Most UNKNOWN_RECORD_CODE findings reported one by one; the rest are counted. */
const MAX_UNKNOWN_FINDINGS = 20;

/** One physical line of a logical record, with how far it has been read. */
interface Segment {
  readonly line: number;
  readonly text: string;
  pos: number;
  done: boolean;
  /** True once the line was seen to end with a slash. */
  terminated: boolean;
}

interface Logical {
  readonly code: Exclude<Bai2RecordCode, '88'>;
  readonly segments: Segment[];
}

type Item =
  | { readonly type: 'record'; readonly logical: Logical }
  | { readonly type: 'foreign'; readonly line: number; count: number };

function fieldAt(value: string, line: number, from: number): Bai2Field {
  return { value, line, start: from + 1, end: value.length > 0 ? from + value.length : from + 1 };
}

/** Reads delimited fields across the physical lines of one logical record. */
class FieldReader {
  private index = 0;

  constructor(private readonly segments: Segment[]) {}

  /** The next field, or null when the record has no more content. */
  next(): Bai2Field | null {
    while (this.index < this.segments.length && this.segments[this.index]!.done) this.index++;
    const s = this.segments[this.index];
    if (!s) return null;
    const t = s.text;
    const from = s.pos;
    let j = from;
    while (j < t.length) {
      const c = t.charCodeAt(j);
      if (c === COMMA || c === SLASH) break;
      j++;
    }
    if (j >= t.length) {
      s.done = true;
    } else if (t.charCodeAt(j) === SLASH) {
      // A slash ends the physical record; anything after it is disregarded.
      s.done = true;
      s.terminated = true;
    } else {
      s.pos = j + 1;
    }
    return fieldAt(t.slice(from, j), s.line, from);
  }

  /** Everything not yet read, one field per physical line, as text. */
  takeText(): Bai2Field[] {
    const out: Bai2Field[] = [];
    for (; this.index < this.segments.length; this.index++) {
      const s = this.segments[this.index]!;
      if (s.done) continue;
      let value = s.text.slice(s.pos);
      // Text may not begin with a slash: a lone slash here closes a record that has no text.
      if (value === '/') {
        value = '';
        s.terminated = true;
      }
      out.push(fieldAt(value, s.line, s.pos));
      s.done = true;
    }
    return out;
  }
}

/** Read a funds type and the fields that its code brings with it. */
function readFundsType(reader: FieldReader): Bai2FundsType | null {
  const code = reader.next();
  if (!code) return null;
  let known = true;
  let complete = true;
  let valueDate: Bai2Field | null = null;
  let valueTime: Bai2Field | null = null;
  const amounts: Bai2Field[] = [];
  let distributionCount: Bai2Field | null = null;
  const distributions: { days: Bai2Field; amount: Bai2Field | null }[] = [];

  switch (code.value) {
    case '':
    case 'Z':
    case '0':
    case '1':
    case '2':
      break;
    case 'V':
      valueDate = reader.next();
      valueTime = valueDate ? reader.next() : null;
      complete = valueDate !== null && valueTime !== null;
      break;
    case 'S':
      for (let i = 0; i < 3; i++) {
        const f = reader.next();
        if (!f) break;
        amounts.push(f);
      }
      complete = amounts.length === 3;
      break;
    case 'D': {
      distributionCount = reader.next();
      if (!distributionCount || !/^\d+$/.test(distributionCount.value)) {
        complete = false;
        break;
      }
      const wanted = Number(distributionCount.value);
      for (let i = 0; i < wanted; i++) {
        const days = reader.next();
        if (!days) break;
        const amount = reader.next();
        distributions.push({ days, amount });
        if (!amount) break;
      }
      complete = distributions.length === wanted && distributions.every((d) => d.amount !== null);
      break;
    }
    default:
      known = false;
  }
  return { code, known, complete, valueDate, valueTime, amounts, distributionCount, distributions };
}

function baseRecord(logical: Logical, fields: Bai2Field[], terminated: boolean): Bai2Record {
  return {
    code: logical.code,
    line: logical.segments[0]!.line,
    lines: logical.segments.map((s) => s.line),
    raw: logical.segments.map((s) => s.text),
    fields,
    terminated,
  };
}

function readGeneric(logical: Logical): Bai2Record {
  const reader = new FieldReader(logical.segments);
  const fields: Bai2Field[] = [];
  for (let f = reader.next(); f; f = reader.next()) fields.push(f);
  return baseRecord(logical, fields, logical.segments.every((s) => s.terminated));
}

function readAccountHeader(logical: Logical): { record: Bai2Record; items: Bai2SummaryItem[] } {
  const reader = new FieldReader(logical.segments);
  const fields: Bai2Field[] = [];
  const items: Bai2SummaryItem[] = [];
  for (let i = 0; i < 3; i++) {
    const f = reader.next();
    if (!f) break;
    fields.push(f);
  }
  if (fields.length === 3) {
    for (;;) {
      const typeCode = reader.next();
      if (!typeCode) break;
      const amount = reader.next();
      const itemCount = amount ? reader.next() : null;
      const funds = itemCount ? readFundsType(reader) : null;
      const empty =
        typeCode.value === '' && (amount?.value ?? '') === '' && (itemCount?.value ?? '') === '' && (funds?.code.value ?? '') === '';
      // "03,account,,,,,/" is an account with no status or summary data.
      if (!empty) items.push({ typeCode, amount, itemCount, funds });
    }
  }
  return { record: baseRecord(logical, fields, logical.segments.every((s) => s.terminated)), items };
}

function readTransaction(logical: Logical): Bai2Transaction {
  const reader = new FieldReader(logical.segments);
  const fields: Bai2Field[] = [];
  const take = (): Bai2Field | null => {
    const f = reader.next();
    if (f) fields.push(f);
    return f;
  };
  take(); // record code
  const typeCode = take();
  const amount = typeCode ? take() : null;
  const funds = amount ? readFundsType(reader) : null;
  const bankReference = funds ? reader.next() : null;
  const customerReference = bankReference ? reader.next() : null;
  // Only once every field before it has been read is the remainder text.
  const textFields = customerReference ? reader.takeText() : [];
  // The specification gives text no closing slash, but some banks write one at the end of every
  // physical record anyway. A slash that ends a line of text is taken as that terminator.
  let textSlashCount = 0;
  const textLines = textFields.map((f) => {
    if (!f.value.endsWith('/')) return f.value;
    textSlashCount++;
    return f.value.slice(0, -1);
  });
  while (textLines.length > 0 && textLines[0] === '') textLines.shift();
  while (textLines.length > 0 && textLines[textLines.length - 1] === '') textLines.pop();
  return {
    record: baseRecord(logical, fields, true),
    typeCode,
    amount,
    funds,
    bankReference,
    customerReference,
    textLines,
    textFields,
    textSlashCount,
  };
}

function isBlank(s: string): boolean {
  return s.trim() === '';
}

/**
 * Split BAI2 text into physical lines. Shared with the UI so that the line
 * numbers shown in a viewer are the line numbers used in findings.
 *
 * A file with no line breaks at all is cut into fixed-length records when the
 * 01 record states a physical record length that divides the file exactly.
 */
export function splitBai2Lines(input: string): ReturnType<typeof splitPhysicalLines> {
  const first = splitPhysicalLines(input, Number.POSITIVE_INFINITY);
  if (first.lines.length !== 1) return first;
  const only = first.lines[0]!;
  const header = /^01,[^,/]*,[^,/]*,[^,/]*,[^,/]*,[^,/]*,(\d{1,6}),/.exec(only);
  if (!header) return first;
  const length = Number(header[1]);
  if (length < 2 || only.length <= length || only.length % length !== 0) return first;
  return splitPhysicalLines(input, length);
}

export function parseBai2(input: string): ParsedBai2File {
  const { lines, lineEnding, hadByteOrderMark } = splitBai2Lines(typeof input === 'string' ? input : '');
  const findings: Bai2Finding[] = [];
  const lineKinds: Bai2LineKind[] = new Array<Bai2LineKind>(lines.length);
  const btrsLines: number[] = [];

  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && isBlank(lines[lastContentIndex]!)) lastContentIndex--;

  if (lastContentIndex < 0) {
    findings.push(
      makeBai2Finding({
        code: 'EMPTY_FILE',
        severity: 'error',
        message: 'The file is empty.',
        fix: 'Choose a BAI2 file. It starts with a File Header record ("01,") and ends with a File Trailer record ("99,").',
      }),
    );
  }
  if (hadByteOrderMark) {
    findings.push(
      makeBai2Finding({
        code: 'BYTE_ORDER_MARK',
        severity: 'warning',
        basis: 'tool',
        line: 1,
        message:
          'The file starts with a Unicode byte order mark (BOM). It is invisible in most editors and was ignored here, but a program that imports the file may read it as extra characters before the first record.',
        fix: 'If the importing system rejects the file, save it as plain ASCII text or as UTF-8 without BOM.',
      }),
    );
  }
  if (lineEnding === 'none' && lines.length > 1) {
    findings.push(
      makeBai2Finding({
        code: 'NO_LINE_BREAKS',
        severity: 'info',
        basis: 'tool',
        message: `The file has no line breaks. It was read as a stream of fixed-length records of ${lines[0]!.length} characters, the physical record length given in the File Header; line numbers below refer to those records.`,
        fix: 'Nothing to fix.',
      }),
    );
  }

  /* ---- pass 1: physical lines -> logical records (a record plus its 88 continuations) ---- */

  const items: Item[] = [];
  let lastLogical: Logical | null = null;
  let lastForeign: { type: 'foreign'; line: number; count: number } | null = null;
  let blankCount = 0;
  let blankFirstLine = 0;
  let unknownCount = 0;
  let nonAsciiCount = 0;
  let nonAsciiFirstLine = 0;
  let nonAsciiFirstColumn = 0;

  for (let i = 0; i <= lastContentIndex; i++) {
    const lineNumber = i + 1;
    const text = lines[i]!.replace(/\s+$/, '');
    if (text === '') {
      lineKinds[i] = 'blank';
      if (blankCount === 0) blankFirstLine = lineNumber;
      blankCount++;
      continue;
    }
    const odd = NON_ASCII.exec(text);
    if (odd) {
      if (nonAsciiCount === 0) {
        nonAsciiFirstLine = lineNumber;
        nonAsciiFirstColumn = odd.index + 1;
      }
      nonAsciiCount++;
    }
    let cut = 0;
    while (cut < text.length) {
      const c = text.charCodeAt(cut);
      if (c === COMMA || c === SLASH) break;
      cut++;
    }
    const code = text.slice(0, cut);

    if (code === BAI2_CONTINUATION_CODE) {
      lineKinds[i] = '88';
      if (lastLogical) {
        const hasBody = text.charCodeAt(cut) === COMMA;
        lastLogical.segments.push({
          line: lineNumber,
          text,
          pos: hasBody ? cut + 1 : text.length,
          done: !hasBody,
          terminated: !hasBody && text.charCodeAt(cut) === SLASH,
        });
      } else if (lastForeign) {
        lastForeign.count++;
      } else {
        findings.push(
          makeBai2Finding({
            code: 'ORPHAN_CONTINUATION',
            severity: 'error',
            line: lineNumber,
            recordType: bai2RecordLabel('88'),
            field: 'Record Code',
            start: 1,
            end: 2,
            value: '88',
            message: 'A Continuation (88) record is the first record of the file, so there is no record for it to continue.',
            fix: 'A BAI2 file starts with a File Header (01) record. Check whether the beginning of the file is missing.',
          }),
        );
      }
      continue;
    }

    if (isBai2RecordCode(code)) {
      lineKinds[i] = code;
      lastLogical = {
        code: code as Exclude<Bai2RecordCode, '88'>,
        segments: [{ line: lineNumber, text, pos: 0, done: false, terminated: false }],
      };
      lastForeign = null;
      items.push({ type: 'record', logical: lastLogical });
      continue;
    }

    lastLogical = null;
    lastForeign = { type: 'foreign', line: lineNumber, count: 1 };
    items.push(lastForeign);
    if (BTRS_ONLY_RECORD_CODES.includes(code)) {
      lineKinds[i] = 'btrs';
      btrsLines.push(lineNumber);
    } else {
      lineKinds[i] = 'unknown';
      unknownCount++;
      if (unknownCount <= MAX_UNKNOWN_FINDINGS) {
        const shown = code.length > 12 ? `${code.slice(0, 12)}…` : code;
        findings.push(
          makeBai2Finding({
            code: 'UNKNOWN_RECORD_CODE',
            severity: 'error',
            line: lineNumber,
            field: 'Record Code',
            start: 1,
            end: Math.max(1, Math.min(code.length, 12)),
            value: shown,
            message: `The line starts with "${shown}", which is not a BAI2 record code. The record codes are 01, 02, 03, 16, 49, 88, 98 and 99. The line was not interpreted.`,
            fix: 'Check that this is a BAI2 file and not a CSV export or another statement format. If a long line was wrapped by an editor or an email program, the wrapped part needs "88," in front of it to be a continuation record.',
          }),
        );
      }
    }
  }
  for (let i = lastContentIndex + 1; i < lines.length; i++) lineKinds[i] = 'blank';

  if (unknownCount > MAX_UNKNOWN_FINDINGS) {
    findings.push(
      makeBai2Finding({
        code: 'UNKNOWN_RECORD_CODE',
        severity: 'error',
        value: `${unknownCount} lines`,
        message: `${unknownCount} lines do not start with a BAI2 record code. Only the first ${MAX_UNKNOWN_FINDINGS} are listed.`,
        fix: 'Check that this is a BAI2 file.',
      }),
    );
  }
  if (btrsLines.length > 0) {
    findings.push(
      makeBai2Finding({
        code: 'BTRS_RECORD',
        severity: 'info',
        basis: 'tool',
        line: btrsLines[0]!,
        field: 'Record Code',
        start: 1,
        end: 2,
        value: `${btrsLines.length} record(s)`,
        message: `${btrsLines.length} record(s) with code 89 or 90 were found (first on line ${btrsLines[0]}). These belong to BTRS, the successor of BAI2, and are not part of BAI2. They are shown as raw lines and were not interpreted.`,
        fix: 'Nothing to fix. The batch or invoice detail these records carry is not included in the tables or the CSV export.',
      }),
    );
  }
  if (nonAsciiCount > 0) {
    findings.push(
      makeBai2Finding({
        code: 'NON_ASCII_CHARACTERS',
        severity: 'info',
        basis: 'tool',
        line: nonAsciiFirstLine,
        start: nonAsciiFirstColumn,
        end: nonAsciiFirstColumn,
        value: `${nonAsciiCount} line(s)`,
        message: `${nonAsciiCount} line(s) contain characters outside plain ASCII (first on line ${nonAsciiFirstLine}). BAI2 does not define a character encoding, so accented letters and symbols in names or text may not be shown as the bank intended.`,
        fix: 'Nothing to fix. If names look wrong, the file is probably in a different encoding (for example Latin-1) from the one it was read in.',
      }),
    );
  }
  if (blankCount > 0) {
    findings.push(
      makeBai2Finding({
        code: 'BLANK_LINE',
        severity: 'warning',
        basis: 'tool',
        line: blankFirstLine,
        value: `${blankCount} line(s)`,
        message: `${blankCount} blank line(s) inside the file (first on line ${blankFirstLine}) were skipped and not counted as records.`,
        fix: 'Remove the blank lines if the importing system rejects the file.',
      }),
    );
  }

  /* ---- pass 2: nest the logical records and read their fields ---- */

  let header: Bai2Record | null = null;
  let trailer: Bai2Record | null = null;
  const groups: Bai2Group[] = [];
  let group: Bai2Group | null = null;
  let account: Bai2Account | null = null;
  let recordCount = 0;
  let foreignRecordCount = 0;
  let strayReported = false;
  let unterminatedCount = 0;
  let unterminatedFirstLine = 0;
  let first = true;
  let textSlashTotal = 0;
  let textSlashFirstLine = 0;

  const count = (n: number): void => {
    recordCount += n;
    if (group) group.physicalRecordCount += n;
    if (account) account.physicalRecordCount += n;
  };
  const orderError = (line: number, code: string, message: string, fix: string, findingCode = 'RECORD_ORDER'): void => {
    findings.push(
      makeBai2Finding({
        code: findingCode,
        severity: 'error',
        line,
        recordType: bai2RecordLabel(code),
        field: 'Record Code',
        start: 1,
        end: 2,
        value: code,
        message,
        fix,
      }),
    );
  };
  const openGroup = (): Bai2Group => {
    const g: Bai2Group = { header: null, accounts: [], trailer: null, physicalRecordCount: 0, foreignRecordCount: 0 };
    groups.push(g);
    return g;
  };
  const openAccount = (g: Bai2Group): Bai2Account => {
    const a: Bai2Account = { header: null, items: [], transactions: [], trailer: null, physicalRecordCount: 0, foreignRecordCount: 0 };
    g.accounts.push(a);
    return a;
  };
  const closeAccountUnfinished = (line: number, code: string): void => {
    if (!account) return;
    orderError(
      line,
      code,
      `The account that starts on line ${account.header?.line ?? account.transactions[0]?.record.line ?? line} has no Account Trailer (49) record before this ${bai2RecordLabel(code) ?? 'record'}.`,
      'Every account ends with a 49 record carrying its control total and record count. If the file was cut or edited, get a fresh copy from the bank.',
      'MISSING_ACCOUNT_TRAILER',
    );
    account = null;
  };
  const closeGroupUnfinished = (line: number, code: string): void => {
    closeAccountUnfinished(line, code);
    if (!group) return;
    orderError(
      line,
      code,
      `The group that starts on line ${group.header?.line ?? line} has no Group Trailer (98) record before this ${bai2RecordLabel(code) ?? 'record'}.`,
      'Every group ends with a 98 record carrying its control total, number of accounts and record count. If the file was cut or edited, get a fresh copy from the bank.',
      'MISSING_GROUP_TRAILER',
    );
    group = null;
  };
  const noteTermination = (record: Bai2Record, logical: Logical): void => {
    if (record.terminated) return;
    for (const s of logical.segments) {
      if (s.terminated) continue;
      if (unterminatedCount === 0) unterminatedFirstLine = s.line;
      unterminatedCount++;
    }
  };

  for (const item of items) {
    const line = item.type === 'record' ? item.logical.segments[0]!.line : item.line;

    if (trailer) {
      if (!strayReported) {
        strayReported = true;
        orderError(
          line,
          item.type === 'record' ? item.logical.code : '',
          `This record comes after the File Trailer (99) on line ${trailer.line}. The file trailer must be the last record; this record and any that follow it were not read.`,
          'If two files were joined together, open them one at a time. Otherwise remove whatever follows the 99 record.',
        );
      }
      continue;
    }

    if (item.type === 'foreign') {
      first = false;
      count(item.count);
      foreignRecordCount += item.count;
      if (group) (group as Bai2Group).foreignRecordCount += item.count;
      if (account) (account as Bai2Account).foreignRecordCount += item.count;
      continue;
    }

    const logical = item.logical;
    const code = logical.code;
    const physical = logical.segments.length;

    if (first && code !== '01') {
      orderError(
        line,
        code,
        `The file does not start with a File Header (01) record. Its first record is a ${bai2RecordLabel(code)}.`,
        'A BAI2 file starts with a 01 record. Check whether the beginning of the file is missing.',
        'MISSING_FILE_HEADER',
      );
    }
    first = false;

    switch (code) {
      case '01': {
        if (header || groups.length > 0) {
          count(physical);
          orderError(
            line,
            code,
            header
              ? `A second File Header (01) record was found; the first is on line ${header.line}. This one was not used.`
              : 'A File Header (01) record was found after other records. It must be the first record of the file.',
            'Keep one 01 record, as the first line. If two files were joined together, open them one at a time.',
          );
          break;
        }
        header = readGeneric(logical);
        noteTermination(header, logical);
        count(physical);
        break;
      }
      case '02': {
        closeGroupUnfinished(line, code);
        group = openGroup();
        group.header = readGeneric(logical);
        noteTermination(group.header, logical);
        count(physical);
        break;
      }
      case '03': {
        closeAccountUnfinished(line, code);
        if (!group) {
          orderError(
            line,
            code,
            'This Account Identifier (03) record is not inside a group: there is no Group Header (02) record open before it.',
            'An account belongs to a group, which starts with a 02 record and ends with a 98 record.',
          );
          group = openGroup();
        }
        account = openAccount(group);
        const read = readAccountHeader(logical);
        account.header = read.record;
        account.items = read.items;
        noteTermination(read.record, logical);
        count(physical);
        break;
      }
      case '16': {
        if (!account) {
          orderError(
            line,
            code,
            'This Transaction Detail (16) record is not inside an account: there is no Account Identifier (03) record open before it.',
            'A transaction belongs to an account, which starts with a 03 record and ends with a 49 record.',
          );
          if (!group) group = openGroup();
          account = openAccount(group);
        }
        const transaction = readTransaction(logical);
        if (transaction.textSlashCount > 0) {
          if (textSlashTotal === 0) textSlashFirstLine = line;
          textSlashTotal += transaction.textSlashCount;
        }
        (account as Bai2Account).transactions.push(transaction);
        count(physical);
        break;
      }
      case '49': {
        if (!account) {
          count(physical);
          orderError(
            line,
            code,
            'This Account Trailer (49) record does not close an account: there is no Account Identifier (03) record open before it. It was not used.',
            'Each 49 record closes the account started by the 03 record before it. Remove the extra record, or restore the missing 03.',
          );
          break;
        }
        const record = readGeneric(logical);
        noteTermination(record, logical);
        count(physical);
        (account as Bai2Account).trailer = record;
        account = null;
        break;
      }
      case '98': {
        closeAccountUnfinished(line, code);
        if (!group) {
          count(physical);
          orderError(
            line,
            code,
            'This Group Trailer (98) record does not close a group: there is no Group Header (02) record open before it. It was not used.',
            'Each 98 record closes the group started by the 02 record before it. Remove the extra record, or restore the missing 02.',
          );
          break;
        }
        const record = readGeneric(logical);
        noteTermination(record, logical);
        count(physical);
        (group as Bai2Group).trailer = record;
        group = null;
        break;
      }
      case '99': {
        closeGroupUnfinished(line, code);
        trailer = readGeneric(logical);
        noteTermination(trailer, logical);
        count(physical);
        break;
      }
    }
  }

  if (lastContentIndex >= 0 && !trailer) {
    const lastLine = lastContentIndex + 1;
    const open = [account ? 'Account Trailer (49)' : '', group ? 'Group Trailer (98)' : ''].filter((s) => s !== '');
    findings.push(
      makeBai2Finding({
        code: 'MISSING_FILE_TRAILER',
        severity: 'error',
        line: lastLine,
        message: `The file has no File Trailer (99) record at the end${open.length > 0 ? `, and the last ${open.join(' and ')} ${open.length > 1 ? 'are' : 'is'} missing too` : ''}. It may have been cut off during transfer.`,
        fix: 'Get a complete copy of the file from the bank. The totals and record counts of the unfinished part cannot be checked.',
      }),
    );
  }

  if (textSlashTotal > 0) {
    findings.push(
      makeBai2Finding({
        code: 'TEXT_ENDS_WITH_SLASH',
        severity: 'info',
        basis: 'bank-practice',
        line: textSlashFirstLine,
        value: `${textSlashTotal} line(s)`,
        message: `${textSlashTotal} line(s) of transaction text end with a slash (first in the record on line ${textSlashFirstLine}). BAI2 gives text no closing slash, but some banks write one at the end of every record. It was taken as the end of the record and left out of the text shown.`,
        fix: 'Nothing to fix. If a description really does end with a slash, the raw record shows it.',
      }),
    );
  }

  if (unterminatedCount > 0) {
    findings.push(
      makeBai2Finding({
        code: 'MISSING_TERMINATOR',
        severity: 'warning',
        basis: 'bank-practice',
        line: unterminatedFirstLine,
        value: `${unterminatedCount} record(s)`,
        message: `${unterminatedCount} record(s) do not end with a slash (first on line ${unterminatedFirstLine}). BAI2 closes every record that does not end in text with "/". Some banks leave it out; the records were read as if it were there.`,
        fix: 'Nothing to fix if the file came from a bank this way. A stricter importing system may reject it; if it does, add "/" at the end of these records.',
      }),
    );
  }

  return {
    lineEnding,
    lineCount: lines.length,
    recordCount,
    lineKinds,
    header,
    groups,
    trailer,
    foreignRecordCount,
    btrsLines,
    findings,
  };
}

/** The field of a record by its key in the record's layout, or null if the record is too short. */
export function bai2Field(record: Bai2Record | null | undefined, key: string): Bai2Field | null {
  if (!record) return null;
  const index = BAI2_LAYOUTS_BY_CODE[record.code].fields.findIndex((f) => f.key === key);
  return index < 0 ? null : (record.fields[index] ?? null);
}

/** The value of a field by key, or "" if it is absent. */
export function bai2Value(record: Bai2Record | null | undefined, key: string): string {
  return bai2Field(record, key)?.value ?? '';
}
