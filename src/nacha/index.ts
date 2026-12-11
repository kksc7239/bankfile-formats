/**
 * Public surface of the NACHA format library.
 *
 * Every format library in src/<format>/ exposes the same shape:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   generate(spec, opts)   -> { ok: true, text } | { ok: false, errors }
 *   field definitions      -> the layouts that drive all three
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './routing.js';
export * from './types.js';
export { fieldFinding, makeFinding, recordTypeLabel, sortFindings } from './findings.js';
export { parseNacha, splitPhysicalLines, type PhysicalLines } from './parse.js';
export { validateNacha, verdictText, type ValidateOptions } from './validate.js';
export {
  generateNacha,
  toFileSpec,
  validateSpec,
  type GenerateOptions,
  type GenerateResult,
  type NachaBatchSpec,
  type NachaEntrySpec,
  type NachaFileSpec,
  type SpecError,
} from './generate.js';
export { entriesToRows, maskAccountNumber, rowToCsvCells, ENTRY_CSV_COLUMNS, type EntryRow } from './table.js';

export { parseNacha as parse } from './parse.js';
export { validateNacha as validate } from './validate.js';
export { generateNacha as generate } from './generate.js';
