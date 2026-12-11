import { sampleCamt053, sampleCamt053V02, validateCamt, type CamtFinding, type CamtValidationResult } from '../src/camt/index.js';

/** The clean version 08 sample (German style, PRCD opening balance). */
export const V08 = sampleCamt053();
/** The clean version 02 sample (Swiss style, OPBD opening balance). */
export const V02 = sampleCamt053V02();

/** Replace the nth occurrence (1-based) of `from`. Throws if it is not there, so a test cannot silently test nothing. */
export function swap(xml: string, from: string, to: string, nth = 1): string {
  let idx = -1;
  for (let i = 0; i < nth; i++) {
    idx = xml.indexOf(from, idx + 1);
    if (idx === -1) throw new Error(`swap: occurrence ${nth} of "${from}" not found`);
  }
  return xml.slice(0, idx) + to + xml.slice(idx + from.length);
}

/** Replace every occurrence. Throws if there is none. */
export function swapAll(xml: string, from: string, to: string): string {
  if (!xml.includes(from)) throw new Error(`swapAll: "${from}" not found`);
  return xml.split(from).join(to);
}

/** Remove the first element with this name (with its content and the line it starts on). */
export function drop(xml: string, element: string, nth = 1): string {
  const re = new RegExp(`[ \\t]*<${element}(?:\\s[^>]*)?>[\\s\\S]*?</${element}>\\n?`, 'g');
  let count = 0;
  let done = false;
  const out = xml.replace(re, (m) => {
    count++;
    if (count === nth) {
      done = true;
      return '';
    }
    return m;
  });
  if (!done) throw new Error(`drop: occurrence ${nth} of <${element}> not found`);
  return out;
}

export function codes(result: CamtValidationResult, severity?: CamtFinding['severity']): string[] {
  return result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);
}

export function find(result: CamtValidationResult, code: string): CamtFinding {
  const f = result.findings.find((x) => x.code === code);
  if (!f) throw new Error(`Expected finding ${code}; got ${result.findings.map((x) => x.code).join(', ') || 'none'}`);
  return f;
}

export function has(result: CamtValidationResult, code: string): boolean {
  return result.findings.some((f) => f.code === code);
}

/** Assert that the only error is this code, and return it. */
export function onlyError(xml: string, code: string): CamtFinding {
  const result = validateCamt(xml);
  const errs = result.findings.filter((f) => f.severity === 'error');
  if (errs.length !== 1 || errs[0]!.code !== code) {
    throw new Error(`Expected exactly one error ${code}; got ${errs.map((e) => `${e.code}@${e.line}`).join(', ') || 'none'}`);
  }
  return errs[0]!;
}

/** A minimal statement document for a given message type and version, built from parts. */
export function mini(options: {
  type?: '052' | '053' | '054';
  version?: string;
  namespace?: string | null;
  header?: string;
  statementExtras?: string;
  balances?: string;
  entries?: string;
  prefix?: string;
} = {}): string {
  const type = options.type ?? '053';
  const version = options.version ?? '08';
  const root = type === '053' ? 'BkToCstmrStmt' : type === '052' ? 'BkToCstmrAcctRpt' : 'BkToCstmrDbtCdtNtfctn';
  const block = type === '053' ? 'Stmt' : type === '052' ? 'Rpt' : 'Ntfctn';
  const ns = options.namespace === undefined ? `urn:iso:std:iso:20022:tech:xsd:camt.${type}.001.${version}` : options.namespace;
  const balances =
    options.balances ??
    (type === '054'
      ? ''
      : `${bal('OPBD', '100.00')}${bal('CLBD', '100.00')}`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document${ns === null ? '' : ` xmlns="${ns}"`}>
<${root}>
${options.header ?? '<GrpHdr><MsgId>M1</MsgId><CreDtTm>2030-01-15T10:00:00</CreDtTm></GrpHdr>'}
<${block}>
<Id>S1</Id>
${options.statementExtras ?? '<CreDtTm>2030-01-15T10:00:00</CreDtTm>'}
<Acct><Id><IBAN>DE57000000000000010001</IBAN></Id></Acct>
${balances}
${options.entries ?? ''}
</${block}>
</${root}>
</Document>
`;
  if (options.prefix === undefined) return xml;
  // Rewrite every element to use a namespace prefix instead of the default namespace.
  const p = options.prefix;
  return xml
    .replace(/<(\/?)([A-Za-z])/g, (_m, slash: string, first: string) => `<${slash}${p}:${first}`)
    .replace(` xmlns="`, ` xmlns:${p}="`);
}

export function bal(code: string, amount: string, indicator = 'CRDT', ccy = 'EUR', date = '2030-01-15'): string {
  return `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${amount}</Amt><CdtDbtInd>${indicator}</CdtDbtInd><Dt><Dt>${date}</Dt></Dt></Bal>\n`;
}

/** An entry in the version 08 shape (use sts: 'text' for the version 02 shape). */
export function ntry(amount: string, indicator = 'CRDT', options: { status?: string; sts?: 'cd' | 'text' | 'prtry'; ccy?: string; details?: string; extra?: string } = {}): string {
  const status = options.status ?? 'BOOK';
  const sts = options.sts === 'text' ? `<Sts>${status}</Sts>` : options.sts === 'prtry' ? `<Sts><Prtry>${status}</Prtry></Sts>` : `<Sts><Cd>${status}</Cd></Sts>`;
  return `<Ntry><Amt Ccy="${options.ccy ?? 'EUR'}">${amount}</Amt><CdtDbtInd>${indicator}</CdtDbtInd>${sts}<BookgDt><Dt>2030-01-15</Dt></BookgDt><BkTxCd><Prtry><Cd>X</Cd></Prtry></BkTxCd>${options.extra ?? ''}${options.details ?? ''}</Ntry>\n`;
}
