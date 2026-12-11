/**
 * The SEPA view of the grammar: which elements of the ISO messages the SEPA
 * guidelines use, and with which restrictions. Together with the schema
 * tables (schemas.generated.ts) this is the source for reference tables.
 *
 * The wording is this project's own; the rules come from the EPC
 * customer-to-PSP implementation guidelines (see docs/sepa-sources.md).
 * Paths use the 2019 element names and start below the message root
 * (CstmrCdtTrfInitn or CstmrDrctDbtInitn).
 */

import { sepaElementLabel, type SepaMessageKind } from './codes.js';
import { SEPA_SCHEMAS } from './schemas.generated.js';
import { isAnyParticle, isChoiceParticle, type SepaSchemaId } from './schemaTypes.js';

export type SepaRuleStatus = 'confirmed' | 'single-source';

export interface SepaUsageRule {
  readonly message: SepaMessageKind;
  /** e.g. "PmtInf/CdtTrfTxInf/Amt/InstdAmt". */
  readonly path: string;
  /** SEPA cardinality where it differs from, or matters beyond, the ISO schema. */
  readonly sepaCardinality?: string;
  /** SEPA length limit where it is tighter than the ISO schema. */
  readonly sepaMaxLength?: number;
  readonly rule: string;
  /** confirmed = two or more independent sources; single-source = the EPC guideline only. */
  readonly status: SepaRuleStatus;
  /** Finding codes that enforce the rule; empty when it is not checked. */
  readonly findingCodes: readonly string[];
}

const COMMON_HEADER = (message: SepaMessageKind): SepaUsageRule[] => [
  { message, path: 'GrpHdr/MsgId', rule: 'Identifier of the file, up to 35 characters from the basic Latin set; no leading, trailing or double slash. Should be unique per bank for the agreed period.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH'] },
  { message, path: 'GrpHdr/CreDtTm', rule: 'Date and time the file was created, YYYY-MM-DDThh:mm:ss.', status: 'confirmed', findingCodes: ['DATETIME_FORMAT'] },
  { message, path: 'GrpHdr/NbOfTxs', rule: 'Number of transactions in the whole file.', status: 'confirmed', findingCodes: ['NB_OF_TXS_FORMAT', 'GRP_NB_OF_TXS_MISMATCH'] },
  { message, path: 'GrpHdr/CtrlSum', sepaCardinality: '1..1', rule: 'Sum of all transaction amounts in the file, at most two decimals. Optional in the ISO schema, mandatory in the EPC guidelines.', status: 'confirmed', findingCodes: ['GRP_CTRL_SUM_MISMATCH', 'GRP_CTRL_SUM_MISSING', 'CTRL_SUM_DECIMALS'] },
  { message, path: 'GrpHdr/InitgPty/Nm', sepaMaxLength: 70, rule: 'Name of the party sending the file, up to 70 characters.', status: 'confirmed', findingCodes: ['NAME_TOO_LONG'] },
  { message, path: 'PmtInf/PmtInfId', rule: 'Identifier of the block, up to 35 characters, same character rules as the message id.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH', 'DUPLICATE_PMT_INF_ID'] },
  { message, path: 'PmtInf/BtchBookg', rule: 'true asks for one booking for the whole block, false for one booking per transaction; when absent, the agreement with the bank applies.', status: 'single-source', findingCodes: ['VALUE_NOT_BOOLEAN'] },
  { message, path: 'PmtInf/NbOfTxs', sepaCardinality: '1..1', rule: 'Number of transactions in the block. Optional in the ISO schema, mandatory in the EPC guidelines.', status: 'confirmed', findingCodes: ['PMT_NB_OF_TXS_MISMATCH', 'PMT_NB_OF_TXS_MISSING'] },
  { message, path: 'PmtInf/CtrlSum', sepaCardinality: '1..1', rule: 'Sum of the transaction amounts in the block. Optional in the ISO schema, mandatory in the EPC guidelines.', status: 'confirmed', findingCodes: ['PMT_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISSING'] },
  { message, path: 'PmtInf/ChrgBr', rule: 'Only SLEV. Recommended at block level rather than per transaction.', status: 'confirmed', findingCodes: ['CHARGE_BEARER'] },
];

