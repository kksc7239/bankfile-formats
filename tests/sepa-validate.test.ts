import { describe, expect, it } from 'vitest';
import { computeIbanCheckDigits, parseSepa, sepaVerdictText, validateSepa, type Severity } from '../src/sepa/index.js';
import { SAMPLE_CREDITOR_ID, SAMPLE_IBANS } from '../src/sepa/samples.js';
import { check, codes, ct, ctPayment, ctSpec, dd, ddPayment, ddSpec, edit, editAll, find, gen001, gen008 } from './sepa-helpers.js';

const CT = gen001();
const CT03 = gen001(ctSpec({ version: 'pain.001.001.03' }));
const DD = gen008();
const DD02 = gen008(ddSpec({ version: 'pain.008.001.02' }));

const TR_IBAN = `TR${computeIbanCheckDigits('TR', '0006100519786457841326')}0006100519786457841326`;
const ZZ_IBAN = `ZZ${computeIbanCheckDigits('ZZ', '1234567890')}1234567890`;

/** Remove a whole element (start tag to end tag) with the indentation before it and the line break after it. */
function removeBlock(text: string, name: string, nth = 1): string {
  const re = new RegExp(`[ \\t]*<${name}>[\\s\\S]*?</${name}>\\n`, 'g');
  let n = 0;
  let done = false;
  const out = text.replace(re, (m) => {
    n++;
    if (n === nth) {
      done = true;
      return '';
    }
    return m;
  });
  if (!done) throw new Error(`removeBlock(): no <${name}> number ${nth}`);
  return out;
}

describe('clean files', () => {
  for (const [name, text] of [['pain.001.001.09', CT], ['pain.008.001.08', DD]] as const) {
    it(`reports nothing but the closing note for a generated ${name} file`, () => {
      const r = check(text);
      expect(codes(r)).toEqual(['NOT_CHECKED_OFFLINE']);
      expect(r.counts).toEqual({ error: 0, warning: 0, info: 1 });
      expect(r.noErrors).toBe(true);
      expect(r.verdict).toMatch(/^No errors found\./);
      expect(r.verdict).toMatch(/confirm with your bank/);
    });
  }
  for (const [name, text] of [['pain.001.001.03', CT03], ['pain.008.001.02', DD02]] as const) {
    it(`reports only the legacy version warning for a generated ${name} file`, () => {
      const r = check(text);
      expect(codes(r)).toEqual(['LEGACY_VERSION', 'NOT_CHECKED_OFFLINE']);
      expect(find(r, 'LEGACY_VERSION')).toMatchObject({ severity: 'warning', basis: 'bank-practice', value: name });
      expect(r.noErrors).toBe(true);
    });
  }
});

interface RuleCase {
  readonly code: string;
  readonly severity: Severity;
  readonly basis?: string;
  /** Base file the rule passes on. */
  readonly base: string;
  /** The same file with the rule broken. */
  readonly broken: () => string;
  /** Expected path of the finding, when worth pinning. */
  readonly path?: string;
  readonly name?: string;
}

const IBAN_DE1 = SAMPLE_IBANS.de1;
const ADDRESS_AFTER_NAME = '<Nm>Alex Example</Nm>';

