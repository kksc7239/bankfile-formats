# Bacs Standard 18 format: sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

## Read this first

- **The official specification is not public, and was not seen.** The scheme's
  own file structure document sits behind a login for registered users. The
  layouts in `src/bacs/fields.ts`, the code tables in `codes.ts` and the
  rules in `validate.ts` were reconstructed from bank implementation guides
  and one public scheme document, cross-checked against each other.
- **The library has not been checked against a real bank-produced file.** No
  openly licensed real Standard 18 file was found. Every fixture and sample in
  this repository is synthetic and was built from the same reading of the same
  public guides. Agreement between the library and its fixtures shows internal
  consistency only.
- **No modulus checking.** The library does not perform the UK modulus check
  of sort code and account number, and does not bundle the published weight
  table (`valacdos.txt`) or the sort code substitution table. The table is
  published without a licence and its specification is marked "all rights
  reserved" and "for information purposes only", so redistribution rights are
  unconfirmed.
- **No sort code existence check.** Whether a sort code or an account exists
  is not checked. The directory that would answer it is a paid product.
- **No scheme status of any kind.** This library and anything generated with
  it carries no endorsement from the scheme, its operator or any bank. A file
  it produces must be tested with the user's own bank or bureau before use.
  The converter result carries a caution string (`caution`) saying so, and an
  application that shows a generated file must display it.

## What was read

The primary input was a secondary summary of the public sources below,
compiled on 2026-12-11 and not published, which tags every rule CONFIRMED
(two or more independent public sources agree), SINGLE-SOURCE or UNCONFIRMED
and lists fifteen points on which the sources disagree. **The library was
written from that summary alone.** The sources below were read when the
summary was compiled; they were not fetched again while the library was
written, and no text was copied from any guide.

| ID | Source | Used for |
|---|---|---|
| S1 | HSBC, "Message Implementation Guide, Bacs Standard 18" (Feb 2022): <https://www.hsbcnet.com/-/media/hsbcnet/client-transition/bacs-standard-18-mig-feb-2022.pdf> | Fullest public layout: every label and data field; contra rules; dates; Direct Debit reference rules; AUDDIS; HSBC's own values and limits |
| S2 | NatWest, "Import file layout guide, Bacstel-IP format" (Bankline): <https://tools.natwest.com/content/dam/natwest_com/Business_and_Content/PDFs/Import-file-layout-guide-BACSTEL-IP-format.pdf> | Full layout with field numbers; contra amount rule; a worked UTL1 example (1p + 2p credits, 3p contra) |
| S3 | ING, "Domestic UK payments file format description" v1.5 (Aug 2025): <https://assets.ing.com/m/73ce90a25effd680/original/Domestic-UK-payments-file-format-description.pdf> | Full layout by start position; optional labels; several files per submission; ING's own conventions |
| S4 | Bacs, "ISO 20022/Bacs Translation Guide" v1.1 (Nov 2017): <https://www.bacs.co.uk/media/1cqbf21x/iso20022bacstranslationguide.pdf> | Field names, character set, day-of-year dates, contra rules, transaction codes. No positions |
| S5 | Danske Bank, "Customer Account Posting (CAP)": <https://danskeci.com/ci/transaction-banking/instructions/-/media/667584ec8c864c0087a2d842e91b3d51.ashx> | A reporting file in the same label structure: independent check of HDR1, HDR2 and EOF positions |
| S6 | Santander, "APACS format": <https://www.santander.co.uk/content/dam/sites/santander-uk-cb/resources/documents/connect/apacs_format.pdf> | 106-byte statement export with the same data positions; CRLF in that variant |
| S7 | Handelsbanken Corporate Online Banking guide, Appendix 01: <https://www.handelsbanken.co.uk/tron/gbpu/info/contents/v1/document/52-101106> | Import without labels: data records plus one contra |
| S8 | Access Dimensions help, "BACS Standard 18": <https://help-dimensions.theaccessgroup.com/en/articles/15950383-bacs-standard-18> | A near copy of S1. **Not counted as independent of S1** |
| S9 | Access Dimensions help, "BACS Barclays Internet Banking": <https://help-dimensions.theaccessgroup.com/en/articles/15950360-bacs-barclays-internet-banking> | Barclays' variant without labels; blank transaction code. Read through a summarising fetch, not the raw page |
| S10 | Vocalink modulus checking page: <https://vocalink.com/tools/modulus-checking/> | Only to establish the terms under which the modulus data is published. The data is not used |
| S12 | GoCardless API reference, character sets, and mandate reference guidance: <https://docs.gocardless.com/docs/api-reference/character-sets>, <https://support.gocardless.com/hc/en-gb/articles/115004246645-Custom-mandate-references-guidance> | Allowed characters; reference length; reference rules |

