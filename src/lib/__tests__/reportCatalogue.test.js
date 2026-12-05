import { describe, it, expect } from 'vitest'
import { REPORT_CATALOGUE, searchReports, cleanPinnedReports, togglePinnedReport } from '../reportCatalogue'

describe('report catalogue', () => {
  it('has unique ids and the fields every card needs', () => {
    expect(new Set(REPORT_CATALOGUE.map(r => r.id)).size).toBe(REPORT_CATALOGUE.length)
    for (const r of REPORT_CATALOGUE) expect(r.id && r.cat && r.icon && r.name && r.desc).toBeTruthy()
    expect(REPORT_CATALOGUE.map(r => r.id)).toEqual(expect.arrayContaining(['insurance_premiums', 'external_loans']))
  })

  it('searches name and description, every word, case-insensitive', () => {
    expect(searchReports(REPORT_CATALOGUE, '')).toBe(REPORT_CATALOGUE)
    expect(searchReports(REPORT_CATALOGUE, '  INSURANCE ').map(r => r.id)).toEqual(['insurance_premiums'])
    expect(searchReports(REPORT_CATALOGUE, 'section 24').map(r => r.id)).toEqual(['mortgage_interest'])
    expect(searchReports(REPORT_CATALOGUE, 'rent zebra')).toEqual([])
  })

  it('drops unknown, repeated and non-string pinned ids and keeps pin order', () => {
    expect(cleanPinnedReports(['equity', 'gone', 'pnl', 'equity', 7, null])).toEqual(['equity', 'pnl'])
    expect(cleanPinnedReports('equity')).toEqual([])
    expect(togglePinnedReport(['equity'], 'pnl')).toEqual(['equity', 'pnl'])
    expect(togglePinnedReport(['equity', 'pnl'], 'equity')).toEqual(['pnl'])
  })
})
