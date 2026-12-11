import { describe, expect, it } from 'vitest';
import {
  IBAN_LENGTHS,
  PAIN001_NON_CORE_ELEMENTS,
  SEPA_IBAN_COUNTRIES,
  SEPA_SCHEMAS,
  SEPA_SCHEMA_IDS,
  SEPA_SEQUENCE_TYPES,
  SEPA_USAGE_RULES,
  buildCreditorId,
  buildRfReference,
  checkCreditorId,
  checkIban,
  computeCreditorIdCheckDigits,
  computeIbanCheckDigits,
  firstNonSepaCharacter,
  formatIbanGroups,
  formatScaled,
  formatSepaAmount,
  getSepaLocalInstrument,
  getSepaSequenceType,
  isAnyParticle,
  isBicFormat,
  isChoiceParticle,
  isSepaBasicText,
  isSepaIbanCountry,
  isValidIban,
  isValidRfReference,
  looksLikeRfReference,
  maskIban,
  mod97,
  nonSepaCharacters,
  normaliseIban,
  parseDecimal,
  parseXsdDate,
  parseXsdDateTime,
  scaledToCents,
  schemaElementNames,
  sepaElementLabel,
  sepaFieldLabel,
  sepaIdentifierProblems,
  sepaMessageIdentifierFromNamespace,
  sepaRecordLabel,
  sepaSchemaRows,
  sepaUsageRules,
  toSepaText,
  type SchemaElementDef,
  type SepaSchemaId,
} from '../src/sepa/index.js';

function children(id: SepaSchemaId, type: string): string[] {
  const out: string[] = [];
  for (const p of SEPA_SCHEMAS[id].complex[type]!.p ?? []) {
    if (isAnyParticle(p)) out.push('*');
    else if (isChoiceParticle(p)) out.push(`(${p.choice.map((e) => e[0]).join('|')})`);
    else out.push(p[0]);
  }
  return out;
}

function childDef(id: SepaSchemaId, type: string, name: string): SchemaElementDef {
  for (const p of SEPA_SCHEMAS[id].complex[type]!.p ?? []) {
    if (isAnyParticle(p)) continue;
    for (const e of isChoiceParticle(p) ? p.choice : [p]) if (e[0] === name) return e;
  }
  throw new Error(`${type} has no ${name}`);
}

