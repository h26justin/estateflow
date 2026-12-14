import { describe, it, expect } from 'vitest'
import {
  monthsUntil, daysUntil, productStatus, ercBand, ercToday, interestOnlyPayment, repaymentPayment,
  monthlyPayment, reversionRate, paymentAfterFix, interestFigures, productLtv, productLabel, maskAccount,
  buildMortgageProductRows, upcomingFixedRates, fixedRateAlerts, parseErcCell, importDraftsFromRows,
  termMonthsRemaining,
} from '../mortgageProducts'

const TODAY = '2026-12-14'

// 48 Turnberry Avenue: Fleet offer bands (handoff).
const turnberry48 = {
  id: 't48', company_id: 'vale', lender: 'Fleet', current_balance: 118606.74, initial_rate: 0.0459,
  repayment_type: 'interest_only', rate_type: 'fixed', fixed_until: '2028-06-30', monthly_payment: 453.60,
  reversion_index: 'bank_rate', reversion_margin: 0.03, reversion_basis: 'Bank Rate + 3.00%',
  erc_schedule: [
    { from: null, to: '2024-06-30', percent: 5 },
    { from: '2024-07-01', to: '2025-06-30', percent: 4 },
    { from: '2025-07-01', to: '2026-06-30', percent: 3 },
    { from: '2026-07-01', to: '2027-06-30', percent: 2 },
    { from: '2027-07-01', to: '2028-06-30', percent: 1 },
  ],
  mortgage_product_properties: [{ property_id: 'p48' }],
}
const tynedale = {
  id: 'ty', company_id: 'vale', lender: 'Paragon', current_balance: 112835, initial_rate: 0.0449,
  repayment_type: 'interest_only', rate_type: 'fixed', fixed_until: '2027-03-31',
  erc_schedule: [{ from: null, to: '2027-03-31', percent: 3 }],
  mortgage_product_properties: [{ property_id: 'p73' }],
}
const indices = [
  { key: 'bank_rate', label: 'Bank Rate', rate: 0.04, as_of: '2026-12-01', company_id: null },
  { key: 'paragon_svr', label: 'Paragon SVR', rate: 0.0899, as_of: '2026-12-01', company_id: null },
  { key: 'paragon_svr', label: 'Paragon SVR (ours)', rate: 0.09, as_of: '2026-12-10', company_id: 'vale' },
]
const props = [
  { id: 'p48', name: '48 Turnberry Avenue', est_value: 238000 },
  { id: 'p73', name: '73 Tynedale Drive', est_value: 149000 },
  { id: 'p5', name: '5 Jubilee Road', est_value: 91000 },
  { id: 'p7', name: '7 Jubilee Road', est_value: 91000 },
  ...Array.from({ length: 11 }, (_, i) => ({ id: `e${i + 1}`, name: `Esplanade West Flat ${i + 1}`, est_value: 100000 })),
]

describe('dates', () => {
  it('counts whole months to the end date', () => {
    expect(monthsUntil('2027-03-31', TODAY)).toBe(3)
    expect(monthsUntil('2027-03-14', TODAY)).toBe(3)
    expect(monthsUntil('2027-03-13', TODAY)).toBe(2)
    expect(monthsUntil('2028-06-30', TODAY)).toBe(18)
    expect(monthsUntil('2026-11-14', TODAY)).toBe(-1)
  })
  it('clamps month ends', () => {
    expect(monthsUntil('2027-02-28', '2027-01-31')).toBe(1)
  })
  it('counts days', () => {
    expect(daysUntil('2027-03-31', TODAY)).toBe(107)
    expect(daysUntil(null, TODAY)).toBeNull()
  })
})

