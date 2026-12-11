# SEPA pain.001 / pain.008: sources, rules and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

It covers every rule of the SEPA modules (`src/sepa/`,
`src/convert/csvToPain001.ts`, `src/convert/csvToPain008.ts`): where it comes
from, how well it is confirmed, where sources disagree, and what is not
supported or not verified.

Scope: ISO 20022 customer payment initiation as used for SEPA.

| Message | Versions checked and generated |
|---|---|
| Credit transfer (`CstmrCdtTrfInitn`) | `pain.001.001.03` (2009), `pain.001.001.09` (2019) |
| Direct debit (`CstmrDrctDbtInitn`) | `pain.008.001.02` (2009), `pain.008.001.08` (2019) |

Status labels:

- **XSD** — enforced by the official ISO schema of the declared version.
- **CONFIRMED** — two or more independent sources agree.
- **SINGLE-SOURCE** — the EPC guidelines only (three EPC guideline documents
  that repeat the same sentence count as one source).
- **TOOL** — a plausibility check or a note; not a rule of the format.

Severity policy: XSD and CONFIRMED rules may be errors. SINGLE-SOURCE,
bank-specific and disputed rules are warnings with basis `bank-practice`.
No error is ever raised on the strength of one source.

## 1. Sources actually read

Fetched on 2026-12-11. "Read" means the text was extracted and the relevant
parts were read directly when the library was written; nothing is quoted from memory.

| Key | Document | URL | What was read |
|---|---|---|---|
| ISO-XSD | Official ISO 20022 schemas | `https://www.iso20022.org/sites/default/files/documents/messages/pain/schemas/<id>.xsd` for the four ids above | All four files, mechanically (see section 2) |
| EPC132 | EPC132-08 SCT Customer-to-PSP Implementation Guidelines 2025 v1.0 | https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC132-08%20SCT%20C2PSP%20IG%202025%20V1.0.pdf | Every usage and format rule of the pain.001 table (indexes 1.0–2.181), extracted to text |
| EPC130 | EPC130-08 SDD Core Customer-to-PSP Implementation Guidelines 2025 v1.0 | https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC130-08%20SDD%20Core%20C2PSP%20IG%202025%20V1.0%20.pdf (the file name ends in an encoded space) | Sections 1.1–1.7 in full; every usage and format rule of the pain.008 table (indexes 1.0–2.223) |
| EPC131 | EPC131-08 SDD B2B Customer-to-PSP Implementation Guidelines 2025 v1.0 | https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC131-08%20SDD%20B2B%20C2PSP%20IG%202025%20V1.0.pdf | The pain.008 table, compared line by line with EPC130; the differences are wording and the local instrument value |
| EPC217 | EPC217-08 SEPA Requirements for an Extended Character Set, Best Practices, v1.1 (18 December 2012) | https://www.europeanpaymentscouncil.eu/sites/default/files/KB/files/EPC217-08%20Draft%20Best%20Practices%20SEPA%20Requirements%20for%20Character%20Set%20v1.1.pdf | All 10 pages. The separate conversion spreadsheet it links to was **not** obtained |
| EPC409 | EPC409-09 EPC List of Countries in the SEPA Schemes' Geographical Scope, v8.0 (24 December 2025) | https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-12/EPC409-09%20EPC%20List%20of%20SEPA%20Scheme%20Countries%20v8.0.pdf | Sections 1–5 including the country / BIC / IBAN / currency table |
| STDNUM | python-stdnum `stdnum/iban.dat` (LGPL-2.1+), generated from SWIFT IBAN Registry release 101 | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/stdnum/iban.dat | The whole file; only the BBAN lengths were used, as facts |
| IBANTOOLS | ibantools `src/ibantools.ts` (MIT OR MPL-2.0) | https://raw.githubusercontent.com/Simplify/ibantools/master/src/ibantools.ts | The country table (lengths) only |
| SEPAKING | salesking/sepa_king (MIT): `validator.rb`, `transaction.rb`, `transaction/*.rb`, `account*.rb`, `converter.rb` | https://github.com/salesking/sepa_king | The validation rules in those files |
| SEPAXML | raphaelm/python-sepaxml (MIT): `debit.py` | https://github.com/raphaelm/python-sepaxml | Which fixed values the direct debit builder writes |
| SUMMARY | A secondary summary of SEPA sources, including EPC262-08, compiled before the library was written (not published, not included) | — | In full; its status labels are the starting point of section 4 |

