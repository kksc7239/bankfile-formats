# ABA format: sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

The record layouts in `src/aba/fields.ts`, the code tables in `codes.ts`
and the rules in `validate.ts` were compiled from the public sources below and
cross-checked against each other. "ABA file", "Cemtex file" and "Direct Entry
(DE) file" are names for the same thing: the 120-character file a user lodges
with an Australian bank for the Bulk Electronic Clearing System (BECS).

The public version of the BECS Procedures omits clauses and a "validation
standard" column that are marked confidential; those were **not** seen. No
bank's unpublished specification was used. No text was copied from any guide.

Retrieved 2026-12-11.

## Sources

| # | Source | Used for |
|---|---|---|
| 1 | Australian Payments Network (AusPayNet), "Procedures for Bulk Electronic Clearing System Framework (CS2)", public version E072, effective 1 October 2026, linked from <https://www.auspaynet.com.au/resources/direct-entry>. Read: definitions, cl. 4.1.1, 4.5, 4.6, 5.11, 5.12, Part 12, Annexure C.1 and C.7 | Record layouts of types 0, 1 and 7; transaction codes; indicator values including `T`; character set; "must not be blank / zero" rules; trace record definition; BSB allocation |
| 2 | Westpac, "Corporate Online: Import file format for Australian direct entry files" (June 2026): <https://www.westpac.com.au/content/dam/public/wbc/documents/pdf/col/olpimportaude.pdf> | Field tables; character set; line endings accepted; BSB digit meanings; one header and one trailer per file |
| 3 | Bank of Queensland, "Direct Entry File Specification" (BOQB19-26): <https://boq.com.au/content/dam/boq/files/help-and-support/internet-and-apps/direct-entry-file-specification.pdf> | Field tables; trailer total and count rules; self-balancing requirement and position of the balancing entry; mixed and multi-batch files refused; CRLF |
| 4 | ANZ, "Host-to-Host File Formats" (2.2017), section 2: <https://anz.com/Documents/AU/corporate/global-transaction-hth-file-formats.pdf>, and "ANZ Transactive - Global File Formats" (02/2018), section 2.1: <https://www.anz.com/Documents/AU/corporate/transactive-global-file-formats.pdf> | Field tables; the header variant (funding BSB/account in 2-18, time in 81-84); CRLF; multiple batches; reduced code lists |
| 5 | Commonwealth Bank, "Import payment files into CommBiz" (web page): <https://www.commbank.com.au/business/online-banking/commbiz/user-guides/import-payment-files.html> | Balancing entry required; CRLF. It has no field table (the full specification is on request only) |
| 6 | Westpac, "Import ABA payment files" (Online Banking help): <https://www.westpac.com.au/business-banking/online-banking/support-faqs/import-files/> | Channel rules: User ID 000000, one trace account per file, date limits, 500 payments |
| 7 | cemtexaba.com, "ABA Format File Details": <https://www.cemtexaba.com/aba-format/cemtex-aba-file-format-details> | Cross-check of positions; lodgement reference leading-character rule |
| 8 | Azupay, "ABA File Format and Processing Guide": <https://developer.azupay.com.au/docs/aba-outbound.md> | Cross-check of header and trailer positions against a published example |
| 9 | AusPayNet BSB pages: <https://www.auspaynet.com.au/BSBLinks>, <https://bsb.auspaynet.com.au/>; Wikipedia, "Bank state branch" | Who administers BSBs; the directory and its monthly update; two- or three-digit institution identifier |

Open-source implementations whose source code was read as a cross-check. No
code or sample file was copied from any of them, and none is a dependency.

| Project | Licence | What was compared |
|---|---|---|
| <https://github.com/simonblee/aba-file-generator> (PHP) | MIT (per `composer.json`) | Field order and padding; header BSB/account option |
| <https://github.com/anam-hossain/aba> (PHP) | MIT (per `composer.json`) | Field order; validation list |
| <https://github.com/ordermentum/aba> (JavaScript) | Apache-2.0 | Field order; net total as an absolute difference |
| <https://github.com/andrba/aba> (Ruby gem `aba`) | MIT (per rubygems metadata) | Field order; indicator list; validations |
| <https://github.com/jkal/python-aba> (Python) | MIT (per PyPI metadata) | Field order and lengths |
| <https://github.com/gborough/cemtexer> (Rust) | MIT-style | Record structure only |
| <https://github.com/mjec/aba> (annotated sample file) | no licence stated | Positions, read only; one line of the unit tests reproduces its *structure* with invented values |

Two published example files (source 8, and the mjec sample) were run through
the validator by hand as a check that it reads third-party files at the same
positions. They are not stored in the repository.

Not obtained: NAB's Direct Entry specification (the server refused automated
download), Macquarie and Bankwest help pages, and anything from Bendigo,
Suncorp, St.George or HSBC. Nothing in the code relies on them.

## Which rule came from where

| Rule | Severity | Sources |
|---|---|---|
| 120 characters per record; types 0, 1, 7; every field position | error | 1, 2, 3, 4, 7, 8 and all libraries agree |
| BSB is digits with a hyphen in the fourth place; trailer filler `999-999` | error | 1, 2, 3, 4 |
| Account number not all blanks or zeros; right-justified, blank-filled | error / warning | 1, 2, 3, 4 |
| Transaction codes 13, 50-57 | error | 1 (cl. 4.6), 2 |
| Indicator: space, N, T, W, X, Y | error for anything else | 1 (2, 3, 7 omit `T`; 4 lists only W, X, Y) |
| Amount numeric and greater than zero | error | 1, 2, 3 |
| User name, title of account, name of remitter not blank | error | 1, 2, 3 |
| Character set: letters (either case), digits, space and `+ - @ $ ! % & ( ) * . / # = : ; ? , ' [ ] _ ^` | error | 1 (C.7), 2 |
| Date is a valid DDMMYY date | error | 1, 2, 3 |
| Credit total, debit total = sums of the detail amounts; count = number of type 1 records | error | 3 states the rule; 1, 2, 4 give the fields; every library computes them this way |
| Net total = difference of credit and debit totals, unsigned | error | 2, 3; all libraries |
| Withholding tax zero unless the indicator is W, X or Y | warning | 1, 2, 3, 4 describe the field; none states a hard rule |

