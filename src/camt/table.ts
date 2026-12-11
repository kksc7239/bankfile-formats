/**
 * Flatten a parsed CAMT file into rows for display and CSV export.
 *
 * Two shapes:
 * - "details" (default): one row per transaction detail (TxDtls). An entry
 *   without details gives one row. The parent entry's data is repeated on
 *   each row of a batch.
 * - "entries": one row per entry (Ntry), i.e. per booking on the account.
 *
 * In the "details" shape the entry amount is the batch total and is the same
 * on every row of a batch, so the CSV writes it only on the first row of each
 * entry. Summing the "Entry Amount" column therefore gives the booked total;
 * the "Amount" column is the amount of the single transaction where the file
 * gives one. The two must not be added together.
 */

import { toCsv, type ToCsvOptions } from '../csv/csv.js';
import { camtDatePart, maskCamtAccount, parseCamtAmount, formatCamtUnits, parseCamtBoolean } from './format.js';
import type { CamtEntry, CamtTransaction, CamtValue, ParsedCamtFile } from './types.js';

export type CamtRowShape = 'details' | 'entries';

export interface CamtRowOptions {
  readonly shape?: CamtRowShape;
  /**
   * Text put between several unstructured remittance elements (Ustrd) of one
   * transaction. The format does not define how they join. Default: a space.
   */
  readonly remittanceSeparator?: string;
}

/** Where the Amount of a row comes from. */
export type CamtAmountSource =
  /** TxDtls/Amt */
  | 'transaction'
  /** TxDtls/AmtDtls/TxAmt/Amt */
  | 'transaction-details'
  /** Ntry/Amt: the row is an entry, or the only detail of an entry that gives no amount of its own. */
  | 'entry'
  /** One of several details of a batch and the file gives no amount for it. */
  | 'none';

export interface CamtRow {
  /** Line of the TxDtls element, or of the Ntry element for an entry row. */
  readonly line: number;
  /** 1-based position of the statement in the file. */
  readonly statement: number;
  readonly statementId: string;
  /** Account of the statement (IBAN or other identifier). */
  readonly account: string;
  /** 1-based position of the entry in its statement. */
  readonly entry: number;
  /** "entry" for a row that stands for a whole entry, "detail" for one transaction detail. */
  readonly rowType: 'entry' | 'detail';
  /** 1-based position among the details of the entry; 0 for an entry row. */
  readonly detail: number;
  /** Number of transaction details in the entry (0 if none). */
  readonly detailCount: number;
  /** True for the first (or only) row of its entry. */
  readonly firstOfEntry: boolean;
  /** ISO date, or the raw value if it is not a valid date; "" if absent. */
  readonly bookingDate: string;
  readonly valueDate: string;
  /** CRDT or DBIT (the transaction's own indicator if it has one, else the entry's), or the raw value. */
  readonly creditDebit: string;
  /** Amount of this row as plain decimal text, or "" (see amountSource). Never negative. */
  readonly amount: string;
  readonly currency: string;
  readonly amountSource: CamtAmountSource;
  /** Amount of the parent entry, the figure the balance moves by. */
  readonly entryAmount: string;
  readonly entryCurrency: string;
  /**
   * The other side, by the usual rule: the debtor of a credit, the creditor of
   * a debit. If the file gives only the opposite party (as happens with
   * returns), that party is used, unless it is the statement account itself.
   * This is a convenience guess; both parties are given in full as well.
   */
  readonly counterpartyName: string;
  readonly counterpartyAccount: string;
  readonly debtorName: string;
  readonly debtorAccount: string;
  readonly ultimateDebtorName: string;
  readonly creditorName: string;
  readonly creditorAccount: string;
  readonly ultimateCreditorName: string;
  /** Unstructured remittance elements joined with the separator. */
  readonly remittanceUnstructured: string;
  /** Structured remittance: creditor references, referred document numbers and additional text, joined with "; ". */
  readonly remittanceStructured: string;
  /** Creditor references only. */
  readonly creditorReference: string;
  readonly endToEndId: string;
  /** ISO code as DOMAIN-FAMILY-SUBFAMILY, e.g. "PMNT-RCDT-ESCT"; "" if not given. */
  readonly bankTransactionCode: string;
  /** The bank's own code, e.g. "NTRF+166". */
  readonly proprietaryCode: string;
  readonly entryReference: string;
  readonly servicerReference: string;
  /** True, false, or null if the element is absent or unreadable. */
  readonly reversal: boolean | null;
  /** BOOK, PDNG, INFO or what the file says. */
  readonly status: string;
  readonly mandateId: string;
  readonly returnReason: string;
  readonly purposeCode: string;
  /** AddtlTxInf of the detail, else AddtlNtryInf of the entry. */
  readonly additionalInfo: string;
}

const t = (v: CamtValue | null): string => (v === null ? '' : v.text);