const RULES: RuleCase[] = [
  /* ----------------------------- ISO schema ----------------------------- */
  { code: 'EMPTY_ELEMENT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<MsgId>MSG-0001</MsgId>', '<MsgId></MsgId>'), path: 'Document/CstmrCdtTrfInitn/GrpHdr/MsgId' },
  { code: 'EMPTY_ELEMENT', severity: 'error', basis: 'iso-schema', name: 'self-closing required container', base: CT, broken: () => edit(CT, /<DbtrAcct>[\s\S]*?<\/DbtrAcct>/.exec(CT)![0], '<DbtrAcct/>') },
  { code: 'BLANK_VALUE', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<Nm>Alex Example</Nm>', '<Nm> </Nm>') },
  { code: 'BLANK_VALUE', severity: 'warning', basis: 'bank-practice', name: 'empty optional container', base: CT, broken: () => edit(CT, /<InitgPty>[\s\S]*?<\/InitgPty>/.exec(CT)![0], '<InitgPty/>') },
  { code: 'VALUE_WHITESPACE', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<PmtMtd>TRF</PmtMtd>', '<PmtMtd> TRF </PmtMtd>') },
  { code: 'VALUE_TOO_LONG', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<EndToEndId>E2E-0001</EndToEndId>', `<EndToEndId>${'X'.repeat(36)}</EndToEndId>`) },
  { code: 'VALUE_TOO_LONG', severity: 'error', basis: 'iso-schema', name: 'remittance text over 140', base: CT, broken: () => edit(CT, '<Ustrd>Invoice 1001</Ustrd>', `<Ustrd>${'X'.repeat(141)}</Ustrd>`) },
  { code: 'VALUE_NOT_ALLOWED', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>XXX</PmtMtd>') },
  { code: 'VALUE_NOT_ALLOWED', severity: 'error', basis: 'iso-schema', name: 'pain.008 payment method other than DD', base: DD, broken: () => edit(DD, '<PmtMtd>DD</PmtMtd>', '<PmtMtd>TRF</PmtMtd>') },
  { code: 'VALUE_NOT_ALLOWED', severity: 'error', basis: 'iso-schema', name: 'sequence type that is not a code', base: DD, broken: () => edit(DD, '<SeqTp>RCUR</SeqTp>', '<SeqTp>RECURRING</SeqTp>') },
  { code: 'VALUE_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<Nm>Example Company GmbH</Nm>\n      </InitgPty>', '<Nm>Example Company GmbH</Nm><CtctDtls><PhneNb>12345</PhneNb></CtctDtls>\n      </InitgPty>') },
  { code: 'IBAN_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${IBAN_DE1.toLowerCase()}</IBAN>`) },
  { code: 'IBAN_FORMAT', severity: 'error', basis: 'iso-schema', name: 'IBAN written in groups of four', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${IBAN_DE1.replace(/(.{4})(?=.)/g, '$1 ')}</IBAN>`) },
  { code: 'BIC_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<BICFI>EXMPDEM0XXX</BICFI>', '<BICFI>exmpdem0xxx</BICFI>') },
  { code: 'BIC_FORMAT', severity: 'error', basis: 'iso-schema', name: 'nine-character BIC in the 2009 version', base: CT03, broken: () => edit(CT03, '<BIC>EXMPDEM0XXX</BIC>', '<BIC>EXMPDEM0X</BIC>') },
  { code: 'NB_OF_TXS_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<NbOfTxs>3</NbOfTxs>', '<NbOfTxs>three</NbOfTxs>') },
  { code: 'COUNTRY_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><TwnNm>Berlin</TwnNm><Ctry>Germany</Ctry></PstlAdr>`) },
  { code: 'CURRENCY_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, 'Ccy="EUR"', 'Ccy="eur"') },
  { code: 'UETR_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<EndToEndId>E2E-0001</EndToEndId>', '<EndToEndId>E2E-0001</EndToEndId><UETR>NOT-A-UUID</UETR>') },
  { code: 'LEI_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<BICFI>EXMPDEM0XXX</BICFI>', '<BICFI>EXMPDEM0XXX</BICFI><LEI>abc</LEI>') },
  { code: 'VALUE_NOT_A_NUMBER', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>1.500,00</InstdAmt>') },
  { code: 'VALUE_NEGATIVE', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>-1500.00</InstdAmt>') },
  { code: 'VALUE_TOO_MANY_DECIMALS', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>1500.000001</InstdAmt>') },
  { code: 'VALUE_TOO_MANY_DIGITS', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>12345678901234567890.00</InstdAmt>') },
  { code: 'VALUE_NOT_BOOLEAN', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>TRF</PmtMtd><BtchBookg>yes</BtchBookg>') },
  { code: 'DATE_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<Dt>2030-01-15</Dt>', '<Dt>15.01.2030</Dt>') },
  { code: 'DATE_FORMAT', severity: 'error', basis: 'iso-schema', name: 'a date that does not exist', base: DD, broken: () => edit(DD, '<ReqdColltnDt>2030-01-22</ReqdColltnDt>', '<ReqdColltnDt>2030-02-30</ReqdColltnDt>') },
  { code: 'DATETIME_FORMAT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<CreDtTm>2030-01-14T09:30:00</CreDtTm>', '<CreDtTm>2030-01-14 09:30</CreDtTm>') },
  { code: 'WRONG_NAMESPACE', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<GrpHdr>', '<GrpHdr xmlns="urn:other">') },
  { code: 'UNEXPECTED_ATTRIBUTE', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<GrpHdr>', '<GrpHdr id="1">') },
  { code: 'MISSING_ATTRIBUTE', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<InstdAmt Ccy="EUR">', '<InstdAmt>') },
  { code: 'UNEXPECTED_CHILD_ELEMENTS', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<MsgId>MSG-0001</MsgId>', '<MsgId><Id>MSG-0001</Id></MsgId>') },
  { code: 'TEXT_NOT_ALLOWED', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, /<ReqdExctnDt>[\s\S]*?<\/ReqdExctnDt>/.exec(CT)![0], '<ReqdExctnDt>2030-01-15</ReqdExctnDt>') },
  { code: 'TEXT_NOT_ALLOWED', severity: 'error', basis: 'iso-schema', name: 'loose text between elements', base: CT, broken: () => edit(CT, '<GrpHdr>', '<GrpHdr>stray text') },
  { code: 'MISSING_ELEMENT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => removeBlock(CT, 'MsgId'), path: 'Document/CstmrCdtTrfInitn/GrpHdr/MsgId' },
  { code: 'MISSING_ELEMENT', severity: 'error', basis: 'iso-schema', name: 'no payment information block', base: CT, broken: () => removeBlock(CT, 'PmtInf'), path: 'Document/CstmrCdtTrfInitn/PmtInf' },
  { code: 'MISSING_ELEMENT', severity: 'error', basis: 'iso-schema', name: 'transaction without an amount (pain.008)', base: DD, broken: () => edit(DD, /[ \t]*<InstdAmt Ccy="EUR">49.90<\/InstdAmt>\n/.exec(DD)![0], '') },
  { code: 'UNKNOWN_ELEMENT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<BICFI>EXMPDEM0XXX</BICFI>', '<BIC>EXMPDEM0XXX</BIC>') },
  { code: 'UNKNOWN_ELEMENT', severity: 'error', basis: 'iso-schema', name: '2019 element name in a 2009 file', base: CT03, broken: () => edit(CT03, '<BIC>EXMPDEM0XXX</BIC>', '<BICFI>EXMPDEM0XXX</BICFI>') },
  { code: 'UNKNOWN_ELEMENT', severity: 'error', basis: 'iso-schema', name: 'wrong capitalisation', base: CT, broken: () => editAll(CT, 'MsgId>', 'MsgID>') },
  { code: 'ELEMENT_ORDER', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<MsgId>MSG-0001</MsgId>\n      <CreDtTm>2030-01-14T09:30:00</CreDtTm>', '<CreDtTm>2030-01-14T09:30:00</CreDtTm>\n      <MsgId>MSG-0001</MsgId>') },
  { code: 'CHOICE_CONFLICT', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<Dt>2030-01-15</Dt>', '<Dt>2030-01-15</Dt><DtTm>2030-01-15T10:00:00</DtTm>') },
  { code: 'TOO_MANY_ELEMENTS', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, '<MsgId>MSG-0001</MsgId>', '<MsgId>MSG-0001</MsgId><MsgId>MSG-0002</MsgId>') },

  /* ------------------------------ File level ------------------------------ */
  { code: 'ENCODING_NOT_UTF8', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, 'encoding="UTF-8"', 'encoding="ISO-8859-1"') },
  { code: 'NAMESPACE_MISSING', severity: 'error', basis: 'iso-schema', base: CT, broken: () => edit(CT, ' xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"', '') },
  { code: 'VERSION_NOT_SUPPORTED', severity: 'warning', basis: 'tool', base: CT, broken: () => edit(CT, 'pain.001.001.09', 'pain.001.001.11') },
  { code: 'LEGACY_VERSION', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => CT03 },

  /* ------------------------- Counts and control sums ------------------------- */
  { code: 'GRP_NB_OF_TXS_MISMATCH', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<NbOfTxs>3</NbOfTxs>', '<NbOfTxs>4</NbOfTxs>'), path: 'Document/CstmrCdtTrfInitn/GrpHdr/NbOfTxs' },
  { code: 'PMT_NB_OF_TXS_MISMATCH', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<PmtMtd>TRF</PmtMtd>\n      <NbOfTxs>3</NbOfTxs>', '<PmtMtd>TRF</PmtMtd>\n      <NbOfTxs>2</NbOfTxs>'), path: 'Document/CstmrCdtTrfInitn/PmtInf/NbOfTxs' },
  { code: 'GRP_CTRL_SUM_MISMATCH', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<CtrlSum>3846.66</CtrlSum>', '<CtrlSum>3846.67</CtrlSum>'), path: 'Document/CstmrCdtTrfInitn/GrpHdr/CtrlSum' },
  { code: 'PMT_CTRL_SUM_MISMATCH', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => edit(DD, '<PmtMtd>DD</PmtMtd>\n      <NbOfTxs>2</NbOfTxs>\n      <CtrlSum>79.40</CtrlSum>', '<PmtMtd>DD</PmtMtd>\n      <NbOfTxs>2</NbOfTxs>\n      <CtrlSum>79.04</CtrlSum>'), path: 'Document/CstmrDrctDbtInitn/PmtInf/CtrlSum' },
  { code: 'GRP_CTRL_SUM_MISSING', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => removeBlock(CT, 'CtrlSum', 1) },
  { code: 'PMT_CTRL_SUM_MISSING', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => removeBlock(CT, 'CtrlSum', 2) },
  { code: 'PMT_NB_OF_TXS_MISSING', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => removeBlock(CT, 'NbOfTxs', 2) },
  { code: 'CTRL_SUM_DECIMALS', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<CtrlSum>3846.66</CtrlSum>', '<CtrlSum>3846.660</CtrlSum>') },

  /* --------------------------------- IBAN --------------------------------- */
  { code: 'IBAN_LENGTH', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${IBAN_DE1.slice(0, -1)}</IBAN>`) },
  { code: 'IBAN_CHECKSUM', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${IBAN_DE1.slice(0, -1)}${IBAN_DE1.endsWith('1') ? '2' : '1'}</IBAN>`) },
  { code: 'IBAN_CHECKSUM', severity: 'error', basis: 'sepa-rule', name: 'debtor IBAN in a direct debit', base: DD, broken: () => edit(DD, `<IBAN>${SAMPLE_IBANS.fr}</IBAN>`, `<IBAN>${SAMPLE_IBANS.fr.slice(0, 4)}8${SAMPLE_IBANS.fr.slice(5)}</IBAN>`) },
  { code: 'IBAN_COUNTRY_UNKNOWN', severity: 'warning', basis: 'tool', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${ZZ_IBAN}</IBAN>`) },
  { code: 'IBAN_COUNTRY_NOT_SEPA', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, `<IBAN>${TR_IBAN}</IBAN>`) },

  /* ------------------------ Identifiers, names, text ------------------------ */
  { code: 'IDENTIFIER_CHARACTERS', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<EndToEndId>E2E-0001</EndToEndId>', '<EndToEndId>E2E_0001</EndToEndId>') },
  { code: 'IDENTIFIER_CHARACTERS', severity: 'error', basis: 'sepa-rule', name: 'mandate reference', base: DD, broken: () => edit(DD, '<MndtId>MANDATE-0001</MndtId>', '<MndtId>MANDÄT#1</MndtId>') },
  { code: 'IDENTIFIER_SLASH', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<MsgId>MSG-0001</MsgId>', '<MsgId>/MSG-0001</MsgId>') },
  { code: 'IDENTIFIER_SLASH', severity: 'error', basis: 'sepa-rule', name: 'double slash', base: CT, broken: () => edit(CT, '<PmtInfId>PMT-0001</PmtInfId>', '<PmtInfId>PMT//0001</PmtInfId>') },
  { code: 'NAME_TOO_LONG', severity: 'error', basis: 'sepa-rule', base: edit(CT, '<Nm>Alex Example</Nm>', `<Nm>${'N'.repeat(70)}</Nm>`), broken: () => edit(CT, '<Nm>Alex Example</Nm>', `<Nm>${'N'.repeat(71)}</Nm>`) },
  { code: 'TEXT_CHARACTERS', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<Nm>Alex Example</Nm>', '<Nm>Müller &amp; Söhne</Nm>') },
  { code: 'TEXT_CHARACTERS', severity: 'warning', basis: 'bank-practice', name: 'remittance text', base: DD, broken: () => edit(DD, '<Ustrd>Fee January</Ustrd>', '<Ustrd>Beitrag für Januar</Ustrd>') },
  { code: 'ENCODING_DAMAGED_TEXT', severity: 'warning', basis: 'tool', base: CT, broken: () => edit(CT, '<Nm>Alex Example</Nm>', '<Nm>M�ller</Nm>') },
  { code: 'ADDRESS_UNSTRUCTURED', severity: 'warning', basis: 'bank-practice', base: edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><StrtNm>Example Street</StrtNm><TwnNm>Berlin</TwnNm><Ctry>DE</Ctry></PstlAdr>`), broken: () => edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><Ctry>DE</Ctry><AdrLine>Example Street 1</AdrLine><AdrLine>10115 Berlin</AdrLine></PstlAdr>`) },
  { code: 'ADDRESS_INCOMPLETE', severity: 'warning', basis: 'bank-practice', base: edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><TwnNm>Berlin</TwnNm><Ctry>DE</Ctry><AdrLine>Example Street 1</AdrLine></PstlAdr>`), broken: () => edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><StrtNm>Example Street</StrtNm><Ctry>DE</Ctry></PstlAdr>`) },
  { code: 'ADDRESS_TOO_MANY_LINES', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, ADDRESS_AFTER_NAME, `${ADDRESS_AFTER_NAME}<PstlAdr><TwnNm>Berlin</TwnNm><Ctry>DE</Ctry><AdrLine>One</AdrLine><AdrLine>Two</AdrLine><AdrLine>Three</AdrLine></PstlAdr>`) },
  { code: 'NON_CORE_ELEMENT', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<RmtInf>', '<InstrForCdtrAgt><InstrInf>Please call</InstrInf></InstrForCdtrAgt><RmtInf>') },

  /* --------------------------- Payment information --------------------------- */
  { code: 'PAYMENT_METHOD', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>CHK</PmtMtd>') },
  { code: 'CHARGE_BEARER', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<ChrgBr>SLEV</ChrgBr>', '<ChrgBr>SHAR</ChrgBr>') },
  { code: 'CHARGE_BEARER', severity: 'error', basis: 'sepa-rule', name: 'at transaction level', base: CT, broken: () => edit(CT, '</Amt>', '</Amt><ChrgBr>DEBT</ChrgBr>') },
  { code: 'SERVICE_LEVEL', severity: 'warning', basis: 'bank-practice', name: 'credit transfer that is not SEPA', base: CT, broken: () => edit(CT, '<Cd>SEPA</Cd>', '<Cd>URGP</Cd>') },
  { code: 'SERVICE_LEVEL', severity: 'error', basis: 'sepa-rule', name: 'direct debit that is not SEPA', base: DD, broken: () => edit(DD, '<Cd>SEPA</Cd>', '<Cd>URGP</Cd>') },
  { code: 'SERVICE_LEVEL_MISSING', severity: 'warning', basis: 'bank-practice', base: DD, broken: () => removeBlock(DD, 'SvcLvl') },
  { code: 'PAYMENT_TYPE_BOTH_LEVELS', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '</PmtId>', '</PmtId><PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>') },
  { code: 'REQUESTED_DATE_PAST', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<Dt>2030-01-15</Dt>', '<Dt>2030-01-11</Dt>') },
  { code: 'REQUESTED_DATE_WEEKEND', severity: 'warning', basis: 'bank-practice', base: DD, broken: () => edit(DD, '<ReqdColltnDt>2030-01-22</ReqdColltnDt>', '<ReqdColltnDt>2030-01-20</ReqdColltnDt>') },
  { code: 'DUPLICATE_PMT_INF_ID', severity: 'warning', basis: 'bank-practice', base: gen001(ctSpec({ payments: [ctPayment(), ctPayment({ paymentInfoId: 'PMT-0002', transactions: [ct({ endToEndId: 'E2E-0009' })] })] })), broken: () => edit(gen001(ctSpec({ payments: [ctPayment(), ctPayment({ paymentInfoId: 'PMT-0002', transactions: [ct({ endToEndId: 'E2E-0009' })] })] })), 'PMT-0002', 'PMT-0001') },
  { code: 'AGENT_ID_MISSING', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '<BICFI>EXMPDEM0XXX</BICFI>', '<Nm>Example Bank</Nm>') },
  { code: 'AGENT_ID_MISSING', severity: 'error', basis: 'sepa-rule', name: 'debtor agent of a collection', base: DD, broken: () => edit(DD, '<BICFI>EXMPDEM0</BICFI>', '<Nm>Example Bank</Nm>') },
  { code: 'AGENT_OTHER_ID', severity: 'warning', basis: 'bank-practice', base: gen001(ctSpec({ payments: [ctPayment({ debtorBic: undefined })] })), broken: () => edit(gen001(ctSpec({ payments: [ctPayment({ debtorBic: undefined })] })), '<Id>NOTPROVIDED</Id>', '<Id>UNKNOWN</Id>') },
  { code: 'ACCOUNT_NOT_IBAN', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, `<IBAN>${IBAN_DE1}</IBAN>`, '<Othr><Id>1234567890</Id></Othr>') },
  { code: 'CREDITOR_AGENT_WITHOUT_BIC', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<BICFI>EXMPDEM0</BICFI>', '<Nm>Example Bank</Nm>') },

  /* -------------------------------- Amounts -------------------------------- */
  { code: 'AMOUNT_ZERO', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>0.00</InstdAmt>') },
  { code: 'AMOUNT_DECIMALS', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, '>1500.00</InstdAmt>', '>1500.005</InstdAmt>') },
  { code: 'AMOUNT_TOO_LARGE', severity: 'warning', basis: 'bank-practice', base: edit(editAll(CT, '3846.66', '1000002346.65'), '>1500.00</InstdAmt>', '>999999999.99</InstdAmt>'), broken: () => edit(CT, '>1500.00</InstdAmt>', '>1000000000.00</InstdAmt>') },
  { code: 'AMOUNT_CURRENCY', severity: 'error', basis: 'sepa-rule', base: CT, broken: () => edit(CT, 'Ccy="EUR"', 'Ccy="USD"') },
  { code: 'DUPLICATE_END_TO_END_ID', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<EndToEndId>E2E-0002</EndToEndId>', '<EndToEndId>E2E-0001</EndToEndId>') },

  /* ------------------------------- Remittance ------------------------------- */
  { code: 'REMITTANCE_BOTH', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<Ustrd>Invoice 1001</Ustrd>', '<Ustrd>Invoice 1001</Ustrd><Strd><CdtrRefInf><Tp><CdOrPrtry><Cd>SCOR</Cd></CdOrPrtry></Tp><Ref>INV1001</Ref></CdtrRefInf></Strd>') },
  { code: 'REMITTANCE_REPEATED', severity: 'warning', basis: 'bank-practice', base: CT, broken: () => edit(CT, '<Ustrd>Invoice 1001</Ustrd>', '<Ustrd>Invoice 1001</Ustrd><Ustrd>second line</Ustrd>') },
  { code: 'CREDITOR_REFERENCE_TYPE', severity: 'warning', basis: 'bank-practice', base: gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ remittance: undefined, structuredReference: 'RF18539007547034' })] })] })), broken: () => edit(gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ remittance: undefined, structuredReference: 'RF18539007547034' })] })] })), '<Cd>SCOR</Cd>', '<Cd>RADM</Cd>') },
  { code: 'RF_REFERENCE', severity: 'warning', basis: 'bank-practice', base: gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ remittance: undefined, structuredReference: 'RF18539007547034' })] })] })), broken: () => gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ remittance: undefined, structuredReference: 'RF19539007547034' })] })] })) },

  /* ------------------------------ Direct debit ------------------------------ */
  { code: 'SEQUENCE_TYPE_MISSING', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => removeBlock(DD, 'SeqTp') },
  { code: 'SEQUENCE_TYPE_MISSING', severity: 'error', basis: 'sepa-rule', name: 'no payment type information at all', base: DD, broken: () => removeBlock(DD, 'PmtTpInf') },
  { code: 'SEQUENCE_TYPE', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => edit(DD, '<SeqTp>RCUR</SeqTp>', '<SeqTp>RPRE</SeqTp>') },
  { code: 'LOCAL_INSTRUMENT_MISSING', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => removeBlock(DD, 'LclInstrm') },
  { code: 'LOCAL_INSTRUMENT', severity: 'error', basis: 'sepa-rule', base: gen008(ddSpec({ localInstrument: 'B2B' })), broken: () => edit(DD, '<Cd>CORE</Cd>', '<Cd>BASIC</Cd>') },
  { code: 'LOCAL_INSTRUMENT_LEGACY', severity: 'warning', basis: 'bank-practice', base: DD, broken: () => edit(DD, '<Cd>CORE</Cd>', '<Cd>COR1</Cd>') },
  {
    code: 'LOCAL_INSTRUMENT_MIXED',
    severity: 'error',
    basis: 'sepa-rule',
    base: gen008(ddSpec({ payments: [ddPayment(), ddPayment({ paymentInfoId: 'PMT-0002', sequenceType: 'FRST', transactions: [dd({ endToEndId: 'E2E-0009' })] })] })),
    broken: () => {
      const two = gen008(ddSpec({ payments: [ddPayment(), ddPayment({ paymentInfoId: 'PMT-0002', sequenceType: 'FRST', transactions: [dd({ endToEndId: 'E2E-0009' })] })] }));
      const second = two.lastIndexOf('<Cd>CORE</Cd>');
      return `${two.slice(0, second)}<Cd>B2B</Cd>${two.slice(second + '<Cd>CORE</Cd>'.length)}`;
    },
  },
  { code: 'CREDITOR_ID_MISSING', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => removeBlock(DD, 'CdtrSchmeId') },
  { code: 'CREDITOR_ID_MISSING', severity: 'error', basis: 'sepa-rule', name: 'scheme identification without an identifier', base: DD, broken: () => edit(DD, /<CdtrSchmeId>[\s\S]*?<\/CdtrSchmeId>/.exec(DD)![0], '<CdtrSchmeId><Nm>Example Sports Club</Nm></CdtrSchmeId>') },
  { code: 'CREDITOR_ID_FORMAT', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => edit(DD, `<Id>${SAMPLE_CREDITOR_ID}</Id>`, '<Id>CLUB-12345</Id>') },
  { code: 'CREDITOR_ID_CHECK_DIGITS', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => edit(DD, `<Id>${SAMPLE_CREDITOR_ID}</Id>`, `<Id>${SAMPLE_CREDITOR_ID.slice(0, 2)}${SAMPLE_CREDITOR_ID.slice(2, 4) === '50' ? '51' : '50'}${SAMPLE_CREDITOR_ID.slice(4)}</Id>`) },
  { code: 'CREDITOR_ID_SCHEME_NAME', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => edit(DD, '<Prtry>SEPA</Prtry>', '<Prtry>CORE</Prtry>') },
  { code: 'CREDITOR_ID_SCHEME_NAME', severity: 'error', basis: 'sepa-rule', name: 'no scheme name', base: DD, broken: () => removeBlock(DD, 'SchmeNm') },
  { code: 'CREDITOR_ID_BOTH_LEVELS', severity: 'warning', basis: 'bank-practice', base: DD, broken: () => edit(DD, '</MndtRltdInf>', `</MndtRltdInf><CdtrSchmeId><Id><PrvtId><Othr><Id>${SAMPLE_CREDITOR_ID}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>`) },
  { code: 'MANDATE_ID_MISSING', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => removeBlock(DD, 'MndtId') },
  { code: 'MANDATE_ID_MISSING', severity: 'error', basis: 'sepa-rule', name: 'no direct debit transaction block (2009 version)', base: DD02, broken: () => removeBlock(DD02, 'DrctDbtTx') },
  { code: 'MANDATE_DATE_MISSING', severity: 'error', basis: 'sepa-rule', base: DD, broken: () => removeBlock(DD, 'DtOfSgntr') },
  { code: 'MANDATE_DATE_FUTURE', severity: 'warning', basis: 'bank-practice', base: edit(DD, '<DtOfSgntr>2029-03-01</DtOfSgntr>', '<DtOfSgntr>2030-01-14</DtOfSgntr>'), broken: () => edit(DD, '<DtOfSgntr>2029-03-01</DtOfSgntr>', '<DtOfSgntr>2030-01-15</DtOfSgntr>') },
  { code: 'AMENDMENT_DETAILS_MISSING', severity: 'warning', basis: 'bank-practice', base: edit(DD, '<DtOfSgntr>2029-03-01</DtOfSgntr>', '<DtOfSgntr>2029-03-01</DtOfSgntr><AmdmntInd>true</AmdmntInd><AmdmntInfDtls><OrgnlMndtId>OLD-1</OrgnlMndtId></AmdmntInfDtls>'), broken: () => edit(DD, '<DtOfSgntr>2029-03-01</DtOfSgntr>', '<DtOfSgntr>2029-03-01</DtOfSgntr><AmdmntInd>true</AmdmntInd>') },
];

describe('validation rules: one passing and one failing case each', () => {
  for (const rule of RULES) {
    it(`${rule.code}${rule.name ? ` (${rule.name})` : ''}`, () => {
      const pass = check(rule.base);
      expect(codes(pass), 'base file must not trigger the rule').not.toContain(rule.code);
      const fail = check(rule.broken());
      const finding = find(fail, rule.code);
      expect(finding.severity).toBe(rule.severity);
      if (rule.basis) expect(finding.basis).toBe(rule.basis);
      if (rule.path) expect(finding.path).toBe(rule.path);
      expect(finding.message.length).toBeGreaterThan(20);
      expect(finding.fix.length).toBeGreaterThan(5);
      expect(finding.line === null || finding.line >= 1).toBe(true);
      if (rule.severity === 'error') expect(fail.noErrors).toBe(false);
    });
  }

  it('covers every rule the usage table says is enforced', async () => {
    const { SEPA_USAGE_RULES } = await import('../src/sepa/index.js');
    const tested = new Set(RULES.map((r) => r.code));
    const listed = new Set(SEPA_USAGE_RULES.flatMap((r) => r.findingCodes));
    expect([...listed].filter((c) => !tested.has(c))).toEqual([]);
  });

  it('never uses error severity for a single-source or bank-specific rule', () => {
    for (const rule of RULES) {
      if (rule.basis === 'bank-practice' || rule.basis === 'tool') expect(rule.severity, rule.code).not.toBe('error');
    }
    for (const rule of RULES) {
      const f = find(check(rule.broken()), rule.code);
      if (f.basis === 'bank-practice' || f.basis === 'tool') expect(f.severity, rule.code).not.toBe('error');
    }
  });
});

describe('messages and locations', () => {
  it('points at the value with line and columns', () => {
    const lines = CT.split('\n');
    const lineNo = lines.findIndex((l) => l.includes('<EndToEndId>E2E-0002</EndToEndId>')) + 1;
    const r = check(edit(CT, '<EndToEndId>E2E-0002</EndToEndId>', '<EndToEndId>E2E_0002</EndToEndId>'));
    const f = find(r, 'IDENTIFIER_CHARACTERS');
    const col = lines[lineNo - 1]!.indexOf('E2E-0002') + 1;
    expect(f).toMatchObject({
      line: lineNo,
      start: col,
      end: col + 7,
      value: 'E2E_0002',
      path: 'Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf[2]/PmtId/EndToEndId',
      recordType: 'Payment Information 1, transaction 2',
      field: 'End To End Identification',
    });
    expect(f.message).toContain('"_"');
  });

  it('explains the version mix-ups people hit when migrating', () => {
    const bic = find(check(edit(CT, '<BICFI>EXMPDEM0XXX</BICFI>', '<BIC>EXMPDEM0XXX</BIC>')), 'UNKNOWN_ELEMENT');
    expect(bic.message).toContain('<BICFI>');
    expect(bic.message).toContain('2009');
    const date = find(check(edit(CT, /<ReqdExctnDt>[\s\S]*?<\/ReqdExctnDt>/.exec(CT)![0], '<ReqdExctnDt>2030-01-15</ReqdExctnDt>')), 'TEXT_NOT_ALLOWED');
    expect(date.message).toContain('<Dt>');
    expect(date.fix).toBe('Write <ReqdExctnDt><Dt>2030-01-15</Dt></ReqdExctnDt>.');
    const uetr = find(check(edit(CT03, '<EndToEndId>E2E-0001</EndToEndId>', '<EndToEndId>E2E-0001</EndToEndId><UETR>8a562c67-ca16-48ba-b074-65581be6f011</UETR>')), 'UNKNOWN_ELEMENT');
    expect(uetr.message).toContain('exists in pain.001.001.09 but not in pain.001.001.03');
  });

  it('says what the totals should be', () => {
    const r = check(edit(CT, '>1500.00</InstdAmt>', '>1600.00</InstdAmt>'));
    expect(find(r, 'GRP_CTRL_SUM_MISMATCH').message).toBe('The control sum of the message is 3846.66, but the amounts in it add up to 3946.66.');
    expect(find(r, 'PMT_CTRL_SUM_MISMATCH').fix).toContain('3946.66');
    expect(find(check(removeBlock(CT, 'CtrlSum', 1)), 'GRP_CTRL_SUM_MISSING').fix).toContain('<CtrlSum>3846.66</CtrlSum>');
  });

  it('sorts errors first, then by line', () => {
    const r = check(edit(edit(CT, '<Dt>2030-01-15</Dt>', '<Dt>2030-01-19</Dt>'), '<EndToEndId>E2E-0003</EndToEndId>', '<EndToEndId>/E2E-0003</EndToEndId>'));
    expect(r.findings.map((f) => f.severity)).toEqual(['error', 'warning', 'info']);
    const many = check(editAll(CT, 'E2E-', 'E2E_'));
    const lines = many.findings.filter((f) => f.severity === 'error').map((f) => f.line!);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
  });

  it('never claims a bank will accept the file', () => {
    expect(sepaVerdictText({ error: 0, warning: 0, info: 0 })).toMatch(/^No errors found\. This checks the file against the ISO 20022 schema/);
    expect(sepaVerdictText({ error: 0, warning: 2, info: 0 })).toMatch(/^No errors found, with 2 warnings to review\./);
    expect(sepaVerdictText({ error: 1, warning: 1, info: 0 })).toBe('1 error found and 1 warning. Fix the errors before sending this file to your bank.');
    for (const c of [{ error: 0, warning: 0, info: 0 }, { error: 0, warning: 3, info: 1 }, { error: 2, warning: 0, info: 0 }]) expect(sepaVerdictText(c)).not.toMatch(/will be accepted|is valid|bank will accept/i);
  });

  it('limits findings per rule and says how many are not listed', () => {
    const txs = Array.from({ length: 150 }, (_, i) => ct({ endToEndId: `E2E-${i}`, creditorName: `Müller ${i}` }));
    const text = gen001(ctSpec({ payments: [ctPayment({ transactions: txs })] }));
    const r = check(text);
    expect(r.findings.filter((f) => f.code === 'TEXT_CHARACTERS')).toHaveLength(100);
    expect(find(r, 'MORE_FINDINGS_NOT_LISTED')).toMatchObject({ severity: 'info', value: 'TEXT_CHARACTERS' });
    expect(find(r, 'MORE_FINDINGS_NOT_LISTED').message).toContain('50 more warnings');
    expect(r.counts.warning).toBe(150);
    const all = check(text, { maxFindingsPerRule: 1000 });
    expect(all.findings.filter((f) => f.code === 'TEXT_CHARACTERS')).toHaveLength(150);
    expect(codes(all)).not.toContain('MORE_FINDINGS_NOT_LISTED');
  });
});

describe('totals arithmetic', () => {
  it('sums exactly where floating point would drift', () => {
    const txs = Array.from({ length: 1000 }, (_, i) => ct({ endToEndId: `E2E-${i}`, amountCents: i % 2 === 0 ? 10 : 20 }));
    const text = gen001(ctSpec({ payments: [ctPayment({ transactions: txs })] }));
    expect(text).toContain('<CtrlSum>150.00</CtrlSum>');
    const r = check(text);
    expect(r.counts.error).toBe(0);
    expect(r.summary).toMatchObject({ total: '150.00', totalCents: 15000, transactionCount: 1000 });
    // 0.1 + 0.2 style inputs written by another system
    const drift = edit(editAll(gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ amountCents: 10 }), ct({ endToEndId: 'E2', amountCents: 20 })] })] })), '<CtrlSum>0.30</CtrlSum>', '<CtrlSum>0.3</CtrlSum>'), '>0.10<', '>0.1<');
    expect(check(drift).counts.error).toBe(0);
    const floaty = editAll(drift, '<CtrlSum>0.3</CtrlSum>', '<CtrlSum>0.30000000000000004</CtrlSum>');
    // The schema allows 17 decimals in a control sum, so this is not a schema error, but it is not the sum either.
    expect(codes(check(floaty))).toEqual(expect.arrayContaining(['CTRL_SUM_DECIMALS', 'GRP_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISMATCH']));
  });

  it('handles totals beyond the safe integer range', () => {
    const txs = Array.from({ length: 120 }, (_, i) => ct({ endToEndId: `E2E-${i}`, amountCents: 99_999_999_999 }));
    const text = gen001(ctSpec({ payments: [ctPayment({ transactions: txs })] }));
    expect(text).toContain('<CtrlSum>119999999998.80</CtrlSum>');
    const big = editAll(text, '>999999999.99</InstdAmt>', '>999999999999999.99</InstdAmt>');
    const r = check(big);
    expect(find(r, 'GRP_CTRL_SUM_MISMATCH').message).toContain('119999999999999998.80');
    expect(r.summary.total).toBe('119999999999999998.80');
    expect(r.summary.totalCents).toBeNull();
  });

  it('counts and sums each payment information block separately', () => {
    const text = gen001(ctSpec({ payments: [ctPayment(), ctPayment({ paymentInfoId: 'PMT-0002', requestedExecutionDate: '2030-01-16', transactions: [ct({ endToEndId: 'E2E-0010', amountCents: 5 }), ct({ endToEndId: 'E2E-0011', amountCents: 7 })] })] }));
    const r = check(text);
    expect(r.counts.error).toBe(0);
    expect(r.summary.payments.map((p) => [p.id, p.transactionCount, p.total, p.totalCents])).toEqual([['PMT-0001', 3, '3846.66', 384666], ['PMT-0002', 2, '0.12', 12]]);
    expect(r.summary).toMatchObject({ paymentCount: 2, transactionCount: 5, total: '3846.78', totalCents: 384678, requestedDates: ['2030-01-15', '2030-01-16'] });
    const broken = check(edit(text, '>0.07</InstdAmt>', '>0.08</InstdAmt>'));
    expect(codes(broken).filter((c) => c.endsWith('MISMATCH'))).toEqual(['GRP_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISMATCH']);
    expect(find(broken, 'PMT_CTRL_SUM_MISMATCH').recordType).toBe('Payment Information 2');
  });

  it('does not report a sum mismatch when an amount cannot be read', () => {
    const r = check(edit(CT, '>1500.00</InstdAmt>', '>abc</InstdAmt>'));
    expect(codes(r)).toContain('VALUE_NOT_A_NUMBER');
    expect(codes(r).filter((c) => c.endsWith('CTRL_SUM_MISMATCH'))).toEqual([]);
  });
});

describe('summary', () => {
  it('describes a credit transfer file', () => {
    const s = check(CT).summary;
    expect(s).toMatchObject({
      message: 'pain.001',
      version: 'pain.001.001.09',
      kind: 'Credit transfer',
      messageId: 'MSG-0001',
      created: '2030-01-14T09:30:00',
      initiatingParty: 'Example Company GmbH',
      paymentCount: 1,
      transactionCount: 3,
      total: '3846.66',
      totalCents: 384666,
      currencies: ['EUR'],
      requestedDates: ['2030-01-15'],
      ownParties: [{ name: 'Example Company GmbH', iban: SAMPLE_IBANS.own }],
      localInstrument: '',
      creditorIds: [],
    });
  });

  it('describes a direct debit file', () => {
    const s = check(DD).summary;
    expect(s).toMatchObject({ message: 'pain.008', version: 'pain.008.001.08', kind: 'Direct debit', transactionCount: 2, total: '79.40', localInstrument: 'CORE', creditorIds: [SAMPLE_CREDITOR_ID] });
    expect(s.payments[0]).toMatchObject({ id: 'PMT-0001', requestedDate: '2030-01-22', sequenceType: 'RCUR', ownName: 'Example Sports Club' });
  });

  it('is filled with empty values for a file that is not a payment file', () => {
    const r = check('<html/>');
    expect(r.summary).toMatchObject({ message: null, version: '', kind: '', transactionCount: 0, total: '0.00', payments: [] });
  });
});

describe('parse', () => {
  it('reads a file that uses a namespace prefix', () => {
    const prefixed = CT.replace('<Document xmlns=', '<ns2:Document xmlns:ns2=').replace('</Document>', '</ns2:Document>').replace(/<(\/?)(?!ns2:|\?)([A-Za-z])/g, '<$1ns2:$2');
    const parsed = parseSepa(prefixed);
    expect(parsed).toMatchObject({ message: 'pain.001', schemaId: 'pain.001.001.09', transactionCount: 3 });
    expect(codes(check(prefixed))).toEqual(['NOT_CHECKED_OFFLINE']);
  });

  it('reads both date forms and both BIC element names', () => {
    const v09 = parseSepa(CT);
    const v03 = parseSepa(CT03);
    for (const p of [v09, v03]) {
      expect(p.payments[0]).toMatchObject({ requestedDate: '2030-01-15', requestedDateHasTime: false, id: 'PMT-0001', method: 'TRF', nbOfTxs: '3', ctrlSum: '3846.66' });
      expect(p.payments[0]!.ownParty).toEqual({ name: 'Example Company GmbH', iban: SAMPLE_IBANS.own, bic: 'EXMPDEM0XXX', country: null });
      expect(p.payments[0]!.transactions[0]).toMatchObject({ endToEndId: 'E2E-0001', amountText: '1500.00', amountCents: 150000, currency: 'EUR', remittance: 'Invoice 1001', index: 1 });
      expect(p.payments[0]!.transactions[0]!.counterparty).toMatchObject({ name: 'Alex Example', iban: SAMPLE_IBANS.de1, bic: 'EXMPDEM0' });
      expect(p.payments[0]!.transactions[1]!.counterparty.bic).toBeNull();
    }
    const withTime = parseSepa(edit(CT, '<Dt>2030-01-15</Dt>', '<DtTm>2030-01-15T10:00:00</DtTm>'));
    expect(withTime.payments[0]).toMatchObject({ requestedDate: '2030-01-15', requestedDateHasTime: true });
    expect(codes(check(edit(CT, '<Dt>2030-01-15</Dt>', '<DtTm>2030-01-15T10:00:00</DtTm>')))).toEqual(['NOT_CHECKED_OFFLINE']);
  });

  it('reads the direct debit fields', () => {
    const p = parseSepa(DD);
    expect(p).toMatchObject({ message: 'pain.008', schemaId: 'pain.008.001.08', transactionCount: 2 });
    expect(p.groupHeader).toMatchObject({ msgId: 'MSG-0001', nbOfTxs: '2', ctrlSum: '79.40', initiatingPartyName: 'Example Sports Club' });
    expect(p.payments[0]!.paymentType).toMatchObject({ serviceLevel: 'SEPA', localInstrument: 'CORE', sequenceType: 'RCUR' });
    expect(p.payments[0]!.creditorSchemeId).toMatchObject({ id: SAMPLE_CREDITOR_ID, schemeName: 'SEPA' });
    expect(p.payments[0]!.transactions[0]!.mandate).toEqual({ mandateId: 'MANDATE-0001', dateOfSignature: '2029-03-01', amendmentIndicator: null, hasAmendmentDetails: false });
  });

  it('recognises other documents without throwing', () => {
    expect(find(check('<html><body>hello</body></html>'), 'NOT_A_PAYMENT_INITIATION').message).toContain('<html>');
    const camt = '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt/></Document>';
    expect(find(check(camt), 'NOT_A_PAYMENT_INITIATION').message).toContain('camt.053.001.08');
    expect(parseSepa(camt)).toMatchObject({ message: null, schemaId: null, messageIdentifier: 'camt.053.001.08' });
    expect(find(check('<Document><Foo/></Document>'), 'NOT_A_PAYMENT_INITIATION').severity).toBe('error');
    const noNs = check(edit(CT, ' xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"', ''));
    expect(noNs.summary.transactionCount).toBe(3);
  });

  it('still checks content when the version is not supported', () => {
    const v11 = edit(edit(CT, 'pain.001.001.09', 'pain.001.001.11'), '>1500.00</InstdAmt>', '>1600.00</InstdAmt>');
    const r = check(v11);
    expect(codes(r)).toEqual(expect.arrayContaining(['VERSION_NOT_SUPPORTED', 'GRP_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISMATCH']));
    expect(r.summary.version).toBe('pain.001.001.11');
    const variant = check(edit(DD, 'pain.008.001.08', 'pain.008.003.02'));
    expect(find(variant, 'VERSION_NOT_SUPPORTED').value).toBe('pain.008.003.02');
    expect(variant.findings.filter((f) => f.basis === 'iso-schema')).toEqual([]);
    expect(codes(check(edit(edit(DD, 'pain.008.001.08', 'pain.008.003.02'), '<PmtMtd>DD</PmtMtd>', '<PmtMtd>TRF</PmtMtd>')))).toContain('PAYMENT_METHOD');
  });

  it('turns XML problems into findings and keeps going', () => {
    const cut = CT.slice(0, CT.indexOf('<CdtTrfTxInf>', CT.indexOf('<CdtTrfTxInf>') + 1));
    const r = check(cut);
    expect(find(r, 'XML_UNCLOSED_TAG')).toMatchObject({ severity: 'error', basis: 'iso-schema' });
    expect(r.summary.transactionCount).toBe(1);
    expect(codes(r)).toContain('GRP_NB_OF_TXS_MISMATCH');
    const amp = check(edit(CT, 'Alex Example', 'Alex & Example'));
    expect(find(amp, 'XML_BARE_AMPERSAND').fix).toBe('Write &amp; instead of &.');
    const doctype = check(`<!DOCTYPE x [<!ENTITY a "b">]>${CT}`);
    expect(codes(doctype)).toEqual(['XML_DOCTYPE']);
    expect(doctype.noErrors).toBe(false);
  });

  it('accepts an already parsed file', () => {
    const parsed = parseSepa(CT);
    expect(validateSepa(parsed, { today: { year: 2030, month: 1, day: 14 } }).counts).toEqual({ error: 0, warning: 0, info: 1 });
  });
});

describe('malformed and hostile input', () => {
  it('never throws', () => {
    const inputs = [
      '', ' ', 'not xml', '<', '<Document', '<Document/>', '<Document></Document>', '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"/>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn/></Document>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08"><CstmrDrctDbtInitn><PmtInf/><PmtInf><DrctDbtTxInf/></PmtInf></CstmrDrctDbtInitn></Document>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrDrctDbtInitn/></Document>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08"><CstmrCdtTrfInitn><GrpHdr><NbOfTxs>x</NbOfTxs></GrpHdr></CstmrCdtTrfInitn></Document>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn><PmtInf><CdtTrfTxInf><Amt><InstdAmt Ccy="">NaN</InstdAmt></Amt><CdtrAcct><Id><IBAN/></Id></CdtrAcct></CdtTrfTxInf></PmtInf></CstmrCdtTrfInitn></Document>',
      '1,ACME,000-001\n7,999-999', '101 123456789 1234567890', '%PDF-1.7\n%âãÏÓ', 'PK\u0003\u0004', '{"json": true}', '\u0000\u0000\u0000', '﻿', '<?xml version="1.0"?>',
      `<a>${'&amp;'.repeat(10000)}</a>`,
    ];
    for (const text of inputs) {
      expect(() => parseSepa(text)).not.toThrow();
      const r = validateSepa(text, { today: { year: 2030, month: 1, day: 14 } });
      expect(r.findings.length).toBeGreaterThan(0);
      expect(typeof r.verdict).toBe('string');
    }
    // @ts-expect-error: wrong type on purpose
    expect(() => validateSepa(undefined)).not.toThrow();
    // @ts-expect-error: wrong type on purpose
    expect(validateSepa(12345).noErrors).toBe(false);
  });

  it('never throws on random damage to a valid file', () => {
    let seed = 7;
    const rand = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const alphabet = '<>/&;"\'= \n-Aé0';
    for (const base of [CT, DD, CT03, DD02]) {
      for (let k = 0; k < 400; k++) {
        const chars = [...base];
        const edits = 1 + Math.floor(rand() * 6);
        for (let e = 0; e < edits; e++) {
          const at = Math.floor(rand() * chars.length);
          const mode = Math.floor(rand() * 4);
          if (mode === 0) chars.splice(at, 1 + Math.floor(rand() * 40));
          else if (mode === 1) chars.splice(at, 0, alphabet[Math.floor(rand() * alphabet.length)]!);
          else if (mode === 2) chars[at] = alphabet[Math.floor(rand() * alphabet.length)]!;
          else chars.splice(at, 0, ...chars.slice(at, at + Math.floor(rand() * 200)));
        }
        const text = chars.join('');
        expect(() => validateSepa(text, { today: { year: 2030, month: 1, day: 14 } })).not.toThrow();
      }
    }
  });

  it('refuses a file over the size limit instead of reading it', () => {
    const r = validateSepa(CT, { xml: { maxLength: 100 } });
    expect(codes(r)).toEqual(['XML_TOO_LARGE']);
  });

  it('does not let file content break the finding text', () => {
    const r = check(edit(CT, '<Nm>Alex Example</Nm>', '<Nm>&lt;script&gt;alert(1)&lt;/script&gt; =HYPERLINK("x")</Nm>'));
    const f = find(r, 'TEXT_CHARACTERS');
    expect(f.value).toBe('<script>alert(1)</script> =HYPERLINK("x")');
    expect(r.counts.error).toBe(0);
  });
});