describe('schema tables (extracted from the official XSDs)', () => {
  it('has the four supported versions with their namespaces and root elements', () => {
    expect(SEPA_SCHEMA_IDS).toEqual(['pain.001.001.03', 'pain.001.001.09', 'pain.008.001.02', 'pain.008.001.08']);
    for (const id of SEPA_SCHEMA_IDS) {
      expect(SEPA_SCHEMAS[id].id).toBe(id);
      expect(SEPA_SCHEMAS[id].namespace).toBe(`urn:iso:std:iso:20022:tech:xsd:${id}`);
      expect(SEPA_SCHEMAS[id].root).toBe(id.startsWith('pain.001') ? 'CstmrCdtTrfInitn' : 'CstmrDrctDbtInitn');
    }
  });

  it('resolves every referenced type', () => {
    for (const id of SEPA_SCHEMA_IDS) {
      const s = SEPA_SCHEMAS[id];
      for (const [name, ct] of Object.entries(s.complex)) {
        for (const p of ct.p ?? []) {
          if (isAnyParticle(p)) continue;
          for (const e of isChoiceParticle(p) ? p.choice : [p]) {
            expect(s.complex[e[1]] ?? s.simple[e[1]], `${id} ${name}/${e[0]} -> ${e[1]}`).toBeDefined();
            expect(e[2]).toBeGreaterThanOrEqual(0);
            expect(e[3] === -1 || e[3] >= e[2]).toBe(true);
          }
        }
        if (ct.text !== undefined) expect(s.simple[ct.text]).toBeDefined();
      }
      for (const st of Object.values(s.simple)) expect(['string', 'decimal', 'boolean', 'date', 'dateTime']).toContain(st.base);
    }
  });

  it('pins the element order of the group header and the payment blocks', () => {
    expect(children('pain.001.001.09', 'GroupHeader85')).toEqual(['MsgId', 'CreDtTm', 'Authstn', 'NbOfTxs', 'CtrlSum', 'InitgPty', 'FwdgAgt']);
    expect(children('pain.001.001.03', 'GroupHeader32')).toEqual(['MsgId', 'CreDtTm', 'Authstn', 'NbOfTxs', 'CtrlSum', 'InitgPty', 'FwdgAgt']);
    expect(children('pain.001.001.09', 'PaymentInstruction30')).toEqual([
      'PmtInfId', 'PmtMtd', 'BtchBookg', 'NbOfTxs', 'CtrlSum', 'PmtTpInf', 'ReqdExctnDt', 'PoolgAdjstmntDt', 'Dbtr', 'DbtrAcct', 'DbtrAgt', 'DbtrAgtAcct', 'InstrForDbtrAgt', 'UltmtDbtr', 'ChrgBr',
      'ChrgsAcct', 'ChrgsAcctAgt', 'CdtTrfTxInf',
    ]);
    expect(children('pain.001.001.03', 'PaymentInstructionInformation3')).toEqual([
      'PmtInfId', 'PmtMtd', 'BtchBookg', 'NbOfTxs', 'CtrlSum', 'PmtTpInf', 'ReqdExctnDt', 'PoolgAdjstmntDt', 'Dbtr', 'DbtrAcct', 'DbtrAgt', 'DbtrAgtAcct', 'UltmtDbtr', 'ChrgBr', 'ChrgsAcct', 'ChrgsAcctAgt',
      'CdtTrfTxInf',
    ]);
    expect(children('pain.008.001.08', 'PaymentInstruction29')).toEqual([
      'PmtInfId', 'PmtMtd', 'BtchBookg', 'NbOfTxs', 'CtrlSum', 'PmtTpInf', 'ReqdColltnDt', 'Cdtr', 'CdtrAcct', 'CdtrAgt', 'CdtrAgtAcct', 'UltmtCdtr', 'ChrgBr', 'ChrgsAcct', 'ChrgsAcctAgt', 'CdtrSchmeId',
      'DrctDbtTxInf',
    ]);
    expect(children('pain.008.001.08', 'DirectDebitTransactionInformation23')).toEqual([
      'PmtId', 'PmtTpInf', 'InstdAmt', 'ChrgBr', 'DrctDbtTx', 'UltmtCdtr', 'DbtrAgt', 'DbtrAgtAcct', 'Dbtr', 'DbtrAcct', 'UltmtDbtr', 'InstrForCdtrAgt', 'Purp', 'RgltryRptg', 'Tax', 'RltdRmtInf', 'RmtInf',
      'SplmtryData',
    ]);
    expect(children('pain.001.001.09', 'CreditTransferTransaction34').slice(0, 6)).toEqual(['PmtId', 'PmtTpInf', 'Amt', 'XchgRateInf', 'ChrgBr', 'ChqInstr']);
  });

  it('pins the differences between the 2009 and 2019 versions that the converter relies on', () => {
    expect(children('pain.001.001.03', 'FinancialInstitutionIdentification7')[0]).toBe('BIC');
    expect(children('pain.001.001.09', 'FinancialInstitutionIdentification18').slice(0, 3)).toEqual(['BICFI', 'ClrSysMmbId', 'LEI']);
    expect(children('pain.001.001.03', 'OrganisationIdentification4')).toEqual(['BICOrBEI', 'Othr']);
    expect(children('pain.001.001.09', 'OrganisationIdentification29')).toEqual(['AnyBIC', 'LEI', 'Othr']);
    expect(childDef('pain.001.001.03', 'PaymentInstructionInformation3', 'ReqdExctnDt')[1]).toBe('ISODate');
    expect(children('pain.001.001.09', 'DateAndDateTime2Choice')).toEqual(['(Dt|DtTm)']);
    expect(childDef('pain.008.001.08', 'PaymentInstruction29', 'ReqdColltnDt')[1]).toBe('ISODate');
    expect(SEPA_SCHEMAS['pain.008.001.02'].simple.SequenceType1Code!.enum).toEqual(['FRST', 'RCUR', 'FNAL', 'OOFF']);
    expect(SEPA_SCHEMAS['pain.008.001.08'].simple.SequenceType3Code!.enum).toEqual(['FRST', 'RCUR', 'FNAL', 'OOFF', 'RPRE']);
    expect(schemaElementNames('pain.001.001.09').has('UETR')).toBe(true);
    expect(schemaElementNames('pain.001.001.03').has('UETR')).toBe(false);
  });

  it('carries the facets the validator reports', () => {
    const s = SEPA_SCHEMAS['pain.001.001.09'].simple;
    expect(s.Max35Text).toEqual({ base: 'string', minLength: 1, maxLength: 35 });
    expect(s.Max140Text!.maxLength).toBe(140);
    expect(s.IBAN2007Identifier!.pattern).toBe('[A-Z]{2,2}[0-9]{2,2}[a-zA-Z0-9]{1,30}');
    expect(s.ActiveOrHistoricCurrencyAndAmount_SimpleType).toEqual({ base: 'decimal', fractionDigits: 5, totalDigits: 18, minInclusive: '0' });
    expect(s.ChargeBearerType1Code!.enum).toEqual(['DEBT', 'CRED', 'SHAR', 'SLEV']);
    expect(SEPA_SCHEMAS['pain.001.001.09'].complex.ActiveOrHistoricCurrencyAndAmount).toEqual({ text: 'ActiveOrHistoricCurrencyAndAmount_SimpleType', attrs: [['Ccy', 'ActiveOrHistoricCurrencyCode', true]] });
    expect(SEPA_SCHEMAS['pain.008.001.08'].simple.PaymentMethod2Code!.enum).toEqual(['DD']);
  });

  it('produces reference rows in document order', () => {
    const rows = sepaSchemaRows('pain.001.001.09', 3);
    expect(rows[0]).toMatchObject({ path: 'CstmrCdtTrfInitn', depth: 0, cardinality: '1..1' });
    expect(rows.slice(1, 4).map((r) => r.path)).toEqual(['CstmrCdtTrfInitn/GrpHdr', 'CstmrCdtTrfInitn/GrpHdr/MsgId', 'CstmrCdtTrfInitn/GrpHdr/CreDtTm']);
    const iban = sepaSchemaRows('pain.001.001.09', 5).find((r) => r.path === 'CstmrCdtTrfInitn/PmtInf/DbtrAcct/Id/IBAN')!;
    expect(iban).toMatchObject({ choice: true, cardinality: '1..1', label: 'IBAN', hasChildren: false });
    expect(sepaSchemaRows('pain.008.001.08', 2).find((r) => r.name === 'PmtMtd')!.codes).toEqual(['DD']);
    expect(rows.every((r) => r.depth <= 4)).toBe(true);
  });

  it('lists usage rules whose paths exist in the 2019 schemas', () => {
    expect(sepaUsageRules('pain.001').length).toBeGreaterThan(20);
    expect(sepaUsageRules('pain.008').length).toBeGreaterThan(20);
    for (const rule of SEPA_USAGE_RULES) {
      const id: SepaSchemaId = rule.message === 'pain.001' ? 'pain.001.001.09' : 'pain.008.001.08';
      const paths = new Set(sepaSchemaRows(id, 10).map((r) => r.path));
      expect(paths.has(`${SEPA_SCHEMAS[id].root}/${rule.path}`), `${rule.message} ${rule.path}`).toBe(true);
      expect(rule.rule.length).toBeGreaterThan(5);
    }
  });
});

