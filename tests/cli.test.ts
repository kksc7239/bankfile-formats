import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type CliIo } from '../src/cli/run.js';
import { parseDelimited } from '../src/csv/csv.js';
import { ENTRY_CSV_COLUMNS } from '../src/nacha/index.js';
import { ABA_CSV_COLUMNS } from '../src/aba/index.js';
import { cpa005SampleFile } from '../src/cpa005/index.js';
import { sampleFiles } from './cli-helpers.js';

interface Captured {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the CLI in-process against files held in memory. */
async function cli(args: string[], files: Record<string, string | Uint8Array> = {}): Promise<Captured> {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    stdout: (t) => void (stdout += t),
    stderr: (t) => void (stderr += t),
    readFile: async (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`ENOENT: no such file, open '${path}'`);
      return typeof content === 'string' ? new Uint8Array(Buffer.from(content, 'latin1')) : content;
    },
  };
  const code = await run(args, io);
  return { code, stdout, stderr };
}

const SAMPLES = sampleFiles();
const ALL_FILES = Object.fromEntries(Object.entries(SAMPLES).map(([name, s]) => [name, s.text]));

describe('bankfile validate', () => {
  it('detects the format of every sample and exits 0 for clean files, 1 for files with errors', async () => {
    for (const [name, sample] of Object.entries(SAMPLES)) {
      const result = await cli(['validate', name, '--json'], ALL_FILES);
      const report = JSON.parse(result.stdout) as { format: string; noErrors: boolean; counts: { error: number }; findings: unknown[]; verdict: string };
      expect(report.format, name).toBe(sample.format);
      expect(result.code, name).toBe(sample.errors ? 1 : 0);
      expect(report.noErrors, name).toBe(!sample.errors);
      expect(report.counts.error > 0, name).toBe(sample.errors);
      expect(report.verdict.length, name).toBeGreaterThan(0);
    }
  });

  it('prints each finding with severity, line, code and fix in text mode', async () => {
    const result = await cli(['validate', 'nacha-errors.ach'], ALL_FILES);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/^nacha-errors\.ach: NACHA \(US ACH\)/);
    expect(result.stdout).toMatch(/^ERROR line 3 ROUTING_CHECK_DIGIT: /m);
    expect(result.stdout).toMatch(/^ {4}fix: /m);
    expect(result.stdout).toMatch(/^4 error\(s\), \d+ warning\(s\), \d+ note\(s\)$/m);
  });

  it('honours --format, and a file read as the wrong format fails', async () => {
    const as = await cli(['validate', 'nacha.ach', '--format', 'nacha', '--json'], ALL_FILES);
    expect(as.code).toBe(0);
    expect(JSON.parse(as.stdout)).toMatchObject({ format: 'nacha', detectedBy: 'Chosen with --format.' });
    const wrong = await cli(['validate', 'nacha.ach', '--format=aba'], ALL_FILES);
    expect(wrong.code).toBe(1);
    expect(wrong.stdout).toMatch(/ERROR/);
  });

  it('never passes a CPA 005 file in an unsupported variant', async () => {
    const wide = cpa005SampleFile()
      .split('\r\n')
      .filter((l) => l !== '')
      .map((l) => `${l}${' '.repeat(19)}X`)
      .join('\r\n');
    const result = await cli(['validate', 'wide.txt', '--json'], { 'wide.txt': wide });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ format: 'cpa005', supported: false, noErrors: false });
    const csv = await cli(['to-csv', 'wide.txt'], { 'wide.txt': wide });
    expect(csv.code).toBe(1);
    expect(csv.stdout).toBe('');
  });

  it('reads a UTF-16 statement with a byte order mark', async () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from(Buffer.from(SAMPLES['mt940.sta']!.text, 'utf16le'))]);
    const result = await cli(['validate', 'u16.sta', '--json'], { 'u16.sta': utf16 });
    expect(JSON.parse(result.stdout)).toMatchObject({ format: 'mt940' });
  });
});

