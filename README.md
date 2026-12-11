# bankfile-formats

Read, check, build and export bank payment and statement files in TypeScript.

| Format | Region | Read + validate | Generate | Table / CSV |
|---|---|---|---|---|
| NACHA (ACH) | US | yes | yes | yes |
| ABA (Direct Entry, "Cemtex") | Australia | yes | yes | yes |
| CPA 005 (EFT / AFT, 1464-character) | Canada | yes | yes | yes |
| Bacs Standard 18 (reconstructed from public bank guides) | UK | yes | yes | yes |
| SEPA XML pain.001 (.03, .09) and pain.008 (.02, .08) | EU | yes | yes | yes |
| BAI2 | US | yes | no | yes |
| ISO 20022 camt.053 (also camt.052, camt.054) | international | yes | no | yes |
| MT940 / MT942 | international | yes | no | yes |

- **Zero runtime dependencies.** ESM, full type declarations.
- **Runs anywhere JavaScript runs**: browsers, Web Workers and Node 20 or later.
  The library uses no DOM and no Node APIs (only the `bankfile` command line
  tool uses Node).
- **Tolerant readers, strict writers.** `parse` never throws: structural
  problems come back as findings with a line, a position, a message and a fix.
  `generate` refuses a value that does not fit rather than truncate or round it.
- **Honest findings.** Every finding has a `basis`: a rule of the format, a
  common bank requirement, or a note about what was and was not checked.

