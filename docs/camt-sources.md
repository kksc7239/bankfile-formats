# CAMT (ISO 20022 camt.052 / camt.053 / camt.054): sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

The element paths in `src/camt/fields.ts`, the code tables in `codes.ts`
and the rules in `validate.ts` come from the sources below. "CAMT" here means
the three bank-to-customer cash management messages: camt.053 (end-of-day
statement), camt.052 (intraday report) and camt.054 (debit/credit
notification). The library only reads these files. It has no generator.

No text was copied from any guide, and no code from any project.

Retrieved 2026-12-11.

## Sources

| # | Source | How it was used | Read directly? |
|---|---|---|---|
| S | A secondary summary of bank statement formats (BAI2, MT940/MT942, CAMT), its section 3 (CAMT), compiled before the library was written; not published and not included. It cites the sources below as [ISO-XSD], [DK-3.5], [SIX-2021], [NETSUITE-CAMT], [GENKGO] | Primary input: element paths, version differences, balance codes, batch handling, which checks can be built and how sure each rule is | Read in full for this library |
| 1 | ISO 20022 message schemas (XSD), <https://www.iso20022.org/sites/default/files/documents/messages/camt/schemas/camt.053.001.08.xsd> and the same URL pattern for the other files | Cardinality of every element the library reads; enumerations; amount, currency, date, boolean and IBAN types | **Downloaded and read for this library**: camt.053.001.02, .04, .08, .13; camt.052.001.02, .08; camt.054.001.02, .08 |
| 2 | Deutsche Kreditwirtschaft, "Anlage 3: Spezifikation der Datenformate", version 3.5 [DK-3.5] | German conventions: `PRCD` as opening balance, only booked entries in a statement, one statement per message, split statements with `ITBD`, UTF-8, `RvslInd` does not flip the sign | **Not read for this library.** Used only as reported in source S |
| 3 | SIX, "Implementation Guidelines for Cash Management", version 1.7.2 [SIX-2021] | Swiss conventions: `OPBD` with `CLBD`, batch bookings and their breakdown, camt.054 as carrier of the breakdown | **Not read for this library.** Used only as reported in source S |
| 4 | Oracle NetSuite, camt.053 parser mapping [NETSUITE-CAMT] | The "counterparty is the debtor of a credit, the creditor of a debit" rule; joining several `Ustrd` with a space | **Not read for this library.** Used only as reported in source S |
| 5 | genkgo/camt (PHP, MIT licence), `test/data/*.xml` | Cross-check only: 23 of its fixture files were run through this library in a scratch directory to see that third-party files of versions 01, 02, 03, 04, 06 and 08 are read at the right places. Its source code was not read. | Fixtures downloaded and run; **not stored in this repository**, nothing copied |

ISO 13616 (IBAN check digits, modulo 97) is implemented from general
knowledge of the algorithm; source S lists it as implementable but outside its
sources. It is therefore a warning, never an error.

## What the schemas confirmed (read directly, source 1)

These points of source S were checked against the downloaded XSD files and
agree:

- Root elements and repeating blocks: `BkToCstmrStmt`/`Stmt`,
  `BkToCstmrAcctRpt`/`Rpt`, `BkToCstmrDbtCdtNtfctn`/`Ntfctn`.
- `GrpHdr/MsgId` and `GrpHdr/CreDtTm` are 1..1 in every file read.
- `Stmt/Id` 1..1; `Stmt/Acct` 1..1 with `Acct/Id` a choice of `IBAN` or `Othr`;
  `Stmt/CreDtTm` 1..1 in .02 and .04, 0..1 in .08 and .13 (same for `Rpt` and
  `Ntfctn` in the .02 and .08 files read).
- `Bal` is 1..n in camt.053, 0..n in camt.052, and does not exist in camt.054.
- `Bal`: `Tp`, `Amt`, `CdtDbtInd`, `Dt` are all 1..1; `Tp/CdOrPrtry` is a
  choice of `Cd` or `Prtry`; `Dt` is a choice of `Dt` or `DtTm`.
- Balance type `Cd` is the closed list `BalanceType12Code` (OPBD, CLBD, PRCD,
  ITBD, CLAV, FWAV, OPAV, ITAV, XPCD, INFO) in .02 and .04, and
  `ExternalBalanceType1Code` (any 1-4 characters) in .08 and .13.
- `Ntry`: `Amt`, `CdtDbtInd`, `Sts`, `BkTxCd` are 1..1; everything else the
  library reads is optional.
