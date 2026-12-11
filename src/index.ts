/**
 * bankfile-formats: root entry point.
 *
 * Kept small on purpose. Each format has its own entry point, so an
 * application loads only the formats it uses:
 *
 *   bankfile-formats/nacha    NACHA (US ACH)
 *   bankfile-formats/aba      ABA (Australian Direct Entry / Cemtex)
 *   bankfile-formats/cpa005   CPA 005 (Canadian EFT / AFT)
 *   bankfile-formats/bacs     Bacs Standard 18 (UK)
 *   bankfile-formats/sepa     SEPA pain.001 / pain.008
 *   bankfile-formats/bai2     BAI2 statements
 *   bankfile-formats/camt     camt.052 / camt.053 / camt.054
 *   bankfile-formats/mt940    MT940 / MT942
 *   bankfile-formats/convert  CSV -> payment file converters
 *   bankfile-formats/samples  synthetic NACHA, ABA and SEPA samples
 *
 * This entry point holds what is shared: format detection, byte decoding,
 * CSV helpers and the finding basis labels.
 */

export { detectFormat, isFormatId, FORMAT_IDS, FORMAT_NAMES, type DetectResult, type FormatId } from './detect.js';
export { decodeCsvBytes, decodeFixedWidthBytes, decodeNachaBytes, type DecodedText } from './io/decode.js';
export { detectDelimiter, neutraliseFormula, parseDelimited, quoteCell, toCsv, type Delimiter, type ParsedDelimited, type ToCsvOptions } from './csv/csv.js';
export { columnHasDecimals, parseAmountToCents, type AmountContext, type AmountResult } from './csv/amount.js';
export { FINDING_BASIS_LABELS, findingBasisLabel, type FindingBasis } from './findingBasis.js';
