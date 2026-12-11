/**
 * Tolerant reader for pain.001 (credit transfer) and pain.008 (direct debit)
 * files. parseSepa never throws: a file that is not XML, is cut off, or is a
 * different message still yields a ParsedSepaFile with findings.
 *
 * The reader matches elements by local name, so a namespace prefix
 * (<ns2:Document>) makes no difference, and it reads both the 2009 and the
 * 2019 element names (BIC / BICFI, a plain ReqdExctnDt / ReqdExctnDt with Dt).
 */

import type { SepaMessageKind } from './codes.js';
import { makeSepaFinding } from './findings.js';
import { parseDecimal, scaledToCents } from './format.js';
import { SEPA_SCHEMA_IDS, type SepaSchemaId } from './schemaTypes.js';
import type {
  ParsedSepaFile,
  SepaCreditorSchemeIdView,
  SepaFinding,
  SepaGroupHeader,
  SepaMandateView,
  SepaPartyView,
  SepaPaymentInfo,
  SepaPaymentTypeView,
  SepaTransaction,
} from './types.js';
import { readXml, xmlChild, xmlChildren, xmlDescend, xmlPosition, xmlText, type XmlElement, type XmlProblem, type XmlReadOptions } from './xml.js';

export interface SepaParseOptions {
  /** Limits of the XML reader (input length, depth, element count). */
  readonly xml?: XmlReadOptions;
}


/** Extract "pain.001.001.09" from a namespace URI, or null. Tolerates suffixes such as national variants. */
export function sepaMessageIdentifierFromNamespace(ns: string | null): string | null {
  if (!ns) return null;
  const m = /(?:^|[:/])((?:pain|pacs|camt|acmt|admi|auth|remt|tsmt|head)\.\d{3}\.\d{3}\.\d{2}(?:\.[A-Za-z0-9.]+)?)$/.exec(ns.trim());
  return m ? m[1]!.replace(/\.xsd$/i, '') : null;
}

function isSchemaId(value: string | null): value is SepaSchemaId {
  return value !== null && (SEPA_SCHEMA_IDS as readonly string[]).includes(value);
}

const XML_FIXES: Readonly<Partial<Record<XmlProblem['code'], string>>> = {
  XML_EMPTY: 'Choose the XML file your accounting or payroll software exported.',
  XML_TOO_LARGE: 'Split the payments into several files.',
  XML_DOCTYPE: 'Remove the <!DOCTYPE ...> declaration and export the file again.',
  XML_NO_ROOT: 'Check that this is the XML payment file and not, for example, a spreadsheet or a PDF.',
  XML_UNCLOSED_TAG: 'Export the file again; if it was edited by hand, add the missing end tag.',
  XML_MISMATCHED_TAG: 'Close the inner element before the outer one.',
  XML_UNEXPECTED_END_TAG: 'Remove the stray end tag or add the matching start tag.',
  XML_UNKNOWN_ENTITY: 'Write the character itself (the file is UTF-8), or use a numeric reference such as &#233;.',
  XML_BARE_AMPERSAND: 'Write &amp; instead of &.',
  XML_BAD_TAG: 'Write a literal < in text as &lt;.',
};

function child(el: XmlElement | null, path: string, local: string): { el: XmlElement; path: string } | null {
  const c = xmlChild(el, local);
  return c ? { el: c, path: `${path}/${local}` } : null;
}

function agentBic(agent: XmlElement | null): string | null {
  const fin = xmlChild(agent, 'FinInstnId');
  return xmlText(fin, 'BICFI') ?? xmlText(fin, 'BIC');
}

function party(partyEl: XmlElement | null, account: XmlElement | null, agent: XmlElement | null): SepaPartyView {
  return {
    name: xmlText(partyEl, 'Nm'),
    iban: xmlText(account, 'Id', 'IBAN'),
    bic: agentBic(agent),
    country: xmlText(partyEl, 'PstlAdr', 'Ctry'),
  };
}

function paymentType(el: XmlElement | null): SepaPaymentTypeView | null {
  if (!el) return null;
  return {
    el,
    serviceLevel: xmlText(el, 'SvcLvl', 'Cd') ?? xmlText(el, 'SvcLvl', 'Prtry'),
    localInstrument: xmlText(el, 'LclInstrm', 'Cd') ?? xmlText(el, 'LclInstrm', 'Prtry'),
    sequenceType: xmlText(el, 'SeqTp'),
    categoryPurpose: xmlText(el, 'CtgyPurp', 'Cd') ?? xmlText(el, 'CtgyPurp', 'Prtry'),
  };
}