Not available: the scheme's "Electronic funds transfer - file structures"
(Vocalink PN5011), the Bacstel-IP technical specification, and the service
user guides for Direct Credit and Direct Debit. All redirect to a login.
Lloyds' and Barclays' own specifications could not be retrieved.

Open-source projects are listed in the summary (`bacs18_ex`, MIT;
PayBatch, MIT; and others). **None of their source code was read while
writing this library**, none is a dependency, and no sample file was taken
from them. One of them places the DDI count one position to the left of
where the three bank guides put it; the bank guides were followed.

## Which rule came from where

"Error" rules are all tagged CONFIRMED in the summary. Everything else
is a warning or a note. Warnings with basis `bank-practice` are shown as
"Common bank requirement: check with your bank".

### Errors (basis `bacs-format`)

| Code | Rule | Sources |
|---|---|---|
| `RECORD_LENGTH` | A label is 80 characters; a data record is 100 or 106 | S1, S2, S3, S5 |
| `MIXED_RECORD_LENGTHS` | All data records in a file are the same length | S1, S2, S3 |
| `DECLARED_RECORD_LENGTH`, `RECORD_LENGTH_MISMATCH` | HDR2 11-15 is `00100` or `00106` and matches the data; the UHL1 work code matches the data | S1, S3 (HDR2); S1, S2, S3 (work code) |
| `LABEL_ORDER`, `MISSING_LABEL`, `UNKNOWN_LABEL` | Order VOL1, HDR1, HDR2, UHL1, data, EOF1, EOF2, UTL1; VOL1, HDR1, UHL1 and UTL1 present in a file that has labels | S1, S2, S4, S5 |
| `SORT_CODE_FORMAT`, `ACCOUNT_NUMBER_FORMAT` | Six-digit sort codes at 1-6 and 18-23; eight-digit account numbers at 7-14 and 24-31 | S1, S2, S3, S5, S6, S7, S9 |
| `AMOUNT_FORMAT` | Eleven digits of pence at 36-46, no sign or decimal point | S1, S2, S3 |
| `INVALID_TRANSACTION_CODE` | Code is one of 99, Z4, Z5, 01, 17, 18, 19, 0N, 0C, 0S | S1, S2, S3, S4 |
| `CHARACTER_NOT_ALLOWED` | Text fields of a data record use only A-Z, 0-9, full stop, ampersand, slash, hyphen and space (lower case is handled separately) | S4, S2, S3, S12 |
| `INVALID_DATE` | A date is a space and five digits, and the day number exists in that year (001-365, or 366 in a leap year) | S1, S2, S3, S4 |
| `CONTRA_ACCOUNT_MISMATCH`, `CONTRA_REFERENCE`, `CONTRA_TRANSACTION_CODE` | A contra has the same account at 1-14 and 18-31, `CONTRA` and twelve spaces at 65-82, and code 17 (balancing credits) or 99 (balancing debits) | S1, S2, S4, S7 |
| `CONTRA_AMOUNT` | The contra amount equals the sum of the items it balances, for the same originating account and processing date | S1, S2, S3 |
| `DEBIT_TOTAL`, `CREDIT_TOTAL`, `DEBIT_COUNT`, `CREDIT_COUNT`, `FIELD_NOT_NUMERIC` | UTL1 totals and counts equal the records, contra records included | S1, S2, S3 (each with a worked example) |
| `TOTALS_NOT_BALANCED` | UTL1 debit total equals credit total | S3 states it; every example in S1, S2, S3 shows it |
| `EMPTY_FILE` | There is nothing to read | (not a format rule) |

### Warnings with basis `bacs-format`

The sources agree on the value, but the summary marks how strictly it is
enforced as unknown, or itself recommends a warning.