- `Sts` is the text enumeration BOOK / PDNG / INFO in .02 and .04, and a choice
  of `Cd` (external code, 1-4 characters) or `Prtry` in .08 and .13.
- `TxDtls/Amt` and `TxDtls/CdtDbtInd` do not exist in .02, are 1..1 in .04 and
  0..1 in .08 and .13.
- Party names: `RltdPties/Dbtr/Nm` in .02 and .04; `Dbtr` is a choice of `Pty`
  or `Agt` in .08 and .13. Same for `Cdtr`, `UltmtDbtr`, `UltmtCdtr`.
- `BIC` in .02; `BICFI` in .04, .08, .13.
- `Refs/UETR` exists in .08 and .13 only.
- Pagination inside the block (`StmtPgntn`, `RptPgntn`, `NtfctnPgntn`, each
  with `PgNb` and `LastPgInd`) does not exist in .02 and exists in the later
  files read. `GrpHdr/MsgPgntn` exists in all.
- `TxsSummry/TtlNtries/NbOfNtries` and `Sum`, `TtlCdtNtries` and
  `TtlDbtNtries` with `NbOfNtries` and `Sum`.
- Amount type: `xs:decimal`, `minInclusive 0`, `fractionDigits 5`,
  `totalDigits 18`, attribute `Ccy` required with pattern `[A-Z]{3,3}`.
- `CreditDebitCode` is CRDT or DBIT. IBAN pattern
  `[A-Z]{2,2}[0-9]{2,2}[a-zA-Z0-9]{1,30}`. Dates are `xs:date`, date-times
  `xs:dateTime`, indicators `xs:boolean`.

One small difference from source S: the extra transaction references
(`AcctOwnrTxId` and others) already exist in camt.053.001.04, not only from
.08. The library does not read them, so nothing depends on it.

## Which rule came from where

"Status" is the confirmation status given in source S, or "XSD" where the
schema read for this library states it.

