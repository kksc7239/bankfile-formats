/**
 * `bankfile-formats/samples`: synthetic sample data of the formats whose
 * samples are built from a CSV through a converter. All names, account
 * numbers and bank identifiers in them are invented placeholders.
 *
 *   nachaSamples.ts   NACHA
 *   abaSamples.ts     ABA (Australian Direct Entry)
 *   sepa/samples.ts   SEPA pain.001 and pain.008
 *
 * The other formats export their sample builders from their own entry point
 * (for example `sampleBacs` from `bankfile-formats/bacs`).
 */

export * from './nachaSamples.js';
export * from './abaSamples.js';
export * from './sepa/samples.js';
