# MT940 / MT942: sources and decisions

This document records where the rules in bankfile-formats come from. It is not an official specification; confirm requirements with your bank.

The grammar in `src/mt940/fields.ts`, the code tables in `codes.ts`, the
`:86:` layouts in `information.ts` and the rules in `validate.ts` implement
the MT940/MT942 part of a secondary summary of bank statement formats
(BAI2, MT940/MT942, CAMT), compiled on 2026-12-11 and not published; this
document calls it "the summary". It is the only input the library was built
from.

**What was and was not read**

- Only the summary was read while the library was written. No bank guide,
  rulebook or web page was fetched while writing the code, and no
  open-source parser was read or run. Source names below are the ones the
  summary cites, with the status the summary gives them.
- **SWIFT's own text (Standards MT, Category 9) was not obtained** when the
  summary was compiled either (the SWIFT Knowledge Centre refused the
  request). Every rule here is a restatement by a bank or by the German
  banking industry. The library must therefore never be described as
  validating against the SWIFT standard.
- No text was copied from any guide. The sample files in `src/mt940/samples.ts` and all
  test inputs were written by hand with invented names and placeholder
  identifiers. No third-party fixture is stored in the repository.

Status labels, as in the summary:

| Label | Meaning |
|---|---|
| CONFIRMED | Two or more independent sources read for the summary agree |
| SINGLE-SOURCE | One bank guide or national rulebook states it |
| UNCONFIRMED | No source found; not built on |

## Sources cited by the summary

| Key | Source | Used for |
|---|---|---|
| HB | Handelsbanken MT940 guide | Format notation, tag list, `:28C:` sequence rule, balance rules, `:61:` grammar and marks, amount rule, `/CODE/` words |
| ING | ING MT940 / MT942 format description (structured v4) | Tag list, `:61:` grammar, envelope blocks, `$` separator, `/CODE/` grammar with closing slash, `/SUM/`, truncation mark, zero balance mark |
| BNP | BNP Paribas MT940 guide | `:61:` grammar, supplementary details as free text, `/CODE/` words, a GVC variant |
| DK | Die Deutsche Kreditwirtschaft, "Anlage 3 Spezifikation der Datenformate", version 3.5, section 5 | Tag list, framing rules, `000000` date, two-digit-year pivot, `:20:` slash rule, `:25P:`, the structured `:86:` layout (`?NN`), SEPA identifiers, "do not check lengths" |
| SANT | Santander MT940 / MT942 guide | `F` type letter, `00000` statement number, long references, MT942 tags |
| WESTPAC | Westpac MT940 page (read for the summary through a summarising tool) | Envelope blocks, entry date always present, `F` plus bank code |
| WOLPH | WoLpH/mt940, Python, BSD-3-Clause (source code read for the summary) | Cross-check of the `:61:` pattern (`R?[CD]` then an optional letter), blank entry date, longer bank references, the name "guessed entry date" |

## Which rule came from where

Severity policy: **error** only where the summary marks the rule CONFIRMED and
breaking it makes a value unreadable or the file's own arithmetic wrong;
**warning** for tag order and presence (the summary says dialects omit
and reorder tags) and for anything SINGLE-SOURCE (basis `bank-practice`);
**info** for notes and for nominal length limits.