| Rule (finding code) | Severity | Basis label | Status and source |
|---|---|---|---|
| Well-formed XML (`XML_*`) | error | camt-format | XML itself. Source S lists well-formedness as an implementable check |
| DOCTYPE and entity declarations refused (`XML_DOCTYPE`, `XML_UNSUPPORTED_MARKUP`) | error | camt-format | A safety decision of this library, not a rule of the format. ISO 20022 messages do not use a DOCTYPE; a conforming XML parser would accept one. The message says the library refuses it |
| Message type and version from the namespace (`CAMT_NAMESPACE_MISSING`, `CAMT_NAMESPACE_ELEMENT_MISMATCH`, `CAMT_NOT_RECOGNISED`, `CAMT_MESSAGE_ELEMENT_MISSING`, `CAMT_DOCUMENT_MISSING`) | error | camt-format | CONFIRMED pattern (S); target namespace in every XSD |
| Namespace names camt but not in the ISO form (`CAMT_NAMESPACE_VARIANT`), or is something else (`CAMT_NAMESPACE_UNRECOGNISED`) | warning | camt-format | No source describes variants; kept as a warning because national variants exist and the file is still read |
| Required elements (`REQUIRED_ELEMENT_MISSING`, `ELEMENT_EMPTY`, `NO_STATEMENTS`) | error in the versions whose schema was read; `REQUIRED_ELEMENT_MISSING` and `ELEMENT_EMPTY` are a **warning** in every other version | camt-format | XSD cardinalities listed above. For versions that were not read the requirement is an assumption (a version 01 third-party fixture, for example, identifies the account by a different element) |
| Required elements that depend on the version (`Stmt/CreDtTm` in .02/.04; `TxDtls/Amt` and `CdtDbtInd` in .04) | error, only for those versions | camt-format | XSD. Not applied to versions whose schema was not read |
| Currency attribute present and three capitals (`CURRENCY_MISSING`, `CURRENCY_FORMAT`) | error | camt-format | XSD |
| Amount is a non-negative decimal with a point, at most 5 decimals and 18 digits (`AMOUNT_FORMAT`) | error | camt-format | CONFIRMED (S), XSD |
| `CdtDbtInd` is CRDT or DBIT (`CREDIT_DEBIT_INVALID`) | error | camt-format | CONFIRMED (S), XSD |
| Dates and date-times (`DATE_FORMAT`, `DATE_TIME_FORMAT`) | error | camt-format | CONFIRMED (S), XSD |
| Booleans and numeric text (`BOOLEAN_FORMAT`, `NUMBER_FORMAT`, `DECIMAL_FORMAT`) | error | camt-format | XSD types (`xs:boolean`, `Max5NumericText`, `Max15NumericText`, `DecimalNumber`, `Number`) |
| IBAN shape (`IBAN_FORMAT`) | error | camt-format | XSD pattern |
| IBAN check digits (`IBAN_CHECK_DIGITS`) | warning | consistency-check | ISO 13616; outside the sources of S |
| Balance type from the closed list in .02 and .04 (`BALANCE_TYPE_INVALID`) | error, only .02 and .04 | camt-format | CONFIRMED (S), XSD |
| Entry status from the closed list in .02 and .04 (`ENTRY_STATUS_INVALID`) | error, only .02 and .04 | camt-format | XSD |
| Unknown status code in .08 and later (`ENTRY_STATUS_UNKNOWN`) | info | tool | The code list is external from .08 and was not read, so nothing is claimed |
| Value given at a path the stated version does not have (`ELEMENT_NOT_IN_VERSION`) | warning | camt-format | XSD diff (S). A warning, not an error, because this library does not do schema validation and still reads the value |
| Balance in a camt.054 (`BALANCE_NOT_IN_MESSAGE`) | warning | camt-format | XSD (no `Bal` in camt.054). Same reasoning |
| Opening + booked credits − booked debits = closing (`BALANCE_MISMATCH`, `BALANCE_CHECK_OK`, `BALANCE_CHECK_SKIPPED`) | **warning** / info | consistency-check | **UNCONFIRMED as a mandated rule** (S): no source states the formula for camt in words |
| Only entries with status BOOK count towards the balance (`ENTRIES_NOT_BOOKED`) | info | bank-practice | SINGLE-SOURCE (S, DK) |
| `TxsSummry` counts and sums against the entries (`SUMMARY_MISMATCH`) | **warning** (info on one page of a split statement) | consistency-check | Paths CONFIRMED; no source says how a bank must fill the summary |
| `Btch/NbOfTxs` against the number of `TxDtls` (`BATCH_COUNT_DIFFERS`) | info | tool | S: information only, the breakdown may be elsewhere |
| Sum of `TxDtls` amounts against `Ntry/Amt` (`DETAIL_SUM_DIFFERS`) | info | tool | SINGLE-SOURCE (S): not guaranteed to agree |
| Several statements in one file (`MULTIPLE_STATEMENTS`) | info | bank-practice | CONFIRMED that ISO allows it and DK restricts it (S) |
| Declared encoding other than UTF-8 (`ENCODING_NOT_UTF8`) | warning | bank-practice | UTF-8 is CONFIRMED for the German and Swiss rules (S); the ISO schema does not fix an encoding |
| Version not compared / not known (`CAMT_VERSION_NOT_REVIEWED`, `CAMT_VERSION_UNKNOWN`) | info | tool | S: reading by candidate paths is UNCONFIRMED for versions that were not compared |

## Rules kept below "error" on purpose

- **Balance arithmetic** is a warning with the basis `consistency-check`. Its
  message says that the comparison follows from what the balance types mean
  and that no specification read states it as a rule a file must meet. It is
  skipped, with a note that gives the reason, when:
  - the message is camt.054 (no balances);
  - the file could not be read to the end;
  - the statement or the message is paginated (page number above 1, or the
    last-page indicator is false);
  - there is no `OPBD`/`PRCD` or no `CLBD` (including the German split
    statement, whose parts carry `ITBD`);
  - `OPBD` and `PRCD` are both present and differ, or one type appears several
    times with different amounts;
  - a balance or an entry amount, currency or indicator cannot be read;
  - the entries are not all in the currency of the balances.

  Source S describes the German rule for checking each part of a split
  statement against its own two balances (`PRCD`+`ITBD`, `ITBD`+`ITBD`,
  `ITBD`+`CLBD`). It is SINGLE-SOURCE and was **not** implemented: split
  statements are skipped instead.
- **Summary totals** are a warning for the same reason.
- **Pending entries** are left out of the arithmetic following the German rule
  (SINGLE-SOURCE), and a note says so. An entry without any status is counted
  as booked; its missing status is reported as an error on its own.
- **Required elements in versions whose schema was not read** (anything other
  than camt.053 .02/.04/.08/.13 and camt.052/054 .02/.08, and files without a
  readable version): warning, and the message says why.
