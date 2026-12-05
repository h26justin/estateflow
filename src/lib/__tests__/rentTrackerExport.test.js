import { describe, it, expect } from 'vitest'
import { rentTrackerCsvRows, rentTrackerCsvFilename } from '../rentTrackerExport'

const companies = [{ id: 'c1', name: 'Alpha Ltd' }, { id: 'c2', name: 'Beta Ltd' }]
const properties = [
  { id: 'p2', company_id: 'c2', name: 'Flat 2', status: 'rented', rent_pcm: 500 },
  { id: 'p1', company_id: 'c1', name: 'Flat 1', status: 'rented', rent_pcm: 1000 },
  { id: 'p3', company_id: 'c1', name: 'Holiday let', status: 'short_term_let', rent_pcm: 0 },
]
const months = {
  p1: [
    { year: 2025, month: 12, state: 'legacy', evals: [{ legacyStatus: 'paid', legacyAmount: 900 }] },
    { year: 2026, month: 1, state: 'paid', expected: 1000, received: 1000 },
    { year: 2026, month: 2, state: 'part_paid', expected: 1000, received: 400 },
    { year: 2026, month: 3, state: 'missed', expected: 1000, received: 0 },
    { year: 2026, month: 4, state: 'not_collectible', expected: 0, received: 0 },
    { year: 2026, month: 5, state: 'future', expected: 1000, received: 0 },
  ],
  p2: [{ year: 2026, month: 1, state: 'paid', expected: 500, received: 500 }],
}
const args = { companies, properties, arrearsFor: p => (p.id === 'p1' ? 1600 : 0), monthsFor: p => months[p.id] }

describe('rentTrackerCsvRows', () => {
  it('lists a status and received column per month for a selected year', () => {
    const rows = rentTrackerCsvRows({ ...args, year: 2026 })
    expect(rows[0].slice(0, 6)).toEqual(['Company', 'Property', 'Status', 'Rent pcm', 'Jan 2026 status', 'Jan 2026 received'])
    expect(rows[0].slice(-3)).toEqual(['Expected 2026 to date', 'Received 2026', 'Arrears'])
    expect(rows[0]).toHaveLength(4 + 24 + 3)
    // Company order, short-term let left out
    expect(rows.slice(1).map(r => r[1])).toEqual(['Flat 1', 'Flat 2'])
    const p1 = rows[1]
    expect(p1.slice(0, 4)).toEqual(['Alpha Ltd', 'Flat 1', 'rented', 1000])
    expect(p1.slice(4, 14)).toEqual(['Paid', 1000, 'Part paid', 400, 'Missed', 0, 'Not collectible', 0, 'Future', ''])
    expect(p1.slice(14, 16)).toEqual(['', ''])
    expect(p1.slice(-3)).toEqual([3000, 1400, 1600])
    expect(rows[2].slice(-3)).toEqual([500, 500, 0])
  })

  it('gives summary counts for all years, including legacy months', () => {
    const rows = rentTrackerCsvRows({ ...args, year: null })
    expect(rows[0]).toEqual(['Company', 'Property', 'Status', 'Rent pcm', 'Months paid', 'Months due', 'Months missed', 'Months not collectible', 'Expected to date', 'Received', 'Arrears'])
    expect(rows[1]).toEqual(['Alpha Ltd', 'Flat 1', 'rented', 1000, 2, 1, 1, 1, 3000, 2300, 1600])
  })

  it('only includes the companies and properties passed in', () => {
    const rows = rentTrackerCsvRows({ ...args, companies: [companies[1]], year: 2026 })
    expect(rows).toHaveLength(2)
    expect(rows[1][0]).toBe('Beta Ltd')
    expect(rentTrackerCsvRows({ ...args, properties: [], year: 2026 })).toHaveLength(1)
  })

  it('names the file after the year', () => {
    expect(rentTrackerCsvFilename(2026)).toBe('rent-tracker-2026.csv')
    expect(rentTrackerCsvFilename(null)).toBe('rent-tracker-all-years.csv')
  })
})
