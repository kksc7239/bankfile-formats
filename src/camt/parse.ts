/**
 * Tolerant CAMT reader: XML text -> ParsedCamtFile.
 *
 * parseCamt never throws. A file that is not well-formed XML, not a camt
 * message, or cut off half way still returns a result: whatever could be read,
 * plus findings that say what is wrong and where.
 *
 * Elements are matched by local name, so `<Stmt>`, `<ns2:Stmt>` and
 * `<camt:Stmt>` are the same thing. The message type and version come from
 * the namespace of the Document element, never from the file name.
 *
 * The result is plain data (no XML nodes), so it can be posted from a Web
 * Worker to the page.
 */

import {
  CAMT_053_HIGHEST_KNOWN_VERSION,
  CAMT_BALANCE_FIELDS,
  CAMT_BATCH_FIELDS,
  CAMT_ENTRY_FIELDS,
  CAMT_HEADER_FIELDS,
  CAMT_MESSAGES,
  CAMT_NAMESPACE_PATTERN,
  CAMT_STATEMENT_FIELDS,
  CAMT_TRANSACTION_FIELDS,
  CAMT_TRANSACTION_LIST_FIELDS,
  ISO20022_NAMESPACE_PATTERN,
  getCamtMessage,
  getCamtMessageByRoot,
  type CamtFieldDef,
  type CamtFormat,
  type CamtMessageDef,
} from './fields.js';
import { makeCamtFinding } from './findings.js';
import type {
  CamtBalance,
  CamtBatch,
  CamtEntry,
  CamtFinding,
  CamtHeader,
  CamtLocation,
  CamtStatement,
  CamtTransaction,
  CamtValue,
  CamtValues,
  CamtVersionStatus,
  ParsedCamtFile,
} from './types.js';
import { parseXml, xmlAttr, xmlChild, xmlChildren, xmlText, type XmlElement, type XmlIssue, type XmlIssueCode, type XmlLimits } from './xml.js';

export interface CamtParseOptions {
  /** Limits of the XML reader (input size, nesting depth, ...). */
  readonly xmlLimits?: Partial<XmlLimits>;
}

/* ------------------------------------------------------------------ */
/* Compiled field definitions                                           */
/* ------------------------------------------------------------------ */

interface CompiledPath {
  readonly path: string;
  readonly steps: readonly string[];
  readonly attr: string | null;
  readonly format: CamtFormat;
}

interface CompiledField<K extends string> {
  readonly key: K;
  readonly paths: readonly CompiledPath[];
}

function compile<K extends string>(defs: readonly CamtFieldDef<K>[]): readonly CompiledField<K>[] {
  return defs.map((d) => ({
    key: d.key,
    paths: d.paths.map((p) => {
      const steps = p.path.split('/');
      const last = steps[steps.length - 1]!;
      const attr = last.startsWith('@') ? last.slice(1) : null;
      return { path: p.path, steps: attr === null ? steps : steps.slice(0, -1), attr, format: p.format ?? d.format };
    }),
  }));
}

const HEADER = compile(CAMT_HEADER_FIELDS);
const STATEMENT = compile(CAMT_STATEMENT_FIELDS);
const BALANCE = compile(CAMT_BALANCE_FIELDS);
const ENTRY = compile(CAMT_ENTRY_FIELDS);
const BATCH = compile(CAMT_BATCH_FIELDS);
const TRANSACTION = compile(CAMT_TRANSACTION_FIELDS);
const TRANSACTION_LISTS = compile(CAMT_TRANSACTION_LIST_FIELDS);

function collapse(s: string): string {
  return /^\S*$/.test(s) ? s : s.replace(/[ \t\r\n]+/g, ' ').trim();
}

function readOne(base: XmlElement, basePath: string, field: CompiledField<string>): CamtValue | null {
  const paths = field.paths;
  for (let c = 0; c < paths.length; c++) {
    const p = paths[c]!;
    let el: XmlElement | null = base;
    for (let i = 0; i < p.steps.length && el !== null; i++) el = xmlChild(el, p.steps[i]!);
    if (el === null) continue;
    let text: string;
    if (p.attr !== null) {
      const v = xmlAttr(el, p.attr);
      if (v === null) continue;
      text = collapse(v);
    } else {
      text = xmlText(el);
      // A container (for example <Sts><Cd>BOOK</Cd></Sts>) is not a value at this path.
      if (text === '' && el.children.length > 0) continue;
    }
    return {
      text,
      line: el.line,
      column: el.column,
      endColumn: el.column + el.name.length,
      path: `${basePath}/${p.path}`,
      candidate: c,
      format: p.format,
    };
  }
  return null;
}