| Rule | Code(s) | Severity | Status and source |
|---|---|---|---|
| Field starts on its own line with `:NN:` / `:NNa:`; continuation lines belong to it | (parser) | - | CONFIRMED (HB, ING, DK) |
| Envelope blocks `{1:}{2:}{3:}{4:` ... `-}{5:}` | (parser), `ENVELOPE_MALFORMED`, `ENVELOPE_UNCLOSED`, `ENVELOPE_NOT_CHECKED` | warning / info, basis `tool` | CONFIRMED that the framing exists (ING, WESTPAC). Block contents are not checked |
| Message ends with a hyphen line; several messages follow one another, each starting at `:20:` | (parser) | - | Hyphen: SINGLE-SOURCE (DK). Several messages: CONFIRMED (DK, ING) |
| `$` between messages | (parser) | - | SINGLE-SOURCE (ING); accepted silently |
| Tag list and order for MT940 | `TAG_ORDER`, `MISSING_TAG`, `DUPLICATE_TAG`, `TAG_NOT_EXPECTED`, `INFORMATION_POSITION` | warning | Structure CONFIRMED (HB, ING, DK, WESTPAC); reported as warnings because the summary's validation table says "as warnings: dialects omit and reorder" |
| Tag list for MT942 (`:34F:`, `:13D:`, `:90D:`, `:90C:`; no balances) | same | warning | CONFIRMED (ING, DK, SANT). The summary does not say which MT942-only tags are mandatory, so only `:20:`, `:25:`, `:28C:` are required |
| `:20:` must not start or end with `/` or contain `//` | `REFERENCE_SLASHES` | warning, `bank-practice` | SINGLE-SOURCE (DK) |
| `:28C:` is digits, optional `/` and digits | `STATEMENT_NUMBER_FORMAT` | error | CONFIRMED (HB, ING, DK) |
| Balance: `C`/`D`, YYMMDD, three-letter currency, amount | `BALANCE_MARK`, `BALANCE_DATE`, `BALANCE_CURRENCY` | error | CONFIRMED (HB, ING, DK, WESTPAC) |
| `:60F:` date may be `000000` | `BALANCE_DATE_ZERO` | info, `bank-practice` | SINGLE-SOURCE (DK). Accepted only on `:60F:` |
| Amount: at least one digit before a mandatory decimal comma; may end in the comma; never a point | `AMOUNT_FORMAT` | error | CONFIRMED (HB, DK, ING example) |
| `:61:` grammar `6!n[4!n]2a[1!a]15d1!a3!c16x[//16x]` + `[34x]` | `ENTRY_VALUE_DATE`, `ENTRY_DATE`, `ENTRY_MARK`, `ENTRY_AMOUNT`, `ENTRY_TYPE_CODE` | error | CONFIRMED (HB, BNP, ING, DK; WOLPH pattern) |
| Marks `C`, `D`, `RC`, `RD`; RC reduces and RD increases the balance; `CR`/`DR` are C/D plus funds code `R` | (parser) | - | CONFIRMED (HB, DK, WOLPH) |
| Funds code is the third letter of the currency code | `FUNDS_CODE_MISMATCH` | warning | Definition CONFIRMED; the comparison is this library's plausibility check, so a warning |
| Type code letters `S` (+ three digits), `N` | `TYPE_CODE_LETTER`, `TYPE_CODE_SWIFT` | warning | Letter CONFIRMED (HB, ING, DK). `F` is SINGLE-SOURCE (SANT, WESTPAC) and accepted. Other letters are a warning, not an error |
| Customer reference present (`NONREF` when none) | `ENTRY_REFERENCE_MISSING` | warning | Format CONFIRMED; treated leniently because readers should not reject a line for it |
| Entry date may be blank spaces | `ENTRY_DATE_BLANK` | info | CONFIRMED as a dialect (HB format, WOLPH) |
| `:86:` after `:61:` belongs to it; `:86:` after the closing balances is statement-level | (parser) | - | CONFIRMED (DK, ING) |
| A field line must not begin with `:` or `-` | `LINE_STARTS_WITH_RESERVED` | warning | CONFIRMED (DK, ING). A warning because a reader can still read the line |
| Field lengths (16x, 35x, 34x, 6*65x, 15d) | `LONGER_THAN_NOMINAL`, `INFORMATION_LENGTH`, `SUPPLEMENTARY_DETAILS_LINES` | info | The summary: "report only"; DK says receivers should not check SWIFT lengths, and banks exceed them (SANT, WOLPH) |
| SWIFT `x` character set | `NON_SWIFT_CHARACTER` | info | Set CONFIRMED (ING, DK); banks send umlauts anyway (SINGLE-SOURCE, DK), so a note only |
| Opening balance + credits - debits = closing balance, per message | `BALANCE_MISMATCH`, `BALANCE_CURRENCY_MISMATCH`, `BALANCE_NOT_CHECKED` | error / info | Follows from tag definitions and marks, all CONFIRMED. Compared exactly (BigInt), any number of decimals |
| `:62M:` of a page equals `:60M:` of the next page | `PAGE_CHAIN_MISMATCH`, `PAGE_SEQUENCE_BROKEN`, `PAGES_INCOMPLETE` | warning / info | CONFIRMED (HB) |
| `:62F:` equals the next statement's `:60F:` for the same account | `STATEMENT_CHAIN_GAP` | info | CONFIRMED rule, but the summary says "as information": files may be incomplete or out of order |
| `:64:` / `:65:` in the same currency as the statement | `CURRENCY_MISMATCH` | warning | The summary lists "currency consistent across balances" as a check without a status |
| MT942 `:34F:` `3!a[1!a]15d`, `:13D:` `YYMMDDHHMM±HHMM`, `:90D:`/`:90C:` `5n3!a15d` | `FLOOR_LIMIT_FORMAT`, `DATE_TIME_FORMAT`, `ENTRY_TOTAL_FORMAT` | error | CONFIRMED (ING, DK, SANT) |
| MT942 entry counts and sums equal `:90D:` / `:90C:` | `ENTRY_TOTAL_MISMATCH` | error; warning when the message contains reversals | CONFIRMED for the tags. How reversals are counted is not stated, see below |
| `/SUM/debit count/credit count/debit total/credit total/` in a statement-level `:86:` | `STATEMENT_SUM_MISMATCH` | warning, `bank-practice` | SINGLE-SOURCE (ING) |