- **IBAN check digits**: warning.
- **Wrong-version element shapes**: warning.

## Decisions where the sources leave room

| Question | Decision |
|---|---|
| Which code is the opening balance? | `OPBD` or `PRCD`, whichever is present (CONFIRMED that both conventions exist). If both are present and agree, `OPBD` is named |
| Does `RvslInd=true` flip the sign? | No. CONFIRMED for Germany and Switzerland, UNCONFIRMED elsewhere; the library follows the indicator as written everywhere |
| How do several `Ustrd` elements join? | With a space by default (as NetSuite does, UNCONFIRMED as a rule). `remittanceSeparator` changes it |
| Who is the counterparty? | The debtor of a credit, the creditor of a debit (SINGLE-SOURCE). If only the other party is given, as in a return, that party is used unless its account is the statement account. Debtor, creditor and both ultimate parties are always exported as well, so nobody depends on the guess |
| A batch detail without its own amount? | The row's amount is empty and `amountSource` is `none`. The batch total is never divided. When an entry has exactly one detail without an amount, the entry amount is used and `amountSource` is `entry` |
| One row per entry or per detail? | Both shapes are offered. In the per-detail CSV the "Entry Amount" column is written on the first row of each entry only, so it can be summed without counting a batch several times |
| A date given as `DtTm` | The date part is shown as written. No time-zone conversion |
| Proprietary balance type or status that looks like a code | Not treated as the code: `<Prtry>CLBD</Prtry>` is not a closing balance |
| Version 01 | Its message element carries the version in its name (`BkToCstmrStmtV01`, seen in a third-party fixture). The suffix is ignored and the file is read best-effort |
| Signed amount column in the CSV | Not provided. The shared CSV writer prefixes cells starting with `-` with an apostrophe (formula protection), which would damage negative numbers. Direction is in its own column |

## The XML reader

`src/camt/xml.ts` is a purpose-built reader, because `DOMParser` does not
exist in a Web Worker or in Node and the library takes no dependencies. It reads
elements, attributes, text, CDATA, the five predefined entities, numeric
character references and namespaces. It skips comments and processing
instructions. It refuses every DOCTYPE and every other `<!...>` declaration,
so custom entities cannot exist and entity-expansion and external-entity
attacks are impossible. It does not recurse, and it limits input size
(64 million characters), nesting depth (64), element count (3 million),
attributes per element (64), attribute length (4,096) and name length (256).

It is not a full conforming XML 1.0 parser. Known simplifications: name
characters above U+00BF are all accepted; `--` inside a comment and `]]>` in
text are not reported; attribute namespaces are not resolved; the XML
declaration is not validated beyond reading `version` and `encoding`; XML 1.1
is not distinguished.

## Not supported

- XML Schema (XSD) validation. Only the elements in `fields.ts` are looked at;
  unknown or misplaced elements are not reported, element order is not
  checked, and maximum lengths (for example 35 characters for an
  identification) are not checked. The verdict text says so.
- ZIP archives of statements (the usual EBICS delivery): the caller must
  unpack them and pass one XML document at a time.
- Several documents concatenated in one file: reported as a well-formedness
  error; the first document is still shown.
- Charges, interest, currency exchange details, card transaction details,
  securities fields, tax, related dates, proprietary references, postal
  addresses and party identifiers.
- The meaning of bank transaction codes (the ISO external code list was not
  read) and of proprietary codes.
- BIC format, LEI, UETR format, creditor reference check digits.
- The German split-statement check per part (see above).
- A generator.

## Not verified

- The national guidelines (sources 2, 3) and the NetSuite mapping (source 4)
  were not read for this library; everything attributed to them rests on
  source S, the secondary summary.
- Schemas of camt.053 versions .03, .05-.07, .09-.12, .14, and of camt.052 and
  camt.054 versions other than .02 and .08, were not read. Files in those
  versions are read by the same candidate paths with a note, and
  version-dependent rules are not applied to them.
- Whether any camt.053 version above .14, or which camt.052/054 versions,
  exist today.
- The current German rulebook (later than version 3.5) and the current Swiss
  guidelines.
- Real bank files. The library was run on its own samples and on third-party
  test fixtures, which are small and partly artificial (one of them has
  balances that do not add up, which the library reports as a warning).
- Behaviour with files near the size limit in a real browser worker. The unit
  test reads a statement of over 25 million characters (50,000 entries, 100,000 transaction details) in Node.
