# BAI2 library: sources, decisions and limits

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

Library: `src/bai2/`. Tests: `tests/bai2*.test.ts`.

BAI2 support is read-only: a parser, a validator, a transaction table and a
BAI2 → CSV export. There is no generator and no CSV → BAI2 converter.

## What was read

The primary input was a secondary summary of the statement-format sources
(its BAI2 chapter), compiled before the library was written and not
published. It records for every rule which sources state it and whether they
agree. According to that summary, the BAI specification, the 2012 BTRS
standard and the East West Bank guide were read as extracted text, and the
Westpac, NetSuite and moov-io pages were read through a summarising fetch
tool, which is less reliable for exact wording.

While building the library, the following were fetched and used directly:

| Source | What was done with it |
|---|---|
| moov-io/bai2 test data (`test/testdata/sample1.txt`, `sample2.txt`, `sample3.txt`, `sample4-continuations-newline-delimited.txt`, `sample5-issue113.txt`, `spec-section3.txt`), Apache-2.0 | Run through this library as a cross-check, outside the repository. Not copied into the repository. No code was read or copied. |

Nothing else was fetched while the library was written. The BAI
specification PDF itself was **not** re-read; every rule below rests on the
summary's reading of it.

| Key | Source |
|---|---|
| [BAI-2005] | BAI, Cash Management Balance Reporting Specifications Version 2 (10/2005). https://cdn.bai.org/migrated-from-www/docs/default-source/libraries/site-general-downloads/cash_management_2005.pdf |
| [BTRS-2012] | ANSI X9.121-2012, Balance and Transaction Reporting Standard (2012 edition, hosted by the Minneapolis Fed) |
| [WESTPAC] | Westpac BAI2 statement format. https://bankrec.westpac.com.au/docs/statements/bai2/ |
| [NETSUITE] | NetSuite BAI2 parser validations. https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_0706020435.html |
| [EWB] | East West Bank BAI2 Reporting Reference Guide |
| [MOOV] | moov-io/bai2, Apache-2.0. https://github.com/moov-io/bai2 |

Status labels: **CONFIRMED** = two or more sources agree; **SINGLE-SOURCE**
= one source; **UNCONFIRMED** = no usable source. Findings carry a basis
label: `bai2-format` (the specification requires it), `bank-practice` (a
common bank requirement or known bank variation) or `tool` (a note about
what the library did).

## Rules and where they come from

### Structure and reading

| Rule | Status | Source | In the library |
|---|---|---|---|
| Nesting 01 → 02 → 03 → 16 → 49 → 98 → 99; one or more groups per file, one or more accounts per group | CONFIRMED | [BAI-2005] pp. 8–9, [WESTPAC], [NETSUITE] | `RECORD_ORDER`, `MISSING_FILE_HEADER`, `MISSING_FILE_TRAILER`, `MISSING_GROUP_TRAILER`, `MISSING_ACCOUNT_TRAILER`, `NO_GROUPS`, `NO_ACCOUNTS`: errors |
| Fields separated by commas; a record that does not end in text ends with a slash | CONFIRMED | [BAI-2005] p. 10, [BTRS-2012], [WESTPAC], [EWB] | Parser. A missing slash is `MISSING_TERMINATOR`, a **warning** (see downgrades) |
| Characters after the slash are disregarded; fixed-length records are padded with blanks | CONFIRMED | [BAI-2005] p. 10 | Parser trims trailing blanks and ignores what follows the slash |
| An 88 record may follow any record including another 88, and continues it "exactly" | CONFIRMED | [BAI-2005] pp. 20–21, [WESTPAC], [NETSUITE] | Logical records are joined first, then split into fields |
| If the record before ended with a slash, the 88 carries more fields; if it ended inside text, the 88 carries more text | CONFIRMED | [BAI-2005] p. 20 | Parser; both patterns are tested |
| A 16 record with text has no closing slash; with no text it ends `,/` | CONFIRMED | [BAI-2005] pp. 11, 19 | Parser |
| Text may contain commas and slashes | CONFIRMED | [BAI-2005] pp. 11, 19; [MOOV] fixture | The fields of a 16 are read from the left, the funds type is resolved, and the rest is text |
| Optional fields at the end of a record must still be delimited | CONFIRMED | [BAI-2005] p. 11 | `MISSING_FIELDS`: error when a mandatory field is missing, warning when only optional ones are; `INCOMPLETE_FIELDS` (03 and 16): warning |
| An 88 with nothing before it | follows from the above | | `ORPHAN_CONTINUATION`: error |
| Lines that are not one of the eight record codes | follows from the above | | `UNKNOWN_RECORD_CODE`: error (first 20 listed) |

