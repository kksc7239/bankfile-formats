import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/csv/csv.js';
import {
  PAIN001_V03_TO_V09_CHANGES,
  PAIN001_V03_TO_V09_LIMITS,
  SEPA_CSV_COLUMNS,
  SEPA_SCHEMAS,
  convertPain001V03ToV09,
  generatePain001,
  generatePain008,
  orderBySchema,
  parseSepa,
  readXml,
  sepaRowToCsvCells,
  sepaToRows,
  validatePain001Spec,
  validatePain008Spec,
  writeXml,
  xmlChild,
  type Pain001Version,
  type Pain008Version,
} from '../src/sepa/index.js';
import {
  SAMPLE_BICS,
  SAMPLE_CREDITOR_ID,
  SAMPLE_IBANS,
  samplePain001,
  samplePain001Csv,
  samplePain001V03,
  samplePain001WithErrors,
  samplePain008,
  samplePain008Csv,
  samplePain008WithErrors,
} from '../src/sepa/samples.js';
import { check, codes, ct, ctPayment, ctSpec, dd, ddPayment, ddSpec, edit, find, gen001, gen008, SEPA_TODAY } from './sepa-helpers.js';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/sepa/${name}`, import.meta.url), 'utf8');
const errorPaths = (errors: { path: string }[]): string[] => errors.map((e) => e.path);

describe('generate -> validate round trip', () => {
  for (const version of ['pain.001.001.09', 'pain.001.001.03'] as Pain001Version[]) {
    it(`${version}: output passes the validator with zero errors and zero warnings beyond the version note`, () => {
      const text = gen001(ctSpec({ version }));
      const r = check(text);
      expect(r.counts.error).toBe(0);
      expect(codes(r).filter((c) => c !== 'LEGACY_VERSION' && c !== 'NOT_CHECKED_OFFLINE')).toEqual([]);
      expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:' + version + '">\n  <CstmrCdtTrfInitn>')).toBe(true);
      expect(text.endsWith('</Document>\n')).toBe(true);
    });
  }
  for (const version of ['pain.008.001.08', 'pain.008.001.02'] as Pain008Version[]) {
    it(`${version}: output passes the validator with zero errors`, () => {
      const text = gen008(ddSpec({ version }));
      const r = check(text);
      expect(r.counts.error).toBe(0);
      expect(codes(r).filter((c) => c !== 'LEGACY_VERSION' && c !== 'NOT_CHECKED_OFFLINE')).toEqual([]);
      expect(text).toContain(`<Document xmlns="urn:iso:std:iso:20022:tech:xsd:${version}">\n  <CstmrDrctDbtInitn>`);
    });
  }

  it('uses every optional feature and still validates, in all four versions', () => {
    const address = { streetName: 'Example Street', buildingNumber: '12a', postCode: '10115', townName: 'Berlin', country: 'DE' };
    const lines = { addressLines: ['Example Street 12a', '10115 Berlin'], country: 'DE' };
    for (const version of ['pain.001.001.09', 'pain.001.001.03'] as Pain001Version[]) {
      const text = gen001(
        ctSpec({
          version,
          payments: [
            ctPayment({
              batchBooking: true,
              categoryPurpose: 'SALA',
              debtorAddress: address,
              transactions: [
                ct({ instructionId: 'INSTR-1', creditorAddress: address, purposeCode: 'SALA' }),
                ct({ endToEndId: 'E2E-0002', creditorBic: undefined, creditorAddress: { townName: 'Paris', country: 'FR', addressLines: ['1 rue Exemple'] }, remittance: undefined, structuredReference: 'RF18539007547034' }),
                ct({ endToEndId: 'E2E-0003', remittance: undefined, structuredReference: 'INV-2030-17' }),
              ],
            }),
            ctPayment({ paymentInfoId: 'PMT-0002', batchBooking: false, debtorBic: undefined, requestedExecutionDate: '2030-01-16', transactions: [ct({ endToEndId: 'NOTPROVIDED', remittance: undefined })] }),
          ],
        }),
      );
      const r = check(text);
      expect(r.counts.error, version).toBe(0);
      expect(codes(r).filter((c) => !['LEGACY_VERSION', 'NOT_CHECKED_OFFLINE'].includes(c)), version).toEqual([]);
      expect(text).toContain('<Issr>ISO</Issr>');
      expect(text.match(/<Issr>/g)).toHaveLength(1);
      expect(text).toContain('<BtchBookg>false</BtchBookg>');
      expect(text).toContain('<Id>NOTPROVIDED</Id>');
    }
    for (const version of ['pain.008.001.08', 'pain.008.001.02'] as Pain008Version[]) {
      for (const localInstrument of ['CORE', 'B2B']) {
        const text = gen008(
          ddSpec({
            version,
            localInstrument,
            payments: [
              ddPayment({ batchBooking: true, categoryPurpose: 'SUPP', creditorAddress: address, transactions: [dd({ instructionId: 'INSTR-1', debtorAddress: address, purposeCode: 'OTHR' }), dd({ endToEndId: 'E2E-0002', debtorBic: undefined, debtorAddress: lines, remittance: undefined, structuredReference: 'RF18539007547034' })] }),
              ddPayment({ paymentInfoId: 'PMT-0002', sequenceType: 'FRST', creditorBic: undefined, transactions: [dd({ endToEndId: 'E2E-0003', mandateId: 'MANDATE-0003' })] }),
              ddPayment({ paymentInfoId: 'PMT-0003', sequenceType: 'OOFF', transactions: [dd({ endToEndId: 'E2E-0004', mandateId: 'MANDATE-0004' })] }),
              ddPayment({ paymentInfoId: 'PMT-0004', sequenceType: 'FNAL', transactions: [dd({ endToEndId: 'E2E-0005', mandateId: 'MANDATE-0005' })] }),
            ],
          }),
        );
        const r = check(text);
        expect(r.counts.error, `${version} ${localInstrument}`).toBe(0);
        expect(codes(r).filter((c) => !['LEGACY_VERSION', 'NOT_CHECKED_OFFLINE', 'ADDRESS_UNSTRUCTURED'].includes(c)), version).toEqual([]);
        expect(r.summary.localInstrument).toBe(localInstrument);
      }
    }
  });

  it('writes the version-specific element names', () => {
    const v09 = gen001();
    const v03 = gen001(ctSpec({ version: 'pain.001.001.03' }));
    expect(v09).toContain('<BICFI>EXMPDEM0XXX</BICFI>');
    expect(v09).not.toContain('<BIC>');
    expect(v09).toMatch(/<ReqdExctnDt>\n\s+<Dt>2030-01-15<\/Dt>\n\s+<\/ReqdExctnDt>/);
    expect(v03).toContain('<BIC>EXMPDEM0XXX</BIC>');
    expect(v03).not.toContain('BICFI');
    expect(v03).toContain('<ReqdExctnDt>2030-01-15</ReqdExctnDt>');
    expect(gen008()).toContain('<ReqdColltnDt>2030-01-22</ReqdColltnDt>');
    expect(gen008(ddSpec({ version: 'pain.008.001.02' }))).toContain('<BIC>EXMPDEM0</BIC>');
  });

  it('computes counts and control sums at both levels', () => {
    const text = gen001(ctSpec({ payments: [ctPayment(), ctPayment({ paymentInfoId: 'PMT-0002', transactions: [ct({ endToEndId: 'X1', amountCents: 1 }), ct({ endToEndId: 'X2', amountCents: 2 })] })] }));
    const p = parseSepa(text);
    expect(p.groupHeader).toMatchObject({ nbOfTxs: '5', ctrlSum: '3846.69' });
    expect(p.payments.map((x) => [x.nbOfTxs, x.ctrlSum])).toEqual([['3', '3846.66'], ['2', '0.03']]);
  });

  it('escapes everything it writes', () => {
    const nasty = `A & B <Ltd> "quoted" 'single' ]]> </Nm><Evil/>`;
    const text = gen001(ctSpec({ initiatingPartyName: nasty, payments: [ctPayment({ debtorName: nasty, transactions: [ct({ creditorName: nasty, remittance: `<!-- ${nasty} --><![CDATA[x]]>&#x41;&amp;` })] })] }));
    expect(text).not.toContain('<Evil/>');
    expect(text).toContain('A &amp; B &lt;Ltd&gt; &quot;quoted&quot; &apos;single&apos; ]]&gt; &lt;/Nm&gt;&lt;Evil/&gt;');
    const doc = readXml(text);
    expect(doc.problems).toEqual([]);
    const p = parseSepa(text);
    expect(p.groupHeader!.initiatingPartyName).toBe(nasty);
    expect(p.payments[0]!.transactions[0]!.counterparty.name).toBe(nasty);
    expect(p.payments[0]!.transactions[0]!.remittance).toBe(`<!-- ${nasty} --><![CDATA[x]]>&#x41;&amp;`);
    expect(p.transactionCount).toBe(1);
    expect(check(text).counts.error).toBe(0);
  });

  it('honours the writing options', () => {
    const crlf = generatePain001(ctSpec(), { lineEnding: 'CRLF', indent: '\t' });
    expect(crlf.ok && crlf.text.includes('\r\n\t<CstmrCdtTrfInitn>\r\n\t\t<GrpHdr>')).toBe(true);
    expect(crlf.ok && check(crlf.text).counts.error).toBe(0);
    const bare = generatePain001(ctSpec(), { declaration: false });
    expect(bare.ok && bare.text.startsWith('<Document ')).toBe(true);
  });

  it('puts children in schema order whatever order they are given in', () => {
    const { node, unknown } = orderBySchema(
      { name: 'Document', children: [{ name: 'CstmrCdtTrfInitn', children: [{ name: 'PmtInf', children: [{ name: 'CdtTrfTxInf', text: 'x' }, { name: 'PmtMtd', text: 'TRF' }, { name: 'PmtInfId', text: '1' }] }, { name: 'GrpHdr', children: [{ name: 'CreDtTm', text: 't' }, { name: 'MsgId', text: 'm' }] }] }] },
      'pain.001.001.09',
    );
    expect(unknown).toEqual([]);
    const text = writeXml(node, { declaration: false });
    expect(text.replace(/\s+/g, '')).toBe('<Document><CstmrCdtTrfInitn><GrpHdr><MsgId>m</MsgId><CreDtTm>t</CreDtTm></GrpHdr><PmtInf><PmtInfId>1</PmtInfId><PmtMtd>TRF</PmtMtd><CdtTrfTxInf>x</CdtTrfTxInf></PmtInf></CstmrCdtTrfInitn></Document>');
    expect(orderBySchema({ name: 'Document', children: [{ name: 'CstmrCdtTrfInitn', children: [{ name: 'Nope', text: '1' }] }] }, 'pain.001.001.09').unknown).toEqual(['Document/CstmrCdtTrfInitn/Nope']);
  });
});

