/**
 * Synthetic CAMT sample files, written by hand. Every name is invented, the
 * BICs are not real, and the account numbers use bank code 00000000 (they
 * carry valid IBAN check digits so that the samples show no IBAN warning).
 * Nothing here is taken from a bank guide or from another project.
 */

const NS = 'urn:iso:std:iso:20022:tech:xsd:';

/**
 * A clean camt.053.001.08 statement in the German style: the opening balance
 * is coded PRCD, the closing balance CLBD.
 *
 *   opening (PRCD)           12,500.00
 *   + 1 credit                1,500.00
 *   - 4 debits                3,292.06   (234.56 + 3,000.00 + 45.00 + 12.50)
 *   = closing (CLBD)         10,707.94
 *
 * Entry 3 is a batch booking of three salary payments (1,200 + 1,000 + 800),
 * entry 4 is a reversal, entry 5 has no transaction details.
 */
export function sampleCamt053(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${NS}camt.053.001.08" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>SAMPLE-053-08-MSG-0001</MsgId>
      <CreDtTm>2030-01-15T20:15:00+01:00</CreDtTm>
      <MsgPgntn>
        <PgNb>1</PgNb>
        <LastPgInd>true</LastPgInd>
      </MsgPgntn>
    </GrpHdr>
    <Stmt>
      <Id>SAMPLE-STMT-2030-011</Id>
      <ElctrncSeqNb>11</ElctrncSeqNb>
      <LglSeqNb>11</LglSeqNb>
      <CreDtTm>2030-01-15T20:15:00+01:00</CreDtTm>
      <FrToDt>
        <FrDtTm>2030-01-15T00:00:00+01:00</FrDtTm>
        <ToDtTm>2030-01-15T23:59:59+01:00</ToDtTm>
      </FrToDt>
      <Acct>
        <Id>
          <IBAN>DE57000000000000010001</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
        <Nm>Current account</Nm>
        <Ownr>
          <Nm>Example Trading GmbH</Nm>
        </Ownr>
        <Svcr>
          <FinInstnId>
            <BICFI>TESTDE00XXX</BICFI>
            <Nm>Sample Bank</Nm>
          </FinInstnId>
        </Svcr>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>PRCD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">12500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-01-14</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">10707.94</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-01-15</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLAV</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">10707.94</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-01-15</Dt>
        </Dt>
      </Bal>
      <TxsSummry>
        <TtlNtries>
          <NbOfNtries>5</NbOfNtries>
          <Sum>4792.06</Sum>
          <TtlNetNtry>
            <Amt>1792.06</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
          </TtlNetNtry>
        </TtlNtries>
        <TtlCdtNtries>
          <NbOfNtries>1</NbOfNtries>
          <Sum>1500.00</Sum>
        </TtlCdtNtries>
        <TtlDbtNtries>
          <NbOfNtries>4</NbOfNtries>
          <Sum>3292.06</Sum>
        </TtlDbtNtries>
      </TxsSummry>
      <Ntry>
        <NtryRef>E0001</NtryRef>
        <Amt Ccy="EUR">1500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-15</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-15</Dt>
        </ValDt>
        <AcctSvcrRef>SB-2030-000101</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>RCDT</Cd>
              <SubFmlyCd>ESCT</SubFmlyCd>
            </Fmly>
          </Domn>
          <Prtry>
            <Cd>NTRF+166</Cd>
            <Issr>DK</Issr>
          </Prtry>
        </BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>INV-1001</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">1500.00</Amt>
            <CdtDbtInd>CRDT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Blake Sample &amp; Partners</Nm>
                </Pty>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>DE78000000000000020002</IBAN>
                </Id>
              </DbtrAcct>
              <Cdtr>
                <Pty>
                  <Nm>Example Trading GmbH</Nm>
                </Pty>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>DE57000000000000010001</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RltdAgts>
              <DbtrAgt>
                <FinInstnId>
                  <BICFI>TESTDE01XXX</BICFI>
                </FinInstnId>
              </DbtrAgt>
            </RltdAgts>
            <RmtInf>
              <Ustrd>INVOICE 1001 DATED 2030-01-02</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>E0002</NtryRef>
        <Amt Ccy="EUR">234.56</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-15</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-15</Dt>
        </ValDt>
        <AcctSvcrRef>SB-2030-000102</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>ICDT</Cd>
              <SubFmlyCd>ESCT</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>PO-2030-0042</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">234.56</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Example Trading GmbH</Nm>
                </Pty>
              </Dbtr>
              <Cdtr>
                <Pty>
                  <Nm>Sample Supplies AG</Nm>
                </Pty>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>DE02000000000000030003</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RmtInf>
              <Strd>
                <CdtrRefInf>
                  <Tp>
                    <CdOrPrtry>
                      <Cd>SCOR</Cd>
                    </CdOrPrtry>
                  </Tp>
                  <Ref>SUPPLY-2030-0042</Ref>
                </CdtrRefInf>
                <AddtlRmtInf>OFFICE SUPPLIES JANUARY</AddtlRmtInf>
              </Strd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>E0003</NtryRef>
        <Amt Ccy="EUR">3000.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-15</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-15</Dt>
        </ValDt>
        <AcctSvcrRef>SB-2030-000103</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>ICDT</Cd>
              <SubFmlyCd>SALA</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <Btch>
            <MsgId>PAYROLL-FILE-2030-01</MsgId>
            <PmtInfId>PAYROLL-2030-01</PmtInfId>
            <NbOfTxs>3</NbOfTxs>
            <TtlAmt Ccy="EUR">3000.00</TtlAmt>
            <CdtDbtInd>DBIT</CdtDbtInd>
          </Btch>
          <TxDtls>
            <Refs>
              <PmtInfId>PAYROLL-2030-01</PmtInfId>
              <EndToEndId>SALARY-0001</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">1200.00</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties>
              <Cdtr>
                <Pty>
                  <Nm>Alex Example</Nm>
                </Pty>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>DE23000000000000040004</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>SALARY JANUARY 2030</Ustrd>
            </RmtInf>
          </TxDtls>
          <TxDtls>
            <Refs>
              <PmtInfId>PAYROLL-2030-01</PmtInfId>
              <EndToEndId>SALARY-0002</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">1000.00</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties>
              <Cdtr>
                <Pty>
                  <Nm>Casey Testcase</Nm>
                </Pty>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>DE44000000000000050005</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>SALARY JANUARY 2030</Ustrd>
            </RmtInf>
          </TxDtls>
          <TxDtls>
            <Refs>
              <PmtInfId>PAYROLL-2030-01</PmtInfId>
              <EndToEndId>SALARY-0003</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">800.00</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties>
              <Cdtr>
                <Pty>
                  <Nm>Dana Placeholder</Nm>
                </Pty>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>DE65000000000000060006</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>SALARY JANUARY 2030</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>E0004</NtryRef>
        <Amt Ccy="EUR">45.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <RvslInd>true</RvslInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-15</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-13</Dt>
        </ValDt>
        <AcctSvcrRef>SB-2030-000104</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>RCDT</Cd>
              <SubFmlyCd>RRTN</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>NOTPROVIDED</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">45.00</Amt>
            <CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Evan Mockup</Nm>
                </Pty>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>DE86000000000000070007</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>RETURN OF PAYMENT RECEIVED 2030-01-13</Ustrd>
            </RmtInf>
            <RtrInf>
              <Rsn>
                <Cd>AC04</Cd>
              </Rsn>
            </RtrInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>E0005</NtryRef>
        <Amt Ccy="EUR">12.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-15</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-15</Dt>
        </ValDt>
        <AcctSvcrRef>SB-2030-000105</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>ACMT</Cd>
            <Fmly>
              <Cd>MDOP</Cd>
              <SubFmlyCd>CHRG</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <AddtlNtryInf>ACCOUNT FEE JANUARY 2030</AddtlNtryInf>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
`;
}

/**
 * A clean camt.053.001.02 statement in the Swiss style: the opening balance
 * is coded OPBD, the status is plain text inside Sts, party names sit
 * directly under Dbtr / Cdtr, and the bank identifier element is BIC.
 *
 *   opening (OPBD)            5,000.00 CHF
 *   + 2 credits               2,150.80   (2,150.75 + 0.05)
 *   - 1 debit                   480.00
 *   = closing (CLBD)          6,670.80
 *
 * Entry 1 is a batch of two incoming payments whose amounts are given under
 * AmtDtls (version 02 has no TxDtls/Amt). Entry 2 has one transaction detail
 * without an amount of its own and two Ustrd elements.
 */
export function sampleCamt053V02(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${NS}camt.053.001.02">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>SAMPLE-053-02-MSG-0001</MsgId>
      <CreDtTm>2030-03-01T06:30:00</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>SAMPLE-STMT-2030-042</Id>
      <ElctrncSeqNb>42</ElctrncSeqNb>
      <CreDtTm>2030-03-01T06:30:00</CreDtTm>
      <FrToDt>
        <FrDtTm>2030-02-28T00:00:00</FrDtTm>
        <ToDtTm>2030-02-28T23:59:59</ToDtTm>
      </FrToDt>
      <Acct>
        <Id>
          <IBAN>CH5700000000000010001</IBAN>
        </Id>
        <Ccy>CHF</Ccy>
        <Ownr>
          <Nm>Example Werkstatt AG</Nm>
        </Ownr>
        <Svcr>
          <FinInstnId>
            <BIC>TESTCH00XXX</BIC>
          </FinInstnId>
        </Svcr>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>OPBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="CHF">5000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-28</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="CHF">6670.80</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-28</Dt>
        </Dt>
      </Bal>
      <Ntry>
        <NtryRef>CH-E-0001</NtryRef>
        <Amt Ccy="CHF">2150.75</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <AcctSvcrRef>SB-CH-2030-0001</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>RCDT</Cd>
              <SubFmlyCd>VCOM</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <Btch>
            <NbOfTxs>2</NbOfTxs>
          </Btch>
          <TxDtls>
            <Refs>
              <AcctSvcrRef>SB-CH-2030-0001-1</AcctSvcrRef>
              <EndToEndId>NOTPROVIDED</EndToEndId>
            </Refs>
            <AmtDtls>
              <TxAmt>
                <Amt Ccy="CHF">1150.75</Amt>
              </TxAmt>
            </AmtDtls>
            <RltdPties>
              <Dbtr>
                <Nm>Finley Specimen</Nm>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>CH7800000000000020002</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RltdAgts>
              <DbtrAgt>
                <FinInstnId>
                  <BIC>TESTCH01XXX</BIC>
                </FinInstnId>
              </DbtrAgt>
            </RltdAgts>
            <RmtInf>
              <Strd>
                <CdtrRefInf>
                  <Tp>
                    <CdOrPrtry>
                      <Prtry>QRR</Prtry>
                    </CdOrPrtry>
                  </Tp>
                  <Ref>000000000000000000000010017</Ref>
                </CdtrRefInf>
              </Strd>
            </RmtInf>
          </TxDtls>
          <TxDtls>
            <Refs>
              <AcctSvcrRef>SB-CH-2030-0001-2</AcctSvcrRef>
              <EndToEndId>NOTPROVIDED</EndToEndId>
            </Refs>
            <AmtDtls>
              <TxAmt>
                <Amt Ccy="CHF">1000.00</Amt>
              </TxAmt>
            </AmtDtls>
            <RltdPties>
              <Dbtr>
                <Nm>Gray Placeholder GmbH</Nm>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>CH0200000000000030003</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Strd>
                <CdtrRefInf>
                  <Tp>
                    <CdOrPrtry>
                      <Prtry>QRR</Prtry>
                    </CdOrPrtry>
                  </Tp>
                  <Ref>000000000000000000000010025</Ref>
                </CdtrRefInf>
              </Strd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>CH-E-0002</NtryRef>
        <Amt Ccy="CHF">480.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <AcctSvcrRef>SB-CH-2030-0002</AcctSvcrRef>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>ICDT</Cd>
              <SubFmlyCd>DMCT</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>RENT-2030-03</EndToEndId>
            </Refs>
            <RltdPties>
              <Cdtr>
                <Nm>Harper Demo Immobilien</Nm>
              </Cdtr>
              <CdtrAcct>
                <Id>
                  <IBAN>CH2300000000000040004</IBAN>
                </Id>
              </CdtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>RENT WORKSHOP MARCH 2030</Ustrd>
              <Ustrd>CONTRACT 77-1</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>CH-E-0003</NtryRef>
        <Amt Ccy="CHF">0.05</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>INTEREST</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>CREDIT INTEREST FEBRUARY</AddtlNtryInf>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
`;
}