describe('status', () => {
  it('maps months left to green / amber / red / reverted', () => {
    expect(productStatus({ fixed_until: '2028-06-30' }, TODAY).key).toBe('green')
    expect(productStatus({ fixed_until: '2027-12-14' }, TODAY).key).toBe('amber')
    expect(productStatus({ fixed_until: '2027-06-15' }, TODAY).key).toBe('amber')
    expect(productStatus({ fixed_until: '2027-06-14' }, TODAY).key).toBe('red')
    expect(productStatus(tynedale, TODAY).key).toBe('red')
    expect(productStatus({ fixed_until: '2026-12-13' }, TODAY).key).toBe('reverted')
    expect(productStatus({ fixed_until: null }, TODAY).key).toBe('none')
    expect(productStatus({ rate_type: 'svr' }, TODAY).key).toBe('reverted')
  })
})

describe('ERC', () => {
  it('48 Turnberry is 2% in Dec 2026', () => {
    expect(ercBand(turnberry48, TODAY).percent).toBe(2)
    expect(ercToday(turnberry48, TODAY)).toEqual({ percent: 2, until: '2027-06-30', amount: 2372.13 })
  })
  it('uses inclusive band ends', () => {
    expect(ercBand(turnberry48, '2027-06-30').percent).toBe(2)
    expect(ercBand(turnberry48, '2027-07-01').percent).toBe(1)
    expect(ercBand(turnberry48, '2020-01-01').percent).toBe(5)
  })
  it('is 0% after the last band and unknown with no schedule or in a gap', () => {
    expect(ercToday(turnberry48, '2028-07-01').percent).toBe(0)
    expect(ercToday({ erc_schedule: [] }, TODAY)).toBeNull()
    expect(ercBand({ erc_schedule: [{ from: '2027-01-01', to: '2027-12-31', percent: 2 }] }, TODAY)).toBeNull()
  })
})

describe('payments', () => {
  it('interest only matches the statements', () => {
    expect(interestOnlyPayment(143661.08, 0.0329)).toBe(393.87) // 17 Turnberry
    expect(interestOnlyPayment(112835, 0.0449)).toBe(422.19)    // 73 Tynedale
    expect(interestOnlyPayment(118606.74, 0.0459)).toBe(453.67)
  })
  it('amortises only repayment loans', () => {
    expect(repaymentPayment(100000, 0.05, 300)).toBe(584.59)
    expect(repaymentPayment(1200, 0, 12)).toBe(100)
  })
  it('prefers the recorded statement payment', () => {
    expect(monthlyPayment(turnberry48, TODAY)).toEqual({ amount: 453.6, recorded: true })
    expect(monthlyPayment(tynedale, TODAY)).toEqual({ amount: 422.19, recorded: false })
    expect(monthlyPayment({ repayment_type: 'interest_only' }, TODAY).amount).toBeNull()
  })
  it('works out months left on the term', () => {
    expect(termMonthsRemaining({ term_end: '2047-12-14' }, TODAY)).toBe(252)
    expect(termMonthsRemaining({ term_start: '2022-12-14' }, TODAY)).toBe(252) // 25 years from start
    expect(termMonthsRemaining({}, TODAY)).toBe(240)
  })
})

describe('reversion', () => {
  it('adds the margin to the index', () => {
    expect(reversionRate(turnberry48, indices)).toEqual({ rate: 0.07, asOf: '2026-12-01', indexLabel: 'Bank Rate' })
  })
  it("prefers the company's own index figure", () => {
    expect(reversionRate({ company_id: 'vale', reversion_index: 'paragon_svr', reversion_margin: -0.0125 }, indices).rate).toBe(0.0775)
    expect(reversionRate({ company_id: 'other', reversion_index: 'paragon_svr', reversion_margin: -0.0125 }, indices).rate).toBe(0.0774)
  })
  it('is unknown without an index figure', () => {
    expect(reversionRate({ reversion_index: 'fleet_svr' }, indices)).toBeNull()
    expect(paymentAfterFix({ reversion_index: 'fleet_svr', current_balance: 1 }, indices)).toBeNull()
  })
  it('estimates the interest-only payment and yearly increase after the fix', () => {
    expect(paymentAfterFix(turnberry48, indices)).toEqual({ amount: 691.87, rate: 0.07, asOf: '2026-12-01' })
    expect(interestFigures(turnberry48, indices)).toEqual({ yearly: 5444.05, afterFix: 8302.47, increase: 2858.42 })
  })
  it('amortises after the fix for repayment loans', () => {
    const r = paymentAfterFix({ ...turnberry48, repayment_type: 'repayment', term_end: '2048-06-30' }, indices)
    expect(r.amount).toBe(repaymentPayment(118606.74, 0.07, 240))
  })
})

