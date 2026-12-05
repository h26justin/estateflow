import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { ThemeProvider, useTheme } from '../../../lib/ThemeContext'

// Select mode on the card layouts (stacked list under 1100px, and the grid).
vi.mock('../../../lib/api', () => ({
  updatePropertySortOrder: vi.fn(() => Promise.resolve()),
  archiveProperty: vi.fn(),
  updateProperty: vi.fn(),
  movePropertyToCompany: vi.fn(),
}))
vi.mock('../../../lib/useWindowSize', () => ({ useIsMobile: () => true }))
vi.mock('../../../lib/ConfirmContext', () => ({ useConfirm: () => globalThis.__confirm }))
vi.mock('../../../lib/csv', () => ({ downloadCsv: vi.fn() }))
vi.mock('../../DashboardComponents', () => ({ ContractorsPage: () => null }))
vi.mock('../lazyViews', () => ({ PropertyMap: () => null }))

import * as api from '../../../lib/api'
import { PropertiesView } from '../PropertiesView'

const co1 = { id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }
const co2 = { id: 'c2', name: 'Beta Ltd', abbr: 'BET' }
const seed = [
  { id: '1', company_id: 'c1', company: co1, name: 'Oak House', address: '1 Oak St', status: 'rented', rent_pcm: 500 },
  { id: '2', company_id: 'c1', company: co1, name: 'Elm House', address: '2 Elm St', status: 'vacant', rent_pcm: 0 },
  { id: '3', company_id: 'c2', company: co2, name: 'Rose Cottage', address: '9 Lane', status: 'vacant', rent_pcm: 0 },
]
const showToast = vi.fn()
const openDetail = vi.fn()

function Harness({ permissionsMap = { __owner: { c1: true }, c2: {} }, propLayout = 'list' }) {
  const { T } = useTheme()
  const [properties, setProperties] = useState(seed)
  const noop = () => {}
  return <PropertiesView isMobile T={T} filtered={properties.filter(p => !p.archived_at)} properties={properties}
    setPortfolioTab={noop} portfolioTab="properties" companies={[co1, co2]} showToast={showToast}
    setCoFilter={noop} coFilter="all" setProperties={setProperties}
    permissionsMap={permissionsMap} activeCoTab={null} devModeActive={false}
    searchQ="" setSearchQ={noop} setStatusFilter={noop} statusFilter="all" archivedCount={0}
    setShowArchived={noop} showArchived={false} setSortBy={noop} sortBy="name" propLayout={propLayout} setPropLayout={noop}
    openDetail={openDetail} yieldBasis="cost"/>
}
const show = (props) => render(<ThemeProvider><Harness {...props}/></ThemeProvider>)
const bar = () => screen.queryByRole('region', { name: 'Bulk actions' })

describe('Portfolio select mode on cards', () => {
  beforeEach(() => { window.localStorage.clear(); vi.clearAllMocks(); globalThis.__confirm = vi.fn(() => Promise.resolve(true)) })

  it('keeps the cards free of tick boxes until Select is pressed', () => {
    show()
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByText('Oak House'))
    expect(openDetail).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.getByRole('checkbox', { name: 'Select Oak House' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Select all shown' })).toBeTruthy()
    expect(bar()).toBeNull()
  })

  it('ticks a card when it is tapped in select mode instead of opening it', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByText('Oak House'))
    expect(openDetail).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: 'Select Oak House' }).checked).toBe(true)
    expect(screen.getByText('1 selected')).toBeTruthy()
    expect(bar().className).toContain('bulk-bar--fixed')
  })

  it('applies the same permission rule: a property the user cannot edit cannot be ticked', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.getByRole('checkbox', { name: 'Select Rose Cottage' }).disabled).toBe(true)
    fireEvent.click(screen.getByText('Rose Cottage'))
    expect(bar()).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shown' }))
    expect(screen.getByText('2 selected')).toBeTruthy()
  })

  it('runs the same archive handler from the fixed bar', async () => {
    api.archiveProperty.mockImplementation(id => Promise.resolve({ id, archived_at: '2026-01-01' }))
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shown' }))
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('2 archived', 'success'))
    expect(api.archiveProperty.mock.calls.map(c => c[0])).toEqual(['1', '2'])
  })

  it('Clear keeps select mode on; Done leaves it and drops the selection', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(bar()).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Select Oak House' }).checked).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Elm House' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(bar()).toBeNull()
    expect(screen.getByRole('button', { name: 'Select' })).toBeTruthy()
  })

  it('works in the grid layout too', () => {
    show({ propLayout: 'grid' })
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByText('Elm House'))
    expect(openDetail).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: 'Select Elm House' }).checked).toBe(true)
    expect(screen.getByText('1 selected')).toBeTruthy()
  })
})