describe('codes and labels', () => {
  it('knows the sequence types and schemes', () => {
    expect(SEPA_SEQUENCE_TYPES.map((c) => c.code)).toEqual(['FRST', 'RCUR', 'FNAL', 'OOFF']);
    expect(getSepaSequenceType('RCUR')!.name).toBe('Recurring');
    expect(getSepaSequenceType('RPRE')).toBeUndefined();
    expect(getSepaLocalInstrument('CORE')).toBeDefined();
    expect(getSepaLocalInstrument('B2B')).toBeDefined();
    expect(getSepaLocalInstrument('COR1')).toBeUndefined();
    expect(PAIN001_NON_CORE_ELEMENTS).toContain('IntrmyAgt1');
  });

  it('labels elements and paths', () => {
    expect(sepaElementLabel('CtrlSum')).toBe('Control Sum');
    expect(sepaElementLabel('Zzz')).toBe('Zzz');
    expect(sepaFieldLabel('Document/CstmrCdtTrfInitn/PmtInf[2]/CdtTrfTxInf[5]/CdtrAcct/Id/IBAN')).toBe('Creditor Account / IBAN');
    expect(sepaFieldLabel('Document/CstmrCdtTrfInitn/GrpHdr/MsgId')).toBe('Message Identification');
    expect(sepaRecordLabel('Document/CstmrCdtTrfInitn/PmtInf[2]/CdtTrfTxInf[5]/CdtrAcct/Id/IBAN')).toBe('Payment Information 2, transaction 5');
    expect(sepaRecordLabel('Document/CstmrCdtTrfInitn/PmtInf/NbOfTxs')).toBe('Payment Information 1');
    expect(sepaRecordLabel('Document/CstmrCdtTrfInitn/GrpHdr/MsgId')).toBe('Group Header');
    expect(sepaRecordLabel('Document')).toBeNull();
  });

  it('reads the message identifier from a namespace', () => {
    expect(sepaMessageIdentifierFromNamespace('urn:iso:std:iso:20022:tech:xsd:pain.001.001.09')).toBe('pain.001.001.09');
    expect(sepaMessageIdentifierFromNamespace('urn:iso:std:iso:20022:tech:xsd:pain.008.003.02')).toBe('pain.008.003.02');
    // A variant-style namespace (suffix after the version, URL form): recognised as a pain.001 of another version.
    expect(sepaMessageIdentifierFromNamespace('http://example.invalid/schemas/pain.001.001.03.ch.02.xsd')).toBe('pain.001.001.03.ch.02');
    expect(sepaMessageIdentifierFromNamespace('urn:example')).toBeNull();
    expect(sepaMessageIdentifierFromNamespace(null)).toBeNull();
  });
});

