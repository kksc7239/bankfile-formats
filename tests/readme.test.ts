/**
 * Runs every TypeScript example in README.md, so that the documentation
 * cannot drift from the code. Each ```ts block that imports the package is
 * written to a temporary module and imported; the examples assert their own
 * results with node:assert.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';

const README = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
const blocks = [...README.matchAll(/```ts\n([\s\S]*?)```/g)]
  .map((m) => m[1]!)
  .filter((code) => /from 'bankfile-formats/.test(code));
const heading = (code: string): string => {
  const before = README.slice(0, README.indexOf(code));
  return [...before.matchAll(/^#+ (.+)$/gm)].pop()?.[1] ?? 'example';
};

const dir = mkdtempSync(join(tmpdir(), 'bankfile-formats-readme-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('README examples', () => {
  it('has an example for every format', () => {
    for (const entry of ['nacha', 'aba', 'cpa005', 'bacs', 'sepa', 'bai2', 'camt', 'mt940', 'convert']) {
      expect(blocks.some((b) => b.includes(`from 'bankfile-formats/${entry}'`)), entry).toBe(true);
    }
  });

  it.each(blocks.map((code, i) => [heading(code), i, code] as const))('%s (block %i) runs', async (_name, i, code) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const file = join(dir, `example-${i}.ts`);
      writeFileSync(file, code);
      await import(/* @vite-ignore */ file);
    } finally {
      log.mockRestore();
    }
  });
});