/**
 * A camt.053.001.08 file with planted problems, in two statements.
 *
 * Statement 1, format errors:
 *   - entry 1: amount written with a decimal comma ("1.500,00")
 *   - entry 2: credit/debit indicator "CREDIT" instead of CRDT
 *   - entry 3: booking date 2030-02-30 (no such day) and value date as 28.02.2030
 *   - entry 4: amount without a Ccy attribute, and a negative amount
 *   (the balance check is skipped here, because amounts cannot be read)
 *
 * Statement 2, well-formed but inconsistent:
 *   - opening 1,000.00 + 200.00 - 50.00 = 1,150.00, but the closing balance
 *     says 1,250.00
 *   - the transactions summary says 3 entries totalling 350.00; the file has
 *     2 totalling 250.00 (as if a credit of 100.00 had been removed)
 */
export function sampleCamt053WithErrors(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${NS}camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>SAMPLE-053-08-ERR-0001</MsgId>
      <CreDtTm>2030-03-01T07:00:00</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>SAMPLE-ERR-STMT-1</Id>
      <CreDtTm>2030-03-01T07:00:00</CreDtTm>
      <Acct>
        <Id>
          <IBAN>DE57000000000000010001</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>PRCD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">10000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-27</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">11000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-28</Dt>
        </Dt>
      </Bal>
      <Ntry>
        <Amt Ccy="EUR">1.500,00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NTRF+166</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>PAYMENT FROM BLAKE SAMPLE</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">250.00</Amt>
        <CdtDbtInd>CREDIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NTRF+166</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>PAYMENT FROM CASEY TESTCASE</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">500.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-30</Dt>
        </BookgDt>
        <ValDt>
          <Dt>28.02.2030</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NTRF+116</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>PAYMENT TO SAMPLE SUPPLIES AG</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt>-250.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NCHG+808</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>CHARGES</AddtlNtryInf>
      </Ntry>
    </Stmt>
    <Stmt>
      <Id>SAMPLE-ERR-STMT-2</Id>
      <CreDtTm>2030-03-01T07:00:00</CreDtTm>
      <Acct>
        <Id>
          <IBAN>DE10000000000000080008</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>PRCD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">1000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-27</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">1250.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <Dt>2030-02-28</Dt>
        </Dt>
      </Bal>
      <TxsSummry>
        <TtlNtries>
          <NbOfNtries>3</NbOfNtries>
          <Sum>350.00</Sum>
        </TtlNtries>
      </TxsSummry>
      <Ntry>
        <Amt Ccy="EUR">200.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NTRF+166</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>PAYMENT FROM DANA PLACEHOLDER</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">50.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-02-28</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-02-28</Dt>
        </ValDt>
        <BkTxCd>
          <Prtry>
            <Cd>NTRF+116</Cd>
          </Prtry>
        </BkTxCd>
        <AddtlNtryInf>PAYMENT TO EVAN MOCKUP</AddtlNtryInf>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
`;
}

/**
 * A camt.052.001.08 intraday report: interim balances (ITBD), one booked and
 * one pending entry. The opening + entries = closing check does not apply.
 */
export function sampleCamt052(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${NS}camt.052.001.08">
  <BkToCstmrAcctRpt>
    <GrpHdr>
      <MsgId>SAMPLE-052-08-MSG-0001</MsgId>
      <CreDtTm>2030-01-16T12:00:00+01:00</CreDtTm>
    </GrpHdr>
    <Rpt>
      <Id>SAMPLE-RPT-2030-0116-1200</Id>
      <CreDtTm>2030-01-16T12:00:00+01:00</CreDtTm>
      <Acct>
        <Id>
          <IBAN>DE57000000000000010001</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>ITBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="EUR">11007.94</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt>
          <DtTm>2030-01-16T12:00:00+01:00</DtTm>
        </Dt>
      </Bal>
      <Ntry>
        <Amt Ccy="EUR">300.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <DtTm>2030-01-16T09:41:07+01:00</DtTm>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-16</Dt>
        </ValDt>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>RCDT</Cd>
              <SubFmlyCd>ESCT</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>INV-1002</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">300.00</Amt>
            <CdtDbtInd>CRDT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Casey Testcase</Nm>
                </Pty>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>DE44000000000000050005</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>INVOICE 1002</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">75.25</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>
          <Cd>PDNG</Cd>
        </Sts>
        <ValDt>
          <Dt>2030-01-17</Dt>
        </ValDt>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>IDDT</Cd>
              <SubFmlyCd>ESDD</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <AddtlNtryInf>DIRECT DEBIT ANNOUNCED BY SAMPLE UTILITIES</AddtlNtryInf>
      </Ntry>
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>
`;
}

