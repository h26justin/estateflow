import { describe, it, expect } from 'vitest'
import { validCompanySelection } from '../companyFilter'
import { propertyMatchesSearch, propertyProblems, hasProblem, matrixCellText, buildMatrixCsvRows } from '../complianceView'
import { isCurrentPolicy, annualPremiumTotals, policyMatchesSearch, buildPolicyCsvRows } from '../insuranceView'
import { loanTotals, groupLoansByCompany, buildLoanCsvRows } from '../loanListView'
import { loanStatus } from '../externalLoans'

describe('validCompanySelection', () => {
  const cos = [{ id: 'a' }, { id: 'b' }]
  it('keeps all and ids that exist, drops ids that do not', () => {
    expect(validCompanySelection('all', cos)).toEqual([])
    expect(validCompanySelection('b', cos)).toEqual(['b'])
    expect(validCompanySelection('gone', cos)).toEqual([])
    expect(validCompanySelection(null, cos)).toEqual([])
    expect(validCompanySelection(['a', 'b'], cos)).toEqual([])
  })
})

describe('compliance view helpers', () => {
  it('searches name and address, case-insensitively', () => {
    const p = { name: 'Flat 2, Test Court', address: '1 High Street' }
    expect(propertyMatchesSearch(p, '')).toBe(true)
    expect(propertyMatchesSearch(p, ' test c ')).toBe(true)
    expect(propertyMatchesSearch(p, 'HIGH')).toBe(true)
    expect(propertyMatchesSearch(p, 'low')).toBe(false)
  })

  it('counts only legal items as missing', () => {
    const advisory = { expired: 0, expiring: 0, rows: [{ req: { tier: 3 }, status: { state: 'missing' } }] }
    expect(propertyProblems(advisory)).toEqual({ expired: false, expiring: false, missing: false })
    const legal = { expired: 1, expiring: 0, rows: [{ req: { tier: 2 }, status: { state: 'missing' } }] }
    expect(propertyProblems(legal)).toEqual({ expired: true, expiring: false, missing: true })
    expect(hasProblem(legal, 'expiring')).toBe(false)
    expect(hasProblem(legal, 'missing')).toBe(true)
    expect(hasProblem(advisory, 'all')).toBe(true)
  })

  it('builds the matrix CSV from the grid\'s own cell function', () => {
    const cols = [{ key: 'gas', short: 'Gas' }, { key: 'eicr', short: 'EICR' }]
    const cells = { p1: { gas: { state: 'valid' }, eicr: { state: 'expiring', days: 12 } }, p2: { gas: { state: 'na' }, eicr: { state: 'missing' } } }
    const rows = buildMatrixCsvRows(
      [{ id: 'p1', name: 'One', address: '1 Rd', company_id: 'a', prop_type: 'Flat' }, { id: 'p2', name: 'Two', company_id: 'x' }],
      cols, (p, req) => cells[p.id][req.key], id => ({ a: 'Alpha Ltd' }[id]))
    expect(rows).toEqual([
      ['Property', 'Address', 'Company', 'Type', 'Gas', 'EICR'],
      ['One', '1 Rd', 'Alpha Ltd', 'Flat', 'Valid', 'Expiring (12d)'],
      ['Two', '', '', '', 'n/a', 'Missing'],
    ])
    expect(matrixCellText({ state: 'expired' })).toBe('Expired')
    expect(matrixCellText({ state: 'off' })).toBe('Off')
  })
})

