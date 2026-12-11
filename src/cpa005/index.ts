/**
 * Public surface of the CPA 005 format library (Canadian AFT/EFT file,
 * Payments Canada Standard 005, 1464-character records). Same shape as
 * src/aba/ and src/nacha/:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, supported, verdict }
 *   generate(spec, opts)   -> { ok: true, text, records } | { ok: false, errors }
 *   field definitions      -> the layouts that drive all three
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export {
  cpa005FieldFinding,
  cpa005RecordTypeLabel,
  cpa005SegmentFinding,
  makeCpa005Finding,
  sortCpa005Findings,
  type Cpa005FindingInput,
} from './findings.js';
export { parseCpa005, splitCpa005Lines, type Cpa005PhysicalLines } from './parse.js';
export {
  validateCpa005,
  cpa005VerdictText,
  CPA005_FUTURE_DATE_WARNING_DAYS,
  CPA005_MAX_CREATION_AGE_DAYS,
  CPA005_MAX_CREDIT_BACKDATING_DAYS,
  CPA005_MAX_DEBIT_BACKDATING_DAYS,
  type Cpa005ValidateOptions,
} from './validate.js';
export {
  generateCpa005,
  validateCpa005Spec,
  type Cpa005FileSpec,
  type Cpa005GenerateOptions,
  type Cpa005GenerateResult,
  type Cpa005SpecError,
  type Cpa005TransactionSpec,
} from './generate.js';
export {
  cpa005ToRows,
  cpa005RowToCsvCells,
  cpa005ToCsv,
  CPA005_CSV_COLUMNS,
  type Cpa005CsvOptions,
  type Cpa005Row,
} from './table.js';
export {
  cpa005SampleCsv,
  cpa005SampleFile,
  cpa005SampleFileWithErrors,
  cpa005SampleSpec,
  CPA005_SAMPLE_CREATION_DATE,
  CPA005_SAMPLE_PAYMENT_DATE,
  CPA005_SAMPLE_PLANTED_ERRORS,
  CPA005_SAMPLE_ROWS,
} from './samples.js';

export { parseCpa005 as parse } from './parse.js';
export { validateCpa005 as validate } from './validate.js';
export { generateCpa005 as generate } from './generate.js';

// Shared helpers that are not specific to one format, re-exported for convenience.
export {
  compareDates,
  dayOfWeek,
  formatCents,
  formatCentsGrouped,
  isPrintableAscii,
  parseIsoDate,
  toIsoDate,
  toPrintableAscii,
  type CalendarDate,
} from '../nacha/format.js';
export { maskAccountNumber } from '../nacha/table.js';