describe('IBAN', () => {
  it('accepts the examples the researcher verified', () => {
    for (const iban of ['DE89370400440532013000', 'GB82WEST12345698765432', 'NL91ABNA0417164300']) expect(checkIban(iban)).toMatchObject({ ok: true, problem: null });
    expect(isValidIban('NL50BANK1234567890')).toBe(false);
  });

  it('reports format, length, check digit and country problems separately', () => {
    expect(checkIban('de89370400440532013000').problem).toBe('format');
    expect(checkIban('DE89 3704 0044 0532 0130 00').problem).toBe('format');
    expect(checkIban('DE8937040044053201300').problem).toBe('length');
    expect(checkIban('DE8937040044053201300').expectedLength).toBe(22);
    expect(checkIban('DE89370400440532013001').problem).toBe('checksum');
    expect(checkIban('DE89370400440523013000').problem).toBe('checksum');
    expect(checkIban('').problem).toBe('format');
    const unknown = `ZZ${computeIbanCheckDigits('ZZ', '1234567890')}1234567890`;
    expect(checkIban(unknown)).toMatchObject({ ok: false, problem: 'unknown-country', expectedLength: null });
    expect(checkIban('ZZ001234567890').problem).toBe('checksum');
  });

  it('computes check digits and never returns 00, 01 or above 98', () => {
    expect(computeIbanCheckDigits('DE', '370400440532013000')).toBe('89');
    expect(computeIbanCheckDigits('GB', 'WEST12345698765432')).toBe('82');
    for (let k = 0; k < 500; k++) {
      const bban = String(1000000007 * (k + 1)).padStart(18, '0').slice(0, 18);
      const digits = computeIbanCheckDigits('DE', bban);
      expect(Number(digits)).toBeGreaterThanOrEqual(2);
      expect(Number(digits)).toBeLessThanOrEqual(98);
      expect(isValidIban(`DE${digits}${bban}`)).toBe(true);
    }
  });

  it('has the same length table as both sources and covers every SEPA country', () => {
    expect(Object.keys(IBAN_LENGTHS)).toHaveLength(89);
    const expected: Record<string, number> = {
      AT: 20, BE: 16, BG: 22, HR: 21, CY: 28, CZ: 24, DK: 18, EE: 20, FI: 18, FR: 27, DE: 22, GR: 27, HU: 28, IS: 26, IE: 22, IT: 27, LV: 21, LI: 21, LT: 20, LU: 20, MT: 31, MC: 27, NL: 18, NO: 15,
      PL: 28, PT: 25, RO: 24, SM: 27, SK: 24, SI: 19, ES: 24, SE: 24, CH: 21, GB: 22, AD: 24, VA: 22, GI: 23, AL: 28, ME: 22, MD: 24, MK: 19, RS: 22,
    };
    for (const [country, length] of Object.entries(expected)) expect(IBAN_LENGTHS[country], country).toBe(length);
    expect([...SEPA_IBAN_COUNTRIES].sort()).toEqual(Object.keys(expected).sort());
    for (const c of SEPA_IBAN_COUNTRIES) expect(IBAN_LENGTHS[c], c).toBeDefined();
    expect(isSepaIbanCountry('DE')).toBe(true);
    expect(isSepaIbanCountry('RS')).toBe(true);
    expect(isSepaIbanCountry('TR')).toBe(false);
    for (const n of Object.values(IBAN_LENGTHS)) expect(n >= 15 && n <= 34).toBe(true);
  });

  it('normalises, groups and masks', () => {
    expect(normaliseIban(' de89 3704 0044\t0532 0130 00 ')).toBe('DE89370400440532013000');
    expect(formatIbanGroups('DE89370400440532013000')).toBe('DE89 3704 0044 0532 0130 00');
    expect(maskIban('DE89370400440532013000')).toBe('DE89**************3000');
    expect(maskIban('DE89')).toBe('****');
    expect(maskIban('')).toBe('');
  });

  it('mod97 matches BigInt arithmetic and rejects other characters', () => {
    for (const s of ['0', '97', '98', '123456789012345678901234567890', 'ABCXYZ09', 'DE00']) {
      const digits = [...s].map((c) => String(parseInt(c, 36))).join('');
      expect(mod97(s)).toBe(Number(BigInt(digits) % 97n));
    }
    expect(mod97('AB-12')).toBe(-1);
    expect(mod97('ab12')).toBe(mod97('AB12'));
  });
});