Not obtained: the SWIFT IBAN Registry itself (swift.com returned HTTP 403 to
an automated client); the EPC217-08 conversion spreadsheet; EPC262-08
(creditor identifier overview; it was read for SUMMARY, but not directly when the library was written).

No text was copied from the EPC documents; rule descriptions in the code are
this project's own wording. No code was copied from the libraries above; they
were read as a cross-check of facts (which values are allowed, which fields
are mandatory).

## 2. Schema tables

`src/sepa/schemas.generated.ts` is produced by a script from the four
official XSD files. It holds element names, order, cardinality, choices, and
simple-type facets (length, pattern, enumeration, decimal digits). XSD
annotations are not reproduced. SHA-256 of the files as downloaded:

| File | SHA-256 |
|---|---|
| pain.001.001.03.xsd | `6bb5c6f24250ab807f31f6164142bafd6d43bad8d162a926e258ff4c11e128af` |
| pain.001.001.09.xsd | `de038b373e47b0077b1832ddd81f4b2f1eb25d35721f62da1e38b7f5a09fda24` |
| pain.008.001.02.xsd | `7900f72a3a0d872a99e5be1c7a94586c59e412bf9781ea4c4e78959f84191cd6` |
| pain.008.001.08.xsd | `7edf4e4ce34c47a5567af6a327e22af4ed4007f715822af9f353c94ecc10f5ba` |

The gaps flagged in SUMMARY are closed by these files:

- The root element of pain.008 is `CstmrDrctDbtInitn` (both versions).
- Element order is taken from the XSD, not from the guideline index. The
  generators sort their output by the tables, so they cannot write a wrong order.
- `ReqdColltnDt` is a plain date in both pain.008 versions; `ReqdExctnDt` is a
  plain date in pain.001.001.03 and a choice of `Dt` / `DtTm` in .09.
- `InstdAmt` sits directly under `DrctDbtTxInf` in pain.008 and under `Amt` in pain.001.
- The BIC pattern differs: 2009 `[A-Z]{6,6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3,3}){0,1}`,
  2019 `[A-Z0-9]{4,4}[A-Z]{2,2}[A-Z0-9]{2,2}([A-Z0-9]{3,3}){0,1}`. Each version
  is checked with its own pattern.
- pain.008.001.08 allows the sequence type `RPRE` in addition to the four
  SEPA codes; pain.008.001.02 does not.
- `SvcLvl` may repeat in the 2019 schemas (0..n) and not in the 2009 ones.

How the schema checker was verified (run on 2026-12-11, not part of the unit
tests because it needs `xmllint`):

1. Every generated sample and fixture was validated against the official XSD
   with `xmllint --schema` (libxml2): all validate.
2. Differential test: 1,576 mutated files (elements deleted, duplicated,
   swapped, renamed, inserted; values replaced; attributes changed) across
   the four versions were checked by both `xmllint` and this library. The
   verdict "schema-valid or not" agreed on all 1,576 (1,456 invalid, 120
   valid). The one difference found on the way — a value consisting of spaces
   only is schema-valid — is now a separate warning (`BLANK_VALUE`).

## 3. XML reading

The library is meant to run in Web Workers and Node, where `DOMParser` does
not exist, so it has its own reader (`src/sepa/xml.ts`): elements, attributes, text, CDATA,
the five predefined entities, numeric character references, comments,
processing instructions, namespaces by URI and local name, line and column
of everything.

Security decisions:

- A `<!DOCTYPE ...>` is refused and nothing after it is read. Entity
  declarations therefore cannot exist; entity-expansion ("billion laughs")
  and external-entity attacks are impossible by construction.
- An entity other than the five predefined ones is reported and left as text.
- Limits: 64 MiB of text, nesting depth 64, 5,000,000 elements, 200 reported
  problems; all configurable. The reader is iterative, so depth cannot
  overflow the call stack.
- It never throws; tests feed it truncated, binary and randomly damaged input.

It is not a validating parser and does not check every well-formedness rule
of XML 1.0 (name characters are checked loosely; lone surrogates are not
reported). A file it accepts may still be rejected by a strict XML parser in
those corners.

CAMT statements have a separate reader in `src/camt/xml.ts`. The two were
written independently; they could later be merged into one shared module.

## 4. Rules, sources and severity

### 4.1 Errors

