import { describe, it, expect } from 'vitest'
import { parseBankStatement, parseStatementDate, parseStatementAmount, csvRows } from '../bankStatement'

// Header rows below follow each bank's published export layout; the rows are
// made up.

describe('parseStatementDate', () => {
  it('reads UK day-first dates, never US order', () => {
    expect(parseStatementDate('03/04/2026')).toBe('2026-04-03')
    expect(parseStatementDate('3/4/26')).toBe('2026-04-03')
    expect(parseStatementDate('03-04-2026')).toBe('2026-04-03')
    expect(parseStatementDate('03.04.2026')).toBe('2026-04-03')
  })
  it('reads ISO, OFX and month-name dates', () => {
    expect(parseStatementDate('2026-04-03')).toBe('2026-04-03')
    expect(parseStatementDate('2026-04-03T10:22:00Z')).toBe('2026-04-03')
    expect(parseStatementDate('20260403120000[0:GMT]')).toBe('2026-04-03')
    expect(parseStatementDate('03 Apr 2026')).toBe('2026-04-03')
    expect(parseStatementDate('3-Sept-26')).toBe('2026-09-03')
  })
  it('rejects impossible or empty dates', () => {
    expect(parseStatementDate('31/02/2026')).toBeNull()
    expect(parseStatementDate('13/13/2026')).toBeNull()
    expect(parseStatementDate('')).toBeNull()
    expect(parseStatementDate('Balance brought forward')).toBeNull()
  })
})

describe('parseStatementAmount', () => {
  it('handles symbols, commas, brackets and CR/DR', () => {
    expect(parseStatementAmount('£1,234.56')).toBe(1234.56)
    expect(parseStatementAmount('-12.5')).toBe(-12.5)
    expect(parseStatementAmount('(40.00)')).toBe(-40)
    expect(parseStatementAmount('650.00 CR')).toBe(650)
    expect(parseStatementAmount('650.00 DR')).toBe(-650)
    expect(parseStatementAmount('+5')).toBe(5)
  })
  it('returns null for text and blanks', () => {
    expect(parseStatementAmount('')).toBeNull()
    expect(parseStatementAmount('n/a')).toBeNull()
  })
})

describe('csvRows', () => {
  it('keeps quoted commas and newlines and drops blank lines', () => {
    expect(csvRows('a,"b, c","d\ne"\n\n1,2,3\n')).toEqual([['a', 'b, c', 'd\ne'], ['1', '2', '3']])
  })
})