## `:86:` layouts

The raw text is always kept and is what the table shows. Splitting happens
only when the text *starts* in the way a documented layout requires.

| Layout | Recognised when | What is produced | Status |
|---|---|---|---|
| German structured | Lines joined with nothing between them start with three digits, `?`, two digits, and at least one `?NN` key is one the rulebook defines (00, 10, 20-29, 30-34, 60-63) | GVC, booking text, primanota, remittance text, the SEPA identifiers `EREF+` `KREF+` `MREF+` `CRED+` `DEBT+` `COAM+` `OAMT+` `SVWZ+` `ABWA+` `ABWE+`, counterparty bank code (`?30`), account (`?31`), name (`?32`-`?33`), text key extension (`?34`) | SINGLE-SOURCE for the layout (DK); keyword set corroborated by BNP |
| Code words | Joined text starts with `/CODE/` where CODE is in the list in `fields.ts` | One part per code word, value kept as written (one closing slash removed) | Existence of the code words CONFIRMED across ING, HB, BNP; each bank's grammar is SINGLE-SOURCE |
| Free text | Anything else | Nothing. Never searched for names, IBANs or references | - |

Decisions:

- **Joining.** Lines are joined without inserting a space before a structured
  layout is split, and a value that overflows into the next `?NN` sub-field is
  joined without a space too. The summary marks the join character UNCONFIRMED and
  observes that the rulebook's own example splits inside a word and inside an
  IBAN, which argues for no space. A bank that drops a trailing space at a
  sub-field boundary will therefore show two words run together; the raw text
  beside it is unchanged.
- **`?` as separator.** Only `?` is supported (the summary found no source
  for other separators). A `?NN` whose key the rulebook does not define is treated
  as ordinary text.
- **Counterparty name and account.** Filled only from the German layout's
  `?31` and `?32`/`?33`, which the rulebook defines as such. In the code-word
  layout `CNTP`, `ORDP`, `BENM`, `NAME`, `IBAN` and the like are shown as
  labelled parts with their value as written; they are never mapped to the
  counterparty columns and `CNTP` is never split, because its inner layout
  (`account/BIC/name/city`) is one bank's and values of other code words may
  contain slashes.
- **Code-word values containing a known code word** between slashes (for
  example free text `.../EREF/...` inside `REMI`) will be split there. This is
  a limit of the approach.