| Finding code(s) | Rule | Status | Sources |
|---|---|---|---|
| `XML_*` | The file is well-formed XML with no DOCTYPE | XSD / XML 1.0 | — |
| `NOT_A_PAYMENT_INITIATION`, `NAMESPACE_MISSING` | The document is a pain.001 or pain.008 with an ISO 20022 namespace | CONFIRMED | ISO-XSD; SUMMARY |
| `MISSING_ELEMENT`, `UNKNOWN_ELEMENT`, `ELEMENT_ORDER`, `CHOICE_CONFLICT`, `TOO_MANY_ELEMENTS`, `EMPTY_ELEMENT`, `TEXT_NOT_ALLOWED`, `UNEXPECTED_CHILD_ELEMENTS`, `UNEXPECTED_ATTRIBUTE`, `MISSING_ATTRIBUTE`, `WRONG_NAMESPACE` | Structure of the declared version | XSD | ISO-XSD |
| `VALUE_TOO_LONG`, `VALUE_NOT_ALLOWED`, `VALUE_FORMAT`, `VALUE_WHITESPACE`, `VALUE_NOT_A_NUMBER`, `VALUE_NEGATIVE`, `VALUE_TOO_MANY_DECIMALS`, `VALUE_TOO_MANY_DIGITS`, `VALUE_NOT_BOOLEAN`, `DATE_FORMAT`, `DATETIME_FORMAT`, `IBAN_FORMAT`, `BIC_FORMAT`, `NB_OF_TXS_FORMAT`, `COUNTRY_FORMAT`, `CURRENCY_FORMAT`, `UETR_FORMAT`, `LEI_FORMAT` | Value facets of the declared version (ids 35, `Ustrd` 140, code lists, patterns, dates) | XSD | ISO-XSD |
| `GRP_NB_OF_TXS_MISMATCH`, `PMT_NB_OF_TXS_MISMATCH`, `GRP_CTRL_SUM_MISMATCH`, `PMT_CTRL_SUM_MISMATCH` | Counts and sums equal what the file contains, at both levels | CONFIRMED | EPC132/130/131 (1.4, 1.5, 2.4, 2.5); SEPAXML and SEPAKING compute them the same way; SUMMARY |
| `IBAN_CHECKSUM` | ISO 7064 MOD 97-10 | CONFIRMED | SUMMARY (verified on three public examples); STDNUM and IBANTOOLS implement it; EPC130 §1.5.2 prints the same conversion table |
| `IBAN_LENGTH` | Fixed length per country | CONFIRMED | STDNUM (from SWIFT registry release 101) and IBANTOOLS agree on all 89 countries; both agree with the 42 lengths in SUMMARY |
| `IDENTIFIER_CHARACTERS`, `IDENTIFIER_SLASH` | `MsgId`, `PmtInfId`, `InstrId`, `EndToEndId`, `MndtId`, `OrgnlMndtId`: basic Latin set only, no leading/trailing `/`, no `//` | CONFIRMED | EPC132/130/131 §1.4; EPC217 §6.3 (a separate document); SEPAKING enforces the same character set on mandate ids |
| `NAME_TOO_LONG` | Party names at most 70 characters | CONFIRMED | EPC132/130/131; SEPAKING (`validates_length_of :name, within: 1..70`) |
| `PAYMENT_METHOD` | `TRF` in pain.001 (`DD` in pain.008 is XSD) | CONFIRMED | EPC132 2.2; SEPAXML; SUMMARY |
| `CHARGE_BEARER` | `SLEV` only | CONFIRMED | EPC132/130/131; SEPAXML writes `SLEV`; SUMMARY |
| `AMOUNT_CURRENCY` | `EUR` only | CONFIRMED | EPC132/130/131; SEPAKING (`schema_compatible?` requires EUR for the SEPA schemas) |
| `AMOUNT_ZERO`, `AMOUNT_DECIMALS` | At least 0.01; at most two decimals | CONFIRMED | EPC132/130/131; SEPAKING (`amount > 0`, rounds to 2) |
| `AGENT_ID_MISSING` | Debtor agent (pain.001), creditor and debtor agent (pain.008): BIC or `Othr/Id` | CONFIRMED | EPC132 2.54, EPC130 2.48 / 2.154; SEPAXML writes `NOTPROVIDED`; SUMMARY |
| `SERVICE_LEVEL` (pain.008 only) | `SvcLvl/Cd` = `SEPA` | CONFIRMED | EPC130/131 2.9; SEPAXML |
| `SEQUENCE_TYPE_MISSING`, `SEQUENCE_TYPE` | `SeqTp` present; `FRST`, `RCUR`, `FNAL` or `OOFF` | CONFIRMED | EPC130/131 2.14; SEPAKING; SEPAXML |
| `LOCAL_INSTRUMENT_MISSING`, `LOCAL_INSTRUMENT`, `LOCAL_INSTRUMENT_MIXED` | `LclInstrm/Cd` present; `CORE` or `B2B`; one value per message | CONFIRMED | EPC130 2.12 (`CORE`), EPC131 2.12 (`B2B`), both: no mixing; SEPAKING; SEPAXML default `CORE` |
| `CREDITOR_ID_MISSING` | A creditor identifier at payment or transaction level | CONFIRMED | EPC130/131 2.71; SEPAKING and SEPAXML require it |
| `CREDITOR_ID_FORMAT`, `CREDITOR_ID_CHECK_DIGITS` | Structure and MOD 97-10 check digits, business code excluded | CONFIRMED | EPC130 §1.5.2 and EPC131 §1.5.2 (read); EPC262 §3–4 and two verified identifiers (per SUMMARY) |
| `CREDITOR_ID_SCHEME_NAME` | `SchmeNm/Prtry` = `SEPA` | CONFIRMED | EPC130/131 2.78; SEPAXML |
| `MANDATE_ID_MISSING`, `MANDATE_DATE_MISSING` | `MndtId` and `DtOfSgntr` for every collection | CONFIRMED | EPC130/131 2.102, 2.103; SEPAKING validates both |

