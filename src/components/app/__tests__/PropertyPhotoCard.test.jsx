import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../../lib/api', () => ({ fetchPropertyPhotos: vi.fn() }))
vi.mock('../../../lib/streetView', () => ({
  streetViewUrl: (address, w, h) => (address ? `https://sv.test/?s=${w}x${h}` : null),
}))
vi.mock('../../../lib/SignedPhoto', () => ({
  SignedPhoto: ({ path, alt }) => <img alt={alt} data-path={path}/>,
  THUMB_CARD: {}, THUMB_GRID: {},
}))

import * as api from '../../../lib/api'
import { PropertyPhotoCard } from '../PropertyPhotoCard'

const T = { gold: '#b08d57', border: '#ddd', muted: '#777', faint: '#aaa' }
const prop = { id: 'p1', name: 'Room 1, Piers View', address: 'Roker, Sunderland SR6 0ES' }
const rows = n => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, file_path: `p1/${i}.jpg`, file_type: 'image/jpeg' }))

describe('PropertyPhotoCard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the cover large with a strip of the next four and a +N count', async () => {
    api.fetchPropertyPhotos.mockResolvedValue(rows(8))
    const { container } = render(<PropertyPhotoCard property={prop} T={T}/>)
    await screen.findByRole('button', { name: 'View photos' })
    expect(container.querySelector('[data-path="p1/0.jpg"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'View all 8 photos' }).textContent).toContain('+4')
    expect(container.querySelector('[data-path="p1/6.jpg"]')).toBeNull()
  })

  it('opens the viewer on click and steps with the arrows and arrow keys', async () => {
    api.fetchPropertyPhotos.mockResolvedValue(rows(3))
    render(<PropertyPhotoCard property={prop} T={T}/>)
    fireEvent.click(await screen.findByRole('button', { name: 'View photo 3' }))
    expect(screen.getByText('3 of 3')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }))
    expect(screen.getByText('2 of 3')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('1 of 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close photo viewer' }))
    expect(screen.queryByText('1 of 3')).toBeNull()
  })

  it('falls back to Street View, then to an Add photos prompt', async () => {
    api.fetchPropertyPhotos.mockResolvedValue([])
    const onAdd = vi.fn()
    const { container } = render(<PropertyPhotoCard property={prop} T={T} onAddPhotos={onAdd}/>)
    const img = await waitFor(() => { const i = container.querySelector('img[src^="https://sv.test"]'); if (!i) throw new Error('no sv'); return i })
    fireEvent.error(img)
    fireEvent.click(screen.getByRole('button', { name: 'Add photos' }))
    expect(onAdd).toHaveBeenCalled()
  })

  it('reloads when the refresh key changes', async () => {
    api.fetchPropertyPhotos.mockResolvedValue(rows(1))
    const { rerender } = render(<PropertyPhotoCard property={prop} T={T} refreshKey="overview"/>)
    await screen.findByRole('button', { name: 'View photos' })
    rerender(<PropertyPhotoCard property={prop} T={T} refreshKey="documents"/>)
    await waitFor(() => expect(api.fetchPropertyPhotos).toHaveBeenCalledTimes(2))
  })
})