## Where the sources disagree, and what was chosen

| Point | What the sources say | Decision |
|---|---|---|
| Header positions 2-18 and 81-120 | BECS (1), Westpac (2), BOQ (3): blank. ANZ (4): funding BSB and account in 2-17 (mandatory in one guide, optional in the other) and an optional HHMM in 81-84. Some libraries write them by default. | Generator writes blanks. Validator: **warning**, "common bank requirement". |
| Reel sequence number | BECS, Westpac: numeric, starting at 01. BOQ, ANZ: must be 01. | Not numeric is an error. Not `01` is a bank-practice warning. |
| User Identification Number of zeros | Westpac Online Banking (6) tells customers to use 000000; a Macquarie help page (search snippet only) requires the real ID. | Bank-practice warning. |
| Description of entries blank | Westpac, BOQ: must not be blank. BECS: "should" describe the contents. | Bank-practice warning. The converter requires it. |
| Lodgement reference blank | Westpac: must not be blank. BECS public text: no such rule. One library treats it as optional. | Bank-practice warning. The generator and converter require it. |
| Lodgement reference starting with a zero, hyphen or space | BOQ and cemtexaba.com forbid it; BOQ's own sample has references starting with zeros; BECS and Westpac do not mention it. | Leading space is a "not left-justified" warning. Leading zero or hyphen is **not** checked. |
| Letters in account numbers | BECS, Westpac, ANZ: letters, digits, hyphens, blanks. BOQ, cemtexaba.com: digits, hyphens, blanks. | Accepted, with a bank-practice warning. |
| All-blank account number for card payments | cemtexaba.com only. | Not accepted (error), following BECS. |
| Semicolon in text | In the BECS and Westpac lists; missing from the ANZ and BOQ lists. | Accepted. Not flagged. |
| Reduced transaction code lists | BOQ omits 51, 52; ANZ omits 51, 52, 55. One third-party page calls 53 a debit, against every other source. | All nine BECS codes are valid; 53 is a credit. Whether a particular bank accepts every code is not checked; confirm with your bank. |
| Balancing entry | BOQ: required, last record, to the linked account. CommBiz (5): required. Westpac Corporate Online, ANZ, BECS: silent. No source forbids one. | Never an error. An info note says which kind the file is. The converter adds one only on request (code 13 to the trace account for credits; code 50 for debits). |
| Record count and the balancing entry | BOQ's sample and a Microsoft Dynamics GP sample count the balancing record. | Count = all type 1 records. |
| Credits and debits in one file | BOQ: not supported. BECS, ANZ: separate totals, no prohibition. | Info note (`FILE_MIXED`). |
| More than one header/trailer set per file | BECS 12.4 describes multi-user files between institutions; ANZ file import allows several batches; Westpac and BOQ allow one. | Each set is checked against its own trailer; one bank-practice warning. The generator writes one. |
| Line endings | ANZ, BOQ, CommBiz: CRLF. Westpac: CR, LF or CRLF. BECS: not specified. | Generator defaults to CRLF. LF is an **info** note (text pasted into a browser text area always arrives as LF). Mixed or bare CR: warning. |
| Line ending after the last record | Westpac's wording implies one after every record; ANZ and BOQ say records are "separated by" CRLF; the libraries write none. | Both accepted. Generator writes one by default, with an option to omit it. |
| Processing date in the past or on a weekend | Channel rules only (Westpac Online Banking: at most 7 days back). | Warnings. Public holidays are not checked. |
| Different trace accounts in one file | BECS: usually the same, may differ. Westpac Online Banking: one per file. | Info note. |
| Who allocates the User ID | BECS: AusPayNet and the user's institution; bank guides vary in wording. | The field description says the ID is allocated through the user's bank. |

## Samples

The sample BSBs (`000-001`, `000-002`, `000-003`, `000-999`) are invented. We
know of no institution with a `000` prefix, but did not check them against the
BSB directory, so this is an assumption rather than a verified fact. The bank
abbreviation `XXX` and User ID `123456` are placeholders.

## Not established from these sources

- Whether a BSB has a check digit: no source describes one, and the library does not test for one. No source states outright that there is none.
- BSB validity. The library checks the `NNN-NNN` form only; the BSB directory is not bundled, and the library makes no network connections to fetch it.
- The approved list of three-letter institution abbreviations (published in the BSB directory material). Only "three upper-case letters" is checked, as a warning.
- Any arithmetic rule tying the withholding tax amount to the payment, or requiring a non-zero amount with W, X or Y.
- A maximum amount other than the field width (99,999,999.99 per record and per total).
- Whether Westpac requires a balancing entry (claimed by a third-party page, not found in a Westpac document), and whether any bank rejects one.
- The Commonwealth Bank's full specification, including whether CommBiz expects data in header positions 2-18.
- NAB, Macquarie, Bankwest, Bendigo, Suncorp, St.George and HSBC requirements.
- The confidential parts of the BECS Procedures.