function plainAmount(v: CamtValue | null): string {
  if (v === null) return '';
  const a = parseCamtAmount(v.text);
  // An unreadable amount is shown as written rather than dropped.
  return a.ok ? formatCamtUnits(a.units) : v.text;
}

function isoDomainCode(domain: CamtValue | null, family: CamtValue | null, subFamily: CamtValue | null): string {
  return [t(domain), t(family), t(subFamily)].filter((x) => x !== '').join('-');
}

export function camtToRows(parsed: ParsedCamtFile, options: CamtRowOptions = {}): CamtRow[] {
  const shape = options.shape ?? 'details';
  const separator = options.remittanceSeparator ?? ' ';
  const rows: CamtRow[] = [];

  for (const st of parsed.statements) {
    const statementId = t(st.f.id);
    const account = t(st.f.accountId);

    for (const e of st.entries) {
      const entryAmount = plainAmount(e.f.amount);
      const entryCurrency = t(e.f.currency);
      const entryIndicator = t(e.f.creditDebit);
      const reversal = e.f.reversal ? parseCamtBoolean(e.f.reversal.text) : null;
      const entryCommon = {
        statement: st.index,
        statementId,
        account,
        entry: e.index,
        detailCount: e.transactions.length,
        bookingDate: e.f.bookingDate ? camtDatePart(e.f.bookingDate.text) : '',
        valueDate: e.f.valueDate ? camtDatePart(e.f.valueDate.text) : '',
        entryAmount,
        entryCurrency,
        entryReference: t(e.f.reference),
        reversal,
        status: t(e.f.status),
      };

      const detailRow = (tx: CamtTransaction | null, entryRow: boolean): CamtRow => {
        const creditDebit = tx !== null && tx.f.creditDebit !== null ? tx.f.creditDebit.text : entryIndicator;
        let amount = '';
        let currency = '';
        let amountSource: CamtAmountSource = 'none';
        if (tx !== null && tx.f.amount !== null) {
          amount = plainAmount(tx.f.amount);
          currency = t(tx.f.currency);
          amountSource = tx.f.amount.candidate === 0 ? 'transaction' : 'transaction-details';
        } else if (entryRow || e.transactions.length <= 1) {
          amount = entryAmount;
          currency = entryCurrency;
          amountSource = 'entry';
        }
        const debtorName = tx ? t(tx.f.debtorName) : '';
        const debtorAccount = tx ? t(tx.f.debtorAccount) : '';
        const creditorName = tx ? t(tx.f.creditorName) : '';
        const creditorAccount = tx ? t(tx.f.creditorAccount) : '';
        const credit = creditDebit === 'CRDT';
        const debit = creditDebit === 'DBIT';
        // Usual rule first. If that side is not given at all (as in a return), take the
        // other side, unless the other side is the statement account itself.
        const debtorSide = { name: debtorName, account: debtorAccount };
        const creditorSide = { name: creditorName, account: creditorAccount };
        const isGiven = (p: { name: string; account: string }): boolean => p.name !== '' || p.account !== '';
        const isOwn = (p: { name: string; account: string }): boolean => p.account !== '' && p.account === account;
        let counterparty = { name: '', account: '' };
        if (credit || debit) {
          const usual = credit ? debtorSide : creditorSide;
          const other = credit ? creditorSide : debtorSide;
          if (isGiven(usual)) counterparty = usual;
          else if (isGiven(other) && !isOwn(other)) counterparty = other;
        }
        const refs = tx ? tx.lists.creditorReference.map((v) => v.text).filter((x) => x !== '') : [];
        const structured = tx
          ? [...refs, ...tx.lists.referredDocument.map((v) => v.text), ...tx.lists.additionalRemittance.map((v) => v.text)].filter((x) => x !== '')
          : [];
        const txCode = tx ? isoDomainCode(tx.f.domainCode, tx.f.familyCode, tx.f.subFamilyCode) : '';
        return {
          ...entryCommon,
          line: tx ? tx.line : e.line,
          rowType: tx !== null && !entryRow ? 'detail' : 'entry',
          detail: tx !== null && !entryRow ? tx.index : 0,
          firstOfEntry: tx === null || entryRow || tx.index === 1,
          creditDebit,
          amount,
          currency,
          amountSource,
          counterpartyName: counterparty.name,
          counterpartyAccount: counterparty.account,
          debtorName,
          debtorAccount,
          ultimateDebtorName: tx ? t(tx.f.ultimateDebtorName) : '',
          creditorName,
          creditorAccount,
          ultimateCreditorName: tx ? t(tx.f.ultimateCreditorName) : '',
          remittanceUnstructured: tx
            ? tx.lists.unstructured
                .map((v) => v.text)
                .filter((x) => x !== '')
                .join(separator)
            : '',
          remittanceStructured: structured.join('; '),
          creditorReference: refs.join('; '),
          endToEndId: tx ? t(tx.f.endToEndId) : '',
          bankTransactionCode: txCode !== '' ? txCode : isoDomainCode(e.f.domainCode, e.f.familyCode, e.f.subFamilyCode),
          proprietaryCode: tx && tx.f.proprietaryCode ? tx.f.proprietaryCode.text : t(e.f.proprietaryCode),
          servicerReference: tx && tx.f.servicerReference ? tx.f.servicerReference.text : t(e.f.servicerReference),
          mandateId: tx ? t(tx.f.mandateId) : '',
          returnReason: tx ? t(tx.f.returnReason) : '',
          purposeCode: tx ? t(tx.f.purposeCode) : '',
          additionalInfo: tx && tx.f.additionalInfo ? tx.f.additionalInfo.text : t(e.f.additionalInfo),
        };
      };

      rows.push(...rowsOfEntry(e, shape, detailRow));
    }
  }
  return rows;
}

