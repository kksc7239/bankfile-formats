/**
 * SEPA payment initiation validator (pain.001 credit transfer, pain.008 direct debit).
 *
 * validateSepa never throws on bad input: every problem becomes a finding
 * with a severity, a location (line, columns and element path) and a
 * suggested fix.
 *
 * Severity policy (sources and disagreements: docs/sepa-sources.md)
 * - error, basis "iso-schema": the official ISO 20022 XSD of the declared
 *   version rejects the file (structure, order, formats), or the XML itself
 *   is broken.
 * - error, basis "sepa-rule": a SEPA rule that at least two independent
 *   sources agree on (the EPC guidelines plus an independent implementation
 *   or a second standard).
 * - warning, basis "bank-practice": a rule stated by one source only, a rule
 *   banks apply differently, or something that is allowed but likely to be a
 *   mistake.
 * - info: a note, including what this tool cannot check.
 */

import { compareDates, dayOfWeek, type CalendarDate } from '../nacha/format.js';
import {
  PAIN001_NON_CORE_ELEMENTS,
  SEPA_CHARGE_BEARER,
  SEPA_CREDITOR_SCHEME_NAME,
  SEPA_CURRENCY,
  SEPA_IDENTIFIER_ELEMENTS,
  SEPA_LEGACY_LOCAL_INSTRUMENTS,
  SEPA_MAX_AMOUNT_CENTS,
  SEPA_NAMED_PARTIES,
  SEPA_NAME_MAX_LENGTH,
  SEPA_NOT_PROVIDED,
  SEPA_PAYMENT_METHOD,
  SEPA_SERVICE_LEVEL,
  getSepaLocalInstrument,
  getSepaSequenceType,
  isSepaIbanCountry,
} from './codes.js';
import { makeSepaFinding, sepaElementFinding, sortSepaFindings, type SepaFindingInput } from './findings.js';
import {
  centsToScaled,
  checkCreditorId,
  checkIban,
  formatScaled,
  isValidRfReference,
  looksLikeRfReference,
  nonSepaCharacters,
  parseDecimal,
  parseXsdDate,
  scaledToCents,
  sepaIdentifierProblems,
} from './format.js';
import { parseSepa, type SepaParseOptions } from './parse.js';
import { checkAgainstSchema, walkElements } from './schemaCheck.js';
import type {
  ParsedSepaFile,
  SepaCreditorSchemeIdView,
  SepaFileSummary,
  SepaFinding,
  SepaPaymentInfo,
  SepaPaymentSummary,
  SepaTransaction,
  SepaValidationResult,
} from './types.js';
import { xmlChild, xmlChildren, xmlDescend, xmlText, type XmlElement } from './xml.js';

export interface SepaValidateOptions extends SepaParseOptions {
  /** "Today" for date plausibility checks. Defaults to the local date. */
  readonly today?: CalendarDate;
  /**
   * At most this many findings are listed per rule; the rest are counted in a
   * closing note. Keeps a file with one systematic problem readable. Default 100.
   */
  readonly maxFindingsPerRule?: number;
}

function localToday(): CalendarDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Leaf elements whose value is a code, number or date: the text character-set warning does not apply. */
const NOT_FREE_TEXT = new Set([
  'IBAN', 'BIC', 'BICFI', 'AnyBIC', 'BICOrBEI', 'LEI', 'UETR', 'Cd', 'Ctry', 'CtryOfRes', 'Ccy', 'CreDtTm', 'NbOfTxs', 'CtrlSum', 'InstdAmt', 'DtOfSgntr', 'Dt', 'DtTm',
  'ReqdColltnDt', 'ReqdExctnDt', 'BtchBookg', 'PmtMtd', 'SeqTp', 'ChrgBr', 'AmdmntInd', 'EmailAdr', 'InstrPrty', 'BirthDt',
]);

const STRUCTURED_ADDRESS_ELEMENTS = ['Dept', 'SubDept', 'StrtNm', 'BldgNb', 'BldgNm', 'Flr', 'PstBx', 'Room', 'PstCd', 'TwnNm', 'TwnLctnNm', 'DstrctNm', 'CtrySubDvsn'];