function readValues<K extends string>(base: XmlElement, basePath: string, fields: readonly CompiledField<K>[]): CamtValues<K> {
  const out: Record<string, CamtValue | null> = {};
  for (const f of fields) out[f.key] = readOne(base, basePath, f);
  return out as CamtValues<K>;
}

function emptyValues<K extends string>(fields: readonly CompiledField<K>[]): CamtValues<K> {
  const out: Record<string, CamtValue | null> = {};
  for (const f of fields) out[f.key] = null;
  return out as CamtValues<K>;
}

/** Every element reached by the path, following all matches at every step. */
function readAll(base: XmlElement, basePath: string, field: CompiledField<string>): CamtValue[] {
  const out: CamtValue[] = [];
  for (let c = 0; c < field.paths.length; c++) {
    const p = field.paths[c]!;
    let level: XmlElement[] = [base];
    for (const step of p.steps) {
      const next: XmlElement[] = [];
      for (const el of level) {
        for (const child of el.children) if (child.local === step) next.push(child);
      }
      level = next;
      if (level.length === 0) break;
    }
    for (const el of level) {
      out.push({
        text: xmlText(el),
        line: el.line,
        column: el.column,
        endColumn: el.column + el.name.length,
        path: `${basePath}/${p.path}`,
        candidate: c,
        format: p.format,
      });
    }
  }
  return out;
}

function locationOf(el: XmlElement, path: string): CamtLocation {
  return { path, line: el.line, column: el.column, endColumn: el.column + el.name.length, closed: el.closed };
}

/* ------------------------------------------------------------------ */
/* XML issues -> findings                                               */
/* ------------------------------------------------------------------ */

const XML_FIXES: Readonly<Record<XmlIssueCode, string>> = {
  XML_EMPTY: 'Choose a file that has content. If the download from your bank produced an empty file, download it again.',
  XML_TOO_LARGE: 'Split the export into smaller periods, or ask the bank for paginated statements.',
  XML_DOCTYPE: 'Remove the <!DOCTYPE ...> declaration from the file, or export the statement again from the bank portal.',
  XML_UNSUPPORTED_MARKUP: 'Remove the declaration. A bank statement consists of elements, attributes and text only.',
  XML_UNTERMINATED: 'The file is probably cut off or was edited by hand. Download it again from the bank.',
  XML_BAD_TAG: 'Correct the tag. If the "<" belongs to a text such as a company name, write it as &lt;.',
  XML_BAD_NAME: 'Correct the element name.',
  XML_BAD_ATTRIBUTE: 'Write the attribute as name="value", with the value in quotes.',
  XML_DUPLICATE_ATTRIBUTE: 'Remove one of the two attributes.',
  XML_BAD_ENTITY: 'Write a literal ampersand as &amp; (for example "Smith &amp; Sons"). Only &amp; &lt; &gt; &quot; &apos; and numeric references such as &#233; are allowed.',
  XML_INVALID_CHARACTER: 'Remove the control character. It usually comes from a copy and paste or from a wrong character-set conversion.',
  XML_MISMATCHED_TAG: 'Close the elements in the reverse order they were opened. If the file was edited by hand, compare it with the original.',
  XML_UNCLOSED_ELEMENT: 'The file is probably cut off. Download it again from the bank and compare the file sizes.',
  XML_TEXT_OUTSIDE_ROOT: 'Remove the text outside the document element. If two files were pasted together, separate them.',
  XML_MULTIPLE_ROOTS: 'Split the file so that each one has a single <Document> element, and check them one at a time.',
  XML_NO_ROOT: 'Check that this is the XML statement file and not, for example, a PDF or a ZIP archive.',
  XML_DECLARATION_MISPLACED: 'Remove everything before <?xml, including empty lines and spaces.',
  XML_UNBOUND_PREFIX: 'Add the missing xmlns:prefix="..." declaration to the document element, or remove the prefix.',
  XML_TOO_DEEP: 'Check that this is a bank statement file. If it is, the file is damaged.',
  XML_TOO_MANY_ELEMENTS: 'Split the export into smaller periods.',
  XML_LIMIT: 'Check that this is a bank statement file. If it is, the file is damaged.',
};