function rowsOfEntry(e: CamtEntry, shape: CamtRowShape, make: (tx: CamtTransaction | null, entryRow: boolean) => CamtRow): CamtRow[] {
  if (e.transactions.length === 0) return [make(null, true)];
  // An entry row still shows the party and remittance data when the entry is a single transaction.
  if (shape === 'entries') return [make(e.transactions.length === 1 ? e.transactions[0]! : null, true)];
  return e.transactions.map((tx) => make(tx, false));
}

export const CAMT_CSV_COLUMNS = [
  'Statement',
  'Statement ID',
  'Account',
  'Entry',
  'Row Type',
  'Detail',
  'Booking Date',
  'Value Date',
  'Credit/Debit',
  'Amount',
  'Currency',
  'Entry Amount',
  'Entry Currency',
  'Counterparty Name',
  'Counterparty Account',
  'Remittance Information',
  'Structured Remittance',
  'End-to-End ID',
  'Bank Transaction Code',
  'Proprietary Code',
  'Entry Reference',
  'Bank Reference',
  'Reversal',
  'Status',
  'Debtor Name',
  'Debtor Account',
  'Ultimate Debtor',
  'Creditor Name',
  'Creditor Account',
  'Ultimate Creditor',
  'Mandate ID',
  'Return Reason',
  'Purpose Code',
  'Additional Information',
] as const;

/**
 * Cells for one CSV row, in CAMT_CSV_COLUMNS order. Values are not yet
 * escaped. Masking covers the statement account and both party accounts.
 * "Entry Amount" is filled on the first row of each entry only, so that the
 * column can be summed.
 */
export function camtRowToCsvCells(row: CamtRow, maskAccounts: boolean): string[] {
  const acct = (a: string): string => (maskAccounts ? maskCamtAccount(a) : a);
  return [
    String(row.statement),
    row.statementId,
    acct(row.account),
    String(row.entry),
    row.rowType,
    row.rowType === 'detail' ? `${row.detail} of ${row.detailCount}` : '',
    row.bookingDate,
    row.valueDate,
    row.creditDebit,
    row.amount,
    row.currency,
    row.firstOfEntry ? row.entryAmount : '',
    row.firstOfEntry ? row.entryCurrency : '',
    row.counterpartyName,
    acct(row.counterpartyAccount),
    row.remittanceUnstructured,
    row.remittanceStructured,
    row.endToEndId,
    row.bankTransactionCode,
    row.proprietaryCode,
    row.entryReference,
    row.servicerReference,
    row.reversal === null ? '' : row.reversal ? 'true' : 'false',
    row.status,
    row.debtorName,
    acct(row.debtorAccount),
    row.ultimateDebtorName,
    row.creditorName,
    acct(row.creditorAccount),
    row.ultimateCreditorName,
    row.mandateId,
    row.returnReason,
    row.purposeCode,
    row.additionalInfo,
  ];
}

export interface CamtCsvOptions extends CamtRowOptions, ToCsvOptions {
  /** Replace all but the last four characters of every account identifier with "*". Default false. */
  readonly maskAccounts?: boolean;
  /** Write the header row. Default true. */
  readonly header?: boolean;
}

/**
 * The whole file as CSV text. Cells that a spreadsheet would read as a
 * formula (starting with = + - @) are prefixed with an apostrophe unless
 * neutraliseFormulas is set to false.
 */
export function camtToCsv(input: ParsedCamtFile | readonly CamtRow[], options: CamtCsvOptions = {}): string {
  const rows = Array.isArray(input) ? (input as readonly CamtRow[]) : camtToRows(input as ParsedCamtFile, options);
  const mask = options.maskAccounts ?? false;
  function* cells(): Generator<readonly string[]> {
    if (options.header ?? true) yield CAMT_CSV_COLUMNS;
    for (const row of rows) yield camtRowToCsvCells(row, mask);
  }
  const csvOptions: ToCsvOptions = {};
  if (options.delimiter !== undefined) csvOptions.delimiter = options.delimiter;
  if (options.eol !== undefined) csvOptions.eol = options.eol;
  if (options.neutraliseFormulas !== undefined) csvOptions.neutraliseFormulas = options.neutraliseFormulas;
  return toCsv(cells(), csvOptions);
}