| Code | Rule | Sources |
|---|---|---|
| `FIXED_VALUE` | Fixed label values: VOL1 80 `1`; HDR1 5 `A`, 12 `S`, 28-31 `0001`; HDR2 5 `F`, 51-52 `00`; UHL1 21-22 `00`, 23-28 `000000` | S1, S3, S5, S6 |
| `RESERVED_NOT_BLANK`, `ACCESSIBILITY_INDICATOR` | Reserved areas are blank; the accessibility indicator is a space or `0` | S1, S2, S3, S5 |
| `SERIAL_MISMATCH` | HDR1 22-27 equals VOL1 5-10 | S1, S3 |
| `EOF1_MISMATCH`, `EOF2_MISMATCH` | EOF1 5-54 and 61-80 repeat HDR1; EOF2 5-80 repeats HDR2 | S1, S2, S3, S5 |
| `EXPIRATION_NOT_AFTER_PROCESSING` | Expiration date is later than every processing date | S1, S3 |
| `PROCESSING_DATE_WEEKEND` | The processing date is not a Saturday or Sunday | S1, scheme principles |
| `NOT_LEFT_JUSTIFIED` | Text is left-justified | S1, S7 |
| `DD_REFERENCE_REPEATED` | A Direct Debit reference is not one character repeated | S1, S12 |

### Warnings with basis `bank-practice` (downgraded, and why)

| Code | Rule | Why it is not an error |
|---|---|---|
| `MISSING_OPTIONAL_LABEL` | HDR2, EOF1 or EOF2 is missing | S1 and S2 require them; S3 treats them as optional |
| `MULTIPLE_FILES` | More than one HDR1-UTL1 group after one VOL1 | S3 and S5 allow it; S1 and S2 expect one |
| `SUN_BLANK`, `SUN_FORMAT` | SUN at VOL1 42-47 and HDR1 6-11 is six digits | The position is confirmed; no public source defines the form. S1 allows a blank in HDR1 |
| `SERIAL_NUMBER` | VOL1 5-10 not all spaces or zeros | S1 only |
| `LABEL_DATE_BLANK` | HDR1 creation or expiration date is blank | S1 wants dates; the labels in S2's examples are mostly blank |
| `CREATION_AFTER_PROCESSING` | Creation date not later than the processing day | S1 only |
| `BLOCK_COUNT` | HDR1 55-60 is six digits | Zero-filled in S1 and S5; strictness unknown |
| `BLOCK_LENGTH` | HDR2 6-10 is `02000` | S1: must be `02000`. S3: any number. S5 shows `01060` |
| `WORK_CODE` | Work code is `1 DAILY  ` or `4 MULTI  ` | Other values are single banks' own (S1 Faster Payments, S3 urgency flags, S4 recalls) |
| `RECEIVING_PARTY` | UHL1 11-20 is `999999` (or the SUN) | S8: must be `999999`. S3: `999999` or the SUN. S6: a sort code |
| `FILE_NUMBER`, `AUDIT_PRINT` | UHL1 38-40 is three digits; 48-54 is blank or `AUD` and four digits | Content is S1 only |
| `PROCESSING_DATE_PAST` | The processing date is not in the past | S1 only |
| `RECORD_DATE_RANGE` | A record's date is from the UHL1 date to 39 days after it | S1 only (S8 copies it). S2 instead requires the two to be equal |
| `ACCOUNT_TYPE` | Position 15 is `0` | The value is confirmed (S1, S3, S7); S4 says "not used"; one library accepts other values |
| `BLANK_TRANSACTION_CODE` | Blank code in a file without labels, counted as a credit | S9 only, one bank. In a file with labels a blank code is an error |
| `ZERO_AMOUNT` | A payment amount is zero | No source states a rule |
| `AMOUNT_OVER_COMMON_LIMIT` | A payment is above 20,000,000.00 pounds | One bank's own limit (S1) |
| `LOWER_CASE` | Lower-case letters | Not in the allowed set (S4, S2, S3, S12), but S4 says the scheme turns them into spaces and S3's portal upper-cases them |
| `MULTIPLE_CONTRAS` | More than one contra for the same account and day | S2 allows one per file; S3 allows one per batch or per payment; S4 requires several when the total does not fit one |
| `ORIGINATING_ACCOUNT_VARIES` | Payment records use different originating accounts | S3 only |
| `MIXED_CREDITS_DEBITS` | Credits and debits in one file | S4 ("either only credits or only debits"), S3 |
| `CONTRA_IN_AUDDIS` | A contra in a file with 0N, 0C or 0S records | S1 only |
| `AUDDIS_AMOUNT` | An instruction record has a non-zero amount | Zero for 0N is in S1 and S4; nothing for 0C and 0S |
| `DDI_COUNT` | UTL1 53-59 counts the 0N, 0C and 0S records | S1 for the meaning. S3 describes it differently and contradicts its own example |
| `DEBIT_TOTAL`, `CREDIT_TOTAL`, `DEBIT_COUNT`, `CREDIT_COUNT` **in a file that has instruction records** | Totals and counts are all zero in an AUDDIS file | S1 only, so these become warnings there. `TOTALS_NOT_BALANCED` is not raised in such a file |
| `DD_REFERENCE_SHORT` | A Direct Debit reference has at least six letters and digits | S1 for the exact wording |
| `DD_REFERENCE_DDIC` | A Direct Debit reference does not start with `DDIC` | One payment provider only; no bank or scheme document |
| `BYTE_ORDER_MARK`, `BLANK_LINE`, `TRAILING_WHITESPACE` | Stray bytes or whitespace around records | Encoding and line terminators are not specified by any source for a full file |

