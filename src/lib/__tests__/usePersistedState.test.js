import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePersistedState, readPersisted } from '../usePersistedState'

describe('usePersistedState', () => {
  beforeEach(() => window.localStorage.clear())
  it('falls back to the initial value and ignores bad or invalid stored values', () => {
    expect(readPersisted('k', 'a')).toBe('a')
    window.localStorage.setItem('k', '{not json')
    expect(readPersisted('k', 'a')).toBe('a')
    window.localStorage.setItem('k', '"zzz"')
    expect(readPersisted('k', 'a', v => ['a', 'b'].includes(v))).toBe('a')
  })
  it('stores updates, including functional ones', () => {
    const { result } = renderHook(() => usePersistedState('k2', 1))
    act(() => result.current[1](2))
    act(() => result.current[1](n => n + 1))
    expect(result.current[0]).toBe(3)
    expect(JSON.parse(window.localStorage.getItem('k2'))).toBe(3)
  })
})
