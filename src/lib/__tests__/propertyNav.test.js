import { describe, it, expect } from 'vitest'
import { adjacentProperties, steppingList, otherUnitsInBuilding, loansForProperty } from '../propertyNav'

const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('adjacentProperties', () => {
  it('returns the neighbours in list order', () => {
    const r = adjacentProperties(list, 'b')
    expect(r.prev.id).toBe('a'); expect(r.next.id).toBe('c')
    expect(r.index).toBe(1); expect(r.total).toBe(3)
  })
  it('does not wrap at the ends', () => {
    expect(adjacentProperties(list, 'a').prev).toBeNull()
    expect(adjacentProperties(list, 'a').next.id).toBe('b')
    expect(adjacentProperties(list, 'c').next).toBeNull()
  })
  it('reports -1 for a property that is not listed, and tolerates no list', () => {
    expect(adjacentProperties(list, 'z')).toEqual({ prev: null, next: null, index: -1, total: 3 })
    expect(adjacentProperties(undefined, 'a').index).toBe(-1)
  })
})

describe('steppingList', () => {
  const all = [{ id: 'a' }, { id: 'b' }, { id: 'x', archived_at: '2026-01-01' }, { id: 'y', archived_at: '2026-01-01' }]
  it('uses the Portfolio list when the property is in it', () => {
    const ordered = [{ id: 'b' }, { id: 'a' }]
    expect(steppingList(ordered, all, 'a')).toBe(ordered)
  })
  it('falls back to active properties when a filter hides the open property', () => {
    expect(steppingList([{ id: 'b' }], all, 'a').map(p => p.id)).toEqual(['a', 'b'])
  })
  it('keeps an archived property in its own fallback list', () => {
    expect(steppingList([], all, 'x').map(p => p.id)).toEqual(['a', 'b', 'x'])
  })
})

describe('otherUnitsInBuilding', () => {
  const props = [
    { id: '1', company_id: 'c1', name: 'Flat 10, Watts Moses House' },
    { id: '2', company_id: 'c1', name: 'Flat 2, Watts Moses House' },
    { id: '3', company_id: 'c1', name: 'Flat 1, watts  moses house.' },
    { id: '4', company_id: 'c2', name: 'Flat 4, Watts Moses House' },
    { id: '5', company_id: 'c1', name: 'Flat 5, Watts Moses House', archived_at: '2026-01-01' },
    { id: '6', company_id: 'c1', name: '13 Lumley Street' },
    { id: '7', company_id: 'c1', name: 'Flat 1, Piers View' },
  ]
  it('lists same-company units with the same building key in natural order', () => {
    expect(otherUnitsInBuilding(props, props[1]).map(p => p.id)).toEqual(['3', '1'])
  })
  it('excludes other companies and archived units', () => {
    const ids = otherUnitsInBuilding(props, props[0]).map(p => p.id)
    expect(ids).not.toContain('4'); expect(ids).not.toContain('5'); expect(ids).not.toContain('1')
  })
  it('is empty for a standalone property or a one-unit building', () => {
    expect(otherUnitsInBuilding(props, props[5])).toEqual([])
    expect(otherUnitsInBuilding(props, props[6])).toEqual([])
  })
})

describe('loansForProperty', () => {
  it('keeps live loans linked to the property', () => {
    const loans = [{ id: 'l1', property_id: 'p1' }, { id: 'l2', property_id: 'p2' }, { id: 'l3', property_id: null },
      { id: 'l4', property_id: 'p1', deleted_at: '2026-01-01' }]
    expect(loansForProperty(loans, 'p1').map(l => l.id)).toEqual(['l1'])
    expect(loansForProperty(loans, null)).toEqual([])
    expect(loansForProperty(undefined, 'p1')).toEqual([])
  })
})
