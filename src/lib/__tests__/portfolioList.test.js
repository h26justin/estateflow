import { describe, it, expect } from 'vitest'
import {
  portfolioTotals, companyTotals, portfolioCsvRows, PORTFOLIO_CSV_HEADER, resolveCoFilter,
  isPortfolioSort, isPortfolioStatusFilter, toggleSelected, setManySelected, pruneSelected,
  selectionState, BULK_STATUS_TARGETS, planBulkStatus, bulkResultMessage,
} from '../portfolioList'

const A = { id: 'a', company_id: 'c1', company: { name: 'Alpha Ltd' }, name: 'Flat 1', address: '1 High St', prop_type: 'Flat', status: 'rented', rent_pcm: 800, est_value: 100000, current_value: 120000 }
const B = { id: 'b', company_id: 'c1', company: { name: 'Alpha Ltd' }, name: '=Flat 2', address: '2 High St', prop_type: '', status: 'vacant', rent_pcm: 0, est_value: 90000 }
const C = { id: 'c', company_id: 'c2', company: { name: 'Beta Ltd' }, name: 'House', address: '3 Low Rd', status: 'on_rental_market', rent_pcm: '650' }

describe('portfolio totals', () => {
  it('adds the rent and value the rows show (current value before estimate)', () => {
    expect(portfolioTotals([A, B, C])).toEqual({ count: 3, rent: 1450, value: 210000 })
    expect(portfolioTotals([])).toEqual({ count: 0, rent: 0, value: 0 })
  })
  it('subtotals per company', () => {
    const t = companyTotals([A, B, C])
    expect(t.get('c1')).toEqual({ count: 2, rent: 800, value: 210000 })
    expect(t.get('c2')).toEqual({ count: 1, rent: 650, value: 0 })
  })
})

describe('portfolioCsvRows', () => {
  it('writes a header then one row per property, in order', () => {
    const rows = portfolioCsvRows([A, B], p => (p.id === 'a' ? 8 : 0))
    expect(rows[0]).toEqual(PORTFOLIO_CSV_HEADER)
    expect(rows[1]).toEqual(['Alpha Ltd', 'Flat 1', '1 High St', 'Flat', 'Rented', 800, 120000, '8.0%'])
    expect(rows[2]).toEqual(['Alpha Ltd', '=Flat 2', '2 High St', '', 'Vacant', '', 90000, ''])
  })
  it('copes with missing fields and no yield function', () => {
    expect(portfolioCsvRows([{ id: 'x' }])[1]).toEqual(['', '', '', '', '', '', '', ''])
    expect(portfolioCsvRows(null)).toEqual([PORTFOLIO_CSV_HEADER])
  })
})

describe('remembered filters', () => {
  it('validates sort and status', () => {
    expect(isPortfolioSort('value-high')).toBe(true)
    expect(isPortfolioSort('nope')).toBe(false)
    expect(isPortfolioStatusFilter('all')).toBe(true)
    expect(isPortfolioStatusFilter('rented')).toBe(true)
    expect(isPortfolioStatusFilter(7)).toBe(false)
  })
  it('drops a company that no longer exists, but not before companies load', () => {
    const cos = [{ id: 'c1' }, { id: 'c2' }]
    expect(resolveCoFilter('c1', cos)).toBe('c1')
    expect(resolveCoFilter('gone', cos)).toBe('all')
    expect(resolveCoFilter('gone', [])).toBe('gone')
    expect(resolveCoFilter('all', cos)).toBe('all')
  })
})

describe('selection helpers', () => {
  it('toggles one id', () => {
    expect(toggleSelected(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleSelected(['a', 'b'], 'a')).toEqual(['b'])
  })
  it('ticks and unticks a group without touching the rest', () => {
    expect(setManySelected(['x', 'a'], ['a', 'b'], true)).toEqual(['x', 'a', 'b'])
    expect(setManySelected(['x', 'a', 'b'], ['a', 'b'], false)).toEqual(['x'])
  })
  it('prunes ids no longer shown and reports the select-all state', () => {
    expect(pruneSelected(['a', 'z'], ['a', 'b'])).toEqual(['a'])
    expect(selectionState(['a'], ['a', 'b'])).toBe('some')
    expect(selectionState(['a', 'b'], ['a', 'b'])).toBe('all')
    expect(selectionState([], ['a'])).toBe('none')
    expect(selectionState(['a'], [])).toBe('none')
  })
})

describe('bulk status', () => {
  it('never offers sold or on-rental-market as a bulk target', () => {
    expect(BULK_STATUS_TARGETS).not.toContain('sold')
    expect(BULK_STATUS_TARGETS).not.toContain('on_rental_market')
    expect(BULK_STATUS_TARGETS).toContain('vacant')
  })
  it('leaves alone properties already there, on the market, or sold', () => {
    const sold = { id: 's', status: 'sold' }
    const { apply, skip } = planBulkStatus([A, B, C, sold], 'vacant')
    expect(apply).toEqual([A])
    expect(skip.map(s => [s.p.id, s.why])).toEqual([['b', 'already'], ['c', 'on_market'], ['s', 'sold']])
  })
  it('summarises a run', () => {
    expect(bulkResultMessage('archived', 3)).toBe('3 archived')
    expect(bulkResultMessage('archived', 1, ['Flat 2'], 2)).toBe('1 archived, 2 skipped, 1 failed (Flat 2)')
  })
})