The check-digit error is worded "do not match the EPC calculation method",
as SUMMARY recommends, because a third-party page claims that some
countries deviate (not confirmed in any document read here).

### 4.2 Warnings (basis `bank-practice` unless noted) and why they are not errors

| Finding code(s) | Rule | Why a warning |
|---|---|---|
| `GRP_CTRL_SUM_MISSING`, `PMT_CTRL_SUM_MISSING`, `PMT_NB_OF_TXS_MISSING` | Mandatory in the EPC guidelines | Optional in the ISO schema; SINGLE-SOURCE |
| `CTRL_SUM_DECIMALS` | Control sum with more than two decimals | The schema allows 17; SINGLE-SOURCE |
| `AMOUNT_TOO_LARGE` | More than 999,999,999.99 | SINGLE-SOURCE (EPC only) |
| `SERVICE_LEVEL` (pain.001) | Service level is not `SEPA` | Disputed: SEPAKING accepts `URGP`, and a pain.001 may legitimately carry a non-SEPA payment; the file may simply not be a SEPA file |
| `SERVICE_LEVEL_MISSING` (pain.008) | No service level | SINGLE-SOURCE for "mandatory" |
| `PAYMENT_TYPE_BOTH_LEVELS` | `PmtTpInf` at both levels | SINGLE-SOURCE; the EPC wording ("either here or under") is not explicit |
| `CREDITOR_ID_BOTH_LEVELS` | `CdtrSchmeId` at both levels | SINGLE-SOURCE |
| `AGENT_OTHER_ID` | `Othr/Id` other than `NOTPROVIDED` | SINGLE-SOURCE for the exact value |
| `ACCOUNT_NOT_IBAN` | Account not given as IBAN | SINGLE-SOURCE ("Only IBAN is allowed") |
| `CREDITOR_AGENT_WITHOUT_BIC` | `CdtrAgt` without a BIC | SINGLE-SOURCE (EPC132 2.114) |
| `REMITTANCE_BOTH`, `REMITTANCE_REPEATED` | Both `Ustrd` and `Strd`, or more than one | The schema allows it; SINGLE-SOURCE |
| `CREDITOR_REFERENCE_TYPE`, `RF_REFERENCE` | Type `SCOR`; RF reference check digits | SINGLE-SOURCE; the guideline itself says the bank need not validate the reference |
| `MANDATE_DATE_FUTURE` | Mandate signed in the future | Only SEPAKING checks it; no rulebook text was read |
| `AMENDMENT_DETAILS_MISSING` | Amendment indicator true without details | SINGLE-SOURCE |
| `LOCAL_INSTRUMENT_LEGACY` | `COR1` | Disputed: SEPAKING accepts it, the current EPC guidelines do not list it |
| `TEXT_CHARACTERS` | Characters outside the basic Latin set in names, addresses, remittance text | Allowed by bilateral or community agreement (EPC §1.4, EPC217); bank-specific |
| `BLANK_VALUE` | Value of spaces only, or an empty element all of whose children are optional | Schema-valid; "empty elements are not allowed" is EPC only |
| `ADDRESS_UNSTRUCTURED`, `ADDRESS_INCOMPLETE`, `ADDRESS_TOO_MANY_LINES` | Address modes | SINGLE-SOURCE, and the end date for unstructured addresses is in flux (see 5.1) |
| `NON_CORE_ELEMENT` (pain.001) | Element outside the SEPA core subset | The list comes from SUMMARY; the guideline marks the subset by colour, which the text extraction does not show, so the list could not be re-derived |
| `IBAN_COUNTRY_NOT_SEPA` | IBAN country not in EPC409 | The payment may be intended as non-SEPA; list changes over time |
| `IBAN_COUNTRY_UNKNOWN` (basis `tool`) | Country code not in the registry data held here | The registry adds countries; an unknown code is not proof of an error |
| `REQUESTED_DATE_PAST`, `REQUESTED_DATE_WEEKEND`, `DUPLICATE_END_TO_END_ID`, `DUPLICATE_PMT_INF_ID` | Plausibility | TOOL; not format rules |
| `ENCODING_NOT_UTF8` | Declared encoding other than UTF-8 | The guidelines say UTF-8; some banks accept other encodings |
| `ENCODING_DAMAGED_TEXT` (basis `tool`) | U+FFFD in text | A sign of a decoding problem, not a rule |
| `LEGACY_VERSION` | 2009 version | Bank-specific: some banks stopped accepting it in November 2026, others have not (SUMMARY) |
| `VERSION_NOT_SUPPORTED` (basis `tool`) | Another pain.001 / pain.008 version or a national variant | Structure is not checked; content checks still run |