### Notes (severity `info`)

| Code | What it reports |
|---|---|
| `LINE_TERMINATOR` | Which terminator was found: CRLF, LF, CR, mixed or none. Always present for a non-empty file |
| `NO_LABELS` | The file has data records only |
| `TRAILING_BLANK_LINES` | Blank lines after the last record, ignored |
| `NO_DATA_RECORDS` | A file with labels and no data records |
| `FREE_FORMAT_USED` | Positions 32-35 carry data other than spaces or `0000` (once per file) |

## Where the sources disagree, and what was chosen

| Point | What the sources say | Decision |
|---|---|---|
| Contra transaction codes | S1, S2, S4 and every example: 17 in a credit file, 99 in a debit file. The S3 table says the reverse, against S3's own examples | 17 balances credits, 99 balances debits |
| HDR2 block length (6-10) | S1: `02000`. S3: any number. S5: `01060` | Generator writes `02000`, with an option. Validator warns on anything else |
| Meaning of `00106` | S1: multi processing day. S3: "multiple batches" | S1. S3's own date field is tied to the MULTI work code |
| UHL1 date in a multi-day file | S1: a real date. S3: six spaces | Validator accepts both. Generator writes the date |
| HDR1 and EOF1 block count (55-60) | S1: HDR1 zeros, EOF1 spaces. S8: EOF1 not checked. S5: a count of blocks | EOF1 55-60 is never checked. Generator writes zeros in both by default; option `eof1BlockCount: 'blank'`. **The default for EOF1 is a guess: no value is corroborated** |
| HDR2, EOF1, EOF2 mandatory | S1, S2: yes. S3: optional | Warning when missing. Generator always writes them |
| UHL1 11-20 | S8: `999999`. S3: `999999` or the SUN. S6: a sort code | Generator writes `999999`, with an option. Validator accepts `999999` or either SUN and warns on anything else |
| Free format (32-35) | Spaces, `0000`, a slash and three characters, `SNGL`, or an ID | Any allowed characters accepted; one note. Generator writes spaces unless given a value |
| Account type (15) | S1, S3, S7: `0`. One library accepts `0`-`5` or blank | Warning if not `0`. Generator writes `0` |
| Contra name (83-100) | S1: the originator name. S7: spaces | Not checked. Generator writes the originator name; pass `contraAccountName: ''` for spaces |
| Lower-case text | S4: turned into spaces. S3: upper-cased | Warning. The generator rejects lower case; the converter upper-cases |
| DDI count position | S1, S2, S3: 53-59. One open-source library: 52-58 | 53-59 |
| Line terminators | Not specified for a full file. S6 and S7 give CRLF for their variants | Parser reads CRLF, LF, CR and unbroken files and reports which. Generator writes CRLF by default; options `LF` and `none` |
| Several files in one submission | S3, S5 allow it. S1, S2 expect one | Parser reads several, each against its own UTL1, with one warning. Generator writes one |
| S3 reference length | The S3 table gives 17 characters from position 65, but the next field starts at 83 | 18 |
| HDR1 15 and 16-21 | 15: space or `1` (S1), a batch number (S3). 16-21: spaces or the SUN (S1, S3) | Not checked. Generator writes `1` and the SUN, with options |

