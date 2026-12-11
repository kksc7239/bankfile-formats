# CPA 005 format: sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

The record layouts in `src/cpa005/fields.ts`, the code tables in
`codes.ts` and the rules in `validate.ts` describe the 1464-character file a
Canadian originator sends for Automated Funds Transfer (AFT, usually called
EFT): direct deposits and pre-authorized debits. "CPA 005", "CPA-005",
"Standard 005" and "the 1464-byte file" are names for the same thing.

Retrieved 2026-12-11. No text was copied from any standard or guide: field
names and code names are used as identifiers, everything else is written in
our own words. No code was copied from any project.

## What was actually read

| Key | Source | How it was used | Read directly? |
|---|---|---|---|
| SUMMARY | A secondary summary (not published, not included in this repository) compiled before the library was written from S005, S007, the RBC guide, the Central 1 guide and moov-io/cadeft. It has a part on the format and a part on validation | Primary input. Every rule's confirmation status (CONFIRMED / SINGLE-SOURCE / UNCONFIRMED / BANK-SPECIFIC) comes from it | Read in full |
| S005 | Payments Canada Standard 005, "Standards for the Exchange of Financial Data on AFT Files" (50 pages, amendments to 23 November 2026): <https://www.payments.ca/sites/default/files/standard005eng.pdf> | Layouts of records A, C, D, E, F, I, J, Z; the data element dictionary; rejection rules; segment rules | Yes: downloaded and read in full (text extracted from the PDF) |
| S007 | Payments Canada Standard 007, transaction and return reason codes (11 pages, amendments to 3 July 2026): <https://www.payments.ca/sites/default/files/standard007eng.pdf> | The full list of 150 transaction codes, the ranges, the two debit-only codes, the return reason codes | Yes: downloaded and read in full |
| RBC | RBC, "CPA-005 Credit File Format Specifications", v10, April 2021 | Bank-specific points: TEST file creation number, blank currency, blank transaction type, blank short name, reserved return fields, blank field 21, zero-filled trailer, routing line, data centre codes, credits only | **No.** Taken from SUMMARY only |
| C1 | Central 1, "AFT File Specifications", December 2022 | Bank-specific points: CR LF after every record, return fields required, trace number zeros or spaces, 45-day future limit, data centre codes | **No.** Taken from SUMMARY only |
| CADEFT | moov-io/cadeft (Go, Apache-2.0): <https://github.com/moov-io/cadeft> | Its one sample file, `sample_files/CO14821.txt`, is a test fixture (see below). Its licence was checked through the GitHub API | Sample file and licence only. **Its source code was not read** |

A rule labelled CONFIRMED below is confirmed *according to SUMMARY* (two or more
of S005, RBC, C1 agree). Where the rule could be checked against S005 or S007
directly, that is noted; the RBC and Central 1 statements were not re-checked,
because those guides themselves were not read.

## Record structure

