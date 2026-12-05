import { describe, it, expect } from 'vitest'
import { keepKnownIds, sameIds, singleSelection } from '../savedFilters'

describe('keepKnownIds', () => {
  const cos = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  it('drops ids that no longer exist', () => {
    expect(keepKnownIds(['a', 'gone'], cos)).toEqual(['a'])
    expect(keepKnownIds(['gone'], cos)).toEqual([])
  })
  it('treats every company selected as "all"', () => {
    expect(keepKnownIds(['a', 'b', 'c'], cos)).toEqual([])
  })
  it('accepts plain ids, removes duplicates and survives bad input', () => {
    expect(keepKnownIds(['a', 'a'], ['a', 'b'])).toEqual(['a'])
    expect(keepKnownIds('nope', cos)).toEqual([])
    expect(keepKnownIds(['a'], null)).toEqual([])
  })
  it('sameIds compares in order', () => {
    expect(sameIds(['a'], ['a'])).toBe(true)
    expect(sameIds(['a'], ['a', 'b'])).toBe(false)
  })
  it('singleSelection reads a saved multi-company choice as all', () => {
    expect(singleSelection([])).toEqual([])
    expect(singleSelection(['a'])).toEqual(['a'])
    expect(singleSelection(['a', 'b'])).toEqual([])
  })
})
