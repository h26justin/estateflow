import { describe, it, expect } from 'vitest'
import { streetViewUrl } from '../streetView'

describe('streetViewUrl', () => {
  it('asks nothing of Google without a key or an address', () => {
    expect(streetViewUrl('1 Oak St, Sunderland SR1 1AA', 100, 100, '')).toBeNull()
    expect(streetViewUrl('   ', 100, 100, 'k')).toBeNull()
    expect(streetViewUrl(null, 100, 100, 'k')).toBeNull()
  })

  it('builds a Street View Static request that 404s when there is no imagery', () => {
    const url = new URL(streetViewUrl(' 1 Oak St, Sunderland SR1 1AA ', 88, 88, 'k'))
    expect(url.origin + url.pathname).toBe('https://maps.googleapis.com/maps/api/streetview')
    expect(url.searchParams.get('location')).toBe('1 Oak St, Sunderland SR1 1AA')
    expect(url.searchParams.get('size')).toBe('88x88')
    expect(url.searchParams.get('return_error_code')).toBe('true')
    expect(url.searchParams.get('source')).toBe('outdoor')
    expect(url.searchParams.get('key')).toBe('k')
  })

  it("keeps the size inside Google's 640px limit", () => {
    const url = new URL(streetViewUrl('x', 1280, 720, 'k'))
    expect(url.searchParams.get('size')).toBe('640x640')
  })
})