| Rule | Status | Where it is implemented |
|---|---|---|
| File = one A record, C/D records (also E, F, I, J), one Z record | CONFIRMED (S005 B.4, checked) | `parse.ts`: `MISSING_HEADER`, `MISSING_TRAILER`, `DUPLICATE_HEADER`, `HEADER_NOT_FIRST`, `RECORD_AFTER_TRAILER` (errors) |
| Every record is 1464 characters | CONFIRMED (S005 B.2, checked) | `RECORD_LENGTH` (error), `STREAM_LENGTH` (error, file without line breaks) |
| S, U, V notice-of-change records are 208 characters and go in a separate file | CONFIRMED (S005 B.2 and B.4, checked) | `UNKNOWN_RECORD_TYPE` (error) with its own message |
| A transaction record = 24 characters + six 240-character segments; segment n starts at 25 + 240 x (n - 1) | CONFIRMED (S005 record layouts, checked) | `fields.ts`; `cpa005SegmentStart`, `cpa005SegmentPosition` |
| Unused segments are spaces; after a blank segment all later segments are blank | CONFIRMED (S005 D.1(c), checked) | `SEGMENT_GAP`, `UNUSED_SEGMENT_NOT_BLANK` (errors) |
| A partly filled record may be followed by more records of the same type | CONFIRMED (S005 D.1(d), checked) | Allowed; tested |
| Numeric fields right-justified and zero-filled; alphanumeric space-filled, no justification required | CONFIRMED (S005 D.3, checked) | `FIELD_NOT_NUMERIC` (error) for record count, amount, dates, institution ID, data centre, trailer totals. No justification check on text |
| Logical Record Count: A = 1, every later record = previous + 1 (records, not transactions) | CONFIRMED (S005 dictionary, checked) | `RECORD_COUNT_SEQUENCE` (error) |
| C/D/Z positions 11-24 repeat header positions 11-24 | CONFIRMED (S005 dictionary, checked) | `ORIGINATION_CONTROL_DATA` (error; warning on E/F/I/J) |
| Amount greater than zero | CONFIRMED (S005 dictionary, checked) | `ZERO_AMOUNT` (error) |
| Dates are 0YYDDD, DDD 001-365 (366 in a leap year) | CONFIRMED (S005 dictionary, checked) | `INVALID_DATE` (error). YY is read as 20YY |
| Institutional ID = 0 + three-digit institution + five-digit transit | CONFIRMED (S005 dictionary, checked) | `INSTITUTION_ID_FORMAT` (error). Institution 000 is refused (a rule in SUMMARY) |
| Payee/payor name not blank | CONFIRMED (S005: "will be rejected", checked) | `PAYEE_NAME_BLANK` (error) |
| Account number not blank | CONFIRMED per SUMMARY (S005, RBC, C1). S005 itself says the transaction "may be rejected" | `ACCOUNT_NUMBER_BLANK` (error) |
| Currency is CAD or USD | CONFIRMED (S005 dictionary, checked) | `INVALID_CURRENCY` (error); blank is a warning, see below |
| Trailer counts and values equal the computed ones; count = used segments, value = sum of Amount fields | CONFIRMED (S005 dictionary, checked) | `CREDIT_TOTAL_VALUE`, `CREDIT_TOTAL_COUNT`, `DEBIT_TOTAL_VALUE`, `DEBIT_TOTAL_COUNT` (errors) |
| No hash total exists | CONFIRMED by absence | Nothing to check |

## Rules kept at warning or note, and why

