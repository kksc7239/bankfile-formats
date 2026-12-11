/**
 * Why a finding is reported. This object is the registry: one entry gives a
 * basis its value in the shared `FindingBasis` type AND the label shown on
 * every finding.
 *
 * To add a format, add its `<format>-format` entry here (and any other basis
 * value its library uses). Nothing else needs editing: a format's own finding
 * type, e.g. `Omit<Finding, 'basis'> & { basis: Bai2FindingBasis }`, is then
 * assignable to the shared `Finding` and can be passed to the findings view.
 * A basis that is missing here fails the type check at that call.
 *
 * - <format>-format: the file format itself requires this
 * - bank-practice: not settled by the format, but a common bank requirement or a known bank variation
 * - tool: a note about what this tool did or did not check
 */
export const FINDING_BASIS_LABELS = {
  'nacha-format': 'NACHA format rule',
  'aba-format': 'ABA format rule',
  'bai2-format': 'BAI2 format rule',
  'cpa005-format': 'CPA 005 format rule',
  'bacs-format': 'Standard 18 layout (per bank guides)',
  'camt-format': 'CAMT format rule',
  'consistency-check': 'Consistency check',
  'iso-schema': 'ISO 20022 schema',
  'sepa-rule': 'SEPA rule',
  'mt940-format': 'MT940 format (per bank guides)',
  'bank-practice': 'Common bank requirement',
  tool: 'About this check',
} as const;

export type FindingBasis = keyof typeof FINDING_BASIS_LABELS;

/** The label for a basis value. */
export function findingBasisLabel(basis: FindingBasis): string {
  return FINDING_BASIS_LABELS[basis];
}
