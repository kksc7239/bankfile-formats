/**
 * Public surface of the ABA format library (Australian Direct Entry /
 * Cemtex file). Same shape as src/nacha/:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   generate(spec, opts)   -> { ok: true, text } | { ok: false, errors }
 *   field definitions      -> the layouts that drive all three
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export { abaFieldFinding, abaLayoutLabel, abaRecordTypeLabel, makeAbaFinding } from './findings.js';
export { parseAba, splitAbaLines } from './parse.js';
export { validateAba, abaVerdictText, type AbaValidateOptions } from './validate.js';
export {
  generateAba,
  toAbaFileSpec,
  validateAbaSpec,
  type AbaFileSpec,
  type AbaGenerateOptions,
  type AbaGenerateResult,
  type AbaSpecError,
  type AbaTransactionSpec,
} from './generate.js';
export { abaToRows, abaRowToCsvCells, ABA_CSV_COLUMNS, type AbaRow } from './table.js';

export { parseAba as parse } from './parse.js';
export { validateAba as validate } from './validate.js';
export { generateAba as generate } from './generate.js';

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