describe('BIC', () => {
  it('accepts 8 and 11 characters and rejects the rest', () => {
    for (const ok of ['EXMPDEM0', 'EXMPDEM0XXX', 'DEUTDEFF', 'DEUTDEFF500', 'A1B2DE33']) expect(isBicFormat(ok), ok).toBe(true);
    for (const bad of ['', 'EXMPDEM', 'EXMPDEM0X', 'EXMPDEM0XXXX', 'exmpdem0', 'EXMP12M0', 'EXMP DEM0', 'EXMPDE-0']) expect(isBicFormat(bad), bad).toBe(false);
  });
});

describe('creditor identifier', () => {
  it('validates the identifiers the researcher verified', () => {
    expect(checkCreditorId('DE98ZZZ09999999999')).toMatchObject({ ok: true, problem: null, expectedCheckDigits: '98' });
    expect(checkCreditorId('BE68ZZZ0123456789').ok).toBe(true);
  });

  it('rejects the placeholder examples that fail the check', () => {
    expect(checkCreditorId('EE43ZZZEE00012345678').problem).toBe('checksum');
    expect(checkCreditorId('BE78ZZZ050D000000008').problem).toBe('checksum');
  });

  it('ignores the business code, case and spaces, and non-alphanumerics in the national part', () => {
    expect(checkCreditorId('DE98ABC09999999999').ok).toBe(true);
    expect(checkCreditorId('de98 zzz 0999 9999 999')).toMatchObject({ ok: true, normalised: 'DE98ZZZ09999999999' });
    const withPunctuation = buildCreditorId('NL', '1234/5678-0000');
    expect(checkCreditorId(withPunctuation).ok).toBe(true);
    expect(withPunctuation.slice(2, 4)).toBe(computeCreditorIdCheckDigits('NL', '123456780000'));
  });

  it('computes check digits that verify, for several countries', () => {
    expect(computeCreditorIdCheckDigits('DE', '09999999999')).toBe('98');
    expect(computeCreditorIdCheckDigits('BE', '0123456789')).toBe('68');
    for (const [country, national] of [['FR', '123456'], ['ES', '12345678Z'], ['IT', 'ABCDEF12G34H567I'], ['AT', '00000012345'], ['NL', '123456780000']] as const) {
      const id = buildCreditorId(country, national);
      expect(id.slice(4, 7)).toBe('ZZZ');
      expect(checkCreditorId(id), id).toMatchObject({ ok: true });
      const wrong = `${id.slice(0, 2)}${id.slice(2, 4) === '50' ? '51' : '50'}${id.slice(4)}`;
      expect(checkCreditorId(wrong).problem).toBe('checksum');
    }
  });

  it('reports a format problem for something that is not an identifier', () => {
    for (const bad of ['', 'DE98', 'DE98ZZZ', '1298ZZZ09999999999', 'DEXXZZZ09999999999', 'DE98ZZZ---', `DE98ZZZ${'1'.repeat(29)}`]) {
      expect(checkCreditorId(bad).problem, bad).toBe('format');
    }
  });
});

