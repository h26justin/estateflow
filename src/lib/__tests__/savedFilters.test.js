import { describe, it, expect } from 'vitest'
import { keepKnownIds, sameIds } from '../savedFilters'
import {
  migrateCompanySelection, normaliseCompanySelection, validCompanySelection, inCompanySelection,
  soleCompany, soleCompanyOrAll, toggleCompanySelection,
} from '../companyFilter'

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
  it('keeps a saved multi-company choice', () => {
    expect(keepKnownIds(['a', 'b'], cos)).toEqual(['a', 'b'])
  })
})

describe('company selection (multi-select filter)', () => {
  const cos = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  it('migrates what older builds stored', () => {
    expect(migrateCompanySelection('all')).toEqual([])
    expect(migrateCompanySelection('a')).toEqual(['a'])
    expect(migrateCompanySelection(['a', 'b'])).toEqual(['a', 'b'])
    expect(migrateCompanySelection(['a', 'a', 7, null])).toEqual(['a'])
    expect(migrateCompanySelection(null)).toEqual([])
    expect(migrateCompanySelection(undefined)).toEqual([])
    expect(migrateCompanySelection({ id: 'a' })).toEqual([])
    // '' is Deals' "Unassigned" member, not "all".
    expect(migrateCompanySelection('')).toEqual([''])
  })
  it('drops ids that no longer exist and reads every company as all', () => {
    expect(validCompanySelection('gone', cos)).toEqual([])
    expect(validCompanySelection(['a', 'gone'], cos)).toEqual(['a'])
    expect(validCompanySelection('b', cos)).toEqual(['b'])
    expect(validCompanySelection(['c', 'a'], cos)).toEqual(['a', 'c'])
    expect(validCompanySelection(['a', 'b', 'c'], cos)).toEqual([])
    expect(normaliseCompanySelection(['a'], [])).toEqual([])
  })
  it('leaves the stored choice alone until companies have loaded', () => {
    expect(validCompanySelection('a', [])).toEqual(['a'])
    expect(validCompanySelection(['a', 'b'], null)).toEqual(['a', 'b'])
  })
  it('counts extra options as members of the set', () => {
    expect(validCompanySelection(['a', 'b', 'c'], cos, [''])).toEqual(['a', 'b', 'c'])
    expect(validCompanySelection(['a', 'b', 'c', ''], cos, [''])).toEqual([])
    expect(validCompanySelection('', cos, [''])).toEqual([''])
    expect(validCompanySelection('', cos)).toEqual([])
  })
  it('toggles, clears and normalises', () => {
    expect(toggleCompanySelection([], 'a', cos)).toEqual(['a'])
    expect(toggleCompanySelection(['a'], 'c', cos)).toEqual(['a', 'c'])
    expect(toggleCompanySelection(['a', 'c'], 'a', cos)).toEqual(['c'])
    expect(toggleCompanySelection(['c'], 'c', cos)).toEqual([])
    expect(toggleCompanySelection(['a', 'b'], 'c', cos)).toEqual([])
    expect(toggleCompanySelection(['a', 'b'], 'all', cos)).toEqual([])
  })
  it('matches rows, and names the one company only when exactly one is selected', () => {
    expect(inCompanySelection([], 'a')).toBe(true)
    expect(inCompanySelection(['a', 'b'], 'b')).toBe(true)
    expect(inCompanySelection(['a', 'b'], 'c')).toBe(false)
    expect(inCompanySelection(['a'], null)).toBe(false)
    expect(soleCompany(['a'])).toBe('a')
    expect(soleCompany([])).toBeNull()
    expect(soleCompany(['a', 'b'])).toBeNull()
    expect(soleCompanyOrAll(['a'])).toBe('a')
    expect(soleCompanyOrAll(['a', 'b'])).toBe('all')
  })
})