## Decisions the sources do not settle

These are choices made for this library. None is backed by a source.

- **Century.** A date has a two-digit year. It is read as 20YY.
- **Expiration date.** The generator defaults HDR1 48-53 to the day after the
  last processing date in the file. The rule "later than every processing
  date" is confirmed; how much later banks expect is not stated anywhere.
- **Serial number padding.** A serial number shorter than six characters is
  zero-filled on the left. S1 says "right-justified" without naming the fill.
- **Accessibility indicators** (VOL1 11, HDR1 54) are written as spaces. The
  guides allow a space or `0`.
- **Generation number and version** (HDR1 36-41) are written as spaces. The
  guides allow digits or spaces and say no more.
- **UTL1 53-59 in a payment file** is written as `0000000`. S2 and S3 place a
  zero-filled count there; S1's payment layout shows the area as reserved.
  The validator accepts zeros or spaces.
- **Contra records in the generator.** One per direction and processing date,
  after the payment records, in date order. S1, S2 and S3 show the contra
  after the items it balances; none states an order rule.
- **Unbroken files.** With no line terminators, a record that starts with
  three capital letters and a digit is taken as an 80-character label and
  anything else as a data record, at whichever of 100 and 106 fits the text.
  No source describes an unbroken file with labels of a different length
  from the data records, so this reading is an assumption.
- **A data record with spaces after position 100** is read as a 100-character
  record with trailing whitespace, since a 106-character record ends in a date.
- **Contra amount check with several contras** for one account and day: their
  amounts are added together before comparing with the payments.
- **Cascades.** When a record has an unreadable code, amount, originating
  account or date, the contra amounts of that file are not checked. When a
  code or amount is unreadable, the UTL1 totals (and, for a code, the
  counts) are not compared either. One broken record then gives one error.

## Samples and fixtures

- `src/bacs/samples.ts`: a clean file, the same without labels, a file
  with planted errors, and a CSV. All built by the library's own generator.
- `tests/fixtures/bacs/`: six files written by an independent script (Python,
  not included, sharing no code with the library) straight
  from the positions above. The TypeScript validator reads them with no
  errors or warnings, and the generator reproduces two of them byte for byte.
  This cross-checks the two implementations against each other, not against
  a bank.
- The same script recomputes the UTL1 totals, counts and contra amounts of
  the library's clean samples from the raw text.
- All identifiers are invented: sort codes `00-00-xx`, repeating-digit
  account numbers, SUN `123456` and `654321`. We know of no bank with a sort
  code starting `00`, but did not check them against a directory, so that is
  an assumption.

## Not supported

- UK modulus checking, and any use of the Vocalink tables.
- Sort code or account existence.
- A bank holiday calendar. Only Saturdays and Sundays are flagged.
- Generating AUDDIS files (0N, 0C, 0S). They are read and validated, mostly
  with warnings, because only one source describes their totals.
- Generating more than one file per submission, or more than one originating
  account per file.
- Bank CSV templates (Lloyds, Santander, Bankline CSV, HSBCnet CSV and so on).
- One bank's Faster Payments variant of the layout, and its wider character set.
- Splitting a contra whose total exceeds eleven digits into several contras:
  the generator refuses and asks for the payments to be split.
- Amounts of 100,000,000.00 pounds or more in the CSV converter (the shared
  amount parser stops there). The generator itself takes the full field width.

## Not verified

- Every numeric position, against a scheme document. All come from bank guides.
- Any file from a bank, a bureau, or payroll or accounting software. Whether
  Xero's, Sage's or BrightPay's export has labels, a contra, or which line
  terminator it uses is unknown.
- Whether any bank accepts a file written by the generator.
- The EOF1 block count, the expiration date convention, the serial number
  fill character, and the other choices listed under "Decisions the sources
  do not settle".
- Character set rules for the label records. Only the data record text fields
  are checked against the allowed set.
- Whether the file is single-byte ASCII. One guide says so for its variant
  without labels; none says so for a full file.
- The AUDDIS work code, which no public source spells out.
- The rules of the Direct Debit and Direct Credit scheme guides themselves.
