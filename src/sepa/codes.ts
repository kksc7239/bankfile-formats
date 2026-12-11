/**
 * Code lists and country data for SEPA payment initiation files.
 * Sources and confirmation status: docs/sepa-sources.md.
 */

export type SepaMessageKind = 'pain.001' | 'pain.008';

export interface SepaCodeDef {
  readonly code: string;
  readonly name: string;
  readonly meaning: string;
}

/** Sequence types of a SEPA direct debit (pain.008 PmtTpInf/SeqTp). */
export const SEPA_SEQUENCE_TYPES: readonly SepaCodeDef[] = [
  { code: 'FRST', name: 'First', meaning: 'First collection of a series under a mandate.' },
  { code: 'RCUR', name: 'Recurring', meaning: 'A later collection of a series under a mandate.' },
  { code: 'FNAL', name: 'Final', meaning: 'Last collection of a series under a mandate.' },
  { code: 'OOFF', name: 'One-off', meaning: 'A single collection; the mandate is not used again.' },
];

export function getSepaSequenceType(code: string): SepaCodeDef | undefined {
  return SEPA_SEQUENCE_TYPES.find((c) => c.code === code);
}

/** Local instrument codes of the two SEPA direct debit schemes. One file carries one scheme. */
export const SEPA_LOCAL_INSTRUMENTS: readonly SepaCodeDef[] = [
  { code: 'CORE', name: 'SEPA Direct Debit Core', meaning: 'The Core scheme, for debtors who are consumers or businesses.' },
  { code: 'B2B', name: 'SEPA Direct Debit Business-to-Business', meaning: 'The B2B scheme, for debtors who are businesses only.' },
];

/** Local instrument codes that were used by some communities in the past and are not in the current EPC guidelines. */
export const SEPA_LEGACY_LOCAL_INSTRUMENTS: readonly string[] = ['COR1'];

export function getSepaLocalInstrument(code: string): SepaCodeDef | undefined {
  return SEPA_LOCAL_INSTRUMENTS.find((c) => c.code === code);
}

export const SEPA_SERVICE_LEVEL = 'SEPA';
export const SEPA_CHARGE_BEARER = 'SLEV';
export const SEPA_CURRENCY = 'EUR';
export const SEPA_NOT_PROVIDED = 'NOTPROVIDED';
export const SEPA_PAYMENT_METHOD: Readonly<Record<SepaMessageKind, string>> = { 'pain.001': 'TRF', 'pain.008': 'DD' };
/** Scheme name that must accompany a creditor identifier (CdtrSchmeId/Id/PrvtId/Othr/SchmeNm/Prtry). */
export const SEPA_CREDITOR_SCHEME_NAME = 'SEPA';

/** Largest and smallest amount of one SEPA transaction, in cents. */
export const SEPA_MIN_AMOUNT_CENTS = 1;
export const SEPA_MAX_AMOUNT_CENTS = 99_999_999_999;

/** SEPA usage limit on party names (the ISO schema itself allows 140). */
export const SEPA_NAME_MAX_LENGTH = 70;

/**
 * Total IBAN length per country code.
 *
 * Two sources agree on every entry: the country table of the ibantools
 * library, and the python-stdnum data file generated from the SWIFT IBAN
 * Registry (release 101). See docs/sepa-sources.md.
 */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28,
  CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18,
  FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HN: 28, HR: 21, HU: 28,
  IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20,
  LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28,
  NL: 18, NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24,
  SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26,
  UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

/**
 * Country codes that appear in IBANs of accounts inside the geographical scope
 * of the SEPA schemes (EPC409-09 version 8.0, 24 December 2025, section 5,
 * column "IBAN"). Territories that use another country's IBAN code (for
 * example Jersey with GB, or Martinique with FR) are covered by that code.
 */
export const SEPA_IBAN_COUNTRIES: readonly string[] = [
  'AD', 'AL', 'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB', 'GI', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT',
  'LI', 'LT', 'LU', 'LV', 'MC', 'MD', 'ME', 'MK', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'RS', 'SE', 'SI', 'SK', 'SM', 'VA',
];

export function isSepaIbanCountry(country: string): boolean {
  return SEPA_IBAN_COUNTRIES.includes(country);
}

/**
 * Elements that exist in the ISO pain.001 schema but are outside the SEPA
 * core subset of the EPC guideline. Their presence is reported as a warning.
 */
