/**
 * Sample files, written by hand for this site. Every name is invented and
 * every identifier is a placeholder (country code plus check digits "00",
 * bank identifiers starting with EXMP). None of this is copied from a bank
 * guide or from another project.
 */

const CRLF = '\r\n';
const file = (lines: readonly string[]): string => lines.join(CRLF) + CRLF;

/**
 * A plain MT940 file without SWIFT envelope: two consecutive daily statements
 * for one account, each ended by a hyphen line. Free-text :86:. It includes a
 * reversal (RC), a credit with a funds code (CR), an entry without an entry
 * date and an amount with one decimal. Both statements add up.
 */
export function mt940SampleClean(): string {
  return file([
    ':20:STMT2030011501',
    ':25:DE00999999990000012345',
    ':28C:15/1',
    ':60F:C300114EUR1250,00',
    ':61:3001150115D150,00NTRFINV-2030-001//BANKREF0001',
    ':86:Payment to Example Supplies Ltd invoice 2030-001',
    ':61:3001150115C2000,00NTRFNONREF//BANKREF0002',
    'Customer payment',
    ':86:Example Customer One',
    'order 4711',
    ':61:3001160116D12,50NCHGNONREF//BANKREF0003',
    ':86:Account fee January',
    ':62F:C300116EUR3087,50',
    ':64:C300116EUR3087,50',
    '-',
    ':20:STMT2030011701',
    ':25:DE00999999990000012345',
    ':28C:16/1',
    ':60F:C300116EUR3087,50',
    ':61:3001170117RC2000,00NTRFNONREF//BANKREF0004',
    ':86:Reversal of customer payment order 4711',
    ':61:3001170117CR500,00NMSCREF-77//BANKREF0005',
    ':86:Example Customer Two',
    ':61:300118D87,5NDDTMANDATE-9',
    ':86:Direct debit Example Utilities',
    ':62F:C300118EUR1500,00',
    '-',
  ]);
}

/**
 * An MT940 file with SWIFT envelope blocks: one statement sent as two pages
 * (:60F: ... :62M:, then :60M: ... :62F:). The :86: fields use the German
 * structured layout (?NN sub-fields, wrapped across lines) and the /CODE/
 * layout; one :61: has /OCMT/ and /CHGS/ supplementary details; an entry
 * date falls in the year before its value date; the last page has :64:, :65:
 * and a statement-level :86:. Both pages add up.
 */
export function mt940SampleEnvelope(): string {
  return file([
    '{1:F01EXMPDEFFAXXX0000000000}{2:O9400800300102EXMPDEFFAXXX00000000003001020800N}{4:',
    ':20:ENV2030010201',
    ':25:DE00999999990000054321',
    ':28C:1/1',
    ':60F:C291231EUR10000,00',
    ':61:3001021231D1234,56NTRFNONREF//B2030010200001',
    ':86:166?00SEPA-UEBERWEISUNG?109315?20EREF+E2E-0001?21SVWZ+Invoice 203',
    '0-17 and?22 2030-18?30EXMPDEFFXXX?31DE009999999900000999',
    '99?32Example Supplies GmbH',
    ':61:3001020102C250,00NTRFEREF-778899//B2030010200002',
    '/OCMT/USD275,00//CHGS/EUR1,20/',
    ':86:/EREF/E2E-778899//CNTP/XX00FAKE0000001234/EXMPGB00/Example Im',
    'ports Ltd/London//REMI/USTD//Order 5566/',
    ':62M:C300102EUR9015,44',
    '-}{5:{CHK:000000000000}}',
    '{1:F01EXMPDEFFAXXX0000000000}{2:O9400800300103EXMPDEFFAXXX00000000003001030800N}{4:',
    ':20:ENV2030010202',
    ':25:DE00999999990000054321',
    ':28C:1/2',
    ':60M:C300102EUR9015,44',
    ':61:3001030103RD1234,56NTRFNONREF//B2030010300001',
    ':86:166?00STORNO?20SVWZ+Return of transfer E2E-0001?32Example Suppl',
    'ies GmbH',
    ':61:3001030103D15,44NCHGNONREF',
    ':86:Quarterly account charges',
    ':62F:C300103EUR10234,56',
    ':64:C300103EUR10234,56',
    ':65:C300106EUR10234,56',
    ':86:Statement prepared for Example Trading GmbH',
    '-}{5:{CHK:000000000000}}',
  ]);
}

/** An MT942 interim transaction report: floor limits, date and time, three entries and the :90D: / :90C: totals. */
export function mt942SampleClean(): string {
  return file([
    ':20:INTR2030011501',
    ':25:DE00999999990000054321',
    ':28C:0',
    ':34F:EURD0,',
    ':34F:EURC0,',
    ':13D:3001151200+0100',
    ':61:3001150115D40,00NTRFNONREF//INTRADAY0001',
    ':86:Example Stationery',
    ':61:3001150115C300,00NTRFNONREF//INTRADAY0002',
    ':86:Example Customer Three',
    ':61:3001150115C99,99NTRFNONREF//INTRADAY0003',
    ':90D:1EUR40,00',
    ':90C:2EUR399,99',
    '-',
  ]);
}

/**
 * The plain sample with planted problems:
 * - line 11: amount written with a decimal point (AMOUNT_FORMAT)
 * - line 13: closing balance 100,00 too high (BALANCE_MISMATCH)
 * - second statement: no :28C: (MISSING_TAG)
 * - line 21: value date 300230, the 30th of February (ENTRY_VALUE_DATE)
 * - line 23: transaction type code in lower case (ENTRY_TYPE_CODE)
 * and, as a consequence of the changed closing balance, the second
 * statement no longer opens where the first one closes (STATEMENT_CHAIN_GAP).
 */
export function mt940SampleWithErrors(): string {
  return file([
    ':20:STMT2030011501',
    ':25:DE00999999990000012345',
    ':28C:15/1',
    ':60F:C300114EUR1250,00',
    ':61:3001150115D150,00NTRFINV-2030-001//BANKREF0001',
    ':86:Payment to Example Supplies Ltd invoice 2030-001',
    ':61:3001150115C2000,00NTRFNONREF//BANKREF0002',
    'Customer payment',
    ':86:Example Customer One',
    'order 4711',
    ':61:3001160116D12.50NCHGNONREF//BANKREF0003',
    ':86:Account fee January',
    ':62F:C300116EUR3187,50',
    ':64:C300116EUR3187,50',
    '-',
    ':20:STMT2030011701',
    ':25:DE00999999990000012345',
    ':60F:C300116EUR3087,50',
    ':61:3001170117RC2000,00NTRFNONREF//BANKREF0004',
    ':86:Reversal of customer payment order 4711',
    ':61:3002300117CR500,00NMSCREF-77//BANKREF0005',
    ':86:Example Customer Two',
    ':61:300118D87,5nddtMANDATE-9',
    ':86:Direct debit Example Utilities',
    ':62F:C300118EUR1500,00',
    '-',
  ]);
}