## 5. Disagreements and how they were resolved

### 5.1 End date of unstructured addresses

EPC132, EPC130 and EPC131 (2025 v1.0) say that from 22 November 2026 only
structured and hybrid addresses are allowed, "based on available information
at the moment of publication". SUMMARY reports later statements that the
date moved and was then withdrawn. Decision: `ADDRESS_UNSTRUCTURED` is a
warning that states no date.

### 5.2 Local instrument values

EPC130 allows only `CORE`, EPC131 only `B2B`. SEPAKING also accepts `COR1`.
Decision: `CORE` and `B2B` are accepted; `COR1` is a warning; anything else
is an error.

### 5.3 Service level in pain.001

EPC132 allows only `SEPA` (and merely recommends the element). SEPAKING
accepts `URGP` for non-SEPA pain.001 files. Decision: a warning that the file
may not be a SEPA credit transfer. In pain.008 it is an error: there is no
non-SEPA use of that message in the sources.

### 5.4 Whether a wrong control sum is an error

The EPC guidelines say that validation of counts and sums "depends on
pre-agreed customer-to-PSP conditions". Decision, following SUMMARY:
a mismatch is an error, because the file contradicts itself; the message
does not say that a bank will reject it.

### 5.5 Check digits of example creditor identifiers

Several example identifiers in EPC262 fail the check (per SUMMARY). They are
used in tests only as known-bad values. All valid test identifiers are
computed by `buildCreditorId` from invented national numbers; the samples use
`DE` + check digits + `ZZZ00000012345`. The widely used German test
identifier `DE98ZZZ09999999999` appears only in tests of the algorithm.

### 5.6 Transliteration

EPC217 §6.2 gives four sender-side replacements (`€`→`E`, `@`→`(at)`,
`&`→`+`, `_`→`-`) and §6.1 says a character with no equivalent becomes a
full stop. Those are implemented as written. The per-character table is a
separate spreadsheet that was not obtained, so accented Latin letters are
reduced by Unicode decomposition (é→e, ü→u, ñ→n) and a short list of letters
that do not decompose (ß→ss, æ→ae, ø→o, ł→l, …) is this library's own choice.
This differs from the German convention ü→ue. The converters show every
replacement as a warning with the resulting text, and transliteration can be
switched off. Mandate references are never rewritten.

## 6. IBAN table and SEPA countries

`IBAN_LENGTHS` holds the 89 countries of SWIFT registry release 101 as
transcribed by STDNUM, cross-checked against IBANTOOLS (no differences).
National account check digits (inside the BBAN) are not checked.

`SEPA_IBAN_COUNTRIES` is the "IBAN" column of EPC409-09 v8.0, section 5: 42
codes. It includes AL, MD, ME, MK and RS (admitted 2025–2026) and GI.
Territories that use another country's code (Jersey/Guernsey/Isle of Man →
GB, French overseas territories → FR, Åland → FI, Azores/Madeira → PT,
Canary Islands → ES) are covered by that code. Finland's Åland and the
others therefore need no entry of their own.

