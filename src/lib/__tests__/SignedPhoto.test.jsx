import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'

const pending = {}
const keyOf = (path, opts) => (opts?.transform ? `${path}@${opts.transform.width}` : path)
vi.mock('../api', () => ({
  getDocumentSignedUrl: vi.fn((path, ttl, opts) => new Promise((resolve, reject) => { pending[keyOf(path, opts)] = { resolve, reject, ttl } })),
}))

import * as api from '../api'
import { SignedPhoto } from '../SignedPhoto'
import { clearPhotoUrlCache } from '../photoUrlCache'

const THUMB = { width: 160, height: 160, resize: 'cover' }

describe('SignedPhoto', () => {
  beforeEach(() => {
    for (const k of Object.keys(pending)) delete pending[k]
    clearPhotoUrlCache()
    api.getDocumentSignedUrl.mockClear()
  })

  it('clears the old URL when path changes and ignores the stale response', async () => {
    const { rerender, container } = render(<SignedPhoto path="a.jpg" alt="p" wrapAnchor={false} />)
    await act(async () => { pending['a.jpg'].resolve('https://signed/a') })
    expect(screen.getByAltText('p').getAttribute('src')).toBe('https://signed/a')

    rerender(<SignedPhoto path="b.jpg" alt="p" wrapAnchor={false} />)
    // No stale image for the previous path while b resolves.
    expect(container.querySelector('img')).toBeNull()

    await act(async () => { pending['b.jpg'].resolve('https://signed/b') })
    expect(screen.getByAltText('p').getAttribute('src')).toBe('https://signed/b')
  })

  it('a late response for a previous path does not replace the current photo', async () => {
    const { rerender } = render(<SignedPhoto path="a.jpg" alt="p" wrapAnchor={false} />)
    rerender(<SignedPhoto path="b.jpg" alt="p" wrapAnchor={false} />)
    await act(async () => { pending['b.jpg'].resolve('https://signed/b') })
    await act(async () => { pending['a.jpg'].resolve('https://signed/a') })
    expect(screen.getByAltText('p').getAttribute('src')).toBe('https://signed/b')
  })

  it('asks for a resized copy when thumb is set, signed for an hour, lazy-loaded', async () => {
    render(<SignedPhoto path="a.jpg" alt="p" wrapAnchor={false} thumb={THUMB} />)
    expect(api.getDocumentSignedUrl).toHaveBeenCalledWith('a.jpg', 3600, { transform: THUMB })
    await act(async () => { pending['a.jpg@160'].resolve('https://signed/a-small') })
    const img = screen.getByAltText('p')
    expect(img.getAttribute('src')).toBe('https://signed/a-small')
    expect(img.getAttribute('loading')).toBe('lazy')
  })

  it('falls back to the original when the resized copy fails to load', async () => {
    render(<SignedPhoto path="a.jpg" alt="p" wrapAnchor={false} thumb={THUMB} />)
    await act(async () => { pending['a.jpg@160'].resolve('https://signed/a-small') })
    await act(async () => { fireEvent.error(screen.getByAltText('p')) })
    expect(api.getDocumentSignedUrl).toHaveBeenLastCalledWith('a.jpg', 3600, undefined)
    await act(async () => { pending['a.jpg'].resolve('https://signed/a-full') })
    expect(screen.getByAltText('p').getAttribute('src')).toBe('https://signed/a-full')
  })

  it('two photos of the same file share one signing request', async () => {
    render(<><SignedPhoto path="a.jpg" alt="one" wrapAnchor={false} /><SignedPhoto path="a.jpg" alt="two" wrapAnchor={false} /></>)
    await act(async () => { pending['a.jpg'].resolve('https://signed/a') })
    expect(api.getDocumentSignedUrl).toHaveBeenCalledTimes(1)
    expect(screen.getByAltText('two').getAttribute('src')).toBe('https://signed/a')
  })
})
