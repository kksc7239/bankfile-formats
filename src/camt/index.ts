/**
 * Public surface of the CAMT library: ISO 20022 bank statements
 * (camt.053), intraday reports (camt.052) and debit/credit notifications
 * (camt.054). Read-only: there is no generator.
 *
 * Same shape as src/aba/ and src/nacha/:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   camtToRows / camtToCsv -> transactions table and CSV export
 *   field definitions      -> the element paths that drive all of the above
 *
 * Runs in a browser and in a Web Worker: no DOM, no DOMParser, no Node APIs.
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export { camtLocationFinding, camtValueFinding, makeCamtFinding, sortCamtFindings, type CamtFindingInput } from './findings.js';
export {
  DEFAULT_XML_LIMITS,
  parseXml,
  xmlAttr,
  xmlChild,
  xmlChildren,
  xmlDescend,
  xmlText,
  type XmlAttribute,
  type XmlDocument,
  type XmlElement,
  type XmlIssue,
  type XmlIssueCode,
  type XmlLimits,
} from './xml.js';
export { decodeCamtBytes, type DecodedCamtText } from './decode.js';
export { parseCamt, type CamtParseOptions } from './parse.js';
export { validateCamt, camtVerdictText, type CamtValidateOptions } from './validate.js';
export {
  CAMT_CSV_COLUMNS,
  camtRowToCsvCells,
  camtToCsv,
  camtToRows,
  type CamtAmountSource,
  type CamtCsvOptions,
  type CamtRow,
  type CamtRowOptions,
  type CamtRowShape,
} from './table.js';
export { sampleCamt052, sampleCamt053, sampleCamt053V02, sampleCamt053WithErrors, sampleCamt054 } from './samples.js';

export { parseCamt as parse } from './parse.js';
export { validateCamt as validate } from './validate.js';