- **Labels of code words.** The summary gives meanings for only some code words.
  The descriptions in `MT940_INFO_CODE_WORDS` (and the names in
  `MT940_TRANSACTION_TYPES`: TRF, DDT, CHG, CHK, INT, MSC, RTI, STO) are the
  usual meanings, supplied from general knowledge and **not verified** against
  a source. They are display labels; no check depends on them. `BBK` and
  `URGP` are labelled with the code word itself.

## Other decisions

| Point | What the sources say | Decision |
|---|---|---|
| Two-digit year | YY above 79 is 19YY, else 20YY (SINGLE-SOURCE, DK, stated as following SWIFT) | Used for every YYMMDD date |
| Entry date has no year | CONFIRMED; any full date is a guess | The same month and day in the value date's year, the year before and the year after are compared; the one closest to the value date is used. Rows carry `entryDateYearInferred`, and `ENTRY_DATE_YEAR_INFERRED` (info) is raised when the year differs from the value date's |
| Per-message arithmetic with intermediate balances | Summary: `:60a:` + entries = `:62a:` holds per message | Each message is checked on its own, also when its balances are `M`. When the other pages of the statement are not in the file, `PAGES_INCOMPLETE` (info) says that the statement as a whole was not checked |
| Reversals in `:90D:` / `:90C:` | Not stated | RC is counted with debits and RD with credits (the summary's table calls RC a "debit entry"). A mismatch in a message that contains reversals is a warning, not an error |
| `:25P:` | SINGLE-SOURCE (DK footnote) | Accepted in place of `:25:`; the first line is the account |
| Zero balance mark | ING uses `C` for zero (SINGLE-SOURCE) | Not checked |
| Meaning of `:62F:` versus `:64:` | One bank labels them the other way round (SINGLE-SOURCE, SANT) | Tags are shown under their standard names; nothing is inferred |
| Encoding | No declared encoding; Latin-1, Windows-1252 or UTF-8 in practice (the list is an inference made in the summary, UNCONFIRMED) | `decodeMt940Bytes`: byte order mark, else UTF-8 if valid, else Windows-1252, with an explicit override. `ENCODING_DAMAGED` (warning) when U+FFFD is present |
| Amount scale | Decimals depend on the currency | Amounts are kept as decimal strings with the decimals the file has and added exactly with BigInt; no currency table is used |

## Not supported

- Generating MT940/MT942. This is a read-only format in the library.
- Checking envelope blocks 1, 2, 3, 5 (BICs, checksums), SWIFT network
  validation rules, BIC or IBAN validity.
- MT950 and other statement-like messages (a block 2 naming another type is
  ignored and the type is inferred from the tags).
- Bank-specific `:61:` variants that break the grammar, and non-standard tags
  such as `:NS:`; a line starting with such a tag is read as a continuation of
  the field before it and flagged.
- The truncation mark of one bank (a trailing `+` on a cut-off `:86:`), the
  inner grammar of `REMI` (`USTD//`, `STRD/CUR/`, `STRD/ISO/`), `/TRCD/` codes,
  and the full German GVC and transaction type code tables.
- Separators other than `?` in the German layout.
- Linking pages by `:28C:` sequence number. Pages are chained by account,
  currency and file order, using the F/M balance kinds.

## Not verified

- Anything against SWIFT's own specification.
- Any real bank file. The library has only been run on files written by hand
  for its tests, so no bank may be named as supported.
- The summary's readings of the bank guides (taken as given).
- The current German rulebook (the summary used version 3.5; the German rulebook
  for MT940 was announced to end in November 2025).
- The labels listed above as supplied from general knowledge.
- Behaviour against open-source parsers: none was run as a cross-check.

## Independent check

An independent Python script (not included) re-reads the three clean samples
with its own minimal reader, recomputes entry counts, credit and debit sums
and opening + entries against the files' own closing balances (and `:90D:` /
`:90C:`), and compares them with the library's summary. All comparisons
matched when the library was written.
