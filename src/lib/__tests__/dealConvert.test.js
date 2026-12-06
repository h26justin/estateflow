import { describe, it, expect, beforeAll } from 'vitest'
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

describe('dealConvert: an address already in the portfolio', () => {
  // Imported lazily so the earlier suites read as before.
  let matchingProperties, prefillForExistingProperty, normaliseAddress
  beforeAll(async () => ({ matchingProperties, prefillForExistingProperty, normaliseAddress } = await import('../dealConvert')))

  const props = [
    { id: 'p1', name: '12 Example Terrace, Sunderland SR1 1AA', address: '12 Example Terrace, Sunderland SR1 1AA', status: 'purchased' },
    { id: 'p2', name: '14 Example Terrace, Sunderland SR1 1AA', address: '14 Example Terrace, Sunderland SR1 1AA', status: 'rented' },
    { id: 'p3', name: '12 Example Terrace', address: '12 Example Terrace, Sunderland SR11AA', status: 'sold' },
    { id: 'p4', name: 'Old record', address: '12 Example Terrace, Sunderland SR1 1AA', deleted_at: '2026-10-01' },
  ]

  it('finds the same address however it is written, and nothing else', () => {
    expect(normaliseAddress('12 Example Terrace, Sunderland SR1 1AA')).toBe('12 example terrace sunderland sr11aa')
    expect(matchingProperties({ name: '12 Example Terrace, Sunderland SR1 1AA' }, props).map(p => p.id)).toEqual(['p1'])
    // Different town wording, same number, street and postcode.
    expect(matchingProperties({ address: '12 Example Terrace, Tyne & Wear SR11AA' }, props).map(p => p.id)).toEqual(['p1'])
    expect(matchingProperties({ address: '16 Example Terrace, Sunderland SR1 1AA' }, props)).toEqual([])
    expect(matchingProperties({ address: '12 Example Terrace, Sunderland SR1 2BB' }, props)).toEqual([])
    expect(matchingProperties({}, props)).toEqual([])
  })

  it('updates the purchase figures and date, fills only blank funding, keeps everything else', () => {
    const existing = { id: 'p1', name: 'Number 12', status: 'rented', company_id: 'c9', rent_pcm: 650, purchase_price: 75000,
      stamp_duty: 0, legal_fees: 0, deposit: 0, mortgage_amount: 50000, mortgage_rate: 0.05, notes: 'Bought early.' }
    const { prefill } = propertyPrefillFromDeal({ ...DEAL, purchase_type: 'mortgage', deposit_percent: 25, mortgage_rate: 5.5 }, LINES)
    const out = prefillForExistingProperty(existing, prefill)
    expect(out).toMatchObject({
      id: 'p1', name: 'Number 12', status: 'rented', company_id: 'c9', rent_pcm: 650,
      purchase_price: 74990.51, stamp_duty: 3750, legal_fees: 1243.75, purchase_date: '2026-12-04',
      mortgage_amount: 50000, mortgage_rate: 0.05,
    })
    expect(out.deposit).toBe(prefill.deposit)
    expect(out.notes).toMatch(/^Bought early\.\n\nPurchase costs in legal fees/)
    // Converting twice does not repeat the note.
    expect(prefillForExistingProperty(out, prefill).notes).toBe(out.notes)
  })

  it('stores a filled-in mortgage rate as a decimal, as saved properties do', () => {
    const { prefill } = propertyPrefillFromDeal({ ...DEAL, purchase_type: 'mortgage', mortgage_rate: 5.5 }, LINES)
    expect(prefillForExistingProperty({ id: 'p1' }, prefill).mortgage_rate).toBeCloseTo(0.055, 6)
  })
})
