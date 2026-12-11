# Changelog

All notable changes to this project are documented here. The project follows
[Semantic Versioning](https://semver.org/).

## 0.1.0 - unreleased

First release. The format libraries behind
[bankfilecheck.pages.dev](https://bankfilecheck.pages.dev), packaged for
browsers, Web Workers and Node 20 or later.

- Read, validate, generate and export: NACHA (ACH), ABA (Australian Direct
  Entry), CPA 005 (Canadian EFT, 1464-character), Bacs Standard 18, SEPA
  pain.001.001.03/.09 and pain.008.001.02/.08.
- Read, validate and export: BAI2, camt.052/053/054, MT940/MT942.
- Converters from CSV rows to NACHA, ABA, CPA 005, Bacs, pain.001 and pain.008.
- pain.001.001.03 to pain.001.001.09 version converter.
- `detectFormat` (by content) and byte decoders.
- `bankfile` command line tool: `validate` (text or `--json`) and `to-csv`.
- One subpath export per format; zero runtime dependencies.