/**
 * A camt.054.001.08 notification that delivers the breakdown of a collective
 * credit: one entry of 350.00 with two transaction details. No balances.
 */
export function sampleCamt054(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${NS}camt.054.001.08">
  <BkToCstmrDbtCdtNtfctn>
    <GrpHdr>
      <MsgId>SAMPLE-054-08-MSG-0001</MsgId>
      <CreDtTm>2030-01-16T18:00:00+01:00</CreDtTm>
    </GrpHdr>
    <Ntfctn>
      <Id>SAMPLE-NTFCTN-2030-0116</Id>
      <CreDtTm>2030-01-16T18:00:00+01:00</CreDtTm>
      <Acct>
        <Id>
          <IBAN>DE57000000000000010001</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Ntry>
        <NtryRef>N0001</NtryRef>
        <Amt Ccy="EUR">350.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>
          <Cd>BOOK</Cd>
        </Sts>
        <BookgDt>
          <Dt>2030-01-16</Dt>
        </BookgDt>
        <ValDt>
          <Dt>2030-01-16</Dt>
        </ValDt>
        <BkTxCd>
          <Domn>
            <Cd>PMNT</Cd>
            <Fmly>
              <Cd>RCDT</Cd>
              <SubFmlyCd>ESCT</SubFmlyCd>
            </Fmly>
          </Domn>
        </BkTxCd>
        <NtryDtls>
          <Btch>
            <NbOfTxs>2</NbOfTxs>
            <TtlAmt Ccy="EUR">350.00</TtlAmt>
            <CdtDbtInd>CRDT</CdtDbtInd>
          </Btch>
          <TxDtls>
            <Refs>
              <EndToEndId>INV-1003</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">200.00</Amt>
            <CdtDbtInd>CRDT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Blake Sample &amp; Partners</Nm>
                </Pty>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>DE78000000000000020002</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>INVOICE 1003</Ustrd>
            </RmtInf>
          </TxDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>INV-1004</EndToEndId>
            </Refs>
            <Amt Ccy="EUR">150.00</Amt>
            <CdtDbtInd>CRDT</CdtDbtInd>
            <RltdPties>
              <Dbtr>
                <Pty>
                  <Nm>Evan Mockup</Nm>
                </Pty>
              </Dbtr>
              <DbtrAcct>
                <Id>
                  <IBAN>DE86000000000000070007</IBAN>
                </Id>
              </DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>INVOICE 1004</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Ntfctn>
  </BkToCstmrDbtCdtNtfctn>
</Document>
`;
}