| Finding | Severity | Why not an error |
|---|---|---|
| `TRANSACTION_TYPE_UNKNOWN`, `TRANSACTION_TYPE_RESTRICTED`, `TRANSACTION_TYPE_DEBIT_ONLY` | warning | The code list has one source (S007). It is the authoritative list, but banks may accept codes on their own terms |
| `TRANSACTION_TYPE_BLANK` | warning, bank-practice | RBC accepts a blank code and applies a default (per SUMMARY) |
| `CURRENCY_BLANK` | warning, bank-practice | RBC accepts a blank currency (per SUMMARY); S005 requires CAD or USD |
| `FILE_CREATION_NUMBER_TEST` | note, bank-practice | RBC asks for the literal TEST in a test file (per SUMMARY) |
| `FILE_CREATION_NUMBER_ZERO` | warning | 0001-9999 is in S005 and C1, but 0000 is not in the summary's list of errors |
| `ORIGINATOR_ID_BLANK`, `ORIGINATOR_ID_LEADING_ZEROS` | warning | The make-up of the ID is the bank's; the four-leading-zeros limit is S005 only |
| `CREATION_DATE_OLD` (more than 7 days) | warning | S005: the processing institution "has the option" of rejecting |
| `PAYMENT_DATE_TOO_OLD` (credit more than 30 days, debit more than 173 days before the creation date) | warning | SUMMARY lists it under warnings in its validation part and as "errors with explanation" in another section; the disagreement is resolved towards the warning. S005 says the transaction is rejected, not the file |
| `PAYMENT_DATE_FAR_FUTURE` (more than 45 days after the creation date) | warning, bank-practice | Only Central 1 states 45 days; RBC's wording allows 173 (per SUMMARY). S005's own lead-time rule depends on the branch directory |
| `PAYMENT_DATE_WEEKEND` | note | S005 D.5(c): such a transaction is presumed dated the next business day. Holidays are not known to the library |
| `ORIGINATOR_SHORT_NAME_BLANK`, `ORIGINATOR_SHORT_NAME_ZEROS` | warning, bank-practice | S005 requires the name; RBC lets it be blank and forbids zeros (per SUMMARY) |
| `ORIGINATOR_LONG_NAME_BLANK` | warning | SUMMARY lists it as a warning. S005 says the transaction (not the file) is rejected |
| `ITEM_TRACE_FORMAT` | warning, bank-practice | The bank builds the trace number; customer files carry zeros (RBC) or zeros or spaces (C1). Its internal structure is not checked |
| `STORED_TRANSACTION_TYPE_NOT_ZERO`, `INVALID_DATA_ELEMENT_NOT_ZERO` | warning | Zeros on first presentation (S005); RBC marks field 21 as blank. Zeros or spaces are accepted |
| `USER_ID_MISMATCH` | warning, bank-practice | Field 14 equals the originator ID in customer files (RBC, C1); S005 says its absence is no cause for rejection. Skipped when the originator ID has five leading zeros (a file between institutions) |
| `RETURN_INSTITUTION_ID_FORMAT`, `RETURN_ACCOUNT_NOT_SET` | warning / note, bank-practice | Central 1 requires fields 16-17, RBC reserves them (per SUMMARY) |
| `SETTLEMENT_CODE_USED`, `COMMUNICATION_AREA_USED` | note | "Spaces unless the bank says otherwise"; S005 says data in the communication area is no cause for rejection |
| `RESERVED_NOT_BLANK` (header filler, segment filler, trailer filler) | warning | Not in the summary's list of errors. The trailer filler is spaces (S005, C1) or zeros (RBC); both are accepted |
| `ERROR_CORRECTION_TOTAL` | warning | The E and F totals belong to record types this library does not fully validate |
| `FILE_MIXED` | warning, bank-practice | S005 D.2 allows C and D in one file; RBC's credit file accepts C only (per SUMMARY) |
| `NON_ASCII_CHARACTER` | warning, bank-practice | One field report (a bank rejecting a file whose accented letters made a line longer than 1464 bytes). When the bytes really are too many, `RECORD_LENGTH` is the error |
| `BYTE_ORDER_MARK`, `MIXED_LINE_ENDINGS`, `CR_LINE_ENDINGS`, `TRAILING_BLANK_LINES`, `TRAILING_WHITESPACE` | warning, bank-practice | Not in any source; practical hazards, in line with the NACHA and ABA validators |
| `LINE_ENDING` | note | The terminator is bank-specific (C1: CR LF; RBC: "NL" and 80-byte modes). LF, CRLF and none are accepted and reported |
| `ROUTING_LINE` | note, bank-practice | RBC only (per SUMMARY). A leading `$$...$$` line is skipped and not checked |
| `ACCOUNT_NUMBER_SPACES_OR_DASHES`, `LOWERCASE_TEXT` | note | S005 allows both; Central 1 and RBC ask for digits only, and some banks upper-case text (per SUMMARY) |
| `INSTITUTION_NOT_VERIFIED` | note, tool | No check digit exists in 0IIITTTTT; existence needs the Payments Canada branch file, which is not bundled |
| `EMPTY_TRANSACTION_RECORD`, `NO_TRANSACTIONS` | warning, tool | Not in any source; an observation |
| `UNSUPPORTED_VARIANT` | warning, tool | See "Not supported". `noErrors` is false for such a file even though it has no error-severity finding |

One rule is an error although SUMMARY marks most of the code list single-source:
`TRANSACTION_TYPE_RETURN_CODE` (a 900-series code on a C or D record). SUMMARY
suggests an error, and both S005 (transaction type entry) and S007 (section 5)
reserve the 900 series for returns.

## Disagreements and how they were resolved

- **Payment date window.** One section of SUMMARY says to treat the past limits
  as errors; its validation part lists them as warnings. Resolved to warnings.
