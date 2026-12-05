import { describe, it, expect } from 'vitest'
import {
  ALL_CONTRACTORS, contractorKey, filterJobsByContractor, contractorNamesWithSpend,
  buildContractorSpend, contractorSpendExports, contractorSpendLabel, contractorSpendHash, contractorFromHash,
} from '../reportBuilders'

const fmt = n => '£' + n
const jobs = [
  { id: 1, contractor: 'Bob Smith', actual_cost: 200, created_at: '2026-03-01T10:00:00Z', title: 'Boiler', property: { name: '1 High St' } },
  { id: 2, contractor: ' bob  smith ', quoted_cost: 100, created_at: '2026-05-01T10:00:00Z', title: 'Tap', property: { name: '2 Low Rd' } },
  { id: 3, contractor: 'Zed Roofing', actual_cost: 900, created_at: '2026-04-01T10:00:00Z', description: 'Roof', property: { name: '1 High St' } },
  { id: 4, contractor: 'Ann Sparks', actual_cost: 0, created_at: '2026-04-02T10:00:00Z', title: 'Quote only' },
  { id: 5, contractor: null, actual_cost: 50, created_at: '2026-04-03T10:00:00Z' },
]

describe('filterJobsByContractor', () => {
  it('returns every job for all / blank', () => {
    expect(filterJobsByContractor(jobs, ALL_CONTRACTORS)).toBe(jobs)
    expect(filterJobsByContractor(jobs, '')).toBe(jobs)
    expect(filterJobsByContractor(jobs)).toBe(jobs)
    expect(filterJobsByContractor(null, 'Bob')).toEqual([])
  })
  it('matches one contractor by name, ignoring case and spacing', () => {
    expect(filterJobsByContractor(jobs, 'BOB SMITH').map(j => j.id)).toEqual([1, 2])
    expect(filterJobsByContractor(jobs, 'Bob').map(j => j.id)).toEqual([])
    expect(contractorKey('  Zed   Roofing ')).toBe('zed roofing')
  })
})

describe('contractorNamesWithSpend', () => {
  it('lists each costed contractor once, A to Z', () => {
    expect(contractorNamesWithSpend(jobs)).toEqual(['Bob Smith', 'Zed Roofing'])
  })
})

describe('buildContractorSpend', () => {
  it('totals every contractor, highest first', () => {
    const m = buildContractorSpend(jobs)
    expect(m.contractor).toBeNull()
    expect(m.rows).toEqual([{ name: 'Zed Roofing', total: 900, jobs: 1 }, { name: 'Bob Smith', total: 300, jobs: 2 }])
    expect(m.total).toBe(1200)
    expect(m.jobCount).toBe(3)
    expect(contractorSpendLabel(m)).toBe('All contractors')
  })
  it('narrows to one contractor and lists their jobs newest first', () => {
    const m = buildContractorSpend(jobs, 'bob smith')
    expect(m.contractor).toBe('Bob Smith')
    expect(m.rows).toEqual([{ name: 'Bob Smith', total: 300, jobs: 2 }])
    expect(m.jobs.map(j => [j.date, j.property, j.job, j.cost])).toEqual([['2026-05-01', '2 Low Rd', 'Tap', 100], ['2026-03-01', '1 High St', 'Boiler', 200]])
    expect(m.total).toBe(300)
    expect(contractorSpendLabel(m)).toBe('Contractor: Bob Smith')
  })
  it('keeps a contractor with no costs selected, with nothing to show', () => {
    const m = buildContractorSpend(jobs, 'Ann Sparks')
    expect(m.contractor).toBe('Ann Sparks')
    expect(m.rows).toEqual([])
    expect(m.total).toBe(0)
  })
})

describe('contractorSpendExports', () => {
  it('names the contractor in the PDF and CSV', () => {
    const { pdf, csv } = contractorSpendExports(buildContractorSpend(jobs, 'Bob Smith'), { fmt })
    expect(pdf.title).toBe('Contractor Spend Report: Bob Smith')
    expect(pdf.reportName).toBe('Contractor spend: Bob Smith')
    expect(pdf.note).toContain('Bob Smith')
    expect(pdf.rows).toEqual([['2026-05-01', '2 Low Rd', 'Tap', '£100'], ['2026-03-01', '1 High St', 'Boiler', '£200']])
    expect(pdf.totals).toEqual(['Total', '', '', '£300'])
    expect(csv[0]).toEqual(['Contractor', 'Bob Smith'])
    expect(csv.at(-1)).toEqual(['Total', '', '', 300])
    expect(csv.some(r => r.includes('Zed Roofing'))).toBe(false)
  })
  it('says all contractors when unfiltered, and handles an empty contractor', () => {
    const all = contractorSpendExports(buildContractorSpend(jobs), { fmt })
    expect(all.pdf.note).toBe('Showing all contractors.')
    expect(all.csv[0]).toEqual(['Contractor', 'All contractors'])
    expect(all.pdf.totals).toEqual(['Total', '£1200', '3', ''])
    const none = contractorSpendExports(buildContractorSpend(jobs, 'Ann Sparks'), { fmt })
    expect(none.pdf.rows[0][1]).toBe('No costs recorded for Ann Sparks')
    expect(none.pdf.totals).toBeUndefined()
  })
})

describe('contractor spend link', () => {
  it('round-trips a name through the hash', () => {
    const h = contractorSpendHash('Smith & Sons (Plumbing) 100%')
    expect(h.startsWith('#/reports/contractor_spend?contractor=')).toBe(true)
    expect(contractorFromHash(h)).toBe('Smith & Sons (Plumbing) 100%')
  })
  it('falls back to all contractors', () => {
    expect(contractorSpendHash('')).toBe('#/reports/contractor_spend')
    expect(contractorSpendHash(null)).toBe('#/reports/contractor_spend')
    expect(contractorFromHash('#/reports/contractor_spend')).toBe(ALL_CONTRACTORS)
    expect(contractorFromHash('#/reports/pnl?contractor=Bob')).toBe(ALL_CONTRACTORS)
    expect(contractorFromHash('#/reports/contractor_spend?contractor=')).toBe(ALL_CONTRACTORS)
    expect(contractorFromHash(undefined)).toBe(ALL_CONTRACTORS)
  })
})
