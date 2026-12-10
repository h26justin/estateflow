import { describe, it, expect } from 'vitest'

// Minor findings from live testing on 5 Dec 2026.

import { reportCsvName } from '../reportBuilders'
import { buildLoanCsvRows } from '../loanListView'

describe('report CSV file names (finding 23)', () => {
  it('are lower-case and hyphenated', () => {
    expect(reportCsvName('insurance_premiums', '', '2026 Calendar Year')).toBe('insurance-premiums-2026-calendar-year.csv')
    expect(reportCsvName('contractor_spend', 'acme plumbing', 'Tax year 2026/27')).toBe('contractor-spend-acme-plumbing-tax-year-2026-27.csv')
  })
})

describe('loans CSV payments made (finding 22)', () => {
  it('writes "3 of 72", which Excel will not read as a date', () => {
    const rows = buildLoanCsvRows([{ loan: { id: 'l1', lender_name: 'Lender', company_id: 'c1', principal: 1000 },
      s: { paidCount: 3, periods: 72, paidToDate: 0, outstanding: 0, status: 'active' } }], { companyName: () => 'Co' })
    const i = rows[0].indexOf('Payments made')
    expect(rows[1][i]).toBe('3 of 72')
  })
})
