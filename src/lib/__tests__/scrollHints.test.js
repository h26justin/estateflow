import { describe, it, expect } from 'vitest'
import { scrollEdgeState } from '../scrollHints'

describe('scrollEdgeState', () => {
  it('is null when the content fits', () => {
    expect(scrollEdgeState({ scrollLeft: 0, clientWidth: 351, scrollWidth: 351 })).toBeNull()
    expect(scrollEdgeState({ scrollLeft: 0, clientWidth: 351, scrollWidth: 354 })).toBeNull()
    expect(scrollEdgeState()).toBeNull()
  })
  it('reports which edge still has content behind it', () => {
    expect(scrollEdgeState({ scrollLeft: 0, clientWidth: 351, scrollWidth: 720 })).toBe('start')
    expect(scrollEdgeState({ scrollLeft: 120, clientWidth: 351, scrollWidth: 720 })).toBe('middle')
    expect(scrollEdgeState({ scrollLeft: 369, clientWidth: 351, scrollWidth: 720 })).toBe('end')
  })
})
