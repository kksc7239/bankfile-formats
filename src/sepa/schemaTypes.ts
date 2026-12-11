/**
 * Types of the grammar tables in schemas.generated.ts.
 *
 * The tables are extracted from the official ISO 20022 XSD files. They are the
 * single source of truth for element names, order and cardinality: the
 * validator, the generators and the version converter all read them.
 */

export type SepaSchemaId = 'pain.001.001.03' | 'pain.001.001.09' | 'pain.008.001.02' | 'pain.008.001.08';

export const SEPA_SCHEMA_IDS: readonly SepaSchemaId[] = ['pain.001.001.03', 'pain.001.001.09', 'pain.008.001.02', 'pain.008.001.08'];

/** [element name, type name, minOccurs, maxOccurs]; maxOccurs -1 means unbounded. */
export type SchemaElementDef = readonly [name: string, type: string, min: number, max: number];

/** Exactly one of the alternatives may appear (xs:choice). */
export interface SchemaChoiceDef {
  readonly choice: readonly SchemaElementDef[];
  readonly min: number;
  readonly max: number;
}

/** Any element is allowed here (xs:any, used by supplementary data only). */
export interface SchemaAnyDef {
  readonly any: true;
}

export type SchemaParticle = SchemaElementDef | SchemaChoiceDef | SchemaAnyDef;

export interface SchemaComplexType {
  /** Child particles in schema order. Absent for a simple-content type. */
  readonly p?: readonly SchemaParticle[];
  /** Simple type of the text content (amount with a currency attribute). */
  readonly text?: string;
  /** [attribute name, simple type, required]. */
  readonly attrs?: readonly (readonly [name: string, type: string, required: boolean])[];
}

export interface SchemaSimpleType {
  readonly base: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly fractionDigits?: number;
  readonly totalDigits?: number;
  readonly minInclusive?: string;
  /** XSD regular expression (implicitly anchored). */
  readonly pattern?: string;
  readonly enum?: readonly string[];
}

export interface SepaSchemaDef {
  readonly id: SepaSchemaId;
  readonly namespace: string;
  /** Name of the complex type of the Document element. */
  readonly documentType: string;
  /** The single child of Document: CstmrCdtTrfInitn or CstmrDrctDbtInitn. */
  readonly root: string;
  readonly complex: Readonly<Record<string, SchemaComplexType>>;
  readonly simple: Readonly<Record<string, SchemaSimpleType>>;
}

export function isChoiceParticle(p: SchemaParticle): p is SchemaChoiceDef {
  return !Array.isArray(p) && 'choice' in p;
}

export function isAnyParticle(p: SchemaParticle): p is SchemaAnyDef {
  return !Array.isArray(p) && 'any' in p;
}

export function isElementParticle(p: SchemaParticle): p is SchemaElementDef {
  return Array.isArray(p);
}
