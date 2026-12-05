// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { thisWeekItems, thisWeekCount, WINDOW_DAYS, MAX_ROWS } from '../thisWeek'
import { complianceSummariesFor } from '../dashboardKpis'

const TODAY = '2026-10-19'
// The compliance helpers read the clock; pin it so the rollup and `today` agree.
beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`)) })
afterAll(() => { vi.useRealTimers() })

const day = n => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

function prop(id, over = {}) {
  return {
    id, name: `Flat ${id}`, company_id: 'c1', status: 'rented', rent_pcm: 1000, rent_due_day: 1,
    rent_payments: [], tenancies: [], rent_receipts: [], non_chargeable_periods: [], rent_overrides: [], stl_bookings: [],
    compliance_items: [],
    ...over,
  }
}
// In-date paperwork for everything a plain let needs, so a property is clean
// unless a test says otherwise.
const cleanCerts = (over = {}) => Object.entries({
  gas_safety: day(200), eicr: day(200), epc: day(200), legionella: day(200), ...over,
}).map(([cert_type, expiry_date], i) => ({ id: `${cert_type}${i}`, cert_type, expiry_date }))
const unpaid = (month) => ({ id: `m${month}`, year: 2026, month, status: 'unpaid', amount: null })

const run = (properties, { policies = [], companyIds } = {}) =>
  thisWeekItems({ properties, summaries: complianceSummariesFor(properties, {}, policies), companyIds, today: TODAY })
const lines = items => items.map(i => `${i.kind}|${i.title}|${i.detail}`)

describe('thisWeekItems', () => {
  it('is empty when nothing is overdue, expired or coming up', () => {
    expect(run([prop('a', { compliance_items: cleanCerts() })])).toEqual([])
    expect(thisWeekItems({ properties: [], today: TODAY })).toEqual([])
    expect(thisWeekItems()).toEqual([])
  })

  it('orders overdue rent, then expired legal items, then expiring, then tenancies ending', () => {
    const props = [
      prop('a', {
        compliance_items: cleanCerts({ epc: day(12) }),
        tenancies: [{ id: 't1', tenancy_start: '2026-01-01', tenancy_end: day(20), rent_amount: 1000, rent_frequency: 'monthly', rent_due_day: 1, status: 'notice_given' }],
      }),
      prop('b', { compliance_items: cleanCerts({ gas_safety: day(-9) }) }),
      prop('c', { compliance_items: cleanCerts(), rent_payments: [unpaid(9)] }),
    ]
    const items = run(props)
    const kinds = items.map(i => i.kind)
    const first = k => kinds.indexOf(k), last = k => kinds.lastIndexOf(k)
    expect(first('rent_overdue')).toBe(0)
    expect(last('rent_overdue')).toBeLessThan(first('compliance_expired'))
    expect(last('compliance_expired')).toBeLessThan(first('compliance_expiring'))
    expect(last('compliance_expiring')).toBeLessThan(first('tenancy_ending'))
    expect(lines(items)).toContain('rent_overdue|Flat c|£1,000 rent overdue')
    expect(lines(items)).toContain('compliance_expired|Flat b|Gas Safety (CP12) expired 9 days ago')
    expect(lines(items)).toContain('compliance_expiring|Flat a|EPC (minimum rating E) expires in 12 days')
    expect(lines(items)).toContain('tenancy_ending|Flat a|Tenant on notice, moving out in 20 days')
    expect(items.find(i => i.kind === 'rent_overdue')).toMatchObject({ severity: 'bad', target: { view: 'rent', propertyId: 'c' } })
    expect(items.find(i => i.kind === 'compliance_expired')).toMatchObject({ severity: 'bad', target: { view: 'compliance' } })
    expect(items.find(i => i.kind === 'compliance_expiring').severity).toBe('warn')
    expect(items.find(i => i.kind === 'tenancy_ending')).toMatchObject({ severity: 'warn', target: { view: 'property', propertyId: 'a' } })
  })

  it('sorts rent by amount owed and expired items by how long ago', () => {
    const items = run([
      prop('a', { compliance_items: cleanCerts({ eicr: day(-3) }), rent_payments: [unpaid(9)] }),
      prop('b', { compliance_items: cleanCerts({ eicr: day(-40) }), rent_payments: [unpaid(8), unpaid(9)] }),
    ])
    expect(items.filter(i => i.kind === 'rent_overdue').map(i => i.title)).toEqual(['Flat b', 'Flat a'])
    expect(lines(items.filter(i => i.kind === 'compliance_expired' && /EICR/.test(i.detail)))).toEqual([
      'compliance_expired|Flat b|Electrical Safety (EICR) expired 40 days ago',
      'compliance_expired|Flat a|Electrical Safety (EICR) expired 3 days ago',
    ])
  })

  it('keeps expiring items to the 30-day window', () => {
    expect(WINDOW_DAYS).toBe(30)
    const items = run([prop('a', { compliance_items: cleanCerts({ gas_safety: day(30), eicr: day(31), epc: day(1) }) })])
    expect(lines(items.filter(i => i.kind === 'compliance_expiring'))).toEqual([
      'compliance_expiring|Flat a|EPC (minimum rating E) expires in 1 day',
      'compliance_expiring|Flat a|Gas Safety (CP12) expires in 30 days',
    ])
  })

  it('keeps tenancies ending to the 30-day window', () => {
    const t = (end) => [{ id: `t${end}`, tenancy_start: '2026-01-01', tenancy_end: end, rent_amount: 1000, rent_frequency: 'monthly', rent_due_day: 1, status: 'rented' }]
    const items = run([
      prop('a', { compliance_items: cleanCerts(), tenancies: t(day(30)) }),
      prop('b', { compliance_items: cleanCerts(), tenancies: t(day(31)) }),
    ])
    expect(lines(items.filter(i => i.kind === 'tenancy_ending'))).toEqual(['tenancy_ending|Flat a|Tenancy ends in 30 days'])
  })

  it('reports an insurance policy once, however many properties it covers', () => {
    const props = [prop('a', { compliance_items: cleanCerts() }), prop('b', { compliance_items: cleanCerts() })]
    const policies = [{ id: 'p1', company_id: 'c1', expiry_date: day(10), properties: [] }]
    const ins = run(props, { policies }).filter(i => i.kind === 'insurance_expiring')
    expect(lines(ins)).toEqual(['insurance_expiring|2 properties|Buildings insurance expires in 10 days'])
    expect(ins[0]).toMatchObject({ severity: 'warn', target: { view: 'insurance' } })
    const later = [{ id: 'p1', company_id: 'c1', expiry_date: day(45), properties: [] }]
    expect(run(props, { policies: later }).filter(i => i.kind === 'insurance_expiring')).toEqual([])
  })

  it('leaves out expired items that are not a legal requirement', () => {
    const items = run([prop('a', { compliance_items: [...cleanCerts(), { id: 'pat', cert_type: 'pat', expiry_date: day(-5) }] })])
    expect(items.some(i => /PAT/.test(i.detail))).toBe(false)
  })

  it('respects the company filter', () => {
    const props = [
      prop('a', { compliance_items: cleanCerts(), rent_payments: [unpaid(9)] }),
      prop('z', { company_id: 'c2', compliance_items: cleanCerts({ gas_safety: day(-2) }), rent_payments: [unpaid(9)] }),
    ]
    const titles = ids => [...new Set(run(props, { companyIds: ids }).map(i => i.title))]
    expect(titles(['c1'])).toEqual(['Flat a'])
    expect(titles(['c2'])).toEqual(['Flat z'])
    expect(titles([]).sort()).toEqual(['Flat a', 'Flat z'])
    expect(titles(['nope'])).toEqual([])
  })

  it('skips archived properties and short-term lets for rent', () => {
    const items = run([
      prop('a', { archived_at: '2026-09-01', rent_payments: [unpaid(9)] }),
      prop('s', { status: 'short_term_let', rent_payments: [unpaid(9)] }),
    ])
    expect(items.filter(i => i.kind === 'rent_overdue')).toEqual([])
  })
})

describe('thisWeekCount', () => {
  it('reads naturally for one and many', () => {
    expect(thisWeekCount(1)).toBe('1 thing needs you')
    expect(thisWeekCount(3)).toBe('3 things need you')
    expect(MAX_ROWS).toBe(6)
  })
})