function xmlIssueFinding(issue: XmlIssue): CamtFinding {
  return makeCamtFinding({
    code: issue.code,
    severity: 'error',
    line: issue.line,
    recordType: 'XML',
    start: issue.column,
    end: issue.column,
    value: issue.found,
    message: issue.fatal ? `${issue.message} Reading stopped here; anything shown below comes from the part before this point.` : issue.message,
    fix: XML_FIXES[issue.code],
  });
}

/* ------------------------------------------------------------------ */
/* Message recognition                                                  */
/* ------------------------------------------------------------------ */

/** Look for a Document element at most three levels below the root (some systems wrap the message in an envelope). */
function findDocument(root: XmlElement): { el: XmlElement; path: string } | null {
  let level: { el: XmlElement; path: string }[] = [{ el: root, path: root.local }];
  for (let depth = 0; depth < 3; depth++) {
    const next: { el: XmlElement; path: string }[] = [];
    for (const item of level) {
      for (const child of item.el.children) {
        const path = `${item.path}/${child.local}`;
        if (child.local === 'Document') return { el: child, path };
        if (next.length < 200) next.push({ el: child, path });
      }
    }
    level = next;
  }
  return null;
}

function versionStatusOf(message: CamtMessageDef, version: number | null): CamtVersionStatus {
  if (version === null) return 'unknown';
  if (message.reviewedVersions.includes(version)) return 'reviewed';
  if (version < 1) return 'unknown';
  if (message.type === 'camt.053' && version > CAMT_053_HIGHEST_KNOWN_VERSION) return 'unknown';
  return 'not-reviewed';
}

