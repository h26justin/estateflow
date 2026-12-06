import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider, useTheme } from '../../../lib/ThemeContext'

// The optional property photos on the Portfolio page.
vi.mock('../../../lib/api', () => ({
  updatePropertySortOrder: vi.fn(() => Promise.resolve()),
  fetchPropertyCoverPhotos: vi.fn(() => Promise.resolve({ '1': 'u/1/front.jpg' })),
}))
vi.mock('../../../lib/SignedPhoto', () => ({
  THUMB_CARD: {}, THUMB_GRID: {},
  SignedPhoto: ({ path }) => <img data-testid="cover" data-path={path} alt=""/>,
}))
vi.mock('../../../lib/useWindowSize', () => ({ useIsMobile: () => globalThis.__mobile }))
vi.mock('../../../lib/ConfirmContext', () => ({ useConfirm: () => vi.fn() }))
vi.mock('../../../lib/csv', () => ({ downloadCsv: vi.fn() }))
vi.mock('../../DashboardComponents', () => ({ ContractorsPage: () => null }))
vi.mock('../lazyViews', () => ({ PropertyMap: () => null }))

import * as api from '../../../lib/api'
import { PropertiesView } from '../PropertiesView'

const co1 = { id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }
const seed = [
  { id: '1', company_id: 'c1', company: co1, name: 'Oak House', address: '1 Oak St', status: 'rented', rent_pcm: 500 },
  { id: '2', company_id: 'c1', company: co1, name: 'Elm House', address: '2 Elm St', status: 'vacant', rent_pcm: 0 },
]

function Harness({ propLayout }) {
  const { T } = useTheme()
  const noop = () => {}
  return <PropertiesView isMobile={false} T={T} filtered={seed} properties={seed}
    setPortfolioTab={noop} portfolioTab="properties" companies={[co1]} showToast={noop}
    setCoFilter={noop} coFilter={[]} setProperties={noop}
    permissionsMap={{}} activeCoTab={null} devModeActive={false}
    searchQ="" setSearchQ={noop} setStatusFilter={noop} statusFilter="all" archivedCount={0}
    setShowArchived={noop} showArchived={false} setSortBy={noop} sortBy="name" propLayout={propLayout} setPropLayout={noop}
    openDetail={noop} yieldBasis="cost"/>
}
const show = (propLayout = 'list') => render(<ThemeProvider><Harness propLayout={propLayout}/></ThemeProvider>)
const store = new Map()

describe('Portfolio property photos', () => {
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() })
    vi.clearAllMocks()
    globalThis.__mobile = false
  })

  it('is off by default and loads nothing', () => {
    show()
    expect(screen.getByRole('button', { name: 'Show property photos' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByTestId('cover')).toBeNull()
    expect(api.fetchPropertyCoverPhotos).not.toHaveBeenCalled()
  })

  it('shows each cover photo in the list when switched on, and remembers it', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Show property photos' }))
    await waitFor(() => expect(screen.getByTestId('cover').dataset.path).toBe('u/1/front.jpg'))
    expect(api.fetchPropertyCoverPhotos).toHaveBeenCalledTimes(1)
    // Elm House has no photo: a placeholder tile, not a broken image.
    expect(screen.getAllByTestId('cover')).toHaveLength(1)
    expect(screen.getAllByTitle(/No photo yet/)).toHaveLength(1)
    expect(store.get('ef_prop_photos')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Hide property photos' }))
    expect(screen.queryByTestId('cover')).toBeNull()
    expect(store.get('ef_prop_photos')).toBe('0')
  })

  it('starts on when it was left on, on the grid and the phone list too', async () => {
    store.set('ef_prop_photos', '1')
    const { unmount } = show('grid')
    await waitFor(() => expect(screen.getByTestId('cover')).toBeTruthy())
    unmount()
    globalThis.__mobile = true
    show('list')
    await waitFor(() => expect(screen.getByTestId('cover')).toBeTruthy())
  })
})
