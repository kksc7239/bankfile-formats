import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (path: string): string => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Lets the README examples (tests/readme.test.ts) import the package by
    // name, resolved to the sources rather than to a build.
    alias: [
      { find: /^bankfile-formats$/, replacement: src('index.ts') },
      { find: /^bankfile-formats\/samples$/, replacement: src('samples.ts') },
      { find: /^bankfile-formats\/(nacha|aba|cpa005|bacs|sepa|bai2|camt|mt940|convert)$/, replacement: src('$1/index.ts') },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
