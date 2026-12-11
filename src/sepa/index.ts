/**
 * Public surface of the SEPA payment initiation library: pain.001 (credit
 * transfer) and pain.008 (direct debit), ISO versions 2009 and 2019.
 * Same shape as src/aba/:
 *   parse(text)            -> tolerant structured read, never throws
 *   validate(text|parsed)  -> { findings, counts, summary, noErrors, verdict }
 *   generatePain001/008    -> { ok: true, text } | { ok: false, errors }
 *   convertPain001V03ToV09 -> the 2009 -> 2019 version converter
 *   schema tables + usage rules -> the grammar that drives all of them
 *
 * Sample builders live in ./samples (imported separately, because they use
 * the CSV converters in src/convert/).
 */

export * from './codes.js';
export * from './fields.js';
export * from './format.js';
export * from './types.js';
export * from './schemaTypes.js';
export { SEPA_SCHEMAS } from './schemas.generated.js';
export {
  readXml,
  xmlPosition,
  escapeXml,
  xmlChild,
  xmlChildren,
  xmlDescend,
  xmlText,
  XML_DEFAULT_LIMITS,
  type XmlAttribute,
  type XmlDeclaration,
  type XmlDocument,
  type XmlElement,
  type XmlPosition,
  type XmlProblem,
  type XmlProblemCode,
  type XmlReadOptions,
} from './xml.js';
export { writeXml, orderBySchema, type XmlNode, type XmlWriteOptions } from './xmlWrite.js';
export { makeSepaFinding, sepaElementFinding, sepaElementLocation, sepaFieldLabel, sepaRecordLabel, sortSepaFindings, type SepaFindingInput } from './findings.js';
export { parseSepa, sepaMessageIdentifierFromNamespace, type SepaParseOptions } from './parse.js';
export { checkAgainstSchema, schemaElementNames, SEPA_RENAMED_ELEMENTS, type SchemaIssue } from './schemaCheck.js';
export { validateSepa, sepaVerdictText, type SepaValidateOptions } from './validate.js';
export {
  generatePain001,
  generatePain008,
  validatePain001Spec,
  validatePain008Spec,
  PAIN001_VERSIONS,
  PAIN008_VERSIONS,
  type Pain001FileSpec,
  type Pain001PaymentSpec,
  type Pain001TransactionSpec,
  type Pain001Version,
  type Pain008FileSpec,
  type Pain008PaymentSpec,
  type Pain008TransactionSpec,
  type Pain008Version,
  type SepaAddressSpec,
  type SepaGenerateOptions,
  type SepaGenerateResult,
  type SepaSpecError,
} from './generate.js';
export {
  convertPain001V03ToV09,
  PAIN001_V03_TO_V09_CHANGES,
  PAIN001_V03_TO_V09_LIMITS,
  type Pain001ConversionResult,
  type Pain001ConvertOptions,
  type SepaVersionChangeCount,
  type SepaVersionChangeDef,
} from './convertVersion.js';
export { sepaToRows, sepaRowToCsvCells, SEPA_CSV_COLUMNS, type SepaRow } from './table.js';
export {
  detectDecimalSeparator,
  parseCsvDate,
  parseEuroAmountToCents,
  sepaAutoMessageId,
  sepaCreationDateTime,
  type EuroAmountResult,
  type SepaDecimalSeparator,
  type SepaNow,
} from './csvCommon.js';

export { parseSepa as parse } from './parse.js';
export { validateSepa as validate } from './validate.js';

// Shared helpers that are not specific to one format, re-exported for convenience.
export { compareDates, dayOfWeek, parseIsoDate, toIsoDate } from '../nacha/format.js';