describe('parseBankStatement CSV layouts', () => {
  it('Starling: signed amount, counter party and reference', () => {
    const r = parseBankStatement(
      'Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes\n' +
      '01/12/2026,J Smith,FLAT 3 RENT,FASTER PAYMENT,650.00,1650.00,INCOME,\n' +
      '02/12/2026,British Gas,GAS,DIRECT DEBIT,-42.10,1607.90,BILLS,\n')
    expect(r.needsMapping).toBe(false)
    expect(r.rows).toHaveLength(2)
    expect(r.rows[0]).toMatchObject({ date: '2026-12-01', amount: 650, description: 'FLAT 3 RENT', counterparty: 'J Smith' })
    expect(r.summary).toMatchObject({ count: 2, moneyIn: 650, moneyOut: -42.1, from: '2026-12-01', to: '2026-12-02' })
  })

  it('Monzo: uses the transaction id as the stable id', () => {
    const r = parseBankStatement(
      'Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In\n' +
      'tx_0001,05/12/2026,09:00:00,Faster payment,A Tenant,,Income,700.00,GBP,700.00,GBP,,,,RENT DEC,,,700.00\n')
    expect(r.rows[0]).toMatchObject({ amount: 700, description: 'RENT DEC', counterparty: 'A Tenant', externalId: 'csv:tx_0001' })
  })

  it('Lloyds: separate debit and credit columns, account from the row', () => {
    const r = parseBankStatement(
      'Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance\n' +
      '06/12/2026,FPI,\'30-96-26,12345678,B TENANT RENT,,725.00,2000.00\n' +
      '07/12/2026,DD,\'30-96-26,12345678,COUNCIL TAX,120.00,,1880.00\n')
    expect(r.rows.map(x => x.amount)).toEqual([725, -120])
    expect(r.account).toEqual({ sortCode: '309626', last4: '5678' })
  })

  it('finds the header below account preamble lines', () => {
    const r = parseBankStatement(
      'Account Name:,Business Current\nAccount Balance:,"£2,000.00"\n\n' +
      'Date,Description,Amount,Balance\n08/12/2026,RENT FLAT 1,"1,100.00","3,100.00"\n')
    expect(r.rows[0]).toMatchObject({ date: '2026-12-08', amount: 1100 })
  })

  it('HSBC headerless: date, description, amount', () => {
    const r = parseBankStatement('09/12/2026,RENT FLAT 2,600.00\n10/12/2026,INSURANCE,-30.00\n')
    expect(r.needsMapping).toBe(false)
    expect(r.rows.map(x => x.amount)).toEqual([600, -30])
  })

  it('positive amount with a DR marker column becomes money out', () => {
    const r = parseBankStatement('Date,Description,Amount,Credit/Debit\n11/12/2026,Repairs,80.00,DR\n12/12/2026,Rent,500.00,CR\n')
    expect(r.rows.map(x => x.amount)).toEqual([-80, 500])
  })

  it('reports bad rows and skips zero and footer lines', () => {
    const r = parseBankStatement('Date,Description,Amount\n99/99/2026,Bad,10\n13/12/2026,Nothing,0\n14/12/2026,No amount,\n,Closing balance,\n15/12/2026,Good,5\n')
    expect(r.rows).toHaveLength(1)
    expect(r.errors.map(e => e.line)).toEqual([2, 4])
  })

  it('asks for a mapping when it cannot find columns, and accepts one', () => {
    const csv = 'When,What,How much\n16/12/2026,Rent,450\n'
    const r = parseBankStatement(csv)
    expect(r.needsMapping).toBe(true)
    expect(r.headers).toEqual(['When', 'What', 'How much'])
    const mapped = parseBankStatement(csv, { mapping: { date: 0, description: 1, amount: 2 } })
    expect(mapped.rows[0]).toMatchObject({ date: '2026-12-16', amount: 450, description: 'Rent' })
  })

  it('tab-separated exports work too', () => {
    const r = parseBankStatement('Date\tDescription\tAmount\n17/12/2026\tRent\t300.00\n')
    expect(r.rows[0].amount).toBe(300)
  })
})

describe('stable ids', () => {
  const csv = 'Date,Description,Amount\n18/12/2026,RENT,500\n18/12/2026,RENT,500\n19/12/2026,RENT,500\n'
  it('the same file always gives the same ids', () => {
    expect(parseBankStatement(csv).rows.map(r => r.externalId)).toEqual(parseBankStatement(csv).rows.map(r => r.externalId))
  })
  it('two identical lines on one day stay two transactions', () => {
    const ids = parseBankStatement(csv).rows.map(r => r.externalId)
    expect(new Set(ids).size).toBe(3)
  })
  it('an overlapping statement repeats the shared ids', () => {
    const a = parseBankStatement(csv).rows.map(r => r.externalId)
    const b = parseBankStatement('Date,Description,Amount\n19/12/2026,RENT,500\n20/12/2026,RENT,500\n').rows.map(r => r.externalId)
    expect(b[0]).toBe(a[2])
  })
})

describe('OFX', () => {
  const ofx = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>GBP
<BANKACCTFROM><BANKID>309626<ACCTID>12345678<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261201<TRNAMT>650.00<FITID>ABC1<NAME>J SMITH<MEMO>FLAT 3 RENT</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202120000[0:GMT]<TRNAMT>-42.10<FITID>ABC2<NAME>BRITISH GAS</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`
  it('reads transactions, FITIDs and the account', () => {
    const r = parseBankStatement(ofx)
    expect(r.format).toBe('ofx')
    expect(r.rows).toEqual([
      expect.objectContaining({ date: '2026-12-01', amount: 650, description: 'FLAT 3 RENT', counterparty: 'J SMITH', externalId: 'ofx:ABC1' }),
      expect.objectContaining({ date: '2026-12-02', amount: -42.1, description: 'BRITISH GAS', counterparty: '', externalId: 'ofx:ABC2' }),
    ])
    expect(r.account).toEqual({ sortCode: '309626', last4: '5678' })
  })
})
