import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'

vi.mock('../../../lib/streetView', () => ({
  streetViewUrl: (address, w, h) => (address ? `https://sv.test/?l=${encodeURIComponent(address)}&s=${w}x${h}` : null),
}))
vi.mock('../../../lib/SignedPhoto', () => ({
  SignedPhoto: ({ path }) => <img data-testid="signed" alt="" src={`signed:${path}`}/>,
  THUMB_CARD: {}, THUMB_GRID: {},
}))

import { PropertyPhoto } from '../PropertyPhoto'

const T = { gold: '#b08d57', border: '#ddd' }
const p = { id: '1', address: '1 Oak St, Sunderland', prop_type: 'House' }

describe('PropertyPhoto Street View fallback', () => {
  it('prefers an uploaded photo over Street View', () => {
    const { getByTestId, container } = render(<PropertyPhoto p={p} path="a/1.jpg" T={T}/>)
    expect(getByTestId('signed')).toBeTruthy()
    expect(container.querySelector('img[src^="https://sv.test"]')).toBeNull()
  })

  it('shows Street View of the address when there is no photo', () => {
    const { container } = render(<PropertyPhoto p={p} size={44} T={T}/>)
    const img = container.querySelector('img')
    expect(img.getAttribute('src')).toContain('s=88x88')
    expect(img.getAttribute('src')).toContain(encodeURIComponent('1 Oak St, Sunderland'))
  })

  it('falls back to the icon tile when Google has no imagery', () => {
    const { container } = render(<PropertyPhoto p={p} banner T={T}/>)
    fireEvent.error(container.querySelector('img'))
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[aria-hidden="true"]')).toBeTruthy()
  })

  it('shows the icon tile when there is no address', () => {
    const { container } = render(<PropertyPhoto p={{ ...p, address: '' }} T={T}/>)
    expect(container.querySelector('img')).toBeNull()
  })
})
