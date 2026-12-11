/**
 * Delimited text (CSV / TSV) reading and writing. Pure functions, no DOM.
 */

export type Delimiter = ',' | '\t' | ';' | '|';

export interface ParsedDelimited {
  readonly delimiter: Delimiter;
  /** All rows, including the header row if there is one. Fully empty rows are dropped. */
  readonly rows: string[][];
  /** 1-based line number in the input on which each row starts. */
  readonly rowLines: number[];
  /** True if a quoted field was still open at the end of the input. */
  readonly unterminatedQuote: boolean;
}

/**
 * Guess the delimiter from the first non-empty line: a tab wins if present
 * (that is what a paste from Excel or Google Sheets contains), then the most
 * frequent of comma, semicolon and pipe outside quotes.
 */
export function detectDelimiter(text: string): Delimiter {
  const firstLine = text.split(/\r\n|\n|\r/).find((l) => l.trim() !== '') ?? '';
  if (firstLine.includes('\t')) return '\t';
  const counts: Record<string, number> = { ',': 0, ';': 0, '|': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]!++;
  }
  let best: Delimiter = ',';
  for (const d of [',', ';', '|'] as const) {
    if (counts[d]! > counts[best]!) best = d;
  }
  return best;
}

/**
 * Parse delimited text following RFC 4180: fields may be quoted with double
 * quotes, a doubled quote inside a quoted field is a literal quote, and
 * quoted fields may contain delimiters and line breaks.
 */
export function parseDelimited(input: string, delimiter?: Delimiter): ParsedDelimited {
  let text = input;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  const rowLines: number[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let line = 1;
  let rowStartLine = 1;

  const endField = (): void => {
    row.push(fieldWasQuoted ? field : field.trim());
    field = '';
    fieldWasQuoted = false;
  };
  const endRow = (): void => {
    endField();
    if (row.some((c) => c !== '')) {
      rows.push(row);
      rowLines.push(rowStartLine);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      inQuotes = true;
      fieldWasQuoted = true;
      field = '';
    } else if (ch === d) {
      endField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowStartLine = line;
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0 || fieldWasQuoted) endRow();

  return { delimiter: d, rows, rowLines, unterminatedQuote: inQuotes };
}

/**
 * Neutralise spreadsheet formula injection.
 *
 * Excel, Google Sheets and LibreOffice treat a cell that begins with
 * = + - @ (or a tab or carriage return) as a formula. A name such as
 * "=HYPERLINK(...)" inside a payment file would then execute when the
 * exported CSV is opened. Such cells are prefixed with an apostrophe, which
 * spreadsheets display as plain text.
 */
export function neutraliseFormula(value: string): string {
  return /^[\s]*[=+\-@]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value;
}

/** Quote a cell if it contains the delimiter, a quote or a line break. */
export function quoteCell(value: string, delimiter: string = ','): string {
  if (value.includes('"') || value.includes(delimiter) || /[\r\n]/.test(value) || /^\s|\s$/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export interface ToCsvOptions {
  delimiter?: ',' | ';' | '\t';
  /** Line ending between rows. Default CRLF, as in RFC 4180. */
  eol?: '\r\n' | '\n';
  /** Prefix cells that a spreadsheet would read as a formula. Default true. */
  neutraliseFormulas?: boolean;
}

export function toCsv(rows: Iterable<readonly string[]>, options: ToCsvOptions = {}): string {
  const delimiter = options.delimiter ?? ',';
  const eol = options.eol ?? '\r\n';
  const neutralise = options.neutraliseFormulas ?? true;
  const out: string[] = [];
  for (const row of rows) {
    out.push(
      row
        .map((cell) => {
          const safe = neutralise ? neutraliseFormula(cell) : cell;
          // Tabs and line breaks cannot be represented in tab-separated clipboard text.
          return delimiter === '\t' ? safe.replace(/[\t\r\n]+/g, ' ') : quoteCell(safe, delimiter);
        })
        .join(delimiter),
    );
  }
  return out.join(eol) + eol;
}