export const SEPA_USAGE_RULES: readonly SepaUsageRule[] = [
  ...COMMON_HEADER('pain.001'),
  { message: 'pain.001', path: 'PmtInf/PmtMtd', rule: 'Only TRF.', status: 'confirmed', findingCodes: ['PAYMENT_METHOD'] },
  { message: 'pain.001', path: 'PmtInf/PmtTpInf', rule: 'Given either for the block or for each transaction, not both.', status: 'single-source', findingCodes: ['PAYMENT_TYPE_BOTH_LEVELS'] },
  { message: 'pain.001', path: 'PmtInf/PmtTpInf/SvcLvl/Cd', rule: 'Only SEPA; use of the service level is recommended.', status: 'confirmed', findingCodes: ['SERVICE_LEVEL'] },
  { message: 'pain.001', path: 'PmtInf/PmtTpInf/CtgyPurp/Cd', rule: 'Optional category purpose code, up to 4 characters (for example SALA for salaries). The code list is not checked.', status: 'single-source', findingCodes: [] },
  { message: 'pain.001', path: 'PmtInf/ReqdExctnDt/Dt', rule: 'Requested execution date, YYYY-MM-DD. In the 2009 version the date is written directly in ReqdExctnDt.', status: 'confirmed', findingCodes: ['DATE_FORMAT', 'TEXT_NOT_ALLOWED', 'REQUESTED_DATE_PAST', 'REQUESTED_DATE_WEEKEND'] },
  { message: 'pain.001', path: 'PmtInf/Dbtr/Nm', sepaCardinality: '1..1', sepaMaxLength: 70, rule: 'Name of the payer, mandatory, up to 70 characters.', status: 'confirmed', findingCodes: ['NAME_TOO_LONG'] },
  { message: 'pain.001', path: 'PmtInf/Dbtr/PstlAdr', rule: 'Optional. Structured: town and country mandatory, no address lines. Hybrid: town and country plus address lines. Unstructured: up to two address lines and the country; being phased out.', status: 'single-source', findingCodes: ['ADDRESS_UNSTRUCTURED', 'ADDRESS_INCOMPLETE', 'ADDRESS_TOO_MANY_LINES'] },
  { message: 'pain.001', path: 'PmtInf/DbtrAcct/Id/IBAN', sepaCardinality: '1..1', rule: 'The payer’s account, IBAN only.', status: 'confirmed', findingCodes: ['IBAN_FORMAT', 'IBAN_LENGTH', 'IBAN_CHECKSUM', 'IBAN_COUNTRY_NOT_SEPA', 'ACCOUNT_NOT_IBAN'] },
  { message: 'pain.001', path: 'PmtInf/DbtrAgt/FinInstnId', rule: 'Either the BIC (BICFI; BIC in the 2009 version) or Othr/Id with the value NOTPROVIDED.', status: 'confirmed', findingCodes: ['BIC_FORMAT', 'AGENT_ID_MISSING', 'AGENT_OTHER_ID'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/PmtId/InstrId', rule: 'Optional reference for your bank, up to 35 characters.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/PmtId/EndToEndId', rule: 'Reference passed to the payee, up to 35 characters; NOTPROVIDED when there is none.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH', 'DUPLICATE_END_TO_END_ID'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/Amt/InstdAmt', rule: 'Currency EUR only; 0.01 to 999999999.99; at most two decimals.', status: 'confirmed', findingCodes: ['AMOUNT_CURRENCY', 'AMOUNT_ZERO', 'AMOUNT_DECIMALS', 'AMOUNT_TOO_LARGE', 'MISSING_ATTRIBUTE'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/CdtrAgt/FinInstnId/BICFI', rule: 'Optional BIC of the payee’s bank. When it is not known, the whole CdtrAgt block is left out.', status: 'single-source', findingCodes: ['BIC_FORMAT', 'CREDITOR_AGENT_WITHOUT_BIC'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/Cdtr/Nm', sepaCardinality: '1..1', sepaMaxLength: 70, rule: 'Name of the payee, mandatory, up to 70 characters.', status: 'confirmed', findingCodes: ['NAME_TOO_LONG', 'TEXT_CHARACTERS'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN', sepaCardinality: '1..1', rule: 'The payee’s account, IBAN only.', status: 'confirmed', findingCodes: ['IBAN_FORMAT', 'IBAN_LENGTH', 'IBAN_CHECKSUM', 'IBAN_COUNTRY_NOT_SEPA', 'ACCOUNT_NOT_IBAN'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/Purp/Cd', rule: 'Optional purpose code, up to 4 characters. The code list is not checked.', status: 'single-source', findingCodes: [] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/RmtInf', rule: 'Either unstructured text or a structured reference, not both.', status: 'single-source', findingCodes: ['REMITTANCE_BOTH', 'REMITTANCE_REPEATED'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/RmtInf/Ustrd', sepaCardinality: '0..1', rule: 'One occurrence, up to 140 characters.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'REMITTANCE_REPEATED', 'TEXT_CHARACTERS'] },
  { message: 'pain.001', path: 'PmtInf/CdtTrfTxInf/RmtInf/Strd/CdtrRefInf', rule: 'Type code SCOR with a reference of up to 35 characters; issuer ISO when the reference is an RF creditor reference. The length limit of 140 characters for the whole structured block is not checked.', status: 'single-source', findingCodes: ['CREDITOR_REFERENCE_TYPE', 'RF_REFERENCE'] },

  ...COMMON_HEADER('pain.008'),
  { message: 'pain.008', path: 'PmtInf/PmtMtd', rule: 'Only DD.', status: 'confirmed', findingCodes: ['VALUE_NOT_ALLOWED', 'PAYMENT_METHOD'] },
  { message: 'pain.008', path: 'PmtInf/PmtTpInf', rule: 'Given either for the block or for each transaction, not both.', status: 'single-source', findingCodes: ['PAYMENT_TYPE_BOTH_LEVELS'] },
  { message: 'pain.008', path: 'PmtInf/PmtTpInf/SvcLvl/Cd', sepaCardinality: '1..1', rule: 'Mandatory; only SEPA.', status: 'confirmed', findingCodes: ['SERVICE_LEVEL', 'SERVICE_LEVEL_MISSING'] },
  { message: 'pain.008', path: 'PmtInf/PmtTpInf/LclInstrm/Cd', sepaCardinality: '1..1', rule: 'Mandatory; CORE for the Core scheme or B2B for the business-to-business scheme. One file carries one scheme.', status: 'confirmed', findingCodes: ['LOCAL_INSTRUMENT_MISSING', 'LOCAL_INSTRUMENT', 'LOCAL_INSTRUMENT_MIXED', 'LOCAL_INSTRUMENT_LEGACY'] },
  { message: 'pain.008', path: 'PmtInf/PmtTpInf/SeqTp', sepaCardinality: '1..1', rule: 'Mandatory; FRST, RCUR, FNAL or OOFF.', status: 'confirmed', findingCodes: ['SEQUENCE_TYPE_MISSING', 'SEQUENCE_TYPE', 'VALUE_NOT_ALLOWED'] },
  { message: 'pain.008', path: 'PmtInf/ReqdColltnDt', rule: 'Due date of the collections, YYYY-MM-DD (a plain date in both versions).', status: 'confirmed', findingCodes: ['DATE_FORMAT', 'REQUESTED_DATE_PAST', 'REQUESTED_DATE_WEEKEND'] },
  { message: 'pain.008', path: 'PmtInf/Cdtr/Nm', sepaCardinality: '1..1', sepaMaxLength: 70, rule: 'Name of the creditor, mandatory, up to 70 characters.', status: 'confirmed', findingCodes: ['NAME_TOO_LONG'] },
  { message: 'pain.008', path: 'PmtInf/CdtrAcct/Id/IBAN', sepaCardinality: '1..1', rule: 'The creditor’s account, IBAN only.', status: 'confirmed', findingCodes: ['IBAN_FORMAT', 'IBAN_LENGTH', 'IBAN_CHECKSUM', 'IBAN_COUNTRY_NOT_SEPA', 'ACCOUNT_NOT_IBAN'] },
  { message: 'pain.008', path: 'PmtInf/CdtrAgt/FinInstnId', rule: 'Either the BIC or Othr/Id with the value NOTPROVIDED.', status: 'confirmed', findingCodes: ['BIC_FORMAT', 'AGENT_ID_MISSING', 'AGENT_OTHER_ID'] },
  { message: 'pain.008', path: 'PmtInf/CdtrSchmeId/Id/PrvtId/Othr/Id', rule: 'The SEPA creditor identifier: country code, two check digits (ISO 7064 MOD 97-10 over the national part and country code, business code excluded), three-character business code, national identifier. Present for the block or for each transaction.', status: 'confirmed', findingCodes: ['CREDITOR_ID_MISSING', 'CREDITOR_ID_FORMAT', 'CREDITOR_ID_CHECK_DIGITS', 'CREDITOR_ID_BOTH_LEVELS'] },
  { message: 'pain.008', path: 'PmtInf/CdtrSchmeId/Id/PrvtId/Othr/SchmeNm/Prtry', rule: 'Must be SEPA.', status: 'confirmed', findingCodes: ['CREDITOR_ID_SCHEME_NAME'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/PmtId/EndToEndId', rule: 'The creditor’s reference of the collection, up to 35 characters.', status: 'confirmed', findingCodes: ['VALUE_TOO_LONG', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH', 'DUPLICATE_END_TO_END_ID'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/InstdAmt', rule: 'Currency EUR only; 0.01 to 999999999.99; at most two decimals. Directly under the transaction, with no Amt wrapper.', status: 'confirmed', findingCodes: ['AMOUNT_CURRENCY', 'AMOUNT_ZERO', 'AMOUNT_DECIMALS', 'AMOUNT_TOO_LARGE'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/DrctDbtTx/MndtRltdInf/MndtId', sepaCardinality: '1..1', rule: 'The unique mandate reference, mandatory, up to 35 characters, compared without regard to case.', status: 'confirmed', findingCodes: ['MANDATE_ID_MISSING', 'IDENTIFIER_CHARACTERS', 'IDENTIFIER_SLASH'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/DrctDbtTx/MndtRltdInf/DtOfSgntr', sepaCardinality: '1..1', rule: 'Date the mandate was signed, mandatory.', status: 'confirmed', findingCodes: ['MANDATE_DATE_MISSING', 'MANDATE_DATE_FUTURE', 'DATE_FORMAT'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/DrctDbtTx/MndtRltdInf/AmdmntInfDtls', rule: 'Mandatory when the amendment indicator is true.', status: 'single-source', findingCodes: ['AMENDMENT_DETAILS_MISSING'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/DbtrAgt/FinInstnId', rule: 'Either the BIC or Othr/Id with the value NOTPROVIDED.', status: 'confirmed', findingCodes: ['BIC_FORMAT', 'AGENT_ID_MISSING', 'AGENT_OTHER_ID'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/Dbtr/Nm', sepaCardinality: '1..1', sepaMaxLength: 70, rule: 'Name of the payer, mandatory, up to 70 characters.', status: 'confirmed', findingCodes: ['NAME_TOO_LONG', 'TEXT_CHARACTERS'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/DbtrAcct/Id/IBAN', sepaCardinality: '1..1', rule: 'The payer’s account, IBAN only.', status: 'confirmed', findingCodes: ['IBAN_FORMAT', 'IBAN_LENGTH', 'IBAN_CHECKSUM', 'IBAN_COUNTRY_NOT_SEPA', 'ACCOUNT_NOT_IBAN'] },
  { message: 'pain.008', path: 'PmtInf/DrctDbtTxInf/RmtInf', rule: 'Either unstructured text (one occurrence, up to 140 characters) or a structured reference, not both.', status: 'single-source', findingCodes: ['REMITTANCE_BOTH', 'REMITTANCE_REPEATED', 'VALUE_TOO_LONG'] },
];

export function sepaUsageRules(message: SepaMessageKind): SepaUsageRule[] {
  return SEPA_USAGE_RULES.filter((r) => r.message === message);
}

export interface SepaSchemaRow {
  /** Path below <Document>, e.g. "CstmrCdtTrfInitn/PmtInf/DbtrAcct/Id/IBAN". */
  readonly path: string;
  readonly name: string;
  readonly label: string;
  /** Nesting depth; the message root is 0. */
  readonly depth: number;
  /** Name of the schema type. */
  readonly type: string;
  readonly min: number;
  /** -1 = unbounded. */
  readonly max: number;
  /** "1..1", "0..n", ... */
  readonly cardinality: string;
  /** True when the element is one alternative of a choice. */
  readonly choice: boolean;
  readonly maxLength: number | null;
  readonly pattern: string | null;
  readonly codes: readonly string[] | null;
  readonly hasChildren: boolean;
}

/**
 * The element tree of a schema as flat rows in document order, for reference
 * tables. `maxDepth` limits how deep the tree is expanded (default 4);
 * recursion in the schema is cut off there as well.
 */
export function sepaSchemaRows(schemaId: SepaSchemaId, maxDepth = 4): SepaSchemaRow[] {
  const schema = SEPA_SCHEMAS[schemaId];
  const rows: SepaSchemaRow[] = [];
  const expand = (typeName: string, path: string, depth: number): void => {
    const complex = schema.complex[typeName];
    if (!complex?.p) return;
    for (const p of complex.p) {
      if (isAnyParticle(p)) continue;
      const choice = isChoiceParticle(p);
      for (const [name, type, min, max] of choice ? p.choice : [p]) {
        const simple = schema.simple[type] ?? (schema.complex[type]?.text !== undefined ? schema.simple[schema.complex[type]!.text!] : undefined);
        const childPath = `${path}/${name}`;
        const hasChildren = schema.complex[type]?.p !== undefined;
        rows.push({
          path: childPath,
          name,
          label: sepaElementLabel(name),
          depth,
          type,
          min,
          max,
          cardinality: `${min}..${max === -1 ? 'n' : max}`,
          choice,
          maxLength: simple?.maxLength ?? null,
          pattern: simple?.pattern ?? null,
          codes: simple?.enum ?? null,
          hasChildren,
        });
        if (hasChildren && depth < maxDepth) expand(type, childPath, depth + 1);
      }
    }
  };
  const doc = schema.complex[schema.documentType];
  const rootDef = doc?.p?.[0];
  if (rootDef && Array.isArray(rootDef)) {
    rows.push({ path: schema.root, name: schema.root, label: sepaElementLabel(schema.root), depth: 0, type: rootDef[1] as string, min: 1, max: 1, cardinality: '1..1', choice: false, maxLength: null, pattern: null, codes: null, hasChildren: true });
    expand(rootDef[1] as string, schema.root, 1);
  }
  return rows;
}