export function parseCamt(input: string, options: CamtParseOptions = {}): ParsedCamtFile {
  const doc = parseXml(input, options.xmlLimits);
  const findings: CamtFinding[] = doc.issues.map(xmlIssueFinding);
  const root = doc.root;

  const base = {
    lineCount: doc.lineCount,
    wellFormed: doc.wellFormed,
    truncated: doc.stopped,
    declaredEncoding: doc.declaredEncoding,
    hasBom: doc.hasBom,
  };
  const unrecognised = (rootName: string | null, namespace: string | null): ParsedCamtFile => ({
    ...base,
    rootName,
    namespace,
    messageType: null,
    detectedBy: null,
    version: null,
    versionNumber: null,
    versionStatus: 'unknown',
    blockLabel: 'Statement',
    header: null,
    statements: [],
    findings,
  });

  if (root === null) return unrecognised(null, null);

  // 1. Find the Document element.
  let documentEl: XmlElement | null = null;
  let documentPath = root.local;
  let messageEl: XmlElement | null = null;
  if (root.local === 'Document') {
    documentEl = root;
  } else if (getCamtMessageByRoot(root.local) !== null) {
    messageEl = root;
    findings.push(
      makeCamtFinding({
        code: 'CAMT_DOCUMENT_MISSING',
        severity: 'error',
        line: root.line,
        recordType: 'File',
        start: root.column,
        end: root.column + root.name.length,
        path: root.local,
        value: root.name,
        message: `The file starts with <${root.name}> instead of <Document>. In an ISO 20022 file the message element sits inside a Document element that carries the namespace.`,
        fix: `Wrap the content in <Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.05x.001.NN"> ... </Document>, with the namespace of the message and version the file was built for.`,
      }),
    );
  } else {
    const found = findDocument(root);
    if (found !== null) {
      documentEl = found.el;
      documentPath = found.path;
      findings.push(
        makeCamtFinding({
          code: 'CAMT_WRAPPED_DOCUMENT',
          severity: 'info',
          basis: 'tool',
          line: found.el.line,
          recordType: 'File',
          start: found.el.column,
          end: found.el.column + found.el.name.length,
          path: found.path,
          message: `The Document element is not the outermost element of this file; it is wrapped in <${root.name}>. The statement inside was read. Other content of the wrapper was ignored.`,
          fix: 'Nothing to fix if your bank delivers statements this way.',
        }),
      );
    }
  }

  if (documentEl === null && messageEl === null) {
    const iso = root.ns !== null ? ISO20022_NAMESPACE_PATTERN.exec(root.ns) : null;
    findings.push(
      makeCamtFinding({
        code: 'CAMT_NOT_RECOGNISED',
        severity: 'error',
        line: root.line,
        recordType: 'File',
        start: root.column,
        end: root.column + root.name.length,
        path: root.local,
        value: root.name,
        message: iso
          ? `This is an ISO 20022 ${iso[1]} message, not a bank statement. This tool reads camt.052, camt.053 and camt.054.`
          : `This XML file is not an ISO 20022 statement: its outermost element is <${root.name}>, not <Document>. This tool reads camt.052, camt.053 and camt.054.`,
        fix: 'Choose the statement file exported by your bank (often named camt.053, C53 or "XML statement").',
      }),
    );
    return unrecognised(root.name, root.ns);
  }

  const nsEl = documentEl ?? (messageEl as XmlElement);
  const namespace = nsEl.ns;
  const at = { line: nsEl.line, start: nsEl.column, end: nsEl.column + nsEl.name.length, path: documentPath, recordType: 'File' };

  // 2. Message type and version from the namespace.
  let nsMessage: CamtMessageDef | null = null;
  let version: string | null = null;
  if (namespace !== null) {
    const strict = CAMT_NAMESPACE_PATTERN.exec(namespace);
    const loose = strict ?? /camt\.(05[234])\.\d{3}\.(\d{2})/.exec(namespace);
    if (loose) {
      nsMessage = getCamtMessage(`camt.${loose[1]}`);
      version = loose[2]!;
      if (!strict) {
        findings.push(
          makeCamtFinding({
            ...at,
            code: 'CAMT_NAMESPACE_VARIANT',
            severity: 'warning',
            value: namespace,
            message: `The namespace "${namespace}" names ${nsMessage?.type ?? 'a camt message'} but is not the ISO form urn:iso:std:iso:20022:tech:xsd:camt.05x.001.NN. It may be a national or bank-specific variant. The file was read as ${nsMessage?.type ?? 'camt'} version ${version}; elements that the variant defines differently may be missed.`,
            fix: 'Nothing to fix if your bank delivers this variant. Compare the table below with the bank\'s own view of the statement.',
          }),
        );
      }
    }
  }

  // 3. The message element under Document.
  let elMessage: CamtMessageDef | null = null;
  if (messageEl === null && documentEl !== null) {
    for (const child of documentEl.children) {
      const m = getCamtMessageByRoot(child.local);
      if (m !== null) {
        messageEl = child;
        elMessage = m;
        break;
      }
    }
  } else if (messageEl !== null) {
    elMessage = getCamtMessageByRoot(messageEl.local);
  }

  if (messageEl === null || elMessage === null) {
    const iso = namespace !== null ? ISO20022_NAMESPACE_PATTERN.exec(namespace) : null;
    const first = documentEl?.children[0];
    findings.push(
      makeCamtFinding({
        ...at,
        code: nsMessage !== null ? 'CAMT_MESSAGE_ELEMENT_MISSING' : 'CAMT_NOT_RECOGNISED',
        severity: 'error',
        value: first ? first.name : namespace,
        message:
          nsMessage !== null
            ? `The namespace says this is ${nsMessage.type}, but the Document element does not contain <${nsMessage.rootElement}>${first ? ` (it contains <${first.name}>)` : ' (it is empty)'}.`
            : iso
              ? `This is an ISO 20022 ${iso[1]} message, not a bank statement. This tool reads camt.052, camt.053 and camt.054.`
              : `The Document element does not contain a camt.052, camt.053 or camt.054 message${first ? ` (it contains <${first.name}>)` : ''}.`,
        fix:
          nsMessage !== null
            ? `Check that the file is complete. A ${nsMessage.type} file has <${nsMessage.rootElement}> directly inside <Document>.`
            : 'Choose the statement file exported by your bank (often named camt.053, C53 or "XML statement").',
      }),
    );
    return unrecognised(root.name, namespace);
  }

  if (namespace === null) {
    findings.push(
      makeCamtFinding({
        ...at,
        code: 'CAMT_NAMESPACE_MISSING',
        severity: 'error',
        message: `The Document element has no namespace (no xmlns="..." attribute). The namespace is what states the message type and version. The file was read as ${elMessage.type} because it contains <${elMessage.rootElement}>; the version is unknown.`,
        fix: `Add the namespace to the Document element, for example xmlns="urn:iso:std:iso:20022:tech:xsd:${elMessage.type}.001.08", using the version the file was built for.`,
      }),
    );
  } else if (nsMessage === null) {
    findings.push(
      makeCamtFinding({
        ...at,
        code: 'CAMT_NAMESPACE_UNRECOGNISED',
        severity: 'warning',
        value: namespace,
        message: `The namespace "${namespace}" is not that of a camt.052, camt.053 or camt.054 message. The file was read as ${elMessage.type} because it contains <${elMessage.rootElement}>; the version is unknown.`,
        fix: `Check the xmlns attribute of the Document element. The ISO form is urn:iso:std:iso:20022:tech:xsd:${elMessage.type}.001.NN.`,
      }),
    );
  } else if (nsMessage.type !== elMessage.type) {
    findings.push(
      makeCamtFinding({
        ...at,
        code: 'CAMT_NAMESPACE_ELEMENT_MISMATCH',
        severity: 'error',
        value: messageEl.name,
        message: `The namespace says this is ${nsMessage.type} (${nsMessage.name}), but the message element is <${messageEl.name}>, which belongs to ${elMessage.type} (${elMessage.name}). The file was read as ${elMessage.type}.`,
        fix: `Make the namespace and the message element agree: ${nsMessage.type} uses <${nsMessage.rootElement}>, ${elMessage.type} uses <${elMessage.rootElement}>.`,
      }),
    );
  }

  const message = elMessage;
  const versionNumber = version !== null ? Number(version) : null;
  const messagePath = documentEl !== null ? `${documentPath}/${messageEl.local}` : messageEl.local;

  // 4. Group header.
  const grpHdr = xmlChild(messageEl, 'GrpHdr');
  const header: CamtHeader = {
    // The path is that of the message element: the header paths (GrpHdr/MsgId, ...) are relative to it.
    ...locationOf(grpHdr ?? messageEl, messagePath),
    present: grpHdr !== null,
    f: grpHdr ? readValues(messageEl, messagePath, HEADER) : emptyValues(HEADER),
  };

  // 5. Statements. Blocks named for another message type are read too, so a mixed-up file still shows its content.
  let blocks = xmlChildren(messageEl, message.blockElement);
  if (blocks.length === 0) {
    for (const other of CAMT_MESSAGES) {
      if (other.type === message.type) continue;
      blocks = xmlChildren(messageEl, other.blockElement);
      if (blocks.length > 0) break;
    }
  }

  const statements: CamtStatement[] = [];
  for (let s = 0; s < blocks.length; s++) {
    const block = blocks[s]!;
    const sPath = `${messagePath}/${block.local}[${s + 1}]`;

    const balances: CamtBalance[] = [];
    const entries: CamtEntry[] = [];
    for (const child of block.children) {
      if (child.local === 'Bal') {
        const bPath = `${sPath}/Bal[${balances.length + 1}]`;
        balances.push({ ...locationOf(child, bPath), index: balances.length + 1, f: readValues(child, bPath, BALANCE) });
      } else if (child.local === 'Ntry') {
        const ePath = `${sPath}/Ntry[${entries.length + 1}]`;
        const batches: CamtBatch[] = [];
        const transactions: CamtTransaction[] = [];
        let d = 0;
        for (const details of child.children) {
          if (details.local !== 'NtryDtls') continue;
          d++;
          const dPath = `${ePath}/NtryDtls[${d}]`;
          let t = 0;
          for (const part of details.children) {
            if (part.local === 'Btch') {
              const btPath = `${dPath}/Btch`;
              batches.push({ ...locationOf(part, btPath), f: readValues(part, btPath, BATCH) });
            } else if (part.local === 'TxDtls') {
              t++;
              const tPath = `${dPath}/TxDtls[${t}]`;
              transactions.push({
                ...locationOf(part, tPath),
                index: transactions.length + 1,
                f: readValues(part, tPath, TRANSACTION),
                lists: {
                  unstructured: readAll(part, tPath, TRANSACTION_LISTS[0]!),
                  creditorReference: readAll(part, tPath, TRANSACTION_LISTS[1]!),
                  referredDocument: readAll(part, tPath, TRANSACTION_LISTS[2]!),
                  additionalRemittance: readAll(part, tPath, TRANSACTION_LISTS[3]!),
                },
              });
            }
          }
        }
        entries.push({
          ...locationOf(child, ePath),
          index: entries.length + 1,
          f: readValues(child, ePath, ENTRY),
          hasBankTransactionCode: xmlChild(child, 'BkTxCd') !== null,
          batches,
          transactions,
        });
      }
    }

    statements.push({
      ...locationOf(block, sPath),
      index: s + 1,
      f: readValues(block, sPath, STATEMENT),
      hasAccount: xmlChild(block, 'Acct') !== null,
      balances,
      entries,
    });
  }

  return {
    ...base,
    rootName: root.name,
    namespace,
    messageType: message.type,
    detectedBy: nsMessage !== null && nsMessage.type === message.type ? 'namespace' : 'element',
    version,
    versionNumber,
    versionStatus: versionStatusOf(message, versionNumber),
    blockLabel: message.blockLabel,
    header,
    statements,
    findings,
  };
}