function creditorSchemeId(node: { el: XmlElement; path: string } | null): SepaCreditorSchemeIdView | null {
  if (!node) return null;
  const othr = xmlDescend(node.el, 'Id', 'PrvtId', 'Othr');
  return { el: node.el, path: node.path, id: xmlText(othr, 'Id'), schemeName: xmlText(othr, 'SchmeNm', 'Prtry') ?? xmlText(othr, 'SchmeNm', 'Cd') };
}

function indexedPath(base: string, local: string, index: number, total: number): string {
  return total > 1 ? `${base}/${local}[${index}]` : `${base}/${local}`;
}

export function parseSepa(input: string, options: SepaParseOptions = {}): ParsedSepaFile {
  const text = typeof input === 'string' ? input : '';
  const xml = readXml(text, options.xml);
  const findings: SepaFinding[] = [];

  for (const p of xml.problems) {
    findings.push(
      makeSepaFinding({
        code: p.code,
        severity: 'error',
        basis: 'iso-schema',
        line: p.line,
        start: p.column,
        end: p.column,
        message: p.message,
        fix: XML_FIXES[p.code] ?? 'Export the file again from the software that produced it; the XML is not well formed.',
      }),
    );
  }

  const root = xml.root;
  let message: SepaMessageKind | null = null;
  let schemaId: SepaSchemaId | null = null;
  let messageIdentifier: string | null = null;
  let namespace: string | null = null;
  let body: XmlElement | null = null;
  let groupHeader: SepaGroupHeader | null = null;
  const payments: SepaPaymentInfo[] = [];
  let transactionCount = 0;

  if (root) {
    const rootLine = xmlPosition(xml, root.pos).line;
    // Some systems wrap the Document in an envelope; only a top-level Document is accepted.
    const document = root.local === 'Document' ? root : null;
    if (!document) {
      findings.push(
        makeSepaFinding({
          code: 'NOT_A_PAYMENT_INITIATION',
          severity: 'error',
          basis: 'iso-schema',
          line: rootLine,
          value: root.name,
          message: `The outermost element is <${root.name}>. A pain.001 or pain.008 file starts with <Document>.`,
          fix: 'Check that this is the payment file (pain.001 credit transfer or pain.008 direct debit) and not a statement, a status report or another XML file.',
        }),
      );
    } else {
      namespace = document.ns;
      messageIdentifier = sepaMessageIdentifierFromNamespace(namespace);
      const credit = xmlChild(document, 'CstmrCdtTrfInitn');
      const debit = xmlChild(document, 'CstmrDrctDbtInitn');
      if (messageIdentifier?.startsWith('pain.001.')) message = 'pain.001';
      else if (messageIdentifier?.startsWith('pain.008.')) message = 'pain.008';
      else if (credit) message = 'pain.001';
      else if (debit) message = 'pain.008';
      if (isSchemaId(messageIdentifier)) schemaId = messageIdentifier;
      body = message === 'pain.001' ? credit : message === 'pain.008' ? debit : null;

      if (message === null) {
        const first = document.children[0];
        findings.push(
          makeSepaFinding({
            code: 'NOT_A_PAYMENT_INITIATION',
            severity: 'error',
            basis: 'iso-schema',
            line: rootLine,
            value: messageIdentifier ?? namespace ?? first?.name ?? '',
            message: messageIdentifier
              ? `This is a ${messageIdentifier} message. This tool reads pain.001 (credit transfer) and pain.008 (direct debit) files.`
              : `The file is not a pain.001 or pain.008 message: <Document> contains ${first ? `<${first.name}>` : 'nothing'} and its namespace is ${namespace ? `"${namespace}"` : 'missing'}.`,
            fix: 'Choose a payment initiation file. Statements (camt), status reports (pain.002) and other messages are not checked here.',
          }),
        );
      }
    }

    if (body) {
      const bodyPath = `Document/${body.local}`;
      const gh = child(body, bodyPath, 'GrpHdr');
      if (gh) {
        groupHeader = {
          el: gh.el,
          path: gh.path,
          msgId: xmlText(gh.el, 'MsgId'),
          creDtTm: xmlText(gh.el, 'CreDtTm'),
          nbOfTxs: xmlText(gh.el, 'NbOfTxs'),
          ctrlSum: xmlText(gh.el, 'CtrlSum'),
          initiatingPartyName: xmlText(gh.el, 'InitgPty', 'Nm'),
        };
      }
      const isCredit = message === 'pain.001';
      const txLocal = isCredit ? 'CdtTrfTxInf' : 'DrctDbtTxInf';
      const pmtEls = xmlChildren(body, 'PmtInf');
      pmtEls.forEach((pmtEl, pi) => {
        const pmtPath = indexedPath(bodyPath, 'PmtInf', pi + 1, pmtEls.length);
        const txEls = xmlChildren(pmtEl, txLocal);
        const transactions: SepaTransaction[] = [];
        txEls.forEach((txEl, ti) => {
          const txPath = indexedPath(pmtPath, txLocal, ti + 1, txEls.length);
          const amountEl = isCredit ? xmlDescend(txEl, 'Amt', 'InstdAmt') : xmlChild(txEl, 'InstdAmt');
          const amountText = amountEl ? amountEl.text.trim() : null;
          const dec = amountText !== null ? parseDecimal(amountText) : null;
          const rmt = xmlChild(txEl, 'RmtInf');
          const ustrd = xmlChildren(rmt, 'Ustrd').map((u) => u.text.trim());
          let mandate: SepaMandateView | null = null;
          let txCsi: SepaCreditorSchemeIdView | null = null;
          if (!isCredit) {
            const ddt = xmlChild(txEl, 'DrctDbtTx');
            const m = xmlChild(ddt, 'MndtRltdInf');
            mandate = {
              mandateId: xmlText(m, 'MndtId'),
              dateOfSignature: xmlText(m, 'DtOfSgntr'),
              amendmentIndicator: xmlText(m, 'AmdmntInd'),
              hasAmendmentDetails: xmlChild(m, 'AmdmntInfDtls') !== null,
            };
            txCsi = creditorSchemeId(ddt ? child(ddt, `${txPath}/DrctDbtTx`, 'CdtrSchmeId') : null);
          }
          transactions.push({
            el: txEl,
            path: txPath,
            index: ti + 1,
            line: xmlPosition(xml, txEl.pos).line,
            instructionId: xmlText(txEl, 'PmtId', 'InstrId'),
            endToEndId: xmlText(txEl, 'PmtId', 'EndToEndId'),
            amountEl,
            amountText,
            currency: amountEl ? (amountEl.attributes.find((a) => a.local === 'Ccy')?.value ?? null) : null,
            amountCents: dec && dec.scaled >= 0n && dec.fractionDigits <= 5 ? scaledToCents(dec.scaled) : null,
            counterparty: isCredit
              ? party(xmlChild(txEl, 'Cdtr'), xmlChild(txEl, 'CdtrAcct'), xmlChild(txEl, 'CdtrAgt'))
              : party(xmlChild(txEl, 'Dbtr'), xmlChild(txEl, 'DbtrAcct'), xmlChild(txEl, 'DbtrAgt')),
            remittance: ustrd.length > 0 ? ustrd.join(' ') : null,
            structuredReference: xmlText(rmt, 'Strd', 'CdtrRefInf', 'Ref'),
            purpose: xmlText(txEl, 'Purp', 'Cd') ?? xmlText(txEl, 'Purp', 'Prtry'),
            paymentType: paymentType(xmlChild(txEl, 'PmtTpInf')),
            mandate,
            creditorSchemeId: txCsi,
          });
        });
        transactionCount += transactions.length;

        const dateEl = xmlChild(pmtEl, isCredit ? 'ReqdExctnDt' : 'ReqdColltnDt');
        let requestedDate: string | null = null;
        let requestedDateHasTime = false;
        if (dateEl) {
          const dt = xmlChild(dateEl, 'Dt');
          const dtTm = xmlChild(dateEl, 'DtTm');
          if (dt) requestedDate = dt.text.trim();
          else if (dtTm) {
            requestedDate = dtTm.text.trim().slice(0, 10);
            requestedDateHasTime = true;
          } else requestedDate = dateEl.text.trim();
        }
        payments.push({
          el: pmtEl,
          path: pmtPath,
          index: pi + 1,
          line: xmlPosition(xml, pmtEl.pos).line,
          id: xmlText(pmtEl, 'PmtInfId'),
          method: xmlText(pmtEl, 'PmtMtd'),
          batchBooking: xmlText(pmtEl, 'BtchBookg'),
          nbOfTxs: xmlText(pmtEl, 'NbOfTxs'),
          ctrlSum: xmlText(pmtEl, 'CtrlSum'),
          requestedDate,
          requestedDateHasTime,
          ownParty: isCredit
            ? party(xmlChild(pmtEl, 'Dbtr'), xmlChild(pmtEl, 'DbtrAcct'), xmlChild(pmtEl, 'DbtrAgt'))
            : party(xmlChild(pmtEl, 'Cdtr'), xmlChild(pmtEl, 'CdtrAcct'), xmlChild(pmtEl, 'CdtrAgt')),
          paymentType: paymentType(xmlChild(pmtEl, 'PmtTpInf')),
          chargeBearer: xmlText(pmtEl, 'ChrgBr'),
          creditorSchemeId: isCredit ? null : creditorSchemeId(child(pmtEl, pmtPath, 'CdtrSchmeId')),
          transactions,
        });
      });
    }
  }

  return { xml, message, schemaId, messageIdentifier, namespace, body, groupHeader, payments, transactionCount, lineCount: xml.lineCount, findings };
}
