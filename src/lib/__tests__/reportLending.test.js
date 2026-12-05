import { describe, it, expect } from 'vitest'
import { buildInsurancePremiums, insurancePremiumsExports, buildExternalLoansReport, externalLoansExports } from '../reportBuilders'
import { annualPremiumTotals } from '../insuranceView'
import { loanStatus, summariseLoans } from '../externalLoans'

const fmt = n => '£' + Math.round(n || 0).toLocaleString('en-GB')
const fmtPct = (n, d = 1) => (n || 0).toFixed(d) + '%'
const TODAY = '2026-12-05'
const companies = [{ id: 'cA', name: 'Alpha Ltd' }, { id: 'cB', name: 'Beta Ltd' }]

describe('insurance premiums report', () => {
  const policies = [
    { id: 'i1', company_id: 'cA', policy_name: 'Block policy', policy_type: 'buildings', provider: 'Aviva', premium: 1200, payment_freq: 'monthly', start_date: '2026-03-01', expiry_date: '2027-02-28', properties: [{ name: 'Flat 1' }, { name: 'Flat 2' }] },
    { id: 'i2', company_id: 'cB', policy_name: 'Landlord cover', policy_type: 'landlord', provider: 'AXA', premium: 640.5, payment_freq: 'annual', start_date: '2026-01-10', expiry_date: '2027-01-09', properties: [] },
    // last year's policy in the renewal chain: listed, not counted
    { id: 'i0', company_id: 'cA', policy_name: 'Block policy 2025', policy_type: 'buildings', premium: 1100, start_date: '2025-03-01', expiry_date: '2026-02-28', properties: [] },
    // renewal entered early: listed, not counted
    { id: 'i3', company_id: 'cB', policy_name: 'Landlord cover 2027', policy_type: 'landlord', premium: 700, start_date: '2027-01-10', expiry_date: '2028-01-09', properties: [] },
    { id: 'ix', company_id: 'cA', policy_name: 'Deleted', premium: 999, deleted_at: '2026-01-01' },
  ]
  const model = buildInsurancePremiums(policies, { today: TODAY, typeLabel: v => v.toUpperCase(), companies })

  it('totals exactly what the Insurance page totals (in-force policies, annual premium once)', () => {
    const page = annualPremiumTotals(policies, TODAY)
    expect(model.totals).toEqual({ inForce: page.total, inForceCount: page.count })
    expect(model.totals).toEqual({ inForce: 1840.5, inForceCount: 2 })
    expect(model.byCompany).toEqual([
      { companyId: 'cA', company: 'Alpha Ltd', total: 1200, count: 1 },
      { companyId: 'cB', company: 'Beta Ltd', total: 640.5, count: 1 },
    ])
  })

  it('lists every live policy with its status, in force first by expiry', () => {
    expect(model.rows.map(r => [r.name, r.status])).toEqual([
      ['Landlord cover', 'current'], ['Block policy', 'current'], ['Landlord cover 2027', 'not_started'], ['Block policy 2025', 'expired'],
    ])
    expect(model.rows[0]).toMatchObject({ covers: 'Whole company', days: 35, type: 'LANDLORD', paid: 'Annual' })
    expect(model.rows[1]).toMatchObject({ covers: 'Flat 1; Flat 2', paid: 'Monthly', premium: 1200 })
    expect(model.expiringSoon).toBe(2)
    expect(model.expired).toBe(1)
  })

  it('exports the same figures to PDF and CSV', () => {
    const { pdf, csv } = insurancePremiumsExports(model, { fmt })
    expect(pdf.kpis[0]).toEqual(['Annual premium in force', '£1,841'])
    expect(pdf.rows).toHaveLength(4)
    expect(pdf.totals.at(-1)).toBe('£1,841')
    for (const r of pdf.rows) expect(r).toHaveLength(pdf.headers.length)
    const head = csv[0]
    expect(csv[1][head.indexOf('Annual premium')]).toBe(640.5)
    expect(csv[3][head.indexOf('Counted in total')]).toBe('No')
    expect(csv[5][head.indexOf('Annual premium')]).toBe(1840.5)
  })

  it('an empty list exports a placeholder row, not a blank table', () => {
    const empty = insurancePremiumsExports(buildInsurancePremiums([], { today: TODAY }), { fmt })
    expect(empty.pdf.rows).toHaveLength(1)
    expect(empty.pdf.totals).toBeUndefined()
  })
})

describe('external loans report', () => {
  const loans = [
    { id: 'l1', company_id: 'cA', property_id: 'p1', lender_name: 'J Smith', lender_type: 'private', principal: 12000, annual_rate: 6, term_months: 12, repayment_type: 'repayment', received_date: '2026-06-01',
      external_loan_payments: [{ period: 1, amount: 1032.8 }, { period: 2, amount: 1032.8 }, { period: 3, amount: 1032.8, deleted_at: '2026-10-01' }] },
    { id: 'l2', company_id: 'cB', lender_name: 'Bridge Co', lender_type: 'bridging', principal: 50000, annual_rate: 12, term_months: 6, repayment_type: 'rolled_up', received_date: '2026-10-01', external_loan_payments: [] },
    { id: 'l3', company_id: 'cA', lender_name: 'Old loan', lender_type: 'family', principal: 1000, annual_rate: 0, term_months: 1, repayment_type: 'repayment', received_date: '2025-01-01', external_loan_payments: [{ period: 1, amount: 1000 }] },
    { id: 'lx', company_id: 'cA', lender_name: 'Deleted', principal: 5, term_months: 1, received_date: '2026-01-01', deleted_at: '2026-02-01' },
  ]
  const model = buildExternalLoansReport(loans, { today: TODAY, companies, properties: [{ id: 'p1', name: 'Flat 1' }] })

  it('takes every figure from loanStatus and summariseLoans, the page\'s own functions', () => {
    expect(model.summary).toEqual(summariseLoans(loans.filter(l => !l.deleted_at), TODAY))
    expect(model.rows).toHaveLength(3)
    for (const r of model.rows) {
      const s = loanStatus(r.loan, TODAY)
      expect(r).toMatchObject({ outstanding: s.outstanding, paidToDate: s.paidToDate, status: s.status, paidCount: s.paidCount, periods: s.periods })
    }
    const l1 = model.rows.find(r => r.loan.id === 'l1')
    expect(l1).toMatchObject({ company: 'Alpha Ltd', property: 'Flat 1', lenderType: 'Private lender', repayment: 'Repayment', status: 'overdue', paidCount: 2 })
    expect(model.rows.find(r => r.loan.id === 'l2')).toMatchObject({ monthly: null, rolledUp: true, repayment: 'Rolled up' })
    expect(model.rows.map(r => r.status)).toEqual(['overdue', 'active', 'repaid'])
  })

  it('exports the same figures to PDF and CSV, totals over running loans', () => {
    const { pdf, csv } = externalLoansExports(model, { fmt, fmtPct })
    const t = model.summary
    expect(pdf.kpis[0]).toEqual(['Capital outstanding', fmt(t.outstanding)])
    for (const r of pdf.rows) expect(r).toHaveLength(pdf.headers.length)
    expect(pdf.totals).toHaveLength(pdf.headers.length)
    const head = csv[0]
    for (const r of csv) expect(r).toHaveLength(head.length)
    const total = csv.at(-1)
    expect(total[head.indexOf('Capital outstanding')]).toBe(t.outstanding)
    expect(total[head.indexOf('Borrowed')]).toBe(62000)
    expect(csv[1][head.indexOf('Payments made')]).toBe('2 of 12')
    expect(csv[2][head.indexOf('Monthly payment')]).toBe('')
  })
})
