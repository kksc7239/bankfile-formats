import type { FormatId } from '../src/index.js';
import { sampleAba, sampleAbaWithErrors, sampleNacha, sampleNachaWithErrors, samplePain001, samplePain001V03, samplePain001WithErrors, samplePain008 } from '../src/samples.js';
import { cpa005SampleFile, cpa005SampleFileWithErrors } from '../src/cpa005/index.js';
import { sampleBacs, sampleBacsWithErrors, sampleBacsWithoutLabels } from '../src/bacs/index.js';
import { bai2CleanSample, bai2ErrorSample } from '../src/bai2/index.js';
import { sampleCamt052, sampleCamt053, sampleCamt053WithErrors, sampleCamt054 } from '../src/camt/index.js';
import { mt940SampleClean, mt940SampleEnvelope, mt940SampleWithErrors, mt942SampleClean } from '../src/mt940/index.js';

export interface SampleFile {
  readonly format: FormatId;
  readonly text: string;
  /** True when the sample is built with planted errors. */
  readonly errors: boolean;
}

/** One clean and (where one exists) one broken sample per format, built by the library itself. */
export function sampleFiles(): Record<string, SampleFile> {
  return {
    'nacha.ach': { format: 'nacha', text: sampleNacha(), errors: false },
    'nacha-errors.ach': { format: 'nacha', text: sampleNachaWithErrors(), errors: true },
    'aba.aba': { format: 'aba', text: sampleAba(), errors: false },
    'aba-errors.aba': { format: 'aba', text: sampleAbaWithErrors(), errors: true },
    'cpa005.txt': { format: 'cpa005', text: cpa005SampleFile(), errors: false },
    'cpa005-errors.txt': { format: 'cpa005', text: cpa005SampleFileWithErrors(), errors: true },
    'pain001.xml': { format: 'sepa', text: samplePain001(), errors: false },
    'pain001-v03.xml': { format: 'sepa', text: samplePain001V03(), errors: false },
    'pain008.xml': { format: 'sepa', text: samplePain008(), errors: false },
    'pain001-errors.xml': { format: 'sepa', text: samplePain001WithErrors(), errors: true },
    'bacs.txt': { format: 'bacs', text: sampleBacs(), errors: false },
    'bacs-headerless.txt': { format: 'bacs', text: sampleBacsWithoutLabels(), errors: false },
    'bacs-errors.txt': { format: 'bacs', text: sampleBacsWithErrors(), errors: true },
    'bai2.bai': { format: 'bai2', text: bai2CleanSample(), errors: false },
    'bai2-errors.bai': { format: 'bai2', text: bai2ErrorSample(), errors: true },
    'camt053.xml': { format: 'camt', text: sampleCamt053(), errors: false },
    'camt052.xml': { format: 'camt', text: sampleCamt052(), errors: false },
    'camt054.xml': { format: 'camt', text: sampleCamt054(), errors: false },
    'camt053-errors.xml': { format: 'camt', text: sampleCamt053WithErrors(), errors: true },
    'mt940.sta': { format: 'mt940', text: mt940SampleClean(), errors: false },
    'mt940-envelope.sta': { format: 'mt940', text: mt940SampleEnvelope(), errors: false },
    'mt942.sta': { format: 'mt940', text: mt942SampleClean(), errors: false },
    'mt940-errors.sta': { format: 'mt940', text: mt940SampleWithErrors(), errors: true },
  };
}