describe('units, LTV and labels', () => {
  const byId = new Map(props.map(p => [p.id, p]))
  it('sums linked unit values for LTV', () => {
    const jubilee = { current_balance: 114790.73, mortgage_product_properties: [{ property_id: 'p5' }, { property_id: 'p7' }] }
    expect(productLtv(jubilee, byId)).toBeCloseTo(63.07, 2)
    expect(productLtv({ current_balance: 1, mortgage_product_properties: [] }, byId)).toBeNull()
  })
  it('labels single, pair and building loans', () => {
    expect(productLabel(tynedale, byId)).toBe('73 Tynedale Drive')
    expect(productLabel({ mortgage_product_properties: [{ property_id: 'p7' }, { property_id: 'p5' }] }, byId)).toBe('5 Jubilee Road & 7 Jubilee Road')
    const esp = { mortgage_product_properties: props.filter(p => p.id.startsWith('e')).map(p => ({ property_id: p.id })) }
    expect(productLabel(esp, byId)).toBe('Esplanade West (11 units)')
    expect(productLabel({ lender: 'Fleet', mortgage_product_properties: [] }, byId)).toBe('Fleet loan (no property linked)')
  })
  it('masks account numbers to the last 4 digits', () => {
    expect(maskAccount('1234 5678 9012')).toBe('••••9012')
    expect(maskAccount('')).toBe('')
    expect(maskAccount(null)).toBe('')
  })
})

describe('portfolio rows', () => {
  const products = [
    turnberry48, tynedale,
    { id: 'none', company_id: 'vale', lender: 'Fleet', current_balance: 1000, mortgage_product_properties: [] },
    { id: 'gone', current_balance: 5, deleted_at: '2026-01-01' },
    { id: 'redeemed', current_balance: 5, status: 'redeemed' },
  ]
  it('sorts by fixed_until, skips deleted and redeemed, and totals', () => {
    const { rows, totals } = buildMortgageProductRows(products, props, { indices, today: TODAY })
    expect(rows.map(r => r.id)).toEqual(['ty', 't48', 'none'])
    expect(totals.balance).toBe(232441.74)
    expect(totals.monthly).toBe(875.79)
    expect(totals.missingPayment).toBe(1)
    expect(rows[1].erc.percent).toBe(2)
    expect(rows[1].monthsLeft).toBe(18)
    expect(rows[1].yearly).toBe(5443.2)
  })
  it('lists the next fixes ending, Tynedale first', () => {
    const up = upcomingFixedRates(products, props, { indices, today: TODAY })
    expect(up[0].label).toBe('73 Tynedale Drive')
    expect(up[0].fixedUntil).toBe('2027-03-31')
  })
})

describe('alerts', () => {
  it('fires the tightest window once, worded for the broker review', () => {
    const a = fixedRateAlerts([tynedale, turnberry48], props, { today: TODAY })
    expect(a).toHaveLength(1)
    // 31 Mar 2027 is 3½ months away on 14 Dec 2026: inside 6 months, not yet 3.
    expect(a[0].tier).toBe('6m')
    expect(a[0].title).toBe('Fixed rate on 73 Tynedale Drive ends 31 Mar 2027 (Paragon). Review with broker')
    expect(a[0].dedupeKey).toBe('mortgage_product:ty:6m:2027-03-31')
  })
  it('steps through 6 months, 3 months and 30 days', () => {
    expect(fixedRateAlerts([tynedale], props, { today: '2026-10-01' })[0].tier).toBe('6m')
    expect(fixedRateAlerts([tynedale], props, { today: '2026-09-29' })).toHaveLength(0)
    expect(fixedRateAlerts([tynedale], props, { today: '2026-12-31' })[0].tier).toBe('3m')
    expect(fixedRateAlerts([tynedale], props, { today: '2027-03-01' })[0].tier).toBe('30d')
    expect(fixedRateAlerts([tynedale], props, { today: '2027-04-01' })).toHaveLength(0)
  })
  it('says when the end date is an estimate', () => {
    const a = fixedRateAlerts([{ ...tynedale, unconfirmed_fields: ['fixed_until'] }], props, { today: TODAY })
    expect(a[0].body).toMatch(/estimate/)
  })
})

