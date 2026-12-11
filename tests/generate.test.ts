import { describe, expect, it } from 'vitest';
import { generateNacha, parseNacha, toFileSpec, validateNacha, validateSpec, type NachaEntrySpec } from '../src/nacha/index.js';
import { baseBatch, baseSpec, check, errors, gen, moovFixture, RTN, TODAY } from './helpers.js';

const NINES = '9'.repeat(94);

describe('generateNacha', () => {
  it('produces exactly the expected records for a hand-written example', () => {
    // Every line below is written out by hand from the NACHA layouts, not built with the library.
    const expected = [
      '101 1100000001234567890270113' + '0930' + 'A' + '094' + '10' + '1' + 'EXAMPLE BANK'.padEnd(23) + 'EXAMPLE CO'.padEnd(23) + ' '.repeat(8),
      '5220' + 'EXAMPLE CO'.padEnd(16) + ' '.repeat(20) + '1234567890' + 'PPD' + 'PAYROLL   ' + ' '.repeat(6) + '270115' + '   ' + '1' + '11000000' + '0000001',
      '622' + '222222226' + '1001001'.padEnd(17) + '0000150000' + 'E001'.padEnd(15) + 'ALEX EXAMPLE'.padEnd(22) + '  ' + '0' + '110000000000001',
      '632' + '123456780' + '2002002'.padEnd(17) + '0000234567' + 'E002'.padEnd(15) + 'BLAKE SAMPLE'.padEnd(22) + '  ' + '1' + '110000000000002',
      '705' + 'JAN BONUS'.padEnd(80) + '0001' + '0000002',
      '622' + '111111118' + '3003003'.padEnd(17) + '0000000099' + 'E003'.padEnd(15) + 'CASEY TESTCASE'.padEnd(22) + '  ' + '0' + '110000000000003',
      // 3 entries + 1 addenda = 4; hash 22222222 + 12345678 + 11111111 = 45679011; credits 1500.00 + 2345.67 + 0.99 = 3846.66
      '8220' + '000004' + '0045679011' + '000000000000' + '000000384666' + '1234567890' + ' '.repeat(19) + ' '.repeat(6) + '11000000' + '0000001',
      '9' + '000001' + '000001' + '00000004' + '0045679011' + '000000000000' + '000000384666' + ' '.repeat(39),
      NINES,
      NINES,
    ];
    for (const line of expected) expect(line).toHaveLength(94);
    const result = generateNacha(baseSpec());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.records).toEqual(expected);
    expect(result.text).toBe(expected.join('\n') + '\n');
  });

  it('writes CRLF line endings when asked', () => {
    const text = gen(baseSpec(), { lineEnding: 'CRLF' });
    expect(text.split('\r\n')).toHaveLength(11);
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(check(text).noErrors).toBe(true);
  });

  it('pads the last block with 9s and counts blocks including padding', () => {
    for (const n of [1, 2, 5, 6, 7, 15, 16, 17, 26]) {
      const entries: NachaEntrySpec[] = Array.from({ length: n }, (_, i) => ({
        transactionCode: '22',
        routingNumber: RTN.b,
        accountNumber: String(1000 + i),
        amountCents: 100 + i,
        name: `PERSON ${i}`,
      }));
      const result = generateNacha(baseSpec({ batches: [baseBatch({ entries })] }));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const real = n + 4; // file header, batch header, batch control, file control
      expect(result.records.length % 10, `n=${n}`).toBe(0);
      expect(result.records.length).toBe(Math.ceil(real / 10) * 10);
      expect(result.records.filter((r) => r === NINES)).toHaveLength(result.records.length - real);
      expect(result.records[real - 1]!.slice(7, 13)).toBe(String(result.records.length / 10).padStart(6, '0'));
    }
  });

  it('can leave the file unpadded, with the block count still rounded up', () => {
    const result = generateNacha(baseSpec(), { padBlocks: false });
    expect(result.ok && result.records).toHaveLength(8);
    if (result.ok) {
      expect(result.records[7]!.slice(7, 13)).toBe('000001');
      const v = validateNacha(result.text, { today: TODAY });
      expect(v.noErrors).toBe(true);
      expect(v.findings.map((f) => f.code)).toContain('NOT_BLOCKED');
    }
  });

  it('truncates the entry hash to ten digits', () => {
    const entries: NachaEntrySpec[] = Array.from({ length: 101 }, (_, i) => ({
      transactionCode: '27',
      routingNumber: '999999992',
      accountNumber: String(5000 + i),
      amountCents: 1,
      name: 'HASH TEST',
    }));
    const result = generateNacha(baseSpec({ batches: [baseBatch({ entries, secCode: 'PPD' })] }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const batchControl = result.records.find((r) => r.startsWith('8'))!;
    const fileControl = result.records.find((r) => r.startsWith('9') && r !== NINES)!;
    // 101 * 99,999,999 = 10,099,999,899 -> 0099999899
    expect(batchControl.slice(10, 20)).toBe('0099999899');
    expect(fileControl.slice(21, 31)).toBe('0099999899');
    expect(batchControl.slice(1, 4)).toBe('225');
    expect(validateNacha(result.text, { today: TODAY }).noErrors).toBe(true);
  });

  it('derives the service class code from the entries', () => {
    const credit = { transactionCode: '22', routingNumber: RTN.b, accountNumber: '1', amountCents: 500, name: 'A' };
    const debit = { transactionCode: '27', routingNumber: RTN.c, accountNumber: '2', amountCents: 500, name: 'B' };
    const scc = (entries: NachaEntrySpec[]): string => {
      const r = generateNacha(baseSpec({ batches: [baseBatch({ entries })] }));
      if (!r.ok) throw new Error('generate failed');
      return r.records[1]!.slice(1, 4);
    };
    expect(scc([credit])).toBe('220');
    expect(scc([debit])).toBe('225');
    expect(scc([credit, debit])).toBe('200');
  });

  it('totals debits and credits separately and across batches', () => {
    const result = generateNacha(
      baseSpec({
        batches: [
          baseBatch(),
          baseBatch({
            secCode: 'CCD',
            companyEntryDescription: 'VENDOR PMT',
            entries: [
              { transactionCode: '27', routingNumber: RTN.b, accountNumber: '77', amountCents: 1000000, name: 'DEBTOR ONE' },
              { transactionCode: '37', routingNumber: RTN.c, accountNumber: '88', amountCents: 5, name: 'DEBTOR TWO' },
            ],
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const controls = result.records.filter((r) => r.startsWith('8'));
    expect(controls[1]!.slice(20, 32)).toBe('000001000005');
    expect(controls[1]!.slice(32, 44)).toBe('000000000000');
    expect(controls[1]!.slice(87, 94)).toBe('0000002');
    const fc = result.records.find((r) => r.startsWith('9') && r !== NINES)!;
    expect(fc.slice(1, 7)).toBe('000002');
    expect(fc.slice(13, 21)).toBe('00000006');
    expect(fc.slice(31, 43)).toBe('000001000005');
    expect(fc.slice(43, 55)).toBe('000000384666');
    // Trace sequence continues across batches.
    expect(result.records.filter((r) => r.startsWith('6')).map((r) => r.slice(87, 94))).toEqual([
      '0000001', '0000002', '0000003', '0000004', '0000005',
    ]);
    expect(validateNacha(result.text, { today: TODAY }).noErrors).toBe(true);
  });

  it('adds a leading blank to nine-character destination and origin', () => {
    const r = generateNacha(baseSpec({ immediateOrigin: '123456780' }));
    expect(r.ok && r.records[0]!.slice(3, 23)).toBe(' 110000000 123456780');
  });
});

describe('validateSpec', () => {
  const paths = (spec: Parameters<typeof validateSpec>[0]): string[] => validateSpec(spec).map((e) => e.path);

  it('accepts the base specification', () => {
    expect(validateSpec(baseSpec())).toEqual([]);
  });

  it('refuses to generate instead of truncating or guessing', () => {
    const withEntry = (e: Partial<NachaEntrySpec>): string[] =>
      paths(baseSpec({ batches: [baseBatch({ entries: [{ ...baseBatch().entries[0]!, ...e }] })] }));
    expect(withEntry({ routingNumber: '123456789' })).toContain('batches[0].entries[0].routingNumber');
    expect(withEntry({ routingNumber: '12345678' })).toContain('batches[0].entries[0].routingNumber');
    expect(withEntry({ accountNumber: '123456789012345678' })).toContain('batches[0].entries[0].accountNumber');
    expect(withEntry({ accountNumber: '' })).toContain('batches[0].entries[0].accountNumber');
    expect(withEntry({ name: 'A NAME THAT IS FAR TOO LONG' })).toContain('batches[0].entries[0].name');
    expect(withEntry({ name: 'José' })).toContain('batches[0].entries[0].name');
    expect(withEntry({ amountCents: 10000000000 })).toContain('batches[0].entries[0].amountCents');
    expect(withEntry({ amountCents: 12.5 })).toContain('batches[0].entries[0].amountCents');
    expect(withEntry({ amountCents: -1 })).toContain('batches[0].entries[0].amountCents');
    expect(withEntry({ amountCents: 0 })).toContain('batches[0].entries[0].amountCents');
    expect(withEntry({ transactionCode: '23', amountCents: 100 })).toContain('batches[0].entries[0].amountCents');
    expect(withEntry({ transactionCode: '23', amountCents: 0 })).toEqual([]);
    expect(withEntry({ transactionCode: '99' })).toContain('batches[0].entries[0].transactionCode');
    expect(withEntry({ transactionCode: '21' })).toContain('batches[0].entries[0].transactionCode');
    expect(withEntry({ addenda: 'x'.repeat(81) })).toContain('batches[0].entries[0].addenda');
    expect(withEntry({ identificationNumber: 'x'.repeat(16) })).toContain('batches[0].entries[0].identificationNumber');
  });

  it('checks header and batch settings', () => {
    expect(paths(baseSpec({ immediateDestination: '123456789' }))).toContain('immediateDestination');
    expect(paths(baseSpec({ immediateOrigin: '' }))).toContain('immediateOrigin');
    expect(paths(baseSpec({ fileCreationDate: '271340' }))).toContain('fileCreationDate');
    expect(paths(baseSpec({ fileCreationTime: '2500' }))).toContain('fileCreationTime');
    expect(paths(baseSpec({ fileIdModifier: 'a' }))).toContain('fileIdModifier');
    expect(paths(baseSpec({ batches: [] }))).toContain('batches');
    expect(paths(baseSpec({ batches: [baseBatch({ companyName: 'SEVENTEEN CHARS!!' })] }))).toContain('batches[0].companyName');
    expect(paths(baseSpec({ batches: [baseBatch({ companyName: '' })] }))).toContain('batches[0].companyName');
    expect(paths(baseSpec({ batches: [baseBatch({ secCode: 'IAT' })] }))).toContain('batches[0].secCode');
    expect(paths(baseSpec({ batches: [baseBatch({ effectiveEntryDate: '270230' })] }))).toContain('batches[0].effectiveEntryDate');
    expect(paths(baseSpec({ batches: [baseBatch({ odfiIdentification: '1100000' })] }))).toContain('batches[0].odfiIdentification');
    expect(paths(baseSpec({ batches: [baseBatch({ entries: [] })] }))).toContain('batches[0].entries');
    expect(paths(baseSpec({ batches: [baseBatch({ serviceClassCode: '225' })] }))).toContain('batches[0].serviceClassCode');
    expect(paths(baseSpec({ batches: [baseBatch({ secCode: 'TEL' })] }))).toContain('batches[0].entries[0].transactionCode');
  });

  it('rejects totals that do not fit the control records', () => {
    const big: NachaEntrySpec = { transactionCode: '22', routingNumber: RTN.b, accountNumber: '1', amountCents: 9_999_999_999, name: 'BIG' };
    const entries = Array.from({ length: 101 }, () => ({ ...big }));
    expect(paths(baseSpec({ batches: [baseBatch({ entries })] }))).toContain('batches[0].entries');
  });
});

describe('generator output always validates clean', () => {
  const variants: [string, ReturnType<typeof baseSpec>][] = [
    ['PPD credits', baseSpec()],
    ['CCD debits', baseSpec({ batches: [baseBatch({ secCode: 'CCD', entries: [{ transactionCode: '27', routingNumber: RTN.b, accountNumber: 'AB-12', amountCents: 1, name: 'X' }] })] })],
    ['WEB debits with payment type code', baseSpec({ batches: [baseBatch({ secCode: 'WEB', companyEntryDescription: 'PURCHASE', entries: [{ transactionCode: '27', routingNumber: RTN.c, accountNumber: '9', amountCents: 2599, name: 'WEB PAYER', discretionaryData: 'S', addenda: 'ORDER 1001' }] })] })],
    ['TEL debits', baseSpec({ batches: [baseBatch({ secCode: 'TEL', entries: [{ transactionCode: '37', routingNumber: RTN.d, accountNumber: '9', amountCents: 100, name: 'TEL PAYER', discretionaryData: 'R' }] })] })],
    ['prenotes', baseSpec({ batches: [baseBatch({ entries: [{ transactionCode: '23', routingNumber: RTN.b, accountNumber: '9', amountCents: 0, name: 'PRENOTE ONE' }, { transactionCode: '38', routingNumber: RTN.b, accountNumber: '9', amountCents: 0, name: 'PRENOTE TWO' }] })] })],
    ['mixed balanced', baseSpec({ batches: [baseBatch({ entries: [{ transactionCode: '22', routingNumber: RTN.b, accountNumber: '9', amountCents: 500, name: 'PAYEE' }, { transactionCode: '27', routingNumber: RTN.a, accountNumber: '1', amountCents: 500, name: 'EXAMPLE CO' }] })] })],
    ['three batches', baseSpec({ batches: [baseBatch(), baseBatch({ secCode: 'CCD' }), baseBatch({ companyEntryDescription: 'BONUS' })] })],
    ['maximum amounts', baseSpec({ batches: [baseBatch({ entries: [{ transactionCode: '22', routingNumber: RTN.b, accountNumber: '12345678901234567', amountCents: 9_999_999_999, name: 'N'.repeat(22), identificationNumber: 'I'.repeat(15), addenda: 'A'.repeat(80), discretionaryData: 'ZZ' }] })] })],
  ];
  for (const [label, spec] of variants) {
    for (const lineEnding of ['LF', 'CRLF'] as const) {
      it(`${label} (${lineEnding})`, () => {
        const result = check(gen(spec, { lineEnding }));
        expect(errors(result)).toEqual([]);
        expect(result.findings.filter((f) => f.severity === 'warning')).toEqual([]);
      });
    }
  }

  it('holds for 500 pseudo-random files', () => {
    let seed = 12345;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const routings = [RTN.a, RTN.b, RTN.c, RTN.d, '999999992', '011111111'];
    for (let run = 0; run < 500; run++) {
      const batchCount = 1 + rnd(3);
      const batches = Array.from({ length: batchCount }, () => {
        const sec = ['PPD', 'CCD', 'WEB', 'TEL'][rnd(4)]!;
        const n = 1 + rnd(25);
        const entries: NachaEntrySpec[] = Array.from({ length: n }, (_, i) => {
          const debit = sec === 'TEL' ? true : rnd(2) === 0;
          const savings = rnd(2) === 0;
          const e: NachaEntrySpec = {
            transactionCode: String((savings ? 30 : 20) + (debit ? 7 : 2)),
            routingNumber: routings[rnd(routings.length)]!,
            accountNumber: String(1 + rnd(999999999)),
            amountCents: 1 + rnd(2000000000),
            name: `RECEIVER ${i}`,
          };
          if (sec !== 'TEL' && rnd(3) === 0) e.addenda = `REF ${rnd(100000)}`;
          return e;
        });
        return baseBatch({ secCode: sec, entries });
      });
      const result = generateNacha(baseSpec({ batches }), { lineEnding: rnd(2) ? 'LF' : 'CRLF' });
      expect(result.ok, `run ${run}`).toBe(true);
      if (!result.ok) return;
      for (const r of result.records) expect(r).toHaveLength(94);
      const v = validateNacha(result.text, { today: TODAY });
      expect(v.findings.filter((f) => f.severity !== 'info'), `run ${run}`).toEqual([]);
    }
  });
});

describe('parse -> generate -> parse round trips', () => {
  it('reproduces generated files exactly', () => {
    for (const lineEnding of ['LF', 'CRLF'] as const) {
      const text = gen(baseSpec({ batches: [baseBatch(), baseBatch({ secCode: 'CCD' })] }), { lineEnding });
      const spec = toFileSpec(parseNacha(text));
      expect(spec).not.toBeNull();
      expect(gen(spec!, { lineEnding })).toBe(text);
    }
  });

  for (const name of ['ppd-debit.ach', 'ppd-credit.ach', 'ccd-debit.ach', 'web-credit.ach', 'tel-debit.ach', 'ppd-mixedDebitCredit.ach', 'two-micro-deposits.ach', 'web-debit.ach']) {
    it(`reproduces moov-io sample ${name}`, () => {
      const original = moovFixture(name);
      const parsed = parseNacha(original);
      const spec = toFileSpec(parsed);
      expect(spec, 'toFileSpec').not.toBeNull();
      const regenerated = generateNacha(spec!, { lineEnding: original.includes('\r\n') ? 'CRLF' : 'LF' });
      expect(regenerated.ok, JSON.stringify(regenerated)).toBe(true);
      if (!regenerated.ok) return;
      const originalRecords = original.split(/\r?\n/).filter((l) => l !== '');
      expect(regenerated.records).toEqual(originalRecords);
      // And the regenerated text parses to the same structure.
      const reparsed = parseNacha(regenerated.text);
      expect(reparsed.batches.map((b) => b.entries.map((e) => e.fields))).toEqual(
        parsed.batches.map((b) => b.entries.map((e) => e.fields)),
      );
      expect(reparsed.fileControl!.fields).toEqual(parsed.fileControl!.fields);
    });
  }

  it('declines files it cannot regenerate faithfully', () => {
    expect(toFileSpec(parseNacha(moovFixture('iat-credit.ach')))).toBeNull();
    expect(toFileSpec(parseNacha(moovFixture('ctx-debit.ach')))).toBeNull();
    expect(toFileSpec(parseNacha(moovFixture('return-WEB.ach')))).toBeNull();
    expect(toFileSpec(parseNacha(''))).toBeNull();
  });
});
