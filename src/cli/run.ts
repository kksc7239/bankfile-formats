/**
 * The `bankfile` command line tool, as a function so that it can be tested
 * without spawning a process. Uses Node built-ins only.
 *
 * Exit codes:
 *   0  the file has no errors (warnings and notes may still be printed)
 *   1  the file has errors, or is in a variant that is not supported
 *   2  usage error, unreadable file, or format not recognised
 */

import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { detectFormat, FORMAT_IDS, FORMAT_NAMES, isFormatId, type FormatId } from '../detect.js';
import { decodeCsvBytes, decodeFixedWidthBytes } from '../io/decode.js';
import { toCsv } from '../csv/csv.js';
import { ENTRY_CSV_COLUMNS, entriesToRows, parseNacha, rowToCsvCells, validateNacha } from '../nacha/index.js';
import { ABA_CSV_COLUMNS, abaRowToCsvCells, abaToRows, parseAba, validateAba } from '../aba/index.js';
import { cpa005ToCsv, parseCpa005, validateCpa005 } from '../cpa005/index.js';
import { bacsToCsvRows, parseBacs, validateBacs } from '../bacs/index.js';
import { parseSepa, SEPA_CSV_COLUMNS, sepaRowToCsvCells, sepaToRows, validateSepa } from '../sepa/index.js';
import { bai2ToRows, bai2TransactionsToCsv, parseBai2, validateBai2 } from '../bai2/index.js';
import { camtToCsv, decodeCamtBytes, parseCamt, validateCamt } from '../camt/index.js';
import { decodeMt940Bytes, mt940ToCsv, parseMt940, validateMt940 } from '../mt940/index.js';

export const VERSION = '0.1.0';

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly readFile: (path: string) => Promise<Uint8Array>;
}

const defaultIo: CliIo = {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  readFile: async (path) => new Uint8Array(path === '-' ? readFileSync(0) : await readFile(path)),
};

const USAGE = `Usage:
  bankfile validate <file> [--format <format>] [--json]
  bankfile to-csv <file> [--format <format>] [--mask-accounts]
  bankfile --help | --version

Use - as <file> to read standard input.

Formats: auto (default), ${FORMAT_IDS.join(', ')}

validate   checks the file and prints every finding (or JSON with --json)
to-csv     prints one CSV row per transaction to standard output

Exit codes: 0 no errors, 1 the file has errors (or an unsupported variant),
2 usage error, unreadable file or unrecognised format.

These are format checks only. They cannot know your bank's own rules:
confirm with your bank before you rely on a file.
`;

interface CommonFinding {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly line: number | null;
  readonly message: string;
  readonly fix?: string;
}

interface CommonResult {
  readonly findings: readonly CommonFinding[];
  readonly counts: { readonly error: number; readonly warning: number; readonly info: number };
  readonly noErrors: boolean;
  readonly verdict: string;
  readonly summary: unknown;
  readonly supported?: boolean;
}

/** Bytes -> text the way each format's own reader expects them. */
export function decodeFor(format: FormatId, bytes: Uint8Array): { text: string; note: string | null } {
  switch (format) {
    case 'nacha':
    case 'aba':
    case 'cpa005':
    case 'bacs':
      return decodeFixedWidthBytes(bytes);
    case 'sepa':
    case 'bai2':
      return decodeCsvBytes(bytes);
    case 'camt':
      return decodeCamtBytes(bytes);
    case 'mt940':
      return decodeMt940Bytes(bytes, 'auto');
  }
}

function validateAs(format: FormatId, text: string): CommonResult {
  switch (format) {
    case 'nacha':
      return validateNacha(text);
    case 'aba':
      return validateAba(text);
    case 'cpa005':
      return validateCpa005(text);
    case 'bacs':
      return validateBacs(text);
    case 'sepa':
      return validateSepa(text);
    case 'bai2':
      return validateBai2(text);
    case 'camt':
      return validateCamt(text);
    case 'mt940':
      return validateMt940(text);
  }
}

function csvAs(format: FormatId, text: string, maskAccounts: boolean): string {
  switch (format) {
    case 'nacha':
      return toCsv([[...ENTRY_CSV_COLUMNS], ...entriesToRows(parseNacha(text)).map((r) => rowToCsvCells(r, maskAccounts))]);
    case 'aba':
      return toCsv([[...ABA_CSV_COLUMNS], ...abaToRows(parseAba(text)).map((r) => abaRowToCsvCells(r, maskAccounts))]);
    case 'cpa005':
      return cpa005ToCsv(parseCpa005(text), { maskAccounts });
    case 'bacs':
      return toCsv(bacsToCsvRows(parseBacs(text), { maskAccounts }));
    case 'sepa':
      return toCsv([[...SEPA_CSV_COLUMNS], ...sepaToRows(parseSepa(text)).map((r) => sepaRowToCsvCells(r, maskAccounts))]);
    case 'bai2':
      return bai2TransactionsToCsv(bai2ToRows(parseBai2(text)), { maskAccounts });
    case 'camt':
      return camtToCsv(parseCamt(text), { maskAccounts });
    case 'mt940':
      return mt940ToCsv(parseMt940(text), { maskAccounts });
  }
}