describe('bankfile to-csv', () => {
  it('writes a header row and one row per transaction for every format', async () => {
    const expectedRows: Record<string, number> = {
      'nacha.ach': 8,
      'aba.aba': 8,
      'cpa005.txt': 8,
      'pain001.xml': 8,
      'pain008.xml': 6,
      'bai2.bai': 7,
    };
    for (const [name, rows] of Object.entries(expectedRows)) {
      const result = await cli(['to-csv', name], ALL_FILES);
      expect(result.code, name).toBe(0);
      expect(result.stderr, name).toBe('');
      expect(parseDelimited(result.stdout).rows.filter((r) => r.some((c) => c !== '')), name).toHaveLength(rows + 1);
    }
    for (const name of ['bacs.txt', 'camt053.xml', 'mt940.sta']) {
      const result = await cli(['to-csv', name], ALL_FILES);
      expect(result.code, name).toBe(0);
      expect(parseDelimited(result.stdout).rows.length, name).toBeGreaterThan(1);
    }
  });

  it('uses the library column names', async () => {
    const nacha = await cli(['to-csv', 'nacha.ach'], ALL_FILES);
    expect(parseDelimited(nacha.stdout).rows[0]).toEqual([...ENTRY_CSV_COLUMNS]);
    const aba = await cli(['to-csv', 'aba.aba'], ALL_FILES);
    expect(parseDelimited(aba.stdout).rows[0]).toEqual([...ABA_CSV_COLUMNS]);
  });

  it('masks account numbers on request', async () => {
    const plain = await cli(['to-csv', 'nacha.ach'], ALL_FILES);
    const masked = await cli(['to-csv', 'nacha.ach', '--mask-accounts'], ALL_FILES);
    expect(plain.stdout).toContain('1001001001');
    expect(masked.stdout).not.toContain('1001001001');
  });

  it('still writes the CSV of a file with errors, but exits 1 and says so', async () => {
    const result = await cli(['to-csv', 'nacha-errors.ach'], ALL_FILES);
    expect(result.code).toBe(1);
    expect(result.stdout.length).toBeGreaterThan(0);
    expect(result.stderr).toMatch(/4 error\(s\)/);
  });
});

describe('bankfile usage errors exit 2', () => {
  it.each([
    [['validate'], /needs a file/],
    [['frobnicate', 'x'], /unknown command/],
    [['validate', 'nacha.ach', '--format', 'xml'], /unknown format "xml"/],
    [['validate', 'nacha.ach', '--format'], /needs a value/],
    [['validate', 'nacha.ach', '--colour'], /Unknown option --colour/],
    [['validate', 'missing.ach'], /cannot read missing\.ach/],
    [['validate', 'unknown.txt'], /could not recognise the format/],
    [[], /Usage:/],
  ])('%j', async (args, message) => {
    const result = await cli(args, { ...ALL_FILES, 'unknown.txt': 'just some text\n' });
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(message);
    expect(result.stdout).toBe('');
  });

  it('prints help and version on stdout with exit 0', async () => {
    const help = await cli(['--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/confirm with your bank/);
    const version = await cli(['--version']);
    expect(version).toMatchObject({ code: 0, stdout: '0.1.0\n' });
  });
});

// The built binary, end to end. Runs after `npm run build`; skipped before it.
const BIN = fileURLToPath(new URL('../dist/cli/bankfile.js', import.meta.url));
describe.skipIf(!existsSync(BIN))('built bankfile binary', () => {
  const fixture = fileURLToPath(new URL('./fixtures/sepa/sample-pain.001.001.09.xml', import.meta.url));

  it('validates a file from disk and from standard input', () => {
    const fromDisk = spawnSync(process.execPath, [BIN, 'validate', fixture], { encoding: 'utf8' });
    expect(fromDisk.status).toBe(0);
    expect(fromDisk.stdout).toMatch(/SEPA XML/);
    const fromStdin = spawnSync(process.execPath, [BIN, 'validate', '-', '--json'], { encoding: 'utf8', input: SAMPLES['nacha-errors.ach']!.text });
    expect(fromStdin.status).toBe(1);
    expect(JSON.parse(fromStdin.stdout)).toMatchObject({ format: 'nacha', noErrors: false });
  });

  it('exits 2 for a missing file', () => {
    const result = spawnSync(process.execPath, [BIN, 'validate', 'does-not-exist.ach'], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/cannot read/);
  });

  it('resolves every subpath export through the package name', () => {
    const subpaths = ['', '/nacha', '/aba', '/cpa005', '/bacs', '/sepa', '/bai2', '/camt', '/mt940', '/convert', '/samples'];
    const script = `const out = {}; for (const p of ${JSON.stringify(subpaths)}) out[p] = Object.keys(await import('bankfile-formats' + p)).length; console.log(JSON.stringify(out));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
    expect(result.stderr).toBe('');
    const counts = JSON.parse(result.stdout) as Record<string, number>;
    for (const p of subpaths) expect(counts[p], p).toBeGreaterThan(3);
  });
});