describe('specification errors', () => {
  it('accepts the base specifications', () => {
    expect(validatePain001Spec(ctSpec())).toEqual([]);
    expect(validatePain008Spec(ddSpec())).toEqual([]);
  });

  it('rejects bad header values', () => {
    const r = generatePain001(ctSpec({ messageId: '', creationDateTime: '14.01.2030', initiatingPartyName: 'N'.repeat(71), payments: [] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(errorPaths(r.errors)).toEqual(['messageId', 'creationDateTime', 'initiatingPartyName', 'payments']);
    // @ts-expect-error: wrong version on purpose
    expect(errorPaths(validatePain001Spec(ctSpec({ version: 'pain.001.001.11' })))).toEqual(['version']);
    expect(errorPaths(validatePain001Spec(ctSpec({ messageId: 'MSG/' })))).toEqual(['messageId']);
    expect(errorPaths(validatePain001Spec(ctSpec({ messageId: 'MSG_1' })))).toEqual(['messageId']);
    expect(errorPaths(validatePain001Spec(ctSpec({ messageId: 'X'.repeat(36) })))).toEqual(['messageId']);
  });

  it('rejects bad payment and transaction values, with the path of each', () => {
    const errors = validatePain001Spec(
      ctSpec({
        payments: [
          ctPayment({
            paymentInfoId: 'PMT//1',
            requestedExecutionDate: '2030-02-30',
            debtorName: ' ',
            debtorIban: 'DE00999999990000001234',
            debtorBic: 'NOTABIC',
            categoryPurpose: 'TOOLONG',
            transactions: [
              ct({ endToEndId: '', amountCents: 0, creditorName: 'A\nB', creditorIban: SAMPLE_IBANS.de1.toLowerCase(), creditorBic: 'XX', remittance: 'R'.repeat(141), purposeCode: 'ab-c' }),
              ct({ amountCents: 100_000_000_000, creditorIban: SAMPLE_IBANS.de1.slice(1), structuredReference: 'REF', creditorAddress: { streetName: 'S', country: 'de' } }),
              ct({ amountCents: 1.5, creditorIban: '' }),
            ],
          }),
          ctPayment({ paymentInfoId: 'PMT//1', transactions: [] }),
        ],
      }),
    );
    expect(errorPaths(errors)).toEqual([
      'payments[0].paymentInfoId',
      'payments[0].requestedExecutionDate',
      'payments[0].debtorName',
      'payments[0].debtorIban',
      'payments[0].debtorBic',
      'payments[0].categoryPurpose',
      'payments[0].transactions[0].endToEndId',
      'payments[0].transactions[0].amountCents',
      'payments[0].transactions[0].creditorName',
      'payments[0].transactions[0].creditorIban',
      'payments[0].transactions[0].creditorBic',
      'payments[0].transactions[0].remittance',
      'payments[0].transactions[0].purposeCode',
      'payments[0].transactions[1].amountCents',
      'payments[0].transactions[1].creditorIban',
      'payments[0].transactions[1].creditorAddress.country',
      'payments[0].transactions[1].creditorAddress',
      'payments[0].transactions[1].structuredReference',
      'payments[0].transactions[2].amountCents',
      'payments[0].transactions[2].creditorIban',
      'payments[1].paymentInfoId',
      'payments[1].paymentInfoId',
      'payments[1].transactions',
    ]);
  });

  it('rejects bad direct debit values', () => {
    const errors = validatePain008Spec(
      ddSpec({
        localInstrument: 'COR1',
        creditorId: `${SAMPLE_CREDITOR_ID.slice(0, 2)}00${SAMPLE_CREDITOR_ID.slice(4)}`,
        payments: [ddPayment({ sequenceType: 'RPRE', collectionDate: '', creditorIban: 'X', transactions: [dd({ mandateId: '', mandateDate: '01.03.2029', debtorName: '', debtorIban: `${SAMPLE_IBANS.fr}0` })] })],
      }),
    );
    expect(errorPaths(errors)).toEqual([
      'localInstrument',
      'creditorId',
      'payments[0].sequenceType',
      'payments[0].collectionDate',
      'payments[0].creditorIban',
      'payments[0].transactions[0].mandateId',
      'payments[0].transactions[0].mandateDate',
      'payments[0].transactions[0].debtorName',
      'payments[0].transactions[0].debtorIban',
    ]);
    expect(errorPaths(validatePain008Spec(ddSpec({ creditorId: '' })))).toEqual(['creditorId']);
    expect(errorPaths(validatePain008Spec(ddSpec({ creditorId: 'CLUB' })))).toEqual(['creditorId']);
    const r = generatePain008(ddSpec({ creditorId: 'CLUB' }));
    expect(r.ok).toBe(false);
  });

  it('applies the stricter BIC pattern of the 2009 schema only to the 2009 version', () => {
    const digitsInBankCode = 'EX12DEM0';
    expect(validatePain001Spec(ctSpec({ payments: [ctPayment({ debtorBic: digitsInBankCode })] }))).toEqual([]);
    expect(errorPaths(validatePain001Spec(ctSpec({ version: 'pain.001.001.03', payments: [ctPayment({ debtorBic: digitsInBankCode })] })))).toEqual(['payments[0].debtorBic']);
    expect(check(gen001(ctSpec({ payments: [ctPayment({ debtorBic: digitsInBankCode })] }))).counts.error).toBe(0);
  });
});

describe('pain.001 version converter (.03 -> .09)', () => {
  it('converts the sample to exactly what the generator writes for the 2019 version', () => {
    const result = convertPain001V03ToV09(samplePain001V03(), { validate: { today: SEPA_TODAY } });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.text).toBe(samplePain001());
    expect(result.changes.map((c) => [c.code, c.count])).toEqual([['NAMESPACE', 1], ['BIC_TO_BICFI', 4], ['EXECUTION_DATE_WRAPPED', 1]]);
    expect(result.changes[1]!.examples[0]).toBe('Document/CstmrCdtTrfInitn/PmtInf/DbtrAgt/FinInstnId/BIC');
    expect(result.notCarriedOver).toEqual([]);
    expect(result.validation!.counts).toEqual({ error: 0, warning: 0, info: 1 });
  });

  const V03_RICH = (() => {
    let text = gen001(ctSpec({ version: 'pain.001.001.03', payments: [ctPayment({ debtorAddress: { addressLines: ['Example Street 1', '10115 Berlin'], country: 'DE' } })] }));
    text = edit(text, '<Nm>Example Company GmbH</Nm>\n      </InitgPty>', '<Nm>Example Company GmbH</Nm>\n        <Id><OrgId><BICOrBEI>EXMPDEM0XXX</BICOrBEI></OrgId></Id>\n        <CtctDtls><Nm>Pat Contact</Nm><Othr>second floor</Othr></CtctDtls>\n      </InitgPty>');
    text = edit(text, '<PstlAdr>', '<PstlAdr>\n          <AdrTp>ADDR</AdrTp>');
    text = edit(
      text,
      '<RmtInf>\n          <Ustrd>Invoice 1001</Ustrd>\n        </RmtInf>',
      '<Tax><AdmstnZn>Zone 1</AdmstnZn></Tax>\n        <RltdRmtInf><RmtId>REM-1</RmtId><RmtLctnMtd>EMAL</RmtLctnMtd><RmtLctnElctrncAdr>remit(at)example.invalid</RmtLctnElctrncAdr></RltdRmtInf>\n' +
        '        <RmtInf><Strd><RfrdDocAmt><DuePyblAmt Ccy="EUR">1500.00</DuePyblAmt><DscntApldAmt Ccy="EUR">10.00</DscntApldAmt><TaxAmt Ccy="EUR">5.00</TaxAmt></RfrdDocAmt></Strd></RmtInf>',
    );
    return text;
  })();

  it('starts from a file that is valid against the 2009 schema', () => {
    const r = check(V03_RICH);
    expect(r.findings.filter((f) => f.basis === 'iso-schema')).toEqual([]);
  });

  it('applies every documented change and the result is valid against the 2019 schema', () => {
    const result = convertPain001V03ToV09(V03_RICH, { validate: { today: SEPA_TODAY } });
    expect(result.ok).toBe(true);
    const text = result.text!;
    expect(result.changes.map((c) => c.code)).toEqual(PAIN001_V03_TO_V09_CHANGES.map((c) => c.code));
    expect(Object.fromEntries(result.changes.map((c) => [c.code, c.count]))).toMatchObject({ NAMESPACE: 1, BICORBEI_TO_ANYBIC: 1, EXECUTION_DATE_WRAPPED: 1, ADDRESS_TYPE_WRAPPED: 1, TAX_ZONE_RENAMED: 1, REMITTANCE_LOCATION_REGROUPED: 1, REMITTANCE_AMOUNT_WRAPPED: 2 });
    expect(text).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">');
    expect(text).toContain('<AnyBIC>EXMPDEM0XXX</AnyBIC>');
    expect(text).toMatch(/<AdrTp>\s*<Cd>ADDR<\/Cd>\s*<\/AdrTp>/);
    expect(text).toContain('<AdmstnZone>Zone 1</AdmstnZone>');
    expect(text).toMatch(/<RmtLctnDtls>\s*<Mtd>EMAL<\/Mtd>\s*<ElctrncAdr>remit\(at\)example.invalid<\/ElctrncAdr>\s*<\/RmtLctnDtls>/);
    expect(text).toMatch(/<DscntApldAmt>\s*<Amt Ccy="EUR">10.00<\/Amt>\s*<\/DscntApldAmt>/);
    expect(text).toMatch(/<TaxAmt>\s*<Amt Ccy="EUR">5.00<\/Amt>\s*<\/TaxAmt>/);
    expect(text).toContain('<DuePyblAmt Ccy="EUR">1500.00</DuePyblAmt>');
    expect(text).not.toMatch(/<BIC>|BICOrBEI|AdmstnZn>|RmtLctnMtd/);
    // What could not be carried over is reported, not written somewhere invalid.
    expect(result.notCarriedOver.map((c) => [c.code, c.count])).toEqual([['CONTACT_OTHER_DROPPED', 1]]);
    expect(result.notCarriedOver[0]!.examples).toEqual(['Document/CstmrCdtTrfInitn/GrpHdr/InitgPty/CtctDtls/Othr']);
    expect(text).not.toContain('second floor');
    expect(text).toContain('<Nm>Pat Contact</Nm>');
    expect(result.validation!.findings.filter((f) => f.basis === 'iso-schema')).toEqual([]);
    expect(result.validation!.counts.error).toBe(0);
    // Counts, sums and every payment are unchanged.
    const before = parseSepa(V03_RICH);
    const after = parseSepa(text);
    expect(after.schemaId).toBe('pain.001.001.09');
    expect(sepaToRows(after)).toEqual(sepaToRows(before).map((row) => ({ ...row, line: expect.any(Number) as number })));
    expect(after.groupHeader).toMatchObject({ msgId: before.groupHeader!.msgId, nbOfTxs: before.groupHeader!.nbOfTxs, ctrlSum: before.groupHeader!.ctrlSum });
  });

  it('drops a remittance location that has no method and says so', () => {
    const text = edit(V03_RICH, '<RmtLctnMtd>EMAL</RmtLctnMtd>', '');
    const result = convertPain001V03ToV09(text, { validate: { today: SEPA_TODAY } });
    expect(result.notCarriedOver.map((c) => c.code)).toEqual(['CONTACT_OTHER_DROPPED', 'REMITTANCE_LOCATION_DROPPED']);
    expect(result.text).not.toContain('remit(at)example.invalid');
    expect(result.text).toContain('<RmtId>REM-1</RmtId>');
    expect(result.validation!.findings.filter((f) => f.basis === 'iso-schema')).toEqual([]);
  });

  it('drops elements the 2019 schema has no place for and says so', () => {
    const text = edit(samplePain001V03(), '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>TRF</PmtMtd><Bogus>1</Bogus>');
    const result = convertPain001V03ToV09(text, { validate: { today: SEPA_TODAY } });
    expect(result.ok).toBe(true);
    expect(result.notCarriedOver.map((c) => [c.code, c.examples])).toEqual([['ELEMENT_DROPPED', ['Document/CstmrCdtTrfInitn/PmtInf/Bogus']]]);
    expect(result.text).not.toContain('Bogus');
  });

  it('does not repair errors that were already in the file, and reports them', () => {
    const text = edit(samplePain001V03(), '>1500.00</InstdAmt>', '>1600.00</InstdAmt>');
    const result = convertPain001V03ToV09(text, { validate: { today: SEPA_TODAY } });
    expect(result.ok).toBe(true);
    expect(result.text).toContain('>1600.00</InstdAmt>');
    expect(result.text).toContain('<CtrlSum>14421.07</CtrlSum>');
    expect(result.validation!.findings.map((f) => f.code)).toEqual(expect.arrayContaining(['GRP_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISMATCH']));
  });

  it('keeps special characters intact and escaped', () => {
    const text = edit(samplePain001V03(), '<Nm>Alex Example</Nm>', '<Nm>Müller &amp; Söhne &lt;GmbH&gt; <![CDATA[<x>]]></Nm>');
    const result = convertPain001V03ToV09(text);
    expect(result.text).toContain('<Nm>Müller &amp; Söhne &lt;GmbH&gt; &lt;x&gt;</Nm>');
    expect(parseSepa(result.text!).payments[0]!.transactions[0]!.counterparty.name).toBe('Müller & Söhne <GmbH> <x>');
  });

  it('accepts a prefixed 2009 file and writes an unprefixed 2019 file', () => {
    const prefixed = samplePain001V03().replace('<Document xmlns=', '<p:Document xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="x y" xmlns:p=').replace('</Document>', '</p:Document>').replace(/<(\/?)(?!p:|\?)([A-Za-z])/g, '<$1p:$2');
    expect(check(prefixed).counts.error).toBe(0);
    const result = convertPain001V03ToV09(prefixed, { validate: { today: SEPA_TODAY } });
    expect(result.text).toBe(samplePain001());
  });

  it('refuses input it cannot convert, with a reason', () => {
    expect(convertPain001V03ToV09(samplePain001())).toMatchObject({ ok: false, text: null, errors: ['This file is already pain.001.001.09; there is nothing to convert.'] });
    expect(convertPain001V03ToV09(samplePain008('pain.008.001.02')).errors[0]).toContain('direct debit');
    expect(convertPain001V03ToV09(edit(samplePain001V03(), 'pain.001.001.03', 'pain.001.003.03')).errors[0]).toContain('pain.001.003.03');
    expect(convertPain001V03ToV09('').ok).toBe(false);
    expect(convertPain001V03ToV09('<html/>').errors).toEqual(['This is not a pain.001 file.']);
    expect(convertPain001V03ToV09(samplePain001V03().slice(0, 500)).errors[0]).toContain('not well-formed');
    expect(convertPain001V03ToV09(`<!DOCTYPE x>${samplePain001V03()}`).ok).toBe(false);
    // @ts-expect-error: wrong type on purpose
    expect(convertPain001V03ToV09(null).ok).toBe(false);
  });

  it('documents its changes and limits', () => {
    expect(PAIN001_V03_TO_V09_CHANGES.map((c) => c.code)).toEqual(['NAMESPACE', 'BIC_TO_BICFI', 'BICORBEI_TO_ANYBIC', 'EXECUTION_DATE_WRAPPED', 'ADDRESS_TYPE_WRAPPED', 'TAX_ZONE_RENAMED', 'REMITTANCE_LOCATION_REGROUPED', 'REMITTANCE_AMOUNT_WRAPPED']);
    expect(PAIN001_V03_TO_V09_LIMITS.map((c) => c.code)).toEqual(['CONTACT_OTHER_DROPPED', 'REMITTANCE_LOCATION_DROPPED', 'ELEMENT_DROPPED', 'ADDRESSES_NOT_RESTRUCTURED', 'NOTHING_ADDED', 'ERRORS_NOT_REPAIRED', 'LAYOUT_NOT_KEPT', 'OTHER_VARIANTS']);
    for (const c of [...PAIN001_V03_TO_V09_CHANGES, ...PAIN001_V03_TO_V09_LIMITS]) expect(c.description.length).toBeGreaterThan(30);
  });

  it('is complete: every element of the 2009 schema has a counterpart, a rename or a documented loss', () => {
    // Walk both grammars together the way the converter does and collect what has no place in 2019.
    const from = SEPA_SCHEMAS['pain.001.001.03'];
    const to = SEPA_SCHEMAS['pain.001.001.09'];
    const names = (s: typeof from, type: string): Map<string, string> => {
      const m = new Map<string, string>();
      for (const p of s.complex[type]?.p ?? []) {
        if (!Array.isArray(p) && 'any' in p) continue;
        for (const e of Array.isArray(p) ? [p] : (p as { choice: readonly (readonly [string, string, number, number])[] }).choice) m.set(e[0] as string, e[1] as string);
      }
      return m;
    };
    const renames: Record<string, string> = { BIC: 'BICFI', BICOrBEI: 'AnyBIC', AdmstnZn: 'AdmstnZone' };
    const lost = new Set<string>();
    const kindChanged = new Set<string>();
    const seen = new Set<string>();
    const walk = (a: string, b: string): void => {
      if (seen.has(`${a}>${b}`)) return;
      seen.add(`${a}>${b}`);
      const A = names(from, a);
      const B = names(to, b);
      for (const [name, typeA] of A) {
        const target = B.has(name) ? name : renames[name];
        const typeB = target ? B.get(target) : undefined;
        if (!typeB) {
          lost.add(name);
          continue;
        }
        const leafA = from.complex[typeA]?.p === undefined;
        const leafB = to.complex[typeB]?.p === undefined;
        if (leafA !== leafB) kindChanged.add(name);
        else if (!leafA) walk(typeA, typeB);
      }
    };
    walk(from.documentType, to.documentType);
    expect([...lost].sort()).toEqual(['RmtLctnElctrncAdr', 'RmtLctnMtd', 'RmtLctnPstlAdr']);
    expect([...kindChanged].sort()).toEqual(['AdrTp', 'DscntApldAmt', 'Othr', 'ReqdExctnDt', 'TaxAmt']);
  });
});

describe('table and CSV export', () => {
  it('gives one row per transaction', () => {
    const rows = sepaToRows(parseSepa(samplePain001()));
    expect(rows).toHaveLength(8);
    expect(rows[0]).toEqual({
      line: expect.any(Number) as number,
      paymentIndex: 1,
      paymentInfoId: 'SAMPLE-20300114-0001-1',
      requestedDate: '2030-01-15',
      ownName: 'Example Company GmbH',
      ownIban: SAMPLE_IBANS.own,
      name: 'Alex Example',
      iban: SAMPLE_IBANS.de1,
      bic: SAMPLE_BICS.de,
      amountCents: 150000,
      amountText: '1500.00',
      currency: 'EUR',
      direction: 'credit',
      endToEndId: 'SAL-2030-01-0001',
      remittance: 'Salary January 2030',
      purpose: '',
      mandateId: '',
      mandateDate: '',
      sequenceType: '',
      creditorId: '',
    });
    expect(rows[0]!.line).toBe(samplePain001().split('\n').findIndex((l) => l.includes('<CdtTrfTxInf>')) + 1);
    expect(rows.reduce((sum, r) => sum + (r.amountCents ?? 0), 0)).toBe(1442107);
  });

  it('carries the mandate fields of a direct debit', () => {
    const rows = sepaToRows(parseSepa(samplePain008()));
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.sequenceType)).toEqual(['FRST', 'FRST', 'RCUR', 'RCUR', 'RCUR', 'RCUR']);
    expect(rows[0]).toMatchObject({ direction: 'debit', mandateId: 'MANDATE-0003', mandateDate: '2026-10-20', creditorId: SAMPLE_CREDITOR_ID, ownName: 'Example Sports Club', requestedDate: '2030-01-22' });
    expect(rows[0]!.bic).toBe('');
  });

  it('writes CSV cells in column order, with optional IBAN masking', () => {
    const row = sepaToRows(parseSepa(samplePain008()))[2]!;
    const cells = sepaRowToCsvCells(row, false);
    expect(cells).toHaveLength(SEPA_CSV_COLUMNS.length);
    expect(Object.fromEntries(SEPA_CSV_COLUMNS.map((c, i) => [c, cells[i]]))).toMatchObject({ 'Requested Date': '2030-01-22', Name: 'Alex Example', IBAN: SAMPLE_IBANS.de1, Amount: '49.90', Currency: 'EUR', Direction: 'debit', 'Mandate Id': 'MANDATE-0001', 'Sequence Type': 'RCUR' });
    const masked = sepaRowToCsvCells(row, true);
    expect(masked[5]).toBe(`${SAMPLE_IBANS.de1.slice(0, 4)}${'*'.repeat(SAMPLE_IBANS.de1.length - 8)}${SAMPLE_IBANS.de1.slice(-4)}`);
    expect(masked[3]).toMatch(/^DE\d\d\*+1234$/);
    expect(masked.join('|')).not.toContain(SAMPLE_IBANS.de1);
    expect(masked.join('|')).not.toContain(SAMPLE_IBANS.own);
  });

  it('neutralises formulas when the rows go through toCsv', () => {
    const text = gen001(ctSpec({ payments: [ctPayment({ transactions: [ct({ creditorName: '=HYPERLINK("http://example.invalid","x")', remittance: '+SUM(1,2)', endToEndId: '-1+1' }), ct({ endToEndId: 'E2', creditorName: '@cmd', remittance: 'plain, with comma' })] })] }));
    const rows = sepaToRows(parseSepa(text));
    const csv = toCsv([[...SEPA_CSV_COLUMNS], ...rows.map((r) => sepaRowToCsvCells(r, false))]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://example.invalid"",""x"")"`);
    expect(lines[1]).toContain(`"'+SUM(1,2)"`);
    expect(lines[1]).toContain(`'-1+1`);
    expect(lines[2]).toContain(`'@cmd`);
    expect(lines[2]).toContain('"plain, with comma"');
  });

  it('keeps the amount text when the amount is not whole cents', () => {
    const rows = sepaToRows(parseSepa(edit(gen001(), '>1500.00</InstdAmt>', '>1500.005</InstdAmt>')));
    expect(rows[0]).toMatchObject({ amountCents: null, amountText: '1500.005' });
    expect(sepaRowToCsvCells(rows[0]!, false)[7]).toBe('1500.005');
    expect(sepaToRows(parseSepa('<html/>'))).toEqual([]);
  });
});

describe('samples', () => {
  it('clean samples have no errors and no warnings', () => {
    for (const text of [samplePain001(), samplePain008()]) {
      const r = check(text);
      expect(r.counts).toEqual({ error: 0, warning: 0, info: 1 });
    }
    expect(check(samplePain001V03()).counts).toEqual({ error: 0, warning: 1, info: 1 });
    expect(check(samplePain008('pain.008.001.02')).counts).toEqual({ error: 0, warning: 1, info: 1 });
  });

  it('match the committed fixtures byte for byte', () => {
    expect(samplePain001()).toBe(fixture('sample-pain.001.001.09.xml'));
    expect(samplePain001V03()).toBe(fixture('sample-pain.001.001.03.xml'));
    expect(samplePain008()).toBe(fixture('sample-pain.008.001.08.xml'));
    expect(samplePain008('pain.008.001.02')).toBe(fixture('sample-pain.008.001.02.xml'));
  });

  it('the credit transfer sample with errors has exactly the planted problems', () => {
    const r = check(samplePain001WithErrors());
    expect(codes(r)).toEqual(['GRP_CTRL_SUM_MISMATCH', 'PMT_CTRL_SUM_MISMATCH', 'IBAN_CHECKSUM', 'UNKNOWN_ELEMENT', 'REQUESTED_DATE_WEEKEND', 'NOT_CHECKED_OFFLINE']);
    expect(find(r, 'IBAN_CHECKSUM').recordType).toBe('Payment Information 1, transaction 2');
    expect(find(r, 'UNKNOWN_ELEMENT').message).toContain('<BICFI>');
  });

  it('the direct debit sample with errors has exactly the planted problems', () => {
    const r = check(samplePain008WithErrors());
    expect(codes(r)).toEqual(['GRP_NB_OF_TXS_MISMATCH', 'CREDITOR_ID_CHECK_DIGITS', 'VALUE_NOT_ALLOWED', 'MANDATE_DATE_MISSING', 'NOT_CHECKED_OFFLINE']);
    expect(find(r, 'VALUE_NOT_ALLOWED').value).toBe('RECURRING');
  });

  it('use invented identifiers only', () => {
    expect(SAMPLE_CREDITOR_ID).toMatch(/^DE\d\dZZZ00000012345$/);
    expect(SAMPLE_CREDITOR_ID).not.toBe('DE98ZZZ09999999999');
    for (const iban of Object.values(SAMPLE_IBANS)) expect(iban).toMatch(/999|TEST/);
    for (const bic of Object.values(SAMPLE_BICS)) expect(bic).toMatch(/^EXMP/);
    expect(samplePain001Csv().split('\r\n')[0]).toBe('Name,IBAN,BIC,Amount,Reference,End To End Id');
    expect(samplePain008Csv().split('\r\n')[0]).toBe('Name,IBAN,Amount,Mandate Id,Mandate Date,Sequence Type,Reference,End To End Id');
  });
});

describe('large input', () => {
  it('generates, validates and tabulates 20,000 transactions quickly', () => {
    const txs = Array.from({ length: 20_000 }, (_, i) => ct({ endToEndId: `E2E-${i}`, amountCents: 1 + (i % 997), creditorName: `Payee ${i}`, remittance: `Invoice ${i}` }));
    const started = Date.now();
    const text = gen001(ctSpec({ payments: [ctPayment({ transactions: txs })] }));
    const generated = Date.now();
    const r = check(text);
    const validated = Date.now();
    const rows = sepaToRows(parseSepa(text));
    const done = Date.now();
    expect(r.counts.error).toBe(0);
    expect(r.summary.transactionCount).toBe(20_000);
    expect(r.summary.totalCents).toBe(txs.reduce((s, t) => s + t.amountCents, 0));
    expect(rows).toHaveLength(20_000);
    expect(rows[19_999]!.endToEndId).toBe('E2E-19999');
    expect(text.length).toBeGreaterThan(8_000_000);
    expect(generated - started).toBeLessThan(5000);
    expect(validated - generated).toBeLessThan(5000);
    expect(done - validated).toBeLessThan(5000);
  });

  it('reports a systematic error in a large file without producing a finding per row', () => {
    const txs = Array.from({ length: 5000 }, (_, i) => dd({ endToEndId: `E2E_${i}`, mandateId: `M-${i}` }));
    let text = gen008(ddSpec({ payments: [ddPayment({ transactions: txs.map((t) => ({ ...t, endToEndId: t.endToEndId.replace('_', '-') })) })] }));
    text = text.replace(/<EndToEndId>E2E-/g, '<EndToEndId>E2E_');
    const started = Date.now();
    const r = check(text);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(r.counts.error).toBe(5000);
    expect(r.findings.length).toBeLessThan(110);
    expect(xmlChild(parseSepa(text).xml.root, 'CstmrDrctDbtInitn')).not.toBeNull();
  });

  it('converts a large 2009 file', () => {
    const txs = Array.from({ length: 5000 }, (_, i) => ct({ endToEndId: `E2E-${i}` }));
    const v03 = gen001(ctSpec({ version: 'pain.001.001.03', payments: [ctPayment({ transactions: txs })] }));
    const started = Date.now();
    const result = convertPain001V03ToV09(v03, { validate: { today: SEPA_TODAY } });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.text).toBe(gen001(ctSpec({ payments: [ctPayment({ transactions: txs })] })));
    expect(result.changes.find((c) => c.code === 'BIC_TO_BICFI')!.count).toBe(5001);
  });
});