describe('insurance view helpers', () => {
  const today = '2026-06-15'
  const policies = [
    { id: 1, company_id: 'a', premium: 1200, payment_freq: 'monthly', start_date: '2026-01-01', expiry_date: '2026-12-31', policy_name: 'Block policy', provider: 'Acme', policy_type: 'building', company: { name: 'Alpha Ltd' }, properties: [{ id: 'p1', name: 'Flat 1' }, { id: 'p2', address: '2 Rd' }] },
    { id: 2, company_id: 'a', premium: '300.50', payment_freq: 'annual', start_date: '2025-06-16', expiry_date: '2026-06-15', policy_name: 'Ends today', properties: [] },
    { id: 3, company_id: 'b', premium: 500, start_date: '2025-01-01', expiry_date: '2026-06-14', policy_name: 'Expired yesterday' },
    { id: 4, company_id: 'b', premium: 550, start_date: '2026-06-16', expiry_date: '2027-06-15', policy_name: 'Renewal not started' },
    { id: 5, company_id: 'b', premium: 80, policy_name: 'No dates' },
  ]

  it('treats a policy as current from its start date to its expiry date inclusive', () => {
    expect(policies.map(p => isCurrentPolicy(p, today))).toEqual([true, true, false, false, true])
  })

  it('adds annual premiums once: no x12 for monthly-paid, no expired or future renewals', () => {
    expect(annualPremiumTotals(policies, today)).toEqual({
      total: 1580.5, count: 3,
      byCompany: { a: { total: 1500.5, count: 2 }, b: { total: 80, count: 1 } },
    })
    expect(annualPremiumTotals([], today)).toEqual({ total: 0, count: 0, byCompany: {} })
  })

  it('searches policy fields and covered properties', () => {
    expect(policyMatchesSearch(policies[0], 'acme')).toBe(true)
    expect(policyMatchesSearch(policies[0], '2 rd')).toBe(true)
    expect(policyMatchesSearch(policies[0], 'Buildings', () => 'Buildings insurance')).toBe(true)
    expect(policyMatchesSearch(policies[0], 'zurich')).toBe(false)
  })

  it('builds CSV rows with numeric annual premium and a monthly equivalent', () => {
    const rows = buildPolicyCsvRows(policies.slice(0, 3), { today })
    expect(rows[0]).toContain('Annual premium')
    expect(rows[1]).toEqual(['Block policy', 'building', 'Alpha Ltd', 'Acme', '', '', '2026-01-01', '2026-12-31', 'Current', 1200, 'Monthly', 100, 'Flat 1; 2 Rd'])
    expect(rows[2].slice(8)).toEqual(['Current', 300.5, 'Annual', '', 'Whole company'])
    expect(rows[3][8]).toBe('Expired')
  })
})

describe('loan list helpers', () => {
  const mk = (id, company_id, principal, extra = {}) => ({ id, company_id, lender_name: 'Lender ' + id, lender_type: 'private', principal, received_date: '2099-01-15', term_months: 12, annual_rate: 0, repayment_type: 'repayment', external_loan_payments: [], ...extra })
  const loans = [mk('1', 'b', 12000), mk('2', 'a', 6000), mk('3', 'b', 1000, { repayment_type: 'rolled_up' }), mk('4', 'zz', 500)]
  const items = loans.map(loan => ({ loan, s: loanStatus(loan) }))

  it('totals use loanStatus figures as they are', () => {
    const t = loanTotals(items)
    expect(t).toEqual({ count: 4, borrowed: 19500, outstanding: items.reduce((a, x) => a + x.s.outstanding, 0), monthly: items[0].s.regularPayment + items[1].s.regularPayment + items[3].s.regularPayment })
    expect(t.outstanding).toBe(19500)
  })

  it('groups in company order with subtotals, unknown companies last', () => {
    const groups = groupLoansByCompany(items, [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }])
    expect(groups.map(g => [g.company?.id || null, g.items.map(x => x.loan.id), g.totals.borrowed])).toEqual([
      ['a', ['2'], 6000], ['b', ['1', '3'], 13000], [null, ['4'], 500],
    ])
  })

  it('builds CSV rows ending in a total line', () => {
    const rows = buildLoanCsvRows(items.slice(0, 3), { companyName: id => id.toUpperCase() })
    expect(rows).toHaveLength(5)
    expect(rows[0].indexOf('Capital outstanding')).toBe(13)
    expect(rows[1].slice(0, 6)).toEqual(['Lender 1', 'private', 'B', '', '', 12000])
    expect(rows[1][10]).toBe(1000)
    expect(rows[1][13]).toBe(12000)
    expect(rows[3][10]).toBe('')            // rolled up: no monthly payment
    expect(rows[4][0]).toBe('Total')
    expect(rows[4][5]).toBe(19000)
    expect(rows[4][10]).toBe(1500)
    expect(rows[4][13]).toBe(19000)
  })
})
