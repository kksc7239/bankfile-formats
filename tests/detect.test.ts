import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectFormat, FORMAT_IDS, isFormatId, type FormatId } from '../src/index.js';
import { sampleFiles } from './cli-helpers.js';

const fixture = (path: string): string => readFileSync(fileURLToPath(new URL(`./fixtures/${path}`, import.meta.url)), 'latin1');

describe('detectFormat', () => {
  it('recognises every sample the library builds', () => {
    for (const [name, { format, text }] of Object.entries(sampleFiles())) {
      expect(detectFormat(text).format, name).toBe(format);
    }
  });

  it('recognises the redistributable fixtures', () => {
    const expectations: [string, FormatId][] = [
      ['cpa005/CO14821.txt', 'cpa005'],
      ['sepa/sample-pain.001.001.03.xml', 'sepa'],
      ['sepa/sample-pain.008.001.08.xml', 'sepa'],
      ...readdirSync(fileURLToPath(new URL('./fixtures/bacs/', import.meta.url)))
        .filter((n) => n.endsWith('.txt'))
        .map((n): [string, FormatId] => [`bacs/${n}`, 'bacs']),
    ];
    for (const [path, format] of expectations) expect(detectFormat(fixture(path)).format, path).toBe(format);
  });

  it('recognises the well-formed NACHA fixtures', () => {
    for (const name of ['ppd-debit.ach', 'ccd-debit.ach', 'web-credit.ach', 'iat-credit.ach', 'ctx-debit.ach', '20110805A.ach']) {
      expect(detectFormat(fixture(`moov/${name}`)).format, name).toBe('nacha');
    }
  });

  it('skips a byte order mark and leading blank lines', () => {
    expect(detectFormat('﻿\r\n01,SENDER,RECEIVER,301231,0900,1,,,2/').format).toBe('bai2');
  });

  it('returns null with a reason for anything else', () => {
    for (const text of ['', '   ', 'hello world', '<html><body/></html>', 'a,b,c\n1,2,3\n']) {
      const result = detectFormat(text);
      expect(result.format, text).toBeNull();
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  it('lists every format id once', () => {
    expect(new Set(FORMAT_IDS).size).toBe(8);
    expect(isFormatId('mt940')).toBe(true);
    expect(isFormatId('auto')).toBe(false);
  });
});