export function validateSepa(input: string | ParsedSepaFile, options: SepaValidateOptions = {}): SepaValidationResult {
  const parsed = typeof input === 'object' && input !== null && 'xml' in input ? input : parseSepa(input as string, options);
  const today = options.today ?? localToday();
  const cap = Math.max(1, options.maxFindingsPerRule ?? 100);
  const doc = parsed.xml;
  const out: SepaFinding[] = [];
  const perCode = new Map<string, number>();
  const suppressed = new Map<string, { count: number; severity: SepaFinding['severity'] }>();

  const push = (f: SepaFinding): void => {
    const n = (perCode.get(f.code) ?? 0) + 1;
    perCode.set(f.code, n);
    if (n > cap) {
      const s = suppressed.get(f.code);
      if (s) s.count++;
      else suppressed.set(f.code, { count: 1, severity: f.severity });
      return;
    }
    out.push(f);
  };
  const at = (el: XmlElement, path: string, f: Omit<SepaFindingInput, 'line' | 'recordType' | 'start' | 'end' | 'path'>): void => push(sepaElementFinding(doc, el, path, f));
  const fileLevel = (f: SepaFindingInput): void => push(makeSepaFinding(f));

  for (const f of parsed.findings) push(f);

  const message = parsed.message;
  const isDebit = message === 'pain.008';
  const root = doc.root;

  /* ------------------------------ File level ------------------------------ */

  if (doc.declaration?.encoding && !/^utf-?8$/i.test(doc.declaration.encoding)) {
    fileLevel({
      code: 'ENCODING_NOT_UTF8',
      severity: 'warning',
      basis: 'bank-practice',
      line: 1,
      value: doc.declaration.encoding,
      message: `The XML declaration says the file is encoded as ${doc.declaration.encoding}. SEPA files are exchanged in UTF-8.`,
      fix: 'Export the file as UTF-8 and declare it: <?xml version="1.0" encoding="UTF-8"?>.',
    });
  }

  if (message !== null && root) {
    if (parsed.schemaId === null) {
      if (parsed.messageIdentifier === null) {
        fileLevel({
          code: 'NAMESPACE_MISSING',
          severity: 'error',
          basis: 'iso-schema',
          line: 1,
          value: parsed.namespace ?? '',
          message: `<Document> does not declare an ISO 20022 namespace${parsed.namespace ? ` (found "${parsed.namespace}")` : ''}, so the version of the message is unknown and its structure cannot be checked.`,
          fix: `Declare the version on the first element, for example <Document xmlns="urn:iso:std:iso:20022:tech:xsd:${isDebit ? 'pain.008.001.08' : 'pain.001.001.09'}">.`,
        });
      } else {
        fileLevel({
          code: 'VERSION_NOT_SUPPORTED',
          severity: 'warning',
          basis: 'tool',
          line: 1,
          value: parsed.messageIdentifier,
          message: `This file is ${parsed.messageIdentifier}. Element names and order are checked only for ${isDebit ? 'pain.008.001.02 and pain.008.001.08' : 'pain.001.001.03 and pain.001.001.09'}; for this version only the content checks (totals, IBANs, amounts, characters) were run.`,
          fix: 'If your bank asked for one of the checked versions, export the file in that version. National and bank-specific variants are not checked here.',
        });
      }
    } else if (parsed.schemaId === 'pain.001.001.03' || parsed.schemaId === 'pain.008.001.02') {
      fileLevel({
        code: 'LEGACY_VERSION',
        severity: 'warning',
        basis: 'bank-practice',
        line: 1,
        value: parsed.schemaId,
        message: `This file uses the 2009 version (${parsed.schemaId}). The current EPC guidelines are based on the 2019 version (${isDebit ? 'pain.008.001.08' : 'pain.001.001.09'}); some banks have stopped accepting the 2009 version and others still accept it.`,
        fix: `Ask your bank which version it accepts.${isDebit ? '' : ' This tool can convert a pain.001.001.03 file to pain.001.001.09.'}`,
      });
    }
  }

  /* --------------------- Element-level rules (one walk) -------------------- */

  const nonCoreSeen = new Map<string, { el: XmlElement; path: string; count: number }>();

  const visit = (el: XmlElement, path: string, parent: XmlElement | null): void => {
    const local = el.local;
    if (el.children.length > 0) {
      if (local === 'PstlAdr') checkAddress(el, path);
      if (!isDebit && PAIN001_NON_CORE_ELEMENTS.includes(local)) noteNonCore(el, path);
      return;
    }
    if (!isDebit && PAIN001_NON_CORE_ELEMENTS.includes(local)) noteNonCore(el, path);
    const raw = el.text;
    const value = raw.trim();
    if (value === '') return;

    if (local === 'IBAN') {
      const check = checkIban(value);
      if (check.problem === 'length') {
        at(el, path, {
          code: 'IBAN_LENGTH',
          severity: 'error',
          basis: 'sepa-rule',
          message: `This IBAN has ${value.length} characters, but an IBAN of country ${check.country} always has ${check.expectedLength}.`,
          fix: 'Check the IBAN for a missing or extra character and correct it at the source.',
        });
      } else if (check.problem === 'checksum') {
        at(el, path, {
          code: 'IBAN_CHECKSUM',
          severity: 'error',
          basis: 'sepa-rule',
          message: 'The check digits of this IBAN do not match the rest of the number, so it contains a typing error (a wrong or swapped character).',
          fix: 'Compare the IBAN with the original document and correct it.',
        });
      } else if (check.problem === 'unknown-country') {
        at(el, path, {
          code: 'IBAN_COUNTRY_UNKNOWN',
          severity: 'warning',
          basis: 'tool',
          message: `"${check.country}" is not a country code in the IBAN registry data this tool holds, so the length of this IBAN could not be checked. Its check digits are consistent.`,
          fix: 'Check the first two letters of the IBAN.',
        });
      } else if (check.ok && !isSepaIbanCountry(check.country)) {
        at(el, path, {
          code: 'IBAN_COUNTRY_NOT_SEPA',
          severity: 'warning',
          basis: 'bank-practice',
          message: `This IBAN belongs to country ${check.country}, which is not in the EPC list of countries in the SEPA schemes. A SEPA payment can only reach accounts in SEPA countries.`,
          fix: 'Check the account. A payment outside SEPA needs a different payment type; ask your bank.',
        });
      }
      return;
    }

    if (SEPA_IDENTIFIER_ELEMENTS.includes(local)) {
      const problems = sepaIdentifierProblems(value);
      if (problems.includes('characters')) {
        const bad = nonSepaCharacters(value, 5);
        at(el, path, {
          code: 'IDENTIFIER_CHARACTERS',
          severity: 'error',
          basis: 'sepa-rule',
          message: `This identifier contains ${bad.length === 1 ? 'the character' : 'the characters'} ${bad.map((c) => `"${c}"`).join(' ')}, which ${bad.length === 1 ? 'is' : 'are'} not allowed in references and identifiers. Only letters a-z and A-Z, digits, space and / - ? : ( ) . , ' + may be used.`,
          fix: 'Replace or remove those characters (for example use "-" instead of "_").',
        });
      }
      if (problems.includes('leading-slash') || problems.includes('trailing-slash') || problems.includes('double-slash')) {
        at(el, path, {
          code: 'IDENTIFIER_SLASH',
          severity: 'error',
          basis: 'sepa-rule',
          message: `This identifier ${problems.includes('double-slash') ? 'contains "//"' : problems.includes('leading-slash') ? 'starts with "/"' : 'ends with "/"'}. A reference or identifier must not start or end with a slash and must not contain two slashes in a row.`,
          fix: 'Remove or replace the slash.',
        });
      }
      return;
    }

    if (local === 'Nm' && parent && SEPA_NAMED_PARTIES.includes(parent.local)) {
      const length = [...raw].length;
      if (length > SEPA_NAME_MAX_LENGTH && length <= 140) {
        at(el, path, {
          code: 'NAME_TOO_LONG',
          severity: 'error',
          basis: 'sepa-rule',
          message: `This name is ${length} characters long. In SEPA payments a name is limited to ${SEPA_NAME_MAX_LENGTH} characters (the ISO schema alone would allow 140).`,
          fix: `Shorten the name to ${SEPA_NAME_MAX_LENGTH} characters.`,
        });
      }
    }

    if (!NOT_FREE_TEXT.has(local)) {
      const bad = nonSepaCharacters(value, 6);
      if (bad.length > 0) {
        if (bad.includes('�')) {
          at(el, path, {
            code: 'ENCODING_DAMAGED_TEXT',
            severity: 'warning',
            basis: 'tool',
            message: 'This text contains the replacement character (�), which means the file was not valid UTF-8 where an accented letter was meant.',
            fix: 'Export the file again as UTF-8.',
          });
        } else {
          at(el, path, {
            code: 'TEXT_CHARACTERS',
            severity: 'warning',
            basis: 'bank-practice',
            message: `This text contains ${bad.map((c) => `"${c}"`).join(' ')}, outside the basic Latin character set every SEPA bank must support (a-z A-Z 0-9 / - ? : ( ) . , ' + and space). Other characters are passed on only where the banks involved have agreed to; otherwise they may be replaced or the payment rejected.`,
            fix: 'Ask your bank whether it accepts these characters, or replace them (for example "é" with "e", "&" with "+").',
          });
        }
      }
    }
  };

  function noteNonCore(el: XmlElement, path: string): void {
    const seen = nonCoreSeen.get(el.local);
    if (seen) seen.count++;
    else nonCoreSeen.set(el.local, { el, path, count: 1 });
  }

  function checkAddress(el: XmlElement, path: string): void {
    const lines = xmlChildren(el, 'AdrLine');
    const structured = el.children.filter((c) => STRUCTURED_ADDRESS_ELEMENTS.includes(c.local));
    const hasTown = xmlChild(el, 'TwnNm') !== null;
    const hasCountry = xmlChild(el, 'Ctry') !== null;
    if (lines.length > 0 && structured.length === 0) {
      at(el, path, {
        code: 'ADDRESS_UNSTRUCTURED',
        severity: 'warning',
        basis: 'bank-practice',
        value: null,
        message: 'This address is unstructured: it uses address lines only. The EPC guidelines announce that only structured addresses (or hybrid ones, with at least town and country in their own elements) will be allowed; the end date for unstructured addresses has been moved more than once.',
        fix: 'Put the town in <TwnNm> and the country in <Ctry>, and street, building number and postcode in their own elements where you have them. Ask your bank from when it requires this.',
      });
    } else if (structured.length > 0 && (!hasTown || !hasCountry)) {
      at(el, path, {
        code: 'ADDRESS_INCOMPLETE',
        severity: 'warning',
        basis: 'bank-practice',
        value: null,
        message: `This ${lines.length > 0 ? 'hybrid' : 'structured'} address has no ${!hasTown && !hasCountry ? 'town name (<TwnNm>) or country (<Ctry>)' : !hasTown ? 'town name (<TwnNm>)' : 'country (<Ctry>)'}. The EPC guidelines make both mandatory in a structured or hybrid address.`,
        fix: 'Add the missing element.',
      });
    }
    if (lines.length > 2) {
      at(lines[2]!, `${path}/AdrLine[3]`, {
        code: 'ADDRESS_TOO_MANY_LINES',
        severity: 'warning',
        basis: 'bank-practice',
        value: null,
        message: `This address has ${lines.length} address lines. The EPC guidelines allow at most two.`,
        fix: 'Combine the address into two lines of up to 70 characters, or use the structured elements.',
      });
    }
  }

  if (root && parsed.schemaId !== null && root.local === 'Document') {
    checkAgainstSchema(
      root,
      parsed.schemaId,
      (issue) => at(issue.el, issue.path, { code: issue.code, severity: issue.severity, basis: issue.notSchema ? 'bank-practice' : 'iso-schema', message: issue.message, fix: issue.fix, ...(issue.value !== undefined ? { value: issue.value } : {}) }),
      { visit },
    );
  } else if (root && message !== null) {
    walkElements(root, root.local, visit);
  }

  for (const [name, seen] of nonCoreSeen) {
    at(seen.el, seen.path, {
      code: 'NON_CORE_ELEMENT',
      severity: 'warning',
      basis: 'bank-practice',
      value: null,
      message: `<${name}> ${seen.count > 1 ? `is used ${seen.count} times; it` : ''} is part of the ISO message but not of the SEPA core subset in the EPC guideline. A bank may ignore it or reject the file because of it.`,
      fix: `Remove <${name}> unless your bank has asked for it.`,
    });
  }

  /* ------------------------- Totals and business rules ------------------------- */

  const header = parsed.groupHeader;
  let grandScaled = 0n;
  let allAmountsReadable = true;
  let grandCentsExact = true;
  const currencies: string[] = [];
  const paymentSummaries: SepaPaymentSummary[] = [];
  const endToEndSeen = new Map<string, SepaTransaction>();
  const pmtInfIdSeen = new Map<string, SepaPaymentInfo>();
  const localInstruments = new Map<string, { el: XmlElement; path: string }>();
  const creditorIds: string[] = [];
  const checkedCsi = new Set<XmlElement>();

  const checkControlSum = (el: XmlElement | null, containerEl: XmlElement, containerPath: string, raw: string | null, computed: bigint, readable: boolean, level: 'GRP' | 'PMT', where: string): void => {
    if (raw === null || !el) {
      at(containerEl, `${containerPath}/CtrlSum`, {
        code: `${level}_CTRL_SUM_MISSING`,
        severity: 'warning',
        basis: 'bank-practice',
        value: null,
        field: 'Control Sum',
        message: `${where} has no control sum (<CtrlSum>). The ISO schema makes it optional, but the EPC guidelines make it mandatory in SEPA files.`,
        fix: `Add <CtrlSum>${formatScaled(computed)}</CtrlSum> after <NbOfTxs>.`,
      });
      return;
    }
    const dec = parseDecimal(raw);
    if (!dec) return; // reported by the schema check
    if (dec.fractionDigits > 2) {
      at(el, `${containerPath}/CtrlSum`, {
        code: 'CTRL_SUM_DECIMALS',
        severity: 'warning',
        basis: 'bank-practice',
        message: `The control sum has ${dec.fractionDigits} digits after the decimal point. The EPC guidelines allow at most two.`,
        fix: 'Write the control sum with two decimals.',
      });
    }
    if (readable && (dec.scaled !== computed || !dec.exact)) {
      at(el, `${containerPath}/CtrlSum`, {
        code: `${level}_CTRL_SUM_MISMATCH`,
        severity: 'error',
        basis: 'sepa-rule',
        message: `The control sum of ${where.toLowerCase()} is ${raw}, but the amounts in it add up to ${formatScaled(computed)}.`,
        fix: `Change the control sum to ${formatScaled(computed)}, or correct the amount that was changed after the file was created.`,
      });
    }
  };

  const checkCount = (el: XmlElement | null, containerEl: XmlElement, containerPath: string, raw: string | null, actual: number, level: 'GRP' | 'PMT', where: string, txName: string): void => {
    if (raw === null || !el) {
      if (level === 'PMT') {
        at(containerEl, `${containerPath}/NbOfTxs`, {
          code: 'PMT_NB_OF_TXS_MISSING',
          severity: 'warning',
          basis: 'bank-practice',
          value: null,
          field: 'Number Of Transactions',
          message: `${where} has no number of transactions (<NbOfTxs>). The ISO schema makes it optional at this level, but the EPC guidelines make it mandatory in SEPA files.`,
          fix: `Add <NbOfTxs>${actual}</NbOfTxs> after <PmtMtd> (and after <BtchBookg> if present).`,
        });
      }
      return;
    }
    if (!/^[0-9]{1,15}$/.test(raw)) return; // reported by the schema check
    if (Number(raw) !== actual) {
      at(el, `${containerPath}/NbOfTxs`, {
        code: `${level}_NB_OF_TXS_MISMATCH`,
        severity: 'error',
        basis: 'sepa-rule',
        message: `The number of transactions of ${where.toLowerCase()} is ${raw}, but it contains ${plural(actual, `<${txName}> element`)}.`,
        fix: `Change <NbOfTxs> to ${actual}, or restore the transaction that was removed or added after the file was created.`,
      });
    }
  };

  const checkCreditorSchemeId = (csi: SepaCreditorSchemeIdView): void => {
    if (checkedCsi.has(csi.el)) return;
    checkedCsi.add(csi.el);
    const othr = xmlDescend(csi.el, 'Id', 'PrvtId', 'Othr');
    const idEl = xmlChild(othr, 'Id');
    const idPath = `${csi.path}/Id/PrvtId/Othr/Id`;
    if (!idEl || csi.id === null || csi.id === '') {
      at(csi.el, csi.path, {
        code: 'CREDITOR_ID_MISSING',
        severity: 'error',
        basis: 'sepa-rule',
        value: null,
        message: '<CdtrSchmeId> does not contain a creditor identifier. It must be given in Id/PrvtId/Othr/Id.',
        fix: 'Write the creditor identifier as <CdtrSchmeId><Id><PrvtId><Othr><Id>...</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>.',
      });
      return;
    }
    if (!creditorIds.includes(csi.id)) creditorIds.push(csi.id);
    const check = checkCreditorId(csi.id);
    if (check.problem === 'format') {
      at(idEl, idPath, {
        code: 'CREDITOR_ID_FORMAT',
        severity: 'error',
        basis: 'sepa-rule',
        field: 'Creditor Identifier',
        message: 'This is not built like a SEPA creditor identifier: a two-letter country code, two check digits, a three-character business code (ZZZ if unused) and then the national identifier.',
        fix: 'Use the creditor identifier exactly as issued to you, for example in the form DE98ZZZ09999999999.',
      });
    } else if (check.problem === 'checksum') {
      at(idEl, idPath, {
        code: 'CREDITOR_ID_CHECK_DIGITS',
        severity: 'error',
        basis: 'sepa-rule',
        field: 'Creditor Identifier',
        message: `The check digits of this creditor identifier (${check.normalised.slice(2, 4)}) do not match the EPC calculation method, which gives ${check.expectedCheckDigits} for the rest of the identifier. It probably contains a typing error.`,
        fix: 'Compare the identifier with the document in which it was issued to you and correct it.',
      });
    }
    if (csi.schemeName !== SEPA_CREDITOR_SCHEME_NAME) {
      const schemeEl = xmlDescend(othr, 'SchmeNm', 'Prtry') ?? xmlChild(othr, 'SchmeNm') ?? othr ?? csi.el;
      at(schemeEl, `${csi.path}/Id/PrvtId/Othr/SchmeNm/Prtry`, {
        code: 'CREDITOR_ID_SCHEME_NAME',
        severity: 'error',
        basis: 'sepa-rule',
        value: csi.schemeName ?? '',
        field: 'Creditor Scheme Identification / Scheme Name',
        message: csi.schemeName === null ? 'The creditor identifier has no scheme name. It must be accompanied by <SchmeNm><Prtry>SEPA</Prtry></SchmeNm>.' : `The scheme name of the creditor identifier is "${csi.schemeName}". It must be SEPA, given in <SchmeNm><Prtry>.`,
        fix: 'Add <SchmeNm><Prtry>SEPA</Prtry></SchmeNm> after the <Id> of the creditor identifier.',
      });
    }
  };

  const checkAgent = (agent: XmlElement | null, path: string, who: string): void => {
    if (!agent) return;
    const fin = xmlChild(agent, 'FinInstnId');
    if (!fin) return; // schema
    const bic = xmlChild(fin, 'BICFI') ?? xmlChild(fin, 'BIC');
    const othrId = xmlText(fin, 'Othr', 'Id');
    if (!bic && othrId === null) {
      at(fin, `${path}/FinInstnId`, {
        code: 'AGENT_ID_MISSING',
        severity: 'error',
        basis: 'sepa-rule',
        value: null,
        message: `The ${who} is identified by neither a BIC nor <Othr><Id>NOTPROVIDED</Id></Othr>. One of the two must be used.`,
        fix: `Give the BIC, or write <FinInstnId><Othr><Id>${SEPA_NOT_PROVIDED}</Id></Othr></FinInstnId> when you do not have it.`,
      });
    } else if (!bic && othrId !== SEPA_NOT_PROVIDED) {
      at(xmlDescend(fin, 'Othr', 'Id') ?? fin, `${path}/FinInstnId/Othr/Id`, {
        code: 'AGENT_OTHER_ID',
        severity: 'warning',
        basis: 'bank-practice',
        message: `The ${who} is identified with "${othrId}". The EPC guidelines allow only ${SEPA_NOT_PROVIDED} here when no BIC is given.`,
        fix: `Write ${SEPA_NOT_PROVIDED}, or give the BIC instead.`,
      });
    }
  };

  const checkAccountIsIban = (account: XmlElement | null, path: string, who: string): void => {
    const id = xmlChild(account, 'Id');
    if (!id || xmlChild(id, 'IBAN') || id.children.length === 0) return;
    at(id, `${path}/Id`, {
      code: 'ACCOUNT_NOT_IBAN',
      severity: 'warning',
      basis: 'bank-practice',
      value: null,
      message: `The ${who} is not identified by an IBAN. The EPC guidelines allow only an IBAN here.`,
      fix: 'Give the account as <Id><IBAN>...</IBAN></Id>.',
    });
  };

  const checkRequestedDate = (p: SepaPaymentInfo): void => {
    if (p.requestedDate === null) return;
    const date = parseXsdDate(p.requestedDate.slice(0, 10));
    if (!date) return; // schema
    const local = isDebit ? 'ReqdColltnDt' : 'ReqdExctnDt';
    const el = xmlChild(p.el, local);
    if (!el) return;
    const target = xmlChild(el, 'Dt') ?? xmlChild(el, 'DtTm') ?? el;
    const path = target === el ? `${p.path}/${local}` : `${p.path}/${local}/${target.local}`;
    const what = isDebit ? 'requested collection date' : 'requested execution date';
    if (compareDates(date, today) < 0) {
      at(target, path, {
        code: 'REQUESTED_DATE_PAST',
        severity: 'warning',
        basis: 'bank-practice',
        message: `The ${what} (${p.requestedDate}) is in the past. Banks either reject such a file or move the date forward.`,
        fix: 'Set a date that is today or later, allowing for your bank’s cut-off time.',
      });
    } else {
      const dow = dayOfWeek(date);
      if (dow === 0 || dow === 6) {
        at(target, path, {
          code: 'REQUESTED_DATE_WEEKEND',
          severity: 'warning',
          basis: 'bank-practice',
          message: `The ${what} (${p.requestedDate}) is a ${dow === 6 ? 'Saturday' : 'Sunday'}. SEPA payments settle on banking days, so the bank will move the date or reject the file. Public holidays are not checked.`,
          fix: 'Choose a banking day.',
        });
      }
    }
  };

  for (const p of parsed.payments) {
    const where = `Payment Information ${p.index}`;
    let pmtScaled = 0n;
    let pmtReadable = true;
    let pmtCentsExact = true;

    if (p.id !== null && p.id !== '') {
      const first = pmtInfIdSeen.get(p.id);
      if (first) {
        at(xmlChild(p.el, 'PmtInfId') ?? p.el, `${p.path}/PmtInfId`, {
          code: 'DUPLICATE_PMT_INF_ID',
          severity: 'warning',
          basis: 'bank-practice',
          message: `The payment information identification "${p.id}" is also used by Payment Information ${first.index} (line ${first.line}). Each block should have its own identifier so that status reports can be matched.`,
          fix: 'Give each <PmtInf> block a different <PmtInfId>.',
        });
      } else pmtInfIdSeen.set(p.id, p);
    }

    const methodEl = xmlChild(p.el, 'PmtMtd');
    if (methodEl && message && p.method !== null && p.method !== '' && p.method !== SEPA_PAYMENT_METHOD[message] && (!isDebit || parsed.schemaId === null)) {
      at(methodEl, `${p.path}/PmtMtd`, {
        code: 'PAYMENT_METHOD',
        severity: 'error',
        basis: 'sepa-rule',
        message: `The payment method is "${p.method}". A SEPA ${isDebit ? 'direct debit' : 'credit transfer'} uses ${SEPA_PAYMENT_METHOD[message]} only.`,
        fix: `Change <PmtMtd> to ${SEPA_PAYMENT_METHOD[message]}.`,
      });
    }

    const chrgEl = xmlChild(p.el, 'ChrgBr');
    if (chrgEl && p.chargeBearer !== null && p.chargeBearer !== '' && p.chargeBearer !== SEPA_CHARGE_BEARER) {
      at(chrgEl, `${p.path}/ChrgBr`, {
        code: 'CHARGE_BEARER',
        severity: 'error',
        basis: 'sepa-rule',
        message: `The charge bearer is "${p.chargeBearer}". SEPA payments use ${SEPA_CHARGE_BEARER} only (each side pays its own bank’s charges).`,
        fix: `Change <ChrgBr> to ${SEPA_CHARGE_BEARER}, or remove the element.`,
      });
    }

    checkRequestedDate(p);
    if (isDebit) {
      checkAgent(xmlChild(p.el, 'CdtrAgt'), `${p.path}/CdtrAgt`, 'creditor agent (your bank)');
      checkAccountIsIban(xmlChild(p.el, 'CdtrAcct'), `${p.path}/CdtrAcct`, 'creditor account');
      if (p.creditorSchemeId) checkCreditorSchemeId(p.creditorSchemeId);
    } else {
      checkAgent(xmlChild(p.el, 'DbtrAgt'), `${p.path}/DbtrAgt`, 'debtor agent (your bank)');
      checkAccountIsIban(xmlChild(p.el, 'DbtrAcct'), `${p.path}/DbtrAcct`, 'debtor account');
    }

    for (const t of p.transactions) {
      /* Amount */
      if (t.amountEl && t.amountText !== null) {
        const amountPath = isDebit ? `${t.path}/InstdAmt` : `${t.path}/Amt/InstdAmt`;
        const dec = parseDecimal(t.amountText);
        if (!dec || dec.scaled < 0n) {
          pmtReadable = false;
        } else {
          pmtScaled += dec.scaled;
          if (scaledToCents(dec.scaled) === null) pmtCentsExact = false;
          if (dec.scaled === 0n) {
            at(t.amountEl, amountPath, {
              code: 'AMOUNT_ZERO',
              severity: 'error',
              basis: 'sepa-rule',
              message: 'The amount is zero. A SEPA transaction must be for at least 0.01.',
              fix: 'Remove the transaction or correct the amount.',
            });
          } else if (dec.fractionDigits > 2 && dec.fractionDigits <= 5) {
            at(t.amountEl, amountPath, {
              code: 'AMOUNT_DECIMALS',
              severity: 'error',
              basis: 'sepa-rule',
              message: `The amount has ${dec.fractionDigits} digits after the decimal point. A euro amount has at most two.`,
              fix: 'Round the amount to whole cents, for example 12.35.',
            });
          }
          if (dec.scaled > centsToScaled(SEPA_MAX_AMOUNT_CENTS)) {
            at(t.amountEl, amountPath, {
              code: 'AMOUNT_TOO_LARGE',
              severity: 'warning',
              basis: 'bank-practice',
              message: 'The amount is larger than 999,999,999.99, the largest amount the EPC guidelines allow for one transaction.',
              fix: 'Check the amount; split the payment if it is really that large.',
            });
          }
        }
        if (t.currency !== null && /^[A-Z]{3}$/.test(t.currency)) {
          if (!currencies.includes(t.currency)) currencies.push(t.currency);
          if (t.currency !== SEPA_CURRENCY) {
            at(t.amountEl, `${amountPath}/@Ccy`, {
              code: 'AMOUNT_CURRENCY',
              severity: 'error',
              basis: 'sepa-rule',
              value: t.currency,
              field: 'Instructed Amount / Currency',
              message: `The amount is in ${t.currency}. SEPA payments are in euro only.`,
              fix: 'Use Ccy="EUR". A payment in another currency is not a SEPA payment; ask your bank how to send it.',
            });
          }
        }
      } else {
        pmtReadable = false;
      }

      /* End-to-end identification */
      if (t.endToEndId !== null && t.endToEndId !== '' && t.endToEndId !== SEPA_NOT_PROVIDED) {
        const first = endToEndSeen.get(t.endToEndId);
        if (first) {
          at(xmlDescend(t.el, 'PmtId', 'EndToEndId') ?? t.el, `${t.path}/PmtId/EndToEndId`, {
            code: 'DUPLICATE_END_TO_END_ID',
            severity: 'warning',
            basis: 'bank-practice',
            message: `The end-to-end identification "${t.endToEndId}" is also used by the transaction on line ${first.line}. It may be a duplicated payment; if not, the two payments cannot be told apart in statements.`,
            fix: 'Remove the duplicate, or give each transaction its own end-to-end identification.',
          });
        } else endToEndSeen.set(t.endToEndId, t);
      }

      /* Charge bearer at transaction level */
      const tChrg = xmlChild(t.el, 'ChrgBr');
      const tChrgText = tChrg ? tChrg.text.trim() : '';
      if (tChrg && tChrgText !== '' && tChrgText !== SEPA_CHARGE_BEARER) {
        at(tChrg, `${t.path}/ChrgBr`, {
          code: 'CHARGE_BEARER',
          severity: 'error',
          basis: 'sepa-rule',
          message: `The charge bearer is "${tChrgText}". SEPA payments use ${SEPA_CHARGE_BEARER} only (each side pays its own bank’s charges).`,
          fix: `Change <ChrgBr> to ${SEPA_CHARGE_BEARER}, or remove the element.`,
        });
      }

      /* Payment type information */
      if (p.paymentType && t.paymentType) {
        at(t.paymentType.el, `${t.path}/PmtTpInf`, {
          code: 'PAYMENT_TYPE_BOTH_LEVELS',
          severity: 'warning',
          basis: 'bank-practice',
          value: null,
          message: '<PmtTpInf> is given both for the payment information block and for this transaction. The EPC guidelines want it in one place or the other.',
          fix: 'Keep <PmtTpInf> at <PmtInf> level and remove it from the transactions (or the reverse).',
        });
      }
      const pt = t.paymentType ?? p.paymentType;
      const ptPath = t.paymentType ? `${t.path}/PmtTpInf` : `${p.path}/PmtTpInf`;
      if (pt && pt.serviceLevel !== null && pt.serviceLevel !== SEPA_SERVICE_LEVEL && (t.paymentType || t.index === 1)) {
        const svc = xmlChild(pt.el, 'SvcLvl');
        at(xmlChild(svc, 'Cd') ?? xmlChild(svc, 'Prtry') ?? pt.el, `${ptPath}/SvcLvl/${xmlChild(svc, 'Cd') ? 'Cd' : 'Prtry'}`, {
          code: 'SERVICE_LEVEL',
          severity: isDebit ? 'error' : 'warning',
          basis: isDebit ? 'sepa-rule' : 'bank-practice',
          value: pt.serviceLevel,
          message: isDebit
            ? `The service level is "${pt.serviceLevel}". A SEPA direct debit must carry <SvcLvl><Cd>SEPA</Cd></SvcLvl>.`
            : `The service level is "${pt.serviceLevel}", not SEPA. If this is not meant to be a SEPA credit transfer (for example an urgent or foreign payment), the SEPA rules this tool checks may not apply to it.`,
          fix: isDebit ? 'Change the service level code to SEPA.' : 'For a SEPA credit transfer use <SvcLvl><Cd>SEPA</Cd></SvcLvl>.',
        });
      }

      if (isDebit) {
        /* Sequence type and local instrument */
        if (t.paymentType || t.index === 1) {
          const anchor = pt?.el ?? (t.paymentType ? t.el : p.el);
          const anchorPath = pt ? ptPath : `${p.path}/PmtTpInf`;
          if (!pt || pt.sequenceType === null) {
            at(anchor, `${anchorPath}/SeqTp`, {
              code: 'SEQUENCE_TYPE_MISSING',
              severity: 'error',
              basis: 'sepa-rule',
              value: null,
              field: 'Sequence Type',
              message: `${pt ? '<PmtTpInf> has no sequence type (<SeqTp>)' : `${where} has no <PmtTpInf>, so its collections have no sequence type`}. Every SEPA direct debit must say whether it is a first (FRST), recurring (RCUR), final (FNAL) or one-off (OOFF) collection.`,
              fix: 'Add <SeqTp> to <PmtTpInf>, after <LclInstrm>.',
            });
          } else if (pt.sequenceType !== '' && !getSepaSequenceType(pt.sequenceType) && (parsed.schemaId === 'pain.008.001.08' ? pt.sequenceType === 'RPRE' : parsed.schemaId === null)) {
            at(xmlChild(pt.el, 'SeqTp') ?? pt.el, `${ptPath}/SeqTp`, {
              code: 'SEQUENCE_TYPE',
              severity: 'error',
              basis: 'sepa-rule',
              message: `"${pt.sequenceType}" is not a SEPA sequence type. Use FRST, RCUR, FNAL or OOFF.`,
              fix: 'Use FRST for the first collection of a series, RCUR for later ones, FNAL for the last one, or OOFF for a one-off collection.',
            });
          }
          if (!pt || pt.localInstrument === null) {
            if (pt) {
              at(pt.el, `${ptPath}/LclInstrm`, {
                code: 'LOCAL_INSTRUMENT_MISSING',
                severity: 'error',
                basis: 'sepa-rule',
                value: null,
                field: 'Local Instrument',
                message: '<PmtTpInf> has no local instrument (<LclInstrm>). A SEPA direct debit must say which scheme it belongs to: CORE or B2B.',
                fix: 'Add <LclInstrm><Cd>CORE</Cd></LclInstrm> (or B2B) after <SvcLvl>.',
              });
            }
          } else {
            const liEl = xmlDescend(pt.el, 'LclInstrm', 'Cd') ?? xmlDescend(pt.el, 'LclInstrm', 'Prtry') ?? pt.el;
            const liPath = `${ptPath}/LclInstrm/${liEl.local === 'Prtry' ? 'Prtry' : 'Cd'}`;
            if (pt.localInstrument !== '' && !localInstruments.has(pt.localInstrument)) localInstruments.set(pt.localInstrument, { el: liEl, path: liPath });
            if (SEPA_LEGACY_LOCAL_INSTRUMENTS.includes(pt.localInstrument)) {
              at(liEl, liPath, {
                code: 'LOCAL_INSTRUMENT_LEGACY',
                severity: 'warning',
                basis: 'bank-practice',
                message: `The local instrument "${pt.localInstrument}" was used by some banking communities in the past. The current EPC guidelines know only CORE and B2B.`,
                fix: 'Use CORE unless your bank tells you otherwise.',
              });
            } else if (pt.localInstrument !== '' && !getSepaLocalInstrument(pt.localInstrument)) {
              at(liEl, liPath, {
                code: 'LOCAL_INSTRUMENT',
                severity: 'error',
                basis: 'sepa-rule',
                message: `"${pt.localInstrument}" is not a SEPA direct debit scheme. The local instrument must be CORE or B2B.`,
                fix: 'Use CORE for the Core scheme or B2B for the business-to-business scheme, in capitals.',
              });
            }
          }
          if (pt && pt.serviceLevel === null) {
            at(pt.el, `${ptPath}/SvcLvl`, {
              code: 'SERVICE_LEVEL_MISSING',
              severity: 'warning',
              basis: 'bank-practice',
              value: null,
              field: 'Service Level',
              message: '<PmtTpInf> has no service level. The EPC guidelines make <SvcLvl><Cd>SEPA</Cd></SvcLvl> mandatory for a SEPA direct debit.',
              fix: 'Add <SvcLvl><Cd>SEPA</Cd></SvcLvl> as the first element of <PmtTpInf>.',
            });
          }
        }

        /* Creditor identifier */
        if (t.creditorSchemeId) checkCreditorSchemeId(t.creditorSchemeId);
        if (!p.creditorSchemeId && !t.creditorSchemeId) {
          at(t.el, `${t.path}/DrctDbtTx/CdtrSchmeId`, {
            code: 'CREDITOR_ID_MISSING',
            severity: 'error',
            basis: 'sepa-rule',
            value: null,
            field: 'Creditor Scheme Identification',
            message: 'This collection has no creditor identifier: there is no <CdtrSchmeId> in the payment information block or in the transaction. A SEPA direct debit must carry it in one of the two places.',
            fix: 'Add <CdtrSchmeId> with your creditor identifier to the <PmtInf> block (after <ChrgBr>, before the first transaction).',
          });
        } else if (p.creditorSchemeId && t.creditorSchemeId) {
          at(t.creditorSchemeId.el, t.creditorSchemeId.path, {
            code: 'CREDITOR_ID_BOTH_LEVELS',
            severity: 'warning',
            basis: 'bank-practice',
            value: null,
            message: 'The creditor identifier is given both in the payment information block and in this transaction. The EPC guidelines want it at one level or the other.',
            fix: 'Keep <CdtrSchmeId> in the <PmtInf> block and remove it from the transactions.',
          });
        }

        /* Mandate */
        const mandatePath = `${t.path}/DrctDbtTx/MndtRltdInf`;
        const mandateEl = xmlDescend(t.el, 'DrctDbtTx', 'MndtRltdInf');
        const m = t.mandate;
        if (!m || m.mandateId === null) {
          at(mandateEl ?? t.el, `${mandatePath}/MndtId`, {
            code: 'MANDATE_ID_MISSING',
            severity: 'error',
            basis: 'sepa-rule',
            value: null,
            field: 'Mandate Identification',
            message: 'This collection has no mandate identification (<MndtId>). Every SEPA direct debit must refer to the mandate the debtor signed.',
            fix: 'Add <DrctDbtTx><MndtRltdInf><MndtId>...</MndtId><DtOfSgntr>...</DtOfSgntr></MndtRltdInf></DrctDbtTx> to the transaction.',
          });
        }
        if (!m || m.dateOfSignature === null) {
          at(mandateEl ?? t.el, `${mandatePath}/DtOfSgntr`, {
            code: 'MANDATE_DATE_MISSING',
            severity: 'error',
            basis: 'sepa-rule',
            value: null,
            field: 'Date Of Signature',
            message: 'This collection has no mandate signature date (<DtOfSgntr>). Every SEPA direct debit must state the date on which the debtor signed the mandate.',
            fix: 'Add <DtOfSgntr>YYYY-MM-DD</DtOfSgntr> after <MndtId>.',
          });
        } else {
          const signed = parseXsdDate(m.dateOfSignature);
          if (signed && compareDates(signed, today) > 0) {
            at(xmlChild(mandateEl, 'DtOfSgntr') ?? t.el, `${mandatePath}/DtOfSgntr`, {
              code: 'MANDATE_DATE_FUTURE',
              severity: 'warning',
              basis: 'bank-practice',
              message: `The mandate signature date (${m.dateOfSignature}) is in the future. A mandate cannot have been signed after today.`,
              fix: 'Enter the date on which the debtor actually signed the mandate.',
            });
          }
        }
        if (m && (m.amendmentIndicator === 'true' || m.amendmentIndicator === '1') && !m.hasAmendmentDetails) {
          at(xmlChild(mandateEl, 'AmdmntInd') ?? t.el, `${mandatePath}/AmdmntInd`, {
            code: 'AMENDMENT_DETAILS_MISSING',
            severity: 'warning',
            basis: 'bank-practice',
            message: 'The amendment indicator is true, but there are no amendment details (<AmdmntInfDtls>). The EPC guidelines require the details of what changed in the mandate.',
            fix: 'Add <AmdmntInfDtls> with the original mandate id, creditor identifier or debtor account, or set <AmdmntInd> to false.',
          });
        }
        checkAgent(xmlChild(t.el, 'DbtrAgt'), `${t.path}/DbtrAgt`, 'debtor agent (the payer’s bank)');
        checkAccountIsIban(xmlChild(t.el, 'DbtrAcct'), `${t.path}/DbtrAcct`, 'debtor account');
      } else {
        /* Credit transfer */
        const cdtrAgt = xmlChild(t.el, 'CdtrAgt');
        if (cdtrAgt) {
          const fin = xmlChild(cdtrAgt, 'FinInstnId');
          if (fin && !xmlChild(fin, 'BICFI') && !xmlChild(fin, 'BIC') && fin.children.length > 0) {
            at(cdtrAgt, `${t.path}/CdtrAgt`, {
              code: 'CREDITOR_AGENT_WITHOUT_BIC',
              severity: 'warning',
              basis: 'bank-practice',
              value: null,
              message: 'The creditor agent is given without a BIC. The EPC guideline allows only a BIC here and says to leave <CdtrAgt> out completely when the BIC is not known.',
              fix: 'Give the BIC of the payee’s bank, or remove <CdtrAgt>.',
            });
          }
        }
        checkAccountIsIban(xmlChild(t.el, 'CdtrAcct'), `${t.path}/CdtrAcct`, 'creditor account');
      }

      /* Remittance information */
      const rmt = xmlChild(t.el, 'RmtInf');
      if (rmt) {
        const ustrd = xmlChildren(rmt, 'Ustrd');
        const strd = xmlChildren(rmt, 'Strd');
        if (ustrd.length > 0 && strd.length > 0) {
          at(rmt, `${t.path}/RmtInf`, {
            code: 'REMITTANCE_BOTH',
            severity: 'warning',
            basis: 'bank-practice',
            value: null,
            message: 'The remittance information has both unstructured text (<Ustrd>) and a structured reference (<Strd>). The EPC guidelines allow one or the other.',
            fix: 'Keep either <Ustrd> or <Strd>.',
          });
        } else if (ustrd.length > 1 || strd.length > 1) {
          const local = ustrd.length > 1 ? 'Ustrd' : 'Strd';
          at((ustrd.length > 1 ? ustrd : strd)[1]!, `${t.path}/RmtInf/${local}[2]`, {
            code: 'REMITTANCE_REPEATED',
            severity: 'warning',
            basis: 'bank-practice',
            value: null,
            message: `<${local}> appears ${(ustrd.length > 1 ? ustrd : strd).length} times. The ISO schema allows that, but the EPC guidelines allow one occurrence${local === 'Ustrd' ? ' of up to 140 characters' : ''}.`,
            fix: `Combine the remittance information into a single <${local}>.`,
          });
        }
        for (let si = 0; si < strd.length; si++) {
          const cri = xmlChild(strd[si]!, 'CdtrRefInf');
          if (!cri) continue;
          const criPath = `${t.path}/RmtInf/Strd${strd.length > 1 ? `[${si + 1}]` : ''}/CdtrRefInf`;
          const typeCd = xmlDescend(cri, 'Tp', 'CdOrPrtry', 'Cd');
          const refEl = xmlChild(cri, 'Ref');
          if (typeCd && typeCd.text.trim() !== 'SCOR' && typeCd.text.trim() !== '') {
            at(typeCd, `${criPath}/Tp/CdOrPrtry/Cd`, {
              code: 'CREDITOR_REFERENCE_TYPE',
              severity: 'warning',
              basis: 'bank-practice',
              message: `The creditor reference type is "${typeCd.text.trim()}". The EPC guidelines allow only SCOR here.`,
              fix: 'Use <Cd>SCOR</Cd>.',
            });
          }
          if (refEl) {
            const ref = refEl.text.trim();
            const issuer = xmlText(cri, 'Tp', 'Issr');
            if ((issuer === 'ISO' || looksLikeRfReference(ref)) && !isValidRfReference(ref)) {
              at(refEl, `${criPath}/Ref`, {
                code: 'RF_REFERENCE',
                severity: 'warning',
                basis: 'bank-practice',
                message: `${issuer === 'ISO' ? 'The reference is declared as an ISO 11649 creditor reference' : 'The reference looks like an ISO 11649 creditor reference (it starts with RF)'}, but it is not a valid one: an RF reference is "RF", two check digits and up to 21 letters or digits, and its check digits must match. Banks are not obliged to check this, but the payee may not be able to match the payment.`,
                fix: 'Copy the reference again from the invoice.',
              });
            }
          }
        }
      }
    }

    grandScaled += pmtScaled;
    if (!pmtReadable) allAmountsReadable = false;
    if (!pmtCentsExact) grandCentsExact = false;
    checkCount(xmlChild(p.el, 'NbOfTxs'), p.el, p.path, p.nbOfTxs, p.transactions.length, 'PMT', where, isDebit ? 'DrctDbtTxInf' : 'CdtTrfTxInf');
    checkControlSum(xmlChild(p.el, 'CtrlSum'), p.el, p.path, p.ctrlSum, pmtScaled, pmtReadable, 'PMT', where);

    paymentSummaries.push({
      index: p.index,
      line: p.line,
      id: p.id ?? '',
      requestedDate: p.requestedDate ?? '',
      ownName: p.ownParty.name ?? '',
      ownIban: p.ownParty.iban ?? '',
      sequenceType: p.paymentType?.sequenceType ?? '',
      transactionCount: p.transactions.length,
      total: formatScaled(pmtScaled),
      totalCents: pmtCentsExact ? scaledToCents(pmtScaled) : null,
    });
  }

  if (header) {
    checkCount(xmlChild(header.el, 'NbOfTxs'), header.el, header.path, header.nbOfTxs, parsed.transactionCount, 'GRP', 'The message', isDebit ? 'DrctDbtTxInf' : 'CdtTrfTxInf');
    checkControlSum(xmlChild(header.el, 'CtrlSum'), header.el, header.path, header.ctrlSum, grandScaled, allAmountsReadable, 'GRP', 'The message');
  }

  if (isDebit && localInstruments.size > 1) {
    const [first, ...rest] = [...localInstruments.entries()];
    for (const [code, loc] of rest) {
      at(loc.el, loc.path, {
        code: 'LOCAL_INSTRUMENT_MIXED',
        severity: 'error',
        basis: 'sepa-rule',
        value: code,
        message: `This file mixes local instruments: "${first![0]}" and "${code}". All collections in one message must belong to the same scheme.`,
        fix: 'Put Core and B2B collections in separate files.',
      });
    }
  }

  /* --------------------------------- Notes -------------------------------- */

  if (message !== null && parsed.body) {
    fileLevel({
      code: 'NOT_CHECKED_OFFLINE',
      severity: 'info',
      basis: 'tool',
      message: isDebit
        ? 'Not checked, because it cannot be done from the file alone: whether the accounts and BICs exist, whether the message identification was used before, whether the collection dates respect your bank’s submission deadlines, whether FRST/RCUR match earlier collections, and public holidays.'
        : 'Not checked, because it cannot be done from the file alone: whether the accounts and BICs exist, whether the message identification was used before, your bank’s cut-off times, and public holidays.',
      fix: 'No action needed.',
    });
  }

  for (const [code, s] of suppressed) {
    fileLevel({
      code: 'MORE_FINDINGS_NOT_LISTED',
      severity: 'info',
      basis: 'tool',
      value: code,
      message: `${plural(s.count, `more ${s.severity === 'info' ? 'note' : s.severity}`)} of the kind ${code} ${s.count === 1 ? 'is' : 'are'} not listed; the first ${cap} are shown.`,
      fix: 'Fix the cause of the listed ones and check the file again.',
    });
  }

  sortSepaFindings(out);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of out) counts[f.severity]++;
  for (const s of suppressed.values()) counts[s.severity] += s.count;

  const requestedDates = [...new Set(parsed.payments.map((p) => p.requestedDate ?? '').filter((d) => d !== ''))].sort();
  const ownParties: { name: string; iban: string }[] = [];
  for (const p of parsed.payments) {
    const name = p.ownParty.name ?? '';
    const iban = p.ownParty.iban ?? '';
    if (!ownParties.some((o) => o.name === name && o.iban === iban)) ownParties.push({ name, iban });
  }
  const summary: SepaFileSummary = {
    message,
    version: parsed.messageIdentifier ?? '',
    kind: message === 'pain.001' ? 'Credit transfer' : message === 'pain.008' ? 'Direct debit' : '',
    messageId: header?.msgId ?? '',
    created: header?.creDtTm ?? '',
    initiatingParty: header?.initiatingPartyName ?? '',
    paymentCount: parsed.payments.length,
    transactionCount: parsed.transactionCount,
    total: formatScaled(grandScaled),
    totalCents: grandCentsExact ? scaledToCents(grandScaled) : null,
    currencies,
    requestedDates,
    ownParties,
    localInstrument: [...localInstruments.keys()].join(', '),
    creditorIds,
    payments: paymentSummaries,
  };

  return { findings: out, counts, summary, noErrors: counts.error === 0, verdict: sepaVerdictText(counts) };
}

const BANK_CAVEAT =
  'This checks the file against the ISO 20022 schema and the published SEPA rules only. Your bank applies its own additional requirements, so confirm with your bank before relying on the file.';

/** Overall verdict. Deliberately never says that a bank will accept the file. */
export function sepaVerdictText(counts: { error: number; warning: number; info: number }): string {
  if (counts.error > 0) {
    return `${plural(counts.error, 'error')} found${counts.warning > 0 ? ` and ${plural(counts.warning, 'warning')}` : ''}. Fix the errors before sending this file to your bank.`;
  }
  if (counts.warning > 0) {
    return `No errors found, with ${plural(counts.warning, 'warning')} to review. ${BANK_CAVEAT}`;
  }
  return `No errors found. ${BANK_CAVEAT}`;
}
