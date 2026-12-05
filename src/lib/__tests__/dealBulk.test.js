import { describe, it, expect, vi } from 'vitest'
import { dealMatchesSearch, runBulk, bulkResultText } from '../dealBulk'

describe('dealMatchesSearch', () => {
  const d = { name: 'Garfield Street HMO', address: '6 Garfield Street, Kettering', postcode: 'NN15 6AB' }
  it('matches name, address or postcode, every word, case-insensitive', () => {
    expect(dealMatchesSearch(d, '')).toBe(true)
    expect(dealMatchesSearch(d, '  garfield ')).toBe(true)
    expect(dealMatchesSearch(d, 'KETTERING hmo')).toBe(true)
    expect(dealMatchesSearch(d, 'nn15')).toBe(true)
    expect(dealMatchesSearch(d, 'garfield leeds')).toBe(false)
    expect(dealMatchesSearch({ name: null }, 'x')).toBe(false)
  })
})

describe('runBulk', () => {
  it('runs every item in order, carries on past a failure and reports both', async () => {
    const fn = vi.fn(async id => { if (id === 'b') throw new Error('no permission') })
    const r = await runBulk(['a', 'b', 'c'], fn)
    expect(fn.mock.calls.map(c => c[0])).toEqual(['a', 'b', 'c'])
    expect(r.done).toEqual(['a', 'c'])
    expect(r.failed).toHaveLength(1)
    expect(r.failed[0].item).toBe('b')
    expect(bulkResultText(r, 'moved to Exchanged')).toBe('2 deals moved to Exchanged, 1 failed')
  })
  it('words the all-done and all-failed cases', () => {
    expect(bulkResultText({ done: ['a'], failed: [] }, 'moved to Trash')).toBe('1 deal moved to Trash')
    expect(bulkResultText({ done: [], failed: [{ item: 'a', error: new Error('offline') }] }, 'moved to Trash')).toBe('No deals moved to Trash: 1 failed (offline)')
  })
})