## 7. pain.001 version converter (.03 → .09)

Derived from a mechanical comparison of the two XSDs; a unit test repeats the
comparison so that the list below stays complete.

Changes made:

| Code | Change |
|---|---|
| `NAMESPACE` | Namespace becomes `…pain.001.001.09` |
| `BIC_TO_BICFI` | `FinInstnId/BIC` → `BICFI` |
| `BICORBEI_TO_ANYBIC` | `OrgId/BICOrBEI` → `AnyBIC` |
| `EXECUTION_DATE_WRAPPED` | `ReqdExctnDt` value moves into `Dt` |
| `ADDRESS_TYPE_WRAPPED` | `PstlAdr/AdrTp` code moves into `Cd` |
| `TAX_ZONE_RENAMED` | `Tax/AdmstnZn` → `AdmstnZone` |
| `REMITTANCE_LOCATION_REGROUPED` | `RmtLctnMtd` / `RmtLctnElctrncAdr` / `RmtLctnPstlAdr` → `RmtLctnDtls` (`Mtd`, `ElctrncAdr`, `PstlAdr`) |
| `REMITTANCE_AMOUNT_WRAPPED` | `RfrdDocAmt/DscntApldAmt` and `TaxAmt` amounts move into `Amt` |

Cannot be carried over, or not done:

- `CtctDtls/Othr` (free text in 2009; needs a channel type in 2019): dropped and reported.
- A remittance location without a method: dropped and reported.
- Any element with no place in the 2019 schema: dropped and reported.
- Unstructured addresses are not restructured.
- Nothing is added (UETR, LEI, proxy); identifiers are unchanged.
- Errors already in the file are not repaired; the output is validated and the findings returned.
- Comments, prefixes and the original layout are not kept.
- Only ISO `pain.001.001.03` is accepted as input. There is no pain.008 converter.

All other elements have the same name, order and value type in both
versions (the 2019 account type code is free text and accepts the 2009 codes).
Output of the converter was validated against the official 2019 XSD with
`xmllint`, including a file that exercises every change in the table.

## 8. Not supported

- Other versions (`pain.001.001.10/.11`, `pain.008.001.09/.10`, …) and national
  or bank variants (German DK `pain.001.003.03` / `pain.008.003.02`, Swiss
  `ch.02/ch.03`, Nordic, Dutch): recognised as pain.001 / pain.008, structure
  not checked, content checks run, one warning.
- A `<Document>` wrapped in another envelope element.
- Instant credit transfers, non-euro and non-SEPA payments (no specific rules).
- pain.002 status reports, pain.007 reversals, pacs and camt messages.
- External code lists (category purpose, purpose, external service levels):
  length only.
- The 140-character limit on the whole `<Strd>` block (tags plus data).
- National BBAN check digits; per-country length and structure of the
  national part of a creditor identifier.
- Collection lead times, FRST-before-RCUR sequencing, dormant mandates
  (36 months), TARGET holidays.
- Generators: amendment details, ultimate debtor/creditor, organisation or
  private identification, per-transaction creditor identifier, instruction
  priority, more than one remittance line. Files that contain them are read
  and validated; they are just not written.
- CSV converters: dates only as `YYYY-MM-DD` or `DD.MM.YYYY` (slashed dates are
  ambiguous and rejected); amounts with the decimal separator chosen by the
  user; one debtor / creditor account per file.

## 9. Not verified

- The IBAN lengths against the SWIFT registry document itself (only against
  two transcriptions of it).
- Whether any country's creditor identifier deviates from plain MOD 97-10.
- The SEPA-core/white/red classification of elements in the EPC tables (the
  `NON_CORE_ELEMENT` list comes from SUMMARY; pain.008 has no such list).
- EPC262-08 was not read directly; what is said about it rests on SUMMARY.
- The EPC217 per-character conversion table.
- Which banks accept which version; whether any bank rejects the files this
  library generates. No file was submitted to a bank.
- Behaviour in real browsers and Web Workers: the code uses only ECMAScript
  2022 features (including `BigInt` and `String.prototype.normalize`) and was
  run under Node by vitest; it was not run in a worker.

## 10. Test fixtures

`tests/fixtures/sepa/` contains four files generated by this library from
invented data (see the NOTICE file there). No bank sample or EPC example is
included in the repository.