export const PAIN001_NON_CORE_ELEMENTS: readonly string[] = [
  'FwdgAgt', 'PoolgAdjstmntDt', 'DbtrAgtAcct', 'ChrgsAcct', 'EqvtAmt', 'XchgRateInf', 'ChqInstr', 'IntrmyAgt1', 'IntrmyAgt2', 'IntrmyAgt3',
  'CdtrAgtAcct', 'InstrForCdtrAgt', 'RgltryRptg', 'Tax', 'RltdRmtInf', 'SplmtryData',
];

/**
 * Reference and identifier elements that must stay within the basic Latin
 * character set and follow the slash rules.
 */
export const SEPA_IDENTIFIER_ELEMENTS: readonly string[] = ['MsgId', 'PmtInfId', 'InstrId', 'EndToEndId', 'MndtId', 'OrgnlMndtId'];

/** Parties whose Nm is limited to 70 characters by the SEPA guidelines. */
export const SEPA_NAMED_PARTIES: readonly string[] = ['InitgPty', 'Dbtr', 'Cdtr', 'UltmtDbtr', 'UltmtCdtr'];

/** Plain-English names of the elements a finding can point at. */
export const SEPA_ELEMENT_LABELS: Readonly<Record<string, string>> = {
  Document: 'Document',
  CstmrCdtTrfInitn: 'Customer Credit Transfer Initiation',
  CstmrDrctDbtInitn: 'Customer Direct Debit Initiation',
  GrpHdr: 'Group Header',
  MsgId: 'Message Identification',
  CreDtTm: 'Creation Date Time',
  NbOfTxs: 'Number Of Transactions',
  CtrlSum: 'Control Sum',
  InitgPty: 'Initiating Party',
  PmtInf: 'Payment Information',
  PmtInfId: 'Payment Information Identification',
  PmtMtd: 'Payment Method',
  BtchBookg: 'Batch Booking',
  PmtTpInf: 'Payment Type Information',
  SvcLvl: 'Service Level',
  LclInstrm: 'Local Instrument',
  SeqTp: 'Sequence Type',
  CtgyPurp: 'Category Purpose',
  ReqdExctnDt: 'Requested Execution Date',
  ReqdColltnDt: 'Requested Collection Date',
  Dbtr: 'Debtor',
  DbtrAcct: 'Debtor Account',
  DbtrAgt: 'Debtor Agent',
  Cdtr: 'Creditor',
  CdtrAcct: 'Creditor Account',
  CdtrAgt: 'Creditor Agent',
  UltmtDbtr: 'Ultimate Debtor',
  UltmtCdtr: 'Ultimate Creditor',
  ChrgBr: 'Charge Bearer',
  CdtrSchmeId: 'Creditor Scheme Identification',
  CdtTrfTxInf: 'Credit Transfer Transaction Information',
  DrctDbtTxInf: 'Direct Debit Transaction Information',
  PmtId: 'Payment Identification',
  InstrId: 'Instruction Identification',
  EndToEndId: 'End To End Identification',
  UETR: 'UETR',
  Amt: 'Amount',
  InstdAmt: 'Instructed Amount',
  DrctDbtTx: 'Direct Debit Transaction',
  MndtRltdInf: 'Mandate Related Information',
  MndtId: 'Mandate Identification',
  DtOfSgntr: 'Date Of Signature',
  AmdmntInd: 'Amendment Indicator',
  AmdmntInfDtls: 'Amendment Information Details',
  OrgnlMndtId: 'Original Mandate Identification',
  Purp: 'Purpose',
  RmtInf: 'Remittance Information',
  Ustrd: 'Unstructured Remittance Information',
  Strd: 'Structured Remittance Information',
  CdtrRefInf: 'Creditor Reference Information',
  Ref: 'Reference',
  Nm: 'Name',
  PstlAdr: 'Postal Address',
  AdrLine: 'Address Line',
  TwnNm: 'Town Name',
  Ctry: 'Country',
  IBAN: 'IBAN',
  BIC: 'BIC',
  BICFI: 'BIC',
  AnyBIC: 'BIC',
  BICOrBEI: 'BIC or BEI',
  FinInstnId: 'Financial Institution Identification',
  Othr: 'Other Identification',
  Id: 'Identification',
  Cd: 'Code',
  Prtry: 'Proprietary',
  Ccy: 'Currency',
  Dt: 'Date',
  DtTm: 'Date Time',
};

export function sepaElementLabel(local: string): string {
  return SEPA_ELEMENT_LABELS[local] ?? local;
}