The same checks run in the browser at **[bankfilecheck.pages.dev](https://bankfilecheck.pages.dev)**,
the hosted, browser-only version of this library: files are checked on your
device and are not uploaded.

> **Format checks only: confirm with your bank.** This library checks a file
> against the published layout of its format and the rules that public sources
> agree on. It cannot know your bank's own requirements, and a file that passes
> here can still be rejected. It is not affiliated with, endorsed by or
> approved by Nacha, AusPayNet, Payments Canada, Bacs or Pay.UK, the European
> Payments Council, BAI, SWIFT, ISO or any bank.

## Install

```sh
npm install bankfile-formats
```

## Entry points

Import only the formats you use:

| Import | Contents |
|---|---|
| `bankfile-formats` | `detectFormat`, byte decoders, CSV helpers, finding basis labels |
| `bankfile-formats/nacha` | NACHA: `parseNacha`, `validateNacha`, `generateNacha`, `entriesToRows`, layouts and code tables |
| `bankfile-formats/aba` | ABA: `parseAba`, `validateAba`, `generateAba`, `abaToRows`, ... |
| `bankfile-formats/cpa005` | CPA 005: `parseCpa005`, `validateCpa005`, `generateCpa005`, `cpa005ToCsv`, samples, ... |
| `bankfile-formats/bacs` | Bacs Standard 18: `parseBacs`, `validateBacs`, `generateBacs`, `bacsToCsvRows`, samples, ... |
| `bankfile-formats/sepa` | SEPA: `parseSepa`, `validateSepa`, `generatePain001`, `generatePain008`, `convertPain001V03ToV09`, IBAN and creditor identifier checks, ... |
| `bankfile-formats/bai2` | BAI2: `parseBai2`, `validateBai2`, `bai2ToRows`, `bai2TransactionsToCsv`, samples, ... |
| `bankfile-formats/camt` | camt.052/053/054: `parseCamt`, `validateCamt`, `camtToRows`, `camtToCsv`, `decodeCamtBytes`, samples, ... |
| `bankfile-formats/mt940` | MT940/MT942: `parseMt940`, `validateMt940`, `mt940ToRows`, `mt940ToCsv`, `decodeMt940Bytes`, samples, ... |
| `bankfile-formats/convert` | CSV rows -> NACHA, ABA, CPA 005, Bacs, pain.001 and pain.008 files |
| `bankfile-formats/samples` | Synthetic NACHA, ABA and SEPA sample files (invented data) |

Every format entry point has the same shape:

```
parse(text)              -> structured read; never throws
validate(text | parsed)  -> { findings, counts, summary, noErrors, verdict }
generate(spec, options)  -> { ok: true, text } | { ok: false, errors }   (payment formats)
```

A finding looks roughly like this (each format's own finding type adds to it; the XML formats, for example, also give the element `path`):

```ts
interface Finding {
  code: string;                      // e.g. 'ENTRY_HASH'
  severity: 'error' | 'warning' | 'info';
  basis: string;                     // e.g. 'nacha-format', 'bank-practice', 'tool'
  line: number | null;               // 1-based
  field: string | null;
  start: number | null;              // 1-based column positions, where they apply
  end: number | null;
  value: string | null;
  message: string;
  fix: string;
}
```

`noErrors` is true when there is no error-severity finding. Warnings mark
things that some banks reject and others accept; notes say what was not
checked.

## Usage

The examples below are run by the test suite (`tests/readme.test.ts`), so they
stay correct. They use the synthetic samples that ship with the library; in
your code the text comes from a file.

### Reading a file

Bank files are bytes. Decode them the way the format expects before parsing:
fixed-width formats one byte per character (so column positions match what a
bank sees), XML and statements by their declared or detected encoding.

```ts
import { readFile } from 'node:fs/promises';
import { decodeFixedWidthBytes, detectFormat } from 'bankfile-formats';
import { validateNacha } from 'bankfile-formats/nacha';

// A sample file from this repository's test fixtures.
// In a browser: new Uint8Array(await file.arrayBuffer())
const bytes = new Uint8Array(await readFile('tests/fixtures/moov/ppd-debit.ach'));
const { text } = decodeFixedWidthBytes(bytes);

console.log(detectFormat(text).format); // 'nacha'
console.log(validateNacha(text).counts);
```

### NACHA (US ACH)

```ts
import assert from 'node:assert/strict';
import { generateNacha, validateNacha } from 'bankfile-formats/nacha';
import { sampleNachaWithErrors } from 'bankfile-formats/samples';

// Validate
const result = validateNacha(sampleNachaWithErrors(), { today: { year: 2030, month: 1, day: 14 } });
for (const f of result.findings) console.log(`${f.severity} line ${f.line} ${f.code}: ${f.message}`);
assert.equal(result.noErrors, false);
assert.deepEqual(
  result.findings.filter((f) => f.severity === 'error').map((f) => f.code),
  ['ROUTING_CHECK_DIGIT', 'BATCH_CREDIT_TOTAL', 'ENTRY_HASH', 'FILE_CREDIT_TOTAL'],
);

// Generate
const generated = generateNacha({
  immediateDestination: '110000000',
  immediateOrigin: '1234567890',
  immediateDestinationName: 'EXAMPLE BANK',
  immediateOriginName: 'EXAMPLE CO',
  fileCreationDate: '300114',
  fileCreationTime: '0930',
  fileIdModifier: 'A',
  batches: [
    {
      companyName: 'EXAMPLE CO',
      companyIdentification: '1234567890',
      secCode: 'PPD',
      companyEntryDescription: 'PAYROLL',
      effectiveEntryDate: '300115',
      odfiIdentification: '11000000',
      entries: [
        { transactionCode: '22', routingNumber: '222222226', accountNumber: '1001001', amountCents: 150000, name: 'ALEX EXAMPLE', identificationNumber: 'E001' },
      ],
    },
  ],
});
if (!generated.ok) throw new Error(generated.errors.map((e) => e.message).join('\n'));
assert.equal(validateNacha(generated.text, { today: { year: 2030, month: 1, day: 14 } }).counts.error, 0);
```

### ABA (Australian Direct Entry)

```ts
import assert from 'node:assert/strict';
import { abaRowToCsvCells, abaToRows, ABA_CSV_COLUMNS, parseAba, validateAba } from 'bankfile-formats/aba';
import { toCsv } from 'bankfile-formats';
import { sampleAba } from 'bankfile-formats/samples';

const text = sampleAba();
const result = validateAba(text, { today: { year: 2030, month: 1, day: 14 } });
assert.equal(result.noErrors, true);
assert.equal(result.summary.transactionCount, 8);

const rows = abaToRows(parseAba(text));
const csv = toCsv([[...ABA_CSV_COLUMNS], ...rows.map((r) => abaRowToCsvCells(r, true /* mask account numbers */))]);
assert.equal(csv.split('\r\n')[0], ABA_CSV_COLUMNS.join(','));
```

### CPA 005 (Canadian EFT)

```ts
import assert from 'node:assert/strict';
import { cpa005SampleFile, cpa005ToCsv, CPA005_SAMPLE_CREATION_DATE, parseCpa005, parseIsoDate, validateCpa005 } from 'bankfile-formats/cpa005';

const text = cpa005SampleFile();
const result = validateCpa005(text, { today: parseIsoDate(CPA005_SAMPLE_CREATION_DATE)! });
// 1484-character, 80-character and EBCDIC files are not supported: they are
// reported with supported: false and never pass.
assert.equal(result.supported, true);
assert.equal(result.noErrors, true);
console.log(cpa005ToCsv(parseCpa005(text), { maskAccounts: true }));
```

### Bacs Standard 18 (UK)

The official Standard 18 specification is not public. The layout was
reconstructed from public bank guides and has not been checked against a
bank-produced file. There is no modulus check and no sort code lookup.

```ts
import assert from 'node:assert/strict';
import { BACS_BASIS_CAVEAT, BACS_NOT_CHECKED, sampleBacs, SAMPLE_BACS_TODAY, validateBacs } from 'bankfile-formats/bacs';

const result = validateBacs(sampleBacs(), { today: SAMPLE_BACS_TODAY });
assert.equal(result.noErrors, true);
// Show these next to any Bacs result:
console.log(BACS_BASIS_CAVEAT);
console.log(BACS_NOT_CHECKED);
```

### SEPA XML (pain.001, pain.008)

```ts
import assert from 'node:assert/strict';
import { checkIban, convertPain001V03ToV09, normaliseIban, validateSepa } from 'bankfile-formats/sepa';
import { samplePain001, samplePain001V03, SAMPLE_SEPA_NOW } from 'bankfile-formats/samples';

const result = validateSepa(samplePain001(), { today: SAMPLE_SEPA_NOW.date });
assert.equal(result.summary.version, 'pain.001.001.09');
assert.equal(result.noErrors, true);

// IBAN check digits (an invented IBAN, written in groups of four)
assert.equal(checkIban(normaliseIban('DE73 9999 9999 0000 0012 34')).ok, true);
assert.equal(checkIban(normaliseIban('DE73 9999 9999 0000 0012 43')).ok, false);

// Rewrite a 2009 credit transfer (pain.001.001.03) as the 2019 version (pain.001.001.09)
const converted = convertPain001V03ToV09(samplePain001V03());
assert.equal(converted.ok, true);
assert.equal(converted.validation?.summary.version, 'pain.001.001.09');
```

### BAI2

```ts
import assert from 'node:assert/strict';
import { bai2CleanSample, bai2ToRows, bai2TransactionsToCsv, parseBai2, validateBai2 } from 'bankfile-formats/bai2';

const text = bai2CleanSample();
const result = validateBai2(text);
assert.equal(result.noErrors, true);
const rows = bai2ToRows(parseBai2(text));
assert.equal(rows.length, 7);
console.log(bai2TransactionsToCsv(rows));
```

### camt.053 (also camt.052, camt.054)

```ts
import assert from 'node:assert/strict';
import { camtToCsv, parseCamt, sampleCamt053, validateCamt } from 'bankfile-formats/camt';

const text = sampleCamt053();
const result = validateCamt(text);
assert.equal(result.noErrors, true);
// Opening balance + entries = closing balance
assert.equal(result.summary.statements[0]?.balanceCheck.status, 'ok');
console.log(camtToCsv(parseCamt(text), { shape: 'entries' }));
```

### MT940 / MT942

```ts
import assert from 'node:assert/strict';
import { mt940SampleClean, mt940ToCsv, parseMt940, validateMt940 } from 'bankfile-formats/mt940';

const text = mt940SampleClean();
const result = validateMt940(text);
assert.equal(result.noErrors, true);
assert.equal(result.summary.balanceChecks.failed, 0);
console.log(mt940ToCsv(parseMt940(text), { delimiter: ';', decimalSeparator: ',' }));
```

### CSV to a payment file

```ts
import assert from 'node:assert/strict';
import { parseDelimited } from 'bankfile-formats';
import { convertCsvToNacha } from 'bankfile-formats/convert';
import { sampleCsv, sampleSettings } from 'bankfile-formats/samples';

const csv = parseDelimited(sampleCsv());
const result = convertCsvToNacha({
  rows: csv.rows.slice(1), // without the header row
  mapping: { name: 0, routing: 1, account: 2, accountType: 3, amount: 4, id: 5, addenda: 6 },
  settings: sampleSettings(),
  now: { date: { year: 2030, month: 1, day: 14 }, time: '0930' },
});
assert.deepEqual(result.rowIssues, []);
assert.equal(result.validation?.noErrors, true);
console.log(result.text);
```

## Command line

```sh
npx bankfile validate payroll.ach              # detect the format, print findings
npx bankfile validate statement.xml --json     # machine-readable report
npx bankfile validate file.txt --format cpa005 # skip detection
npx bankfile to-csv statement.sta > out.csv    # one row per transaction
npx bankfile to-csv payroll.ach --mask-accounts
cat payroll.ach | npx bankfile validate -      # read standard input
```

Formats: `auto` (default), `nacha`, `aba`, `cpa005`, `bacs`, `sepa`, `bai2`,
`camt`, `mt940`. Detection looks at the content, never the file name.

Exit codes: `0` the file has no errors (it may have warnings), `1` the file
has errors or is in an unsupported variant (`to-csv` still writes what it
could read), `2` usage error, unreadable file or unrecognised format.

## What is checked, and what is not

Each format has a sources document in [`docs/`](docs/README.md) that lists
the public sources, which rule came from where, where the sources disagree and
what was chosen. The short version:

**NACHA** ([docs/nacha-sources.md](docs/nacha-sources.md))
- Checked: record layouts and lengths, record order, routing number check
  digits, counts, entry hash, totals, blocking, trace numbers, dates and codes.
  PPD, CCD, WEB and TEL are generated and fully validated.
- Not fully validated: other SEC codes are checked for structure, counts, hash
  and totals only; IAT and ADV are recognised only.
- Not checked: whether a routing number exists, Federal Reserve holidays,
  same-day ACH cut-offs and amount limits, anything in the Nacha Operating
  Rules (a paid publication that was not consulted).

**ABA** ([docs/aba-sources.md](docs/aba-sources.md))
- Checked: the three record types (120 characters), BSB format, transaction
  codes, character set, totals and counts.
- Bank-specific header variants are reported as warnings and never generated.
- Not checked: whether a BSB exists (the BSB directory is not bundled), the
  approved institution abbreviations (only "three upper-case letters"),
  public holidays, and individual banks' unpublished requirements.

**CPA 005** ([docs/cpa005-sources.md](docs/cpa005-sources.md))
- Checked: the 1464-character layout (A, C, D, Z records, six segments per
  record), record counts, dates, institution ID format, trailer totals,
  transaction codes against Payments Canada Standard 007.
- Not supported: 1484-character and 80-character variants, EBCDIC, and
  notice-of-change files. These return `supported: false` and are never
  reported as a pass. E, F, I and J records are recognised, not fully
  validated. The generator writes C and D records only.
- Not verified: the two bank guides behind the bank-specific rules were known
  only from a secondary summary; institution and transit numbers are checked
  for format only; statutory holidays are not known.

**Bacs Standard 18** ([docs/bacs-sources.md](docs/bacs-sources.md))
- The official specification is not public and was not seen; the layout was
  reconstructed from bank guides and one public scheme document. No real
  bank-produced file was available; every fixture is synthetic.
- Not supported: UK modulus checking, sort code or account existence, bank
  holidays, generating AUDDIS files, bank CSV templates.
- Not verified: every numeric position against a scheme document, and whether
  any bank accepts a file the generator writes. Files built with this library
  carry no scheme status of any kind.

**SEPA pain.001 / pain.008** ([docs/sepa-sources.md](docs/sepa-sources.md))
- Checked: structure against tables generated from the official ISO 20022
  schemas of pain.001.001.03/.09 and pain.008.001.02/.08, the SEPA usage rules
  from the EPC implementation guidelines, IBAN and creditor identifier check
  digits, control sums and counts.
- Not supported: other versions and national variants (recognised, structure
  not checked, one warning), instant and non-euro payments, external code
  lists beyond length, national BBAN check digits, collection lead times and
  TARGET holidays.
- Not verified: which banks accept which version; no file was submitted to a
  bank.

**BAI2** ([docs/bai2-sources.md](docs/bai2-sources.md))
- Checked: record structure, counts (errors) and control totals (warnings,
  because banks compute them in more than one way).
- Not supported: generating BAI2, BTRS as such, type code descriptions beyond
  eight codes, joined files.
- Not verified: no real bank file was available; all tests use synthetic data.

**camt.052 / camt.053 / camt.054** ([docs/camt-sources.md](docs/camt-sources.md))
- Checked: the elements the library reads, dates, amounts, and the balance
  arithmetic (opening + entries = closing, as a warning).
- This is **not XML Schema (XSD) validation**: unknown elements, element order
  and maximum lengths are not checked. Files with a DOCTYPE are refused.
- Not verified: several schema versions were not read; no real bank file.

**MT940 / MT942** ([docs/mt940-sources.md](docs/mt940-sources.md))
- A best-effort reader restated from public bank guides. SWIFT's own standard
  was not obtained, so this is **not validation against the SWIFT standard**.
- Checked: tag order and formats, balance arithmetic per message.
- Not supported: generating MT940, envelope blocks, BIC/IBAN validity, MT950.
- Not verified: anything against SWIFT's specification; any real bank file.

## Development

```sh
npm install
npm run typecheck   # the library without Node or DOM types, then everything
npm test            # vitest
npm run build       # tsc -> dist/ with declaration files
```

Requires Node 20 or later. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT, see [LICENSE](LICENSE). Test fixtures from third parties keep their own
licences; see [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