describe('CSV import', () => {
  it('reads ERC bands as running end to end', () => {
    expect(parseErcCell('2024-06-30:5; 2025-06-30:4%')).toEqual({ bands: [
      { from: null, to: '2024-06-30', percent: 5 }, { from: '2024-07-01', to: '2025-06-30', percent: 4 },
    ], error: null })
    expect(parseErcCell('nonsense').error).toMatch(/ERC band/)
  })
  it('matches units, normalises rates and dates, and reports problems', () => {
    const [ok, bad] = importDraftsFromRows([
      { properties: '5 Jubilee Road; 7 jubilee road', lender: 'Fleet', current_balance: '£114,790.73', initial_rate: '3.49%',
        repayment_type: 'Interest only', fixed_until: '30/09/2027', reversion_margin: '3', unconfirmed_fields: 'fixed_until' },
      { properties: 'Nowhere', fixed_until: '31-31-2027', rate_type: 'banana' },
    ], { properties: [...props.map(p => ({ ...p, company_id: 'vale' })), { id: 'x', name: '5 Jubilee Road', company_id: 'other' }], companyId: 'vale' })
    expect(ok.errors).toEqual([])
    expect(ok.links.map(l => l.property_id)).toEqual(['p5', 'p7'])
    expect(ok.product).toMatchObject({ current_balance: 114790.73, initial_rate: 0.0349, repayment_type: 'interest_only',
      fixed_until: '2027-09-30', reversion_margin: 0.03, unconfirmed_fields: ['fixed_until'], company_id: 'vale' })
    expect(bad.errors.join(' | ')).toMatch(/No property called "Nowhere"/)
    expect(bad.errors.join(' | ')).toMatch(/fixed_until isn't a date/)
    expect(bad.errors.join(' | ')).toMatch(/Unknown rate type/)
  })
})

describe('unit conflicts', () => {
  it('retires a loan whose units all move and unlinks partial overlaps', async () => {
    const { unitConflicts } = await import('../mortgageProducts')
    const products = [
      { id: 'a', mortgage_product_properties: [{ property_id: 'p5' }] },
      { id: 'b', mortgage_product_properties: [{ property_id: 'p7' }, { property_id: 'p9' }] },
      { id: 'c', mortgage_product_properties: [{ property_id: 'p5' }], deleted_at: '2026-01-01' },
      { id: 'self', mortgage_product_properties: [{ property_id: 'p5' }] },
    ]
    const c = unitConflicts(['p5', 'p7'], products, { excludeId: 'self' })
    expect(c.map(x => [x.product.id, x.moving, x.retire])).toEqual([['a', ['p5'], true], ['b', ['p7'], false]])
  })
})

describe('This week', () => {
  it('lists a fixed rate ending within 6 months as one row per loan', async () => {
    const { thisWeekItems } = await import('../thisWeek')
    const items = thisWeekItems({ properties: [{ id: 'p73', name: '73 Tynedale Drive', company_id: 'vale' }], today: TODAY, mortgageProducts: [tynedale] })
    const fix = items.find(i => i.kind === 'fixed_rate_ending')
    expect(fix).toMatchObject({ severity: 'warn', title: '73 Tynedale Drive', detail: 'Fixed rate ends 31 Mar 2027 (Paragon). Review with broker', target: { view: 'mortgages', productId: 'ty' } })
  })
})
