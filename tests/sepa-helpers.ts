import {
  generatePain001,
  generatePain008,
  validateSepa,
  type CalendarDate,
  type Pain001FileSpec,
  type Pain001PaymentSpec,
  type Pain001TransactionSpec,
  type Pain008FileSpec,
  type Pain008PaymentSpec,
  type Pain008TransactionSpec,
  type SepaFinding,
  type SepaValidateOptions,
  type SepaValidationResult,
} from '../src/sepa/index.js';
import { SAMPLE_CREDITOR_ID, SAMPLE_IBANS } from '../src/sepa/samples.js';

/** Monday 14 January 2030. Base files execute on Tuesday 15 January 2030. */
export const SEPA_TODAY: CalendarDate = { year: 2030, month: 1, day: 14 };

export function ct(overrides: Partial<Pain001TransactionSpec> = {}): Pain001TransactionSpec {
  return { endToEndId: 'E2E-0001', amountCents: 150000, creditorName: 'Alex Example', creditorIban: SAMPLE_IBANS.de1, creditorBic: 'EXMPDEM0', remittance: 'Invoice 1001', ...overrides };
}

export function ctPayment(overrides: Partial<Pain001PaymentSpec> = {}): Pain001PaymentSpec {
  return {
    paymentInfoId: 'PMT-0001',
    requestedExecutionDate: '2030-01-15',
    debtorName: 'Example Company GmbH',
    debtorIban: SAMPLE_IBANS.own,
    debtorBic: 'EXMPDEM0XXX',
    transactions: [ct(), ct({ endToEndId: 'E2E-0002', amountCents: 234567, creditorName: 'Blake Sample', creditorIban: SAMPLE_IBANS.fr, creditorBic: undefined }), ct({ endToEndId: 'E2E-0003', amountCents: 99, creditorName: 'Casey Testcase', creditorIban: SAMPLE_IBANS.nl })],
    ...overrides,
  };
}

export function ctSpec(overrides: Partial<Pain001FileSpec> = {}): Pain001FileSpec {
  return { version: 'pain.001.001.09', messageId: 'MSG-0001', creationDateTime: '2030-01-14T09:30:00', initiatingPartyName: 'Example Company GmbH', payments: [ctPayment()], ...overrides };
}

export function dd(overrides: Partial<Pain008TransactionSpec> = {}): Pain008TransactionSpec {
  return { endToEndId: 'E2E-0001', amountCents: 4990, mandateId: 'MANDATE-0001', mandateDate: '2029-03-01', debtorName: 'Alex Example', debtorIban: SAMPLE_IBANS.de1, debtorBic: 'EXMPDEM0', remittance: 'Fee January', ...overrides };
}

export function ddPayment(overrides: Partial<Pain008PaymentSpec> = {}): Pain008PaymentSpec {
  return {
    paymentInfoId: 'PMT-0001',
    sequenceType: 'RCUR',
    collectionDate: '2030-01-22',
    creditorName: 'Example Sports Club',
    creditorIban: SAMPLE_IBANS.own,
    creditorBic: 'EXMPDEM0XXX',
    transactions: [dd(), dd({ endToEndId: 'E2E-0002', amountCents: 2950, mandateId: 'MANDATE-0002', debtorName: 'Blake Sample', debtorIban: SAMPLE_IBANS.fr, debtorBic: undefined })],
    ...overrides,
  };
}

export function ddSpec(overrides: Partial<Pain008FileSpec> = {}): Pain008FileSpec {
  return {
    version: 'pain.008.001.08',
    messageId: 'MSG-0001',
    creationDateTime: '2030-01-14T09:30:00',
    initiatingPartyName: 'Example Sports Club',
    localInstrument: 'CORE',
    creditorId: SAMPLE_CREDITOR_ID,
    payments: [ddPayment()],
    ...overrides,
  };
}

export function gen001(spec: Pain001FileSpec = ctSpec()): string {
  const r = generatePain001(spec);
  if (!r.ok) throw new Error(`generate failed: ${JSON.stringify(r.errors)}`);
  return r.text;
}

export function gen008(spec: Pain008FileSpec = ddSpec()): string {
  const r = generatePain008(spec);
  if (!r.ok) throw new Error(`generate failed: ${JSON.stringify(r.errors)}`);
  return r.text;
}

export function check(text: string, options: SepaValidateOptions = {}): SepaValidationResult {
  return validateSepa(text, { today: SEPA_TODAY, ...options });
}

export function codes(result: SepaValidationResult): string[] {
  return result.findings.map((f) => f.code);
}

export function find(result: SepaValidationResult, code: string): SepaFinding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`No finding ${code}; got ${codes(result).join(', ')}`);
  return f;
}

/** Replace the first occurrence; fail loudly if the text is not there (a silent no-op would make a test pass for the wrong reason). */
export function edit(text: string, findText: string, replacement: string): string {
  const at = text.indexOf(findText);
  if (at < 0) throw new Error(`edit(): text does not contain ${JSON.stringify(findText)}`);
  return text.slice(0, at) + replacement + text.slice(at + findText.length);
}

/** Replace every occurrence; fail if there is none. */
export function editAll(text: string, findText: string, replacement: string): string {
  if (!text.includes(findText)) throw new Error(`editAll(): text does not contain ${JSON.stringify(findText)}`);
  return text.split(findText).join(replacement);
}