describe('RF creditor reference', () => {
  it('validates and builds references', () => {
    expect(isValidRfReference('RF18539007547034')).toBe(true);
    expect(isValidRfReference('RF18 5390 0754 7034')).toBe(true);
    expect(isValidRfReference('RF19539007547034')).toBe(false);
    expect(isValidRfReference('RF18')).toBe(false);
    expect(isValidRfReference(`RF18${'1'.repeat(22)}`)).toBe(false);
    expect(isValidRfReference('INVOICE 1001')).toBe(false);
    expect(buildRfReference('539007547034')).toBe('RF18539007547034');
    expect(isValidRfReference(buildRfReference('INV2030A17'))).toBe(true);
    expect(looksLikeRfReference('RF18539007547034')).toBe(true);
    expect(looksLikeRfReference('RFID-1')).toBe(false);
  });
});

describe('character set', () => {
  it('accepts exactly the basic Latin set of the guidelines', () => {
    expect(isSepaBasicText("abc XYZ 019 /-?:().,'+")).toBe(true);
    expect(isSepaBasicText('')).toBe(true);
    for (const ch of ['é', 'ä', '&', '_', '@', '"', '<', '*', '#', '=', '!', ';', '%', '€', '\n', '\t', '[', ' ']) expect(isSepaBasicText(`a${ch}b`), JSON.stringify(ch)).toBe(false);
    expect(firstNonSepaCharacter('Müller & Söhne')).toBe('ü');
    expect(firstNonSepaCharacter('Mueller')).toBeNull();
    expect(nonSepaCharacters('Müller & Söhne & Töchter')).toEqual(['ü', '&', 'ö']);
    expect(nonSepaCharacters('😀x😀')).toEqual(['😀']);
  });

  it('applies the identifier slash rules', () => {
    expect(sepaIdentifierProblems('INV/2030/001')).toEqual([]);
    expect(sepaIdentifierProblems('/INV')).toEqual(['leading-slash']);
    expect(sepaIdentifierProblems('INV/')).toEqual(['trailing-slash']);
    expect(sepaIdentifierProblems('INV//1')).toEqual(['double-slash']);
    expect(sepaIdentifierProblems('/')).toEqual(['leading-slash', 'trailing-slash']);
    expect(sepaIdentifierProblems('INV_1')).toEqual(['characters']);
  });

  it('folds text into the basic set', () => {
    expect(toSepaText('Müller & Söhne GmbH')).toEqual({ text: 'Muller + Sohne GmbH', changed: true, unmapped: [] });
    expect(toSepaText('José Ñandú-Çelik').text).toBe('Jose Nandu-Celik');
    expect(toSepaText('Straße €5 a@b.c x_y').text).toBe('Strasse E5 a(at)b.c x-y');
    expect(toSepaText('Łódź Ærø Þór').text).toBe('Lodz AEro THor');
    expect(toSepaText('  two   spaces\tand\nbreaks ').text).toBe('two spaces and breaks');
    expect(toSepaText('“quoted” – dash [x]').text).toBe("'quoted' - dash (x)");
    expect(toSepaText('Plain text 123')).toEqual({ text: 'Plain text 123', changed: false, unmapped: [] });
    const unmapped = toSepaText('Иван 李 #1');
    expect(unmapped.text).toBe('.... . .1');
    expect(unmapped.unmapped).toEqual(['И', 'в', 'а', 'н', '李', '#']);
    for (const s of ['Müller & Söhne', 'Иван', '😀', 'a\u0000b', '<tag attr="x">']) expect(isSepaBasicText(toSepaText(s).text), s).toBe(true);
  });
});

