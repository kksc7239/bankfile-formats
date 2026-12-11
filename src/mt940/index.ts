/**
 * Public surface of the MT940 / MT942 library (SWIFT customer statement and
 * interim transaction report). A read-only format on this site: viewer,
 * checker and MT940 -> CSV. There is no generator.
 *
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   mt940ToRows(parsed)    -> one row per :61: for the transactions table
 *   mt940ToCsv(parsed)     -> CSV text of that table
 *   grammar definitions    -> the tag and sub-field tables that drive all of it
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export { makeMt940Finding, mt940FieldFinding, sortMt940Findings, type Mt940FindingInput } from './findings.js';
export { parseMt940Information, parseSupplementaryDetails, type Mt940InfoParse } from './information.js';
export { parseMt940, parseMt940Balance, parseMt940Entry, splitMt940Lines, type Mt940PhysicalLines } from './parse.js';
export { validateMt940, mt940VerdictText, type Mt940ValidateOptions } from './validate.js';
export {
  mt940ToRows,
  mt940RowToCsvCells,
  mt940ToCsv,
  maskIbansInText,
  MT940_CSV_COLUMNS,
  MT940_CSV_NUMERIC_COLUMNS,
  type Mt940CsvCellOptions,
  type Mt940CsvOptions,
  type Mt940Row,
} from './table.js';
export { mt940SampleClean, mt940SampleEnvelope, mt940SampleWithErrors, mt942SampleClean } from './samples.js';

export { parseMt940 as parse } from './parse.js';
export { validateMt940 as validate } from './validate.js';

// Shared helpers that are not specific to one format, re-exported for convenience.
export { compareDates, toIsoDate } from '../nacha/format.js';
export { maskAccountNumber } from '../nacha/table.js';
