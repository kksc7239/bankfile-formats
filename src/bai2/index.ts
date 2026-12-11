/**
 * Public surface of the BAI2 format library (US bank statement / balance
 * reporting file). BAI2 is read-only on this site: there is a viewer, a
 * validator and a BAI2 -> CSV export, and no generator.
 *
 * Same shape as src/aba/ where it applies:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, checks, noErrors, verdict }
 *   bai2ToRows / bai2ToSummaryRows -> rows for the two tables
 *   bai2TransactionsToCsv / bai2SummaryToCsv -> CSV text
 *   layouts and code lists -> the definitions that drive all of the above
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export { bai2FieldFinding, bai2RecordFinding, bai2RecordLabel, makeBai2Finding, sortBai2Findings, type Bai2FindingInput } from './findings.js';
export { bai2Field, bai2Value, parseBai2, splitBai2Lines } from './parse.js';
export { bai2VerdictText, validateBai2, type Bai2ValidateOptions } from './validate.js';
export {
  BAI2_SUMMARY_CSV_AMOUNT_COLUMN,
  BAI2_SUMMARY_CSV_COLUMNS,
  BAI2_TRANSACTION_CSV_AMOUNT_COLUMN,
  BAI2_TRANSACTION_CSV_COLUMNS,
  bai2AccountContext,
  bai2SummaryRowToCsvCells,
  bai2SummaryToCsv,
  bai2ToRows,
  bai2ToSummaryRows,
  bai2TransactionRowToCsvCells,
  bai2TransactionsToCsv,
  describeBai2Funds,
  type Bai2AccountContext,
  type Bai2CsvCellOptions,
  type Bai2CsvOptions,
  type Bai2TableOptions,
} from './table.js';
export { BAI2_ERROR_SAMPLE_PLANTED, bai2CleanSample, bai2ErrorSample, type Bai2SampleEol } from './samples.js';

export { parseBai2 as parse } from './parse.js';
export { validateBai2 as validate } from './validate.js';

// Shared helpers that are not specific to one format, re-exported for convenience.
export { compareDates, parseIsoDate, toIsoDate, type CalendarDate } from '../nacha/format.js';
export { maskAccountNumber } from '../nacha/table.js';