describe('amounts and dates', () => {
  it('parses decimals exactly', () => {
    expect(parseDecimal('1500.00')).toEqual({ scaled: 150000000n, fractionDigits: 2, totalDigits: 6, exact: true });
    expect(parseDecimal('0.1')!.scaled + parseDecimal('0.2')!.scaled).toBe(parseDecimal('0.3')!.scaled);
    expect(parseDecimal('12')).toEqual({ scaled: 1200000n, fractionDigits: 0, totalDigits: 2, exact: true });
    expect(parseDecimal('.5')!.scaled).toBe(50000n);
    expect(parseDecimal('5.')!.scaled).toBe(500000n);
    expect(parseDecimal('-0.10')!.scaled).toBe(-10000n);
    expect(parseDecimal('+1.5')!.scaled).toBe(150000n);
    expect(parseDecimal('0001.50')).toMatchObject({ scaled: 150000n, totalDigits: 3 });
    expect(parseDecimal('1.123456')).toMatchObject({ fractionDigits: 6, exact: false, scaled: 112345n });
    expect(parseDecimal('1.1234500')).toMatchObject({ fractionDigits: 7, exact: true, scaled: 112345n });
    expect(parseDecimal('999999999999999999.99')!.scaled).toBe(99999999999999999999000n);
    for (const bad of ['', '.', 'abc', '1,5', '1.2.3', '1e5', '1 000', '€5', '--1', 'NaN', 'Infinity']) expect(parseDecimal(bad), bad).toBeNull();
  });

  it('converts between scaled values, cents and text', () => {
    expect(scaledToCents(150000000n)).toBe(150000);
    expect(scaledToCents(150000100n)).toBeNull();
    expect(scaledToCents(BigInt(Number.MAX_SAFE_INTEGER) * 1000n + 1000n)).toBeNull();
    expect(formatScaled(150000000n)).toBe('1500.00');
    expect(formatScaled(150000100n)).toBe('1500.001');
    expect(formatScaled(0n)).toBe('0.00');
    expect(formatScaled(-5000n)).toBe('-0.05');
    expect(formatSepaAmount(1)).toBe('0.01');
    expect(formatSepaAmount(150000)).toBe('1500.00');
    expect(formatSepaAmount(99_999_999_999)).toBe('999999999.99');
    expect(formatSepaAmount(123456789012345678901n)).toBe('1234567890123456789.01');
  });

  it('parses XSD dates and date-times', () => {
    expect(parseXsdDate('2030-01-15')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseXsdDate('2030-01-15Z')).toEqual({ year: 2030, month: 1, day: 15 });
    expect(parseXsdDate('2030-01-15+02:00')).not.toBeNull();
    expect(parseXsdDate('2028-02-29')).not.toBeNull();
    for (const bad of ['2030-02-30', '2029-02-29', '2030-13-01', '15.01.2030', '2030-1-5', '20300115', '2030-01-15T10:00:00', '', '2030-01-15+25:00']) expect(parseXsdDate(bad), bad).toBeNull();
    expect(parseXsdDateTime('2030-01-14T09:30:00')).toEqual({ year: 2030, month: 1, day: 14 });
    for (const ok of ['2030-01-14T09:30:00.123', '2030-01-14T09:30:00Z', '2030-01-14T09:30:00+01:00', '2030-01-14T24:00:00']) expect(parseXsdDateTime(ok), ok).not.toBeNull();
    for (const bad of ['2030-01-14', '2030-01-14 09:30:00', '2030-01-14T25:00:00', '2030-01-14T09:60:00', '2030-01-14T09:30', '2030-02-30T09:30:00', '2030-01-14T24:00:01', '']) expect(parseXsdDateTime(bad), bad).toBeNull();
  });
});
