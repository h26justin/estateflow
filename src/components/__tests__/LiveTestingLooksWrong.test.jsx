import { describe, it, expect } from 'vitest'

// "Looks wrong" findings from live testing on 5 Dec 2026.

import { depositExceedsPrice } from '../modals/PropertyModal'
import { INSURANCE_PDF_HEADERS, pdfCovers, buildInsurancePremiums, insurancePremiumsExports } from '../../lib/reportBuilders'

describe('deposit more than the purchase price (finding 13)', () => {
  it('flags only a deposit above a known price', () => {
    expect(depositExceedsPrice('250000', '120000')).toBe(true)
    expect(depositExceedsPrice(30000, 120000)).toBe(false)
    expect(depositExceedsPrice(120000, 120000)).toBe(false)
    expect(depositExceedsPrice(50000, '')).toBe(false)
    expect(depositExceedsPrice('', 120000)).toBe(false)
  })
})

describe('insurance premiums PDF (finding 7)', () => {
  it('uses fixed column widths that fill the page', () => {
    const total = INSURANCE_PDF_HEADERS.reduce((a, h) => a + h.w, 0)
    expect(total).toBeCloseTo(1, 6)
    expect(INSURANCE_PDF_HEADERS.every(h => h.w > 0)).toBe(true)
  })

  it('counts a long property list instead of cutting it off', () => {
    expect(pdfCovers({ covers: 'A; B', coversCount: 2 })).toBe('A; B')
    expect(pdfCovers({ covers: 'A; B; C', coversCount: 3 })).toBe('3 properties')
    expect(pdfCovers({ covers: 'Whole company', coversCount: 0 })).toBe('Whole company')
  })

  it('keeps every property name in the CSV', () => {
    const policies = [{ id: 'p1', policy_name: 'Portfolio', company_id: 'c', premium: 100, start_date: '2026-01-01', expiry_date: '2027-01-01',
      properties: [{ name: 'Flat 1' }, { name: 'Flat 2' }, { name: 'Flat 3' }] }]
    const { pdf, csv } = insurancePremiumsExports(buildInsurancePremiums(policies, { today: '2026-06-01' }), { fmt: n => String(n) })
    expect(pdf.rows[0][4]).toBe('3 properties')
    expect(csv[1][5]).toBe('Flat 1; Flat 2; Flat 3')
    expect(pdf.rows[0]).toHaveLength(pdf.headers.length)
  })
})