### Header fields

| Rule | Status | Source | In the library |
|---|---|---|---|
| 01: sender, receiver, creation date (YYMMDD), creation time (HHMM, 0000–2400, 9999 = end of day), file id, optional record length and block size, version 2 | CONFIRMED | [BAI-2005] p. 12, [WESTPAC], [NETSUITE] | `FIELD_REQUIRED`, `INVALID_DATE`, `INVALID_TIME`, `INVALID_VERSION`: errors |
| Version 3 means BTRS | CONFIRMED | [BTRS-2012] Table 3, [MOOV] | `BTRS_VERSION`: info. The file is read with the BAI2 rules |
| 02: optional ultimate receiver, originator, group status 1–4, as-of date, optional as-of time ("for reference only"), optional currency (default USD), optional as-of-date modifier 1–4 | CONFIRMED | [BAI-2005] pp. 13–14, [WESTPAC], [NETSUITE] | `FIELD_REQUIRED`, `INVALID_DATE`, `INVALID_GROUP_STATUS`, `INVALID_AS_OF_DATE_MODIFIER`: errors |
| 49, 98, 99: control total and counts are whole numbers | CONFIRMED | [BAI-2005] p. 21 | `CONTROL_TOTAL_NOT_NUMERIC`, `FIELD_NOT_NUMERIC`: errors |

### Amounts, type codes, funds types

