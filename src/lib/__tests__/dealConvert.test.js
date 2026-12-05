import { describe, it, expect } from 'vitest'
import { propertyPrefillFromDeal, completionFigures, completionDateOf } from '../dealConvert'

// Cost lines as approved from a NET | VAT completion statement (made-up deal).
const LINES = [
  { category: 'purchase_price', amount: 74990.51 },
  { category: 'legal_fee', amount: 875 }, { category: 'legal_vat', amount: 175 },
  { category: 'legal_fee', amount: 35 },  { category: 'legal_vat', amount: 7 },
  { category: 'legal_fee', amount: 35 },  { category: 'legal_vat', amount: 7 },
  { category: 'legal_fee', amount: 25 },  { category: 'legal_vat', amount: 5 },
  { category: 'legal_fee', amount: 25 },  { category: 'legal_vat', amount: 5 },
  { category: 'land_registry', amount: 20 },
  { category: 'sdlt', amount: 3750 },
  { category: 'indemnity', amount: 29.75 },
  { category: 'on_account', amount: 300 },
  { category: 'refurb', amount: 12000 },
]
const DEAL = { id: 'd1', name: '12 Example Terrace', address: '12 Example Terrace', company_id: 'c1',
  purchase_price: 75000, legal_fees: 1650, purchase_type: 'cash', actual_completion_date: '2026-12-04', notes: 'Bought as one of four.' }

describe('dealConvert', () => {
  it('uses the approved completion costs, VAT included, credits and refurb left out', () => {
    const { prefill, fromStatement } = propertyPrefillFromDeal(DEAL, LINES)
    expect(fromStatement).toBe(true)
    expect(prefill.purchase_price).toBe(74990.51)
    expect(prefill.stamp_duty).toBe(3750)
    // 995 fees + 199 VAT + 20 Land Registry + 29.75 indemnity
    expect(prefill.legal_fees).toBe(1243.75)
    // price + SDLT + other costs = the statement total
    expect(prefill.purchase_price + prefill.stamp_duty + prefill.legal_fees).toBeCloseTo(79984.26, 2)
    expect(prefill.purchase_date).toBe('2026-12-04')
    expect(prefill.deposit).toBe(74990.51)
    expect(prefill.mortgage_amount).toBe('')
    expect(prefill.notes).toMatch(/^Bought as one of four\.\n\nPurchase costs in legal fees/)
    expect(prefill.notes).toContain('VAT on legal fee £199')
  })

  it('leaves VAT out when the company can reclaim it', () => {
    expect(completionFigures(LINES, { vatRecoverable: true }).otherCosts).toBe(1044.75)
  })

  it('falls back to the deal estimates without cost lines', () => {
    const { prefill, fromStatement } = propertyPrefillFromDeal({ ...DEAL, actual_completion_date: null }, [])
    expect(fromStatement).toBe(false)
    expect(prefill.purchase_price).toBe(75000)
    expect(prefill.legal_fees).toBe(1650)
    expect(prefill.purchase_date).toBe('')
    expect(prefill.notes).toBe('Bought as one of four.')
  })

  it('fills only the parts the lines cover', () => {
    const { prefill } = propertyPrefillFromDeal(DEAL, [{ category: 'legal_fee', amount: 900 }])
    expect(prefill.purchase_price).toBe(75000)
    expect(prefill.legal_fees).toBe(900)
    expect(prefill.stamp_duty).toBeGreaterThan(0) // the SDLT calculator, as before
  })

  it('ignores deleted lines and credits-only deals', () => {
    expect(completionFigures([{ category: 'on_account', amount: 300 }])).toBeNull()
    expect(completionFigures([{ category: 'sdlt', amount: 5, deleted_at: '2026-12-01' }])).toBeNull()
  })

  it('takes the actual completion date first', () => {
    expect(completionDateOf({ target_completion_date: '2026-12-10', expected_completion_date: '2026-12-08' })).toBe('2026-12-08')
    expect(completionDateOf({ actual_completion_date: '2026-12-04', expected_completion_date: '2026-12-08' })).toBe('2026-12-04')
    expect(completionDateOf({})).toBe('')
  })
})

describe('dealConvert: VAT-registered company', () => {
  it('leaves the VAT out of legal fees and says so in the notes', () => {
    const { prefill } = propertyPrefillFromDeal(DEAL, LINES, { vatRecoverable: true })
    expect(prefill.legal_fees).toBe(1044.75)
    expect(prefill.notes).toContain('VAT of £199 left out: the company is VAT registered and can reclaim it.')
    expect(prefill.notes).not.toContain('VAT on legal fee')
  })
})