interface ParsedArgs {
  readonly command: string | null;
  readonly file: string | null;
  readonly format: string;
  readonly json: boolean;
  readonly maskAccounts: boolean;
  readonly help: boolean;
  readonly version: boolean;
  readonly problem: string | null;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  let format = 'auto';
  let json = false;
  let maskAccounts = false;
  let help = false;
  let version = false;
  let problem: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--json') json = true;
    else if (arg === '--mask-accounts') maskAccounts = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--version' || arg === '-v') version = true;
    else if (arg === '--format' || arg === '-f') {
      const value = argv[++i];
      if (value === undefined) problem = `${arg} needs a value.`;
      else format = value;
    } else if (arg.startsWith('--format=')) format = arg.slice('--format='.length);
    else if (arg.startsWith('-') && arg !== '-') problem = `Unknown option ${arg}.`;
    else positional.push(arg);
  }
  if (positional.length > 2) problem ??= `Unexpected argument ${positional[2]!}.`;
  return { command: positional[0] ?? null, file: positional[1] ?? null, format, json, maskAccounts, help, version, problem };
}

function formatFinding(f: CommonFinding): string {
  const where = f.line === null ? '' : ` line ${f.line}`;
  const fix = f.fix ? `\n    fix: ${f.fix}` : '';
  return `${f.severity.toUpperCase()}${where} ${f.code}: ${f.message}${fix}\n`;
}

/** Run the CLI. Returns the exit code. */
export async function run(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  const args = parseArgs(argv);
  if (args.version) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }
  if (args.help || args.command === null) {
    (args.help ? io.stdout : io.stderr)(USAGE);
    return args.help ? 0 : 2;
  }
  if (args.problem !== null) {
    io.stderr(`bankfile: ${args.problem}\n\n${USAGE}`);
    return 2;
  }
  if (args.command !== 'validate' && args.command !== 'to-csv') {
    io.stderr(`bankfile: unknown command "${args.command}".\n\n${USAGE}`);
    return 2;
  }
  if (args.file === null) {
    io.stderr(`bankfile: ${args.command} needs a file.\n\n${USAGE}`);
    return 2;
  }
  if (args.format !== 'auto' && !isFormatId(args.format)) {
    io.stderr(`bankfile: unknown format "${args.format}". Use auto or one of: ${FORMAT_IDS.join(', ')}.\n`);
    return 2;
  }

  let bytes: Uint8Array;
  try {
    bytes = await io.readFile(args.file);
  } catch (error) {
    io.stderr(`bankfile: cannot read ${args.file}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  let format: FormatId;
  let detectedBy: string;
  if (args.format === 'auto') {
    const detected = detectFormat(decodeCsvBytes(bytes).text);
    if (detected.format === null) {
      io.stderr(`bankfile: could not recognise the format of ${args.file}. ${detected.reason} Use --format to choose one.\n`);
      return 2;
    }
    format = detected.format;
    detectedBy = detected.reason;
  } else {
    format = args.format as FormatId;
    detectedBy = 'Chosen with --format.';
  }

  const decoded = decodeFor(format, bytes);
  const result = validateAs(format, decoded.text);
  const unsupported = result.supported === false;
  const failed = !result.noErrors || unsupported;

  if (args.command === 'to-csv') {
    if (unsupported) {
      io.stderr(`bankfile: ${result.verdict}\n`);
      return 1;
    }
    io.stdout(csvAs(format, decoded.text, args.maskAccounts));
    if (failed) io.stderr(`bankfile: the file has ${result.counts.error} error(s); the CSV may be incomplete. Run "bankfile validate" to see them.\n`);
    return failed ? 1 : 0;
  }

  if (args.json) {
    io.stdout(
      `${JSON.stringify(
        {
          file: args.file,
          format,
          formatName: FORMAT_NAMES[format],
          detectedBy,
          encodingNote: decoded.note,
          noErrors: result.noErrors,
          ...(result.supported !== undefined ? { supported: result.supported } : {}),
          counts: result.counts,
          verdict: result.verdict,
          findings: result.findings,
          summary: result.summary,
        },
        (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
        2,
      )}\n`,
    );
    return failed ? 1 : 0;
  }

  io.stdout(`${args.file}: ${FORMAT_NAMES[format]} (${detectedBy})\n`);
  if (decoded.note !== null) io.stdout(`note: ${decoded.note}\n`);
  for (const f of result.findings) io.stdout(formatFinding(f));
  const { error, warning, info } = result.counts;
  io.stdout(`\n${error} error(s), ${warning} warning(s), ${info} note(s)\n${result.verdict}\n`);
  return failed ? 1 : 0;
}