- **Short name.** S005 requires it; RBC allows blank. Warning.
- **Field 21.** S005 and Central 1: zeros; RBC: blank. Both accepted; the
  generator writes zeros unless `invalidDataElement: 'spaces'`.
- **Trailer filler.** S005 and Central 1: spaces from 113; RBC: zeros from 69.
  Both accepted; the generator writes spaces unless `trailerFiller: 'zeros'`.
- **Account number.** S005 allows embedded blanks and dashes with no
  justification; Central 1 and RBC want digits only, left-justified. The
  validator accepts both (note); the converter strips spaces and dashes and
  left-justifies.
- **Code ranges.** S007's list of categories gives "200-229" for the first
  pre-authorized range, but its own appendix lists codes up to 281 under that
  heading. The table here treats 200-299 as one range.
- **Character code.** S005 names EBCDIC; customer channels take ASCII (per
  SUMMARY). The library reads ASCII and reports text that looks like EBCDIC as
  unsupported.

## Recognised, not fully validated: E, F, I, J

Error corrections (E, F) and returned items (I, J) have the same 24 + 6 x 240
structure, with the Amount in the same place (S005 layouts, read directly;
single source). They are parsed into segments, included in the table output
and included in the trailer totals (I with C, J with D, E and F in their own
fields). Checked: record length, record count, segment order. Reported as
warnings rather than errors: control data, non-numeric amounts and any total
that involves them. Not checked: every other field, and every "must be the
same as the original transaction" rule, which cannot be checked from one file.
The finding `RECORDS_NOT_FULLY_VALIDATED` says so whenever such records occur.

## Not supported

- **A "1484-byte" variant** (mentioned in a user forum, UNCONFIRMED) and
  **80-character line formats** (a wrapped transmission mode in one bank guide,
  and a different 80-byte format in an open-source package; UNCONFIRMED).
  Files whose records are 1484 characters, or whose lines are 80 characters,
  are reported with `UNSUPPORTED_VARIANT` and nothing in them is checked.
- **EBCDIC files.** Detected by the byte values of "A000000001" and reported
  the same way.
- **Notice-of-change files** (S, U, V records, 208 characters).
- **The generator and converter write C and D records only**, in one file with
  one currency. No E/F/I/J, no item trace numbers (zeros or spaces only).
- **Bank presets** exist only for the two institutions whose guides SUMMARY
  summarises (RBC and Central 1). The data centre table has only their codes;
  an unlisted code is not flagged.
- `toCpa005FileSpec` (parsed file back to a generator specification, as the ABA
  library has) was not built.

## Not verified

- The RBC and Central 1 guides were not read; every point attributed to them
  rests on SUMMARY, a secondary summary.
- Which line ending RBC wants. The RBC preset writes CRLF; SUMMARY only records
  that RBC distinguishes an "NL" mode from 80-byte modes.
- The format of the RBC routing line beyond the one example in SUMMARY. The
  validator skips any first line that starts with `$$`; the generator writes
  whatever the user supplies, unchanged.
- Whether a machine-readable Payments Canada branch directory may be bundled.
  Institution and transit numbers are checked for format only.
- Whether institution number 999, used in the samples as a placeholder, is
  unassigned.
- Statutory holidays: weekend dates are noted, holidays are not.
- Two-digit years are read as 20YY.

## Cross-checks

- `tests/fixtures/cpa005/CO14821.txt` is the unmodified sample file from
  moov-io/cadeft (Apache-2.0; licence and notice in that directory). As
  published its lines lack trailing spaces. Padded to 1464 characters it
  validates with zero errors here, and the debit and credit counts and values
  this library computes (5 / 201.65 and 6 / 1,601.46) equal the ones its
  trailer declares (`tests/cpa005-fixtures.test.ts`).
- The transaction code table was compared mechanically with the text of S007:
  150 codes in both, no differences.
- An independent Python script (not included) recomputed record counts and
  trailer totals from the raw bytes of the clean sample and of the cadeft
  file, and agreed with the files' own values.
- The date example in S005 (023274) parses to 1 October 2023, day 274.