| Rule | Status | Source | In the library |
|---|---|---|---|
| Amounts carry no decimal point | CONFIRMED | [BAI-2005] p. 25, [WESTPAC], [EWB] | `AMOUNT_NOT_NUMERIC`: error |
| Status amounts (001–099) may be signed; summary and 16 amounts are positive or unsigned | CONFIRMED | [BAI-2005] pp. 15, 25; [NETSUITE]; [WESTPAC] | `AMOUNT_SIGN`: error. A leading `+` is accepted everywhere |
| Currency: the 03's, else the 02's, else USD | CONFIRMED | [BAI-2005] p. 28, [MOOV] | `bai2AccountContext` |
| Type code ranges (001–099 status, 100 and 101–399 credit, 400 and 401–699 debit, 700–799 loan, 890 non-monetary, 900–919 / 920–959 / 960–999 custom) | CONFIRMED | [BAI-2005] p. 5 and Appendix A, [BTRS-2012] | `BAI2_TYPE_CODE_RANGES`; direction comes from the range only |
| Type codes are three digits; leading zeros are significant | CONFIRMED | [BAI-2005] p. 11 | `TYPE_CODE_FORMAT`, `TYPE_CODE_MISSING`: errors. Codes are kept as strings |
| Status codes, 100 and 400 belong in the 03 record | CONFIRMED (the range table's "where used" column) | [BAI-2005], [BTRS-2012] | `TYPE_CODE_PLACEMENT`: error on a 16 record |
| Item count and funds type go with summary codes only | CONFIRMED | [BAI-2005] pp. 15–16 | `ITEM_COUNT_ON_STATUS`, `FUNDS_TYPE_ON_STATUS`: warnings (the specification says "should"); `ITEM_COUNT_NOT_NUMERIC`: error |
| Funds types Z, 0, 1, 2 (no extra fields), V (date, time; time may be empty), S (three amounts), D (count, then that many pairs of days and amount) | CONFIRMED | [BAI-2005] pp. 15–16, 18, 29–31; [NETSUITE] | Parser consumes exactly these fields. `FUNDS_TYPE_UNKNOWN`, `FUNDS_TYPE_INCOMPLETE`, `FUNDS_VALUE_DATE`, `FUNDS_VALUE_TIME`, `FUNDS_AMOUNT_NOT_NUMERIC`, `FUNDS_DAYS_NOT_NUMERIC`: errors |
| Funds-type amounts may be signed | CONFIRMED | [BAI-2005] p. 31 | Accepted |
| Code 890 is neither debit nor credit and carries no amount | CONFIRMED for the meaning; the "no amount" part is the summary's reading | [BAI-2005] | `NON_MONETARY_AMOUNT`: warning |

### Control totals and counts

| Rule | Status | Source | In the library |
|---|---|---|---|
| 49 total = sum of every Amount field of the 03 and of the account's 16 and 88 records; funds-type amounts and item counts excluded | CONFIRMED | [BAI-2005] pp. 16, 21; [NETSUITE]; [WESTPAC] | `ACCOUNT_CONTROL_TOTAL_MISMATCH`: **warning** by default (see downgrades) |
| 98 total = sum of the account control totals; 99 total = sum of the group control totals | CONFIRMED | same | `GROUP_CONTROL_TOTAL_MISMATCH`, `FILE_CONTROL_TOTAL_MISMATCH`: **warning** by default |
| 49 count = 03 + 16s + 88s + 49; 98 count = 02 + everything inside + 98; 99 count = every record; physical records, each 88 counts | CONFIRMED | same | `ACCOUNT_RECORD_COUNT_MISMATCH`, `GROUP_RECORD_COUNT_MISMATCH`, `FILE_RECORD_COUNT_MISMATCH`: errors |
| 98 number of accounts = 03 records; 99 number of groups = 02 records | CONFIRMED | same | `GROUP_ACCOUNT_COUNT_MISMATCH`, `FILE_GROUP_COUNT_MISMATCH`: errors |
| The control total is a hash total, not a balance | CONFIRMED | [BAI-2005] p. 21 | Said in the field notes and in the mismatch message; the summary names it `statedControlTotal` and never shows it as a balance |
| Opening ledger + total credits − total debits = closing ledger (010 + 100 − 400 = 015) | CONFIRMED as a definition ([BAI-2005] glossary p. 84, [BTRS-2012]) | | Checked only when all four codes are present exactly once. `LEDGER_BALANCE_MISMATCH`: warning. Otherwise the check is "not checkable" |
| Credit and debit transactions add up to codes 100 and 400 | SINGLE-SOURCE reasoning | the summary | `CREDIT_DETAIL_SUM_DIFFERS`, `DEBIT_DETAIL_SUM_DIFFERS`: info only; not checkable when the account lists no transactions |

The group total is compared with the sum of the **stated** 49 values (falling
back on the recomputed value only where a 49 is missing or unreadable), and
the file total with the stated 98 values. One wrong account total therefore
does not also fail the group and the file when those were written
consistently with it.

## Rules downgraded to warnings, and why

| Finding | Severity | Why not an error |
|---|---|---|
| `ACCOUNT_CONTROL_TOTAL_MISMATCH`, `GROUP_…`, `FILE_…` | warning (`controlTotalSeverity: 'error'` raises it) | The rule is confirmed, but banks are documented to deviate: Westpac describes a legacy variant that leaves the credit and debit totals of the 03 out of the 49 total (SINGLE-SOURCE); NetSuite leaves out type 890 (SINGLE-SOURCE); moov-io rejects on totals only in a strict mode. When the stated total equals one of those two variants the message says so |
| `MISSING_TERMINATOR` | warning, `bank-practice` | The slash is required by the specification, but "some banks omit the slash" ([MOOV]) |
| `FIELD_REQUIRED` on an empty file creation time | warning, `bank-practice` | NetSuite reads a blank time as 9999 (SINGLE-SOURCE) |
| `INVALID_TIME` on the 02 as-of time | warning | The specification calls the field "for reference only" |
| `MISSING_FIELDS` when only optional trailing fields are dropped; `INCOMPLETE_FIELDS` | warning | The record can still be read without ambiguity |
| `ITEM_COUNT_ON_STATUS`, `FUNDS_TYPE_ON_STATUS` | warning | The specification's wording is "should be empty" |
| `TYPE_CODE_PLACEMENT` for 890 in a 03, and for custom status codes 900–919 on a 16 | warning (`bank-practice` for the custom codes) | Custom codes are agreed bilaterally; the 890 case does no harm |
| `TYPE_CODE_RANGE` (000, 800–889, 891–899) | warning | "Unknown individual codes should be shown, not rejected" |
| `NON_MONETARY_AMOUNT` | warning | The amount is still added to the control total as the specification says for every amount |
| `LEDGER_BALANCE_MISMATCH` | warning | A definition from the glossary, not a format rule |
| Record count mismatches when BTRS 89/90 or unknown lines sit inside the scope | warning, `tool` | It is not known whether the sender counts those records |
| `FIELD_NOT_NUMERIC` on record length and block size; `CURRENCY_CODE_FORMAT`; `EXTRA_FIELDS`; `BLANK_LINE`; `BYTE_ORDER_MARK` | warning, `tool` | Not stated as rules in the sources; reported because they change how the file was read |
| `IMPLIED_DECIMALS_ASSUMED` | warning, `tool` | See below |

## Decisions where the sources are silent or disagree

- **Implied decimals.** The specification says the currency decides, and
  that most currencies have two. Its own table of exceptions could not be
  trusted (the extracted text lists EUR and BRL under zero decimals).
  UNCONFIRMED. The library uses: the caller's override, else the ISO 4217
  minor units for a short list of well-known currencies that do not have two
  (`ISO_4217_NON_TWO_DECIMALS`), else two. Whenever the ISO list is used the
  validator emits `IMPLIED_DECIMALS_ASSUMED`. The ISO list was written from
  memory and not checked against the current ISO 4217 table.
- **Joining text across 88 records.** Not specified. The pieces are kept
  apart (`textLines`); the tables join them with a line break and the CSV
  export offers line break, space or nothing.
- **A slash at the end of text.** By the specification a 16 with text has no
  closing slash, yet the moov-io fixture `sample1.txt` ends every text with
  one. SINGLE-SOURCE. A slash that ends a line of text is taken as a
  terminator and left out of the text; `TEXT_ENDS_WITH_SLASH` (info) says how
  often, and `textFields` and `raw` keep the original.
- **Type code descriptions.** Only the eight codes the summary confirms are
  named: 010, 015, 040, 045, 060, 100, 400, 890, "per the 2005
  BAI code list". Every other code is shown by number. The 2005 list is not
  current (X9 published a revised list in 2020, not obtained).
- **Loan codes 700–799.** The range does not say debit or credit, and the
  per-code list was not extracted. Direction is left empty; such
  transactions count as "other".
- **Funds type D.** The BTRS passage that was read lists 0, 1, 2, S, V, Z
  and not D (SINGLE-SOURCE). D is accepted, as BAI2 defines it.
- **Funds types are matched in upper case only.** A lower-case code is
  reported as unknown. The sources show upper case only.
- **Version 3 files** are read with the BAI2 rules. Records 89 and 90 are
  listed raw (`BTRS_RECORD`, info) and never interpreted.
- **Years** are read as 20YY, like the other formats in the library.
- **A file with no line breaks** is cut into fixed-length records when the
  01 record states a physical record length that divides the file exactly.
  This is the library's reading of "fixed-length records"; no source describes
  such a file.

## Cross-checks actually run

- An independent Python script (not included, sharing no code with the
  library) re-adds every 49, 98 and 99 control total and record count of the
  clean sample from the raw text: all 15 values match.
- The same script and this library agree that the moov-io fixtures
  `sample1.txt`, `sample2.txt` and `spec-section3.txt` add up; the library
  reports no errors and no warnings on them. `sample3`, `sample4` and
  `sample5` are reported with count and total mismatches; their trailers do
  not match their own line counts (for example a 99 record saying 18 records
  in a 116-line file), so that is the expected result. Whether moov-io's own
  parser reports the same was not checked.

## Not supported

- Generating BAI2, or converting CSV to BAI2.
- BTRS (X9.121) as such: records 89 and 90, its changed code list, its
  mandatory currency. No claim of BTRS compliance.
- Type code descriptions beyond the eight listed; debit/credit direction of
  loan codes.
- Structured remittance in text (`EREF:`, `DBNM:` and the like). That is
  bank convention; text is shown as text.
- Several files joined into one: everything after the first 99 record is
  reported once and not read.
- Files with no line breaks and variable-length records.
- Character encodings: the library takes a string. BAI2 defines no encoding;
  non-ASCII characters are noted (`NON_ASCII_CHARACTERS`).
- Forcing spreadsheets to keep leading zeros of account numbers in CSV. The
  values are written exactly; how a spreadsheet displays them is up to it.

## Not verified

- The BAI specification was not re-read while the library was written; page
  references are the summary's.
- Westpac, NetSuite and the moov-io README were read for the summary through
  a summarising tool; the "legacy variant" and "890 excluded" hints
  in the control-total message rest on that reading, and on this library's
  interpretation of "omits the credit and debit totals" as type codes 100
  and 400.
- Implied decimals per currency as banks actually send them.
- No real bank file was available. All tests use hand-written synthetic
  data; the moov-io fixtures are themselves synthetic.
- The library was not compared with the output of another BAI2 parser.
