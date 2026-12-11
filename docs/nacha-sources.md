# NACHA format: sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

The record layouts in `src/nacha/fields.ts`, the code tables in
`codes.ts` and the rules in `validate.ts` were compiled from the public
sources below and cross-checked against each other. The Nacha Operating Rules
themselves are a paid publication and were **not** consulted; where this file
says "Nacha" it means Nacha's free developer guide.

Retrieved 2026-12-10.

## Sources

| # | Source | Used for |
|---|---|---|
| 1 | Nacha ACH Developer Guide, "ACH File Details": <https://achdevguide.nacha.org/ach-file-details> | Field positions and lengths of all six record types; PPD/CCD and WEB/TEL entry layouts; Payment Type Code; trace number and addenda rules |
| 2 | JPMorgan Chase, "ACH File Help Guide" (Chase Business Online): <https://www.chase.com/content/dam/chaseonline/en/demos/cbo/pdfs/cbo_achfile_helpguide.pdf> | Field tables with M/R/O; entry hash wording ("rightmost 10 characters"); block count; bank-specific header values; the bank's own error list |
| 3 | East West Bank, "businessBridge Direct NACHA Format ACH Import File Specifications" (2026-03-11): <https://www.eastwestbank.com/assets/docs/business-training-center/businessBridgeDirect_NACHA_Format_ACH_Import_File_Specifications_20260311.pdf> | Per-field validations and failure messages; hash truncation; prenote and zero-dollar rules; filler records; allowed character range (hex 20-7E) |
| 4 | Regions Bank, "NACHA File Layout Guide" (rev. 03/15/13). Its original URL no longer serves the PDF; the copy in the moov-io/ach repository was read: <https://github.com/moov-io/ach/blob/master/docs/nacha_file_layout_guide.pdf> | Field tables; padding rule; trace number composition; prenote codes |
| 5 | "AAP201 - ACH File Formatting" training deck, copy in the moov-io/ach repository: <https://github.com/moov-io/ach/blob/master/docs/AAP201%20-%20ACH%20File%20Formatting.pdf> | What an ACH Operator rejects at file, batch and entry level (basis for error vs warning) |
| 6 | moov-io/ach, an open-source ACH library in Go, commit `a1306397f8651024cee169dfcc2388ad26e4a6ca`: <https://github.com/moov-io/ach> (`docs/file-structure.md`, the record source files, and the sample files under `test/`) | Cross-check of every layout, IAT/CTX layouts, transaction code and SEC code lists, and real-shaped test fixtures |
| 7 | Nacha, "Company Entry Descriptions" rule page: <https://www.nacha.org/rules/risk-management-topics-company-entry-descriptions> (read through search-result summaries, with several bank notices agreeing) | PAYROLL and PURCHASE descriptions, effective 20 March 2026 |

Licence of source 6: Apache License 2.0. Twenty-eight of its sample files are
used unmodified as test fixtures in `tests/fixtures/moov/`, with the upstream
`LICENSE` and `NOTICE` kept alongside. No code was copied from it.

One further bank guide (Banc of California) was found but refused automated
download, so it was not used.

## Where the sources disagree, and what was chosen

| Point | What the sources say | Decision |
|---|---|---|
| Padding the last block with 9s | Regions (4): the line count must be divisible by 10. East West (3): filler records are permitted, not required. moov docs (6): optional. | Generator always pads (can be turned off in the library). Validator: missing padding is a **warning** ("common bank requirement"). A Block Count that differs from records / 10 rounded up is an **error**. |
| Immediate Destination, position 4 | Nacha (1), Regions, East West: blank then nine digits; East West fails anything else by default. Chase (2): blank or zero. | Generator writes a blank. Validator accepts either, with a bank-practice warning for a leading digit. |
| Immediate Origin | East West: blank + the bank's routing number. Regions: blank + federal ID. Chase: `0000000000`. Many banks: `1` + tax ID. | Any non-blank ten characters are accepted. All zeros is a bank-practice warning. No check digit test. |
| Company Identification of all zeros | AAP201 (5): the Operator rejects a batch whose company ID is all spaces or zeros. Chase: asks customers to enter `0000000000` (the bank substitutes it). | Blank is an error; all zeros is a bank-practice warning. |
| Company Name mandatory? | moov's table marks it optional. Nacha (1) and AAP201 treat it as mandatory (reject if blank). | Blank is an error. |
| Destination / Origin names | Nacha (1): optional. moov table: mandatory. Bank guides: a specific value is required. | Blank is a bank-practice warning. |
| Trace number uniqueness | Nacha (1): unique within the batch and the file. AAP201: the Operator rejects only traces that do not ascend within a batch. moov's own multi-batch samples restart the sequence in each batch. | Not ascending within a batch is an **error**. Reuse across batches is one aggregated **warning**. The generator numbers continuously across batches. |
| Field sizes in moov's Markdown table | Batch Number shown as size 9 (positions 88-94) and Entry Hash as size 20 (positions 11-20). Every other source: 7 and 10. | Treated as typos; 7 and 10 are used, and the positions agree in all sources. |
| Service class code 280 | Listed by Chase; absent from the other bank guides; used by moov only for ADV. | Recognised only as the ADV code; not generated. |
| Effective Entry Date in the past | East West: rejected. Chase: must be after the creation date. Operators settle on the next banking day. | Warnings (weekend, past, before creation date), never errors. Federal Reserve holidays are not checked. |
| Credits in a TEL batch | TEL is debit-only, but the "NACHA_SAMPLE_TEL_REVERSAL" file distributed with moov carries a credit in a batch described `REVERSAL`. | Error, except when the Company Entry Description is `REVERSAL`. |
| Lines shorter than 94 characters | Several moov samples have trailing spaces stripped and moov pads them silently; every bank guide requires 94. | Error (`RECORD_LENGTH`). The record is still read with the missing positions as blanks so that no secondary errors appear. |
| Files with no batches | A "zero file" sample exists in moov; AAP201 does not list it as a reject reason. | Warning. |
| IAT "Number of Addenda Records" | moov's IAT samples declare 7 while 9 addenda follow. | Not checked for IAT (IAT is recognised, not fully validated). Checked for CTX. |
| Line endings | No source defines them; the format is 94-character records in blocks of ten. | LF, CRLF and unbroken streams are read. The converter offers CRLF (default) or LF. |
| WEB/TEL Payment Type Code | Nacha (1): `R`, `S` or, since 2021, the originator's own codes. | Not validated. The converter writes `S` or `R`. |

## Not established from these sources

- Federal Reserve holiday calendar, same-day ACH cut-offs and per-entry amount limits.
- Anything in the Nacha Operating Rules about authorisation, returns or risk management.
- Field-level rules for IAT, ADV and the terminal-based SEC codes beyond the positions they share with PPD/CCD.
