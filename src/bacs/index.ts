/**
 * Public surface of the Bacs Standard 18 format library (UK bulk Direct
 * Credit and Direct Debit files). Same shape as src/aba/:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   generate(spec, opts)   -> { ok: true, text } | { ok: false, errors }
 *   field definitions      -> the layouts that drive all three
 *
 * The official specification is not public; the layouts were reconstructed
 * from bank guides (docs/bacs-sources.md). The library does not perform the
 * UK modulus check and does not check that a sort code exists.
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export {
  BACS_BANK_PRACTICE_LABEL,
  BACS_BASIS_LABELS,
  bacsFieldFinding,
  bacsLayoutLabel,
  makeBacsFinding,
  sortBacsFindings,
  type BacsFindingInput,
} from './findings.js';
export { isBacsContraReference, parseBacs, splitBacsLines, type BacsPhysicalLines } from './parse.js';
export { BACS_BASIS_CAVEAT, BACS_NOT_CHECKED, bacsVerdictText, validateBacs, type BacsValidateOptions } from './validate.js';
export {
  BACS_GENERATED_FILE_CAUTION,
  generateBacs,
  toBacsFileSpec,
  validateBacsSpec,
  type BacsFileSpec,
  type BacsGenerateOptions,
  type BacsGenerateResult,
  type BacsSpecError,
  type BacsTransactionSpec,
} from './generate.js';
export {
  BACS_CSV_COLUMNS,
  bacsRowToCsvCells,
  bacsToCsvRows,
  bacsToRows,
  type BacsCsvOptions,
  type BacsRow,
  type BacsRowOptions,
} from './table.js';
export {
  SAMPLE_BACS_SORT_CODES,
  SAMPLE_BACS_TODAY,
  sampleBacs,
  sampleBacsCsv,
  sampleBacsSettings,
  sampleBacsSpec,
  sampleBacsWithErrors,
  sampleBacsWithoutLabels,
} from './samples.js';

export { parseBacs as parse } from './parse.js';
export { validateBacs as validate } from './validate.js';
export { generateBacs as generate } from './generate.js';

// Shared helpers that are not specific to one format, re-exported for convenience.
export { compareDates, dayOfWeek, parseIsoDate, toIsoDate, toPrintableAscii, type CalendarDate } from '../nacha/format.js';
export { maskAccountNumber } from '../nacha/table.js';
