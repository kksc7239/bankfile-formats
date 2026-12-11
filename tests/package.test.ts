/**
 * Package-level guarantees: the library runs in browsers and workers (no Node
 * or DOM APIs outside the CLI), shared helpers stay free of any format, and
 * every subpath export points at a source entry.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const libraryFiles = walk(SRC).filter((f) => f.endsWith('.ts') && !relative(SRC, f).startsWith('cli'));

describe('package', () => {
  // Node and DOM APIs are ruled out by `npm run typecheck`: tsconfig.lib.json
  // checks the library with neither Node types nor the DOM lib.
  it('library code imports nothing but its own modules', () => {
    for (const file of libraryFiles) {
      const text = readFileSync(file, 'utf8');
      const where = relative(ROOT, file);
      for (const m of text.matchAll(/^\s*(?:import|export)[^'"]*from\s+'([^']+)'/gm)) expect(m[1], where).toMatch(/^\.\.?\//);
    }
  });

  it('keeps the helpers every format uses free of any format', () => {
    for (const file of ['csv/csv.ts', 'io/decode.ts']) {
      expect(readFileSync(join(SRC, file), 'utf8'), file).not.toMatch(/^import\s/m);
    }
  });

  it('maps every subpath export to a source entry point, with types first', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { exports: Record<string, string | { types: string; default: string }>; bin: Record<string, string> };
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      if (typeof target === 'string') continue;
      expect(Object.keys(target), subpath).toEqual(['types', 'default']);
      const source = target.default.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts');
      expect(existsSync(join(ROOT, source)), `${subpath} -> ${source}`).toBe(true);
      expect(target.types).toBe(target.default.replace(/\.js$/, '.d.ts'));
    }
    expect(existsSync(join(ROOT, pkg.bin['bankfile']!.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts')))).toBe(true);
  });
});
