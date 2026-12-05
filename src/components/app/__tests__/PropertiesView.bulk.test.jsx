import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { ThemeProvider, useTheme } from '../../../lib/ThemeContext'

vi.mock('../../../lib/api', () => ({
  updatePropertySortOrder: vi.fn(() => Promise.resolve()),
  archiveProperty: vi.fn(),
  updateProperty: vi.fn(),
  movePropertyToCompany: vi.fn(),
}))
vi.mock('../../../lib/useWindowSize', () => ({ useIsMobile: () => false }))
vi.mock('../../../lib/ConfirmContext', () => ({ useConfirm: () => globalThis.__confirm }))
vi.mock('../../../lib/csv', () => ({ downloadCsv: vi.fn() }))
vi.mock('../../DashboardComponents', () => ({ ContractorsPage: () => null }))
vi.mock('../lazyViews', () => ({ PropertyMap: () => null }))

import * as api from '../../../lib/api'
import { downloadCsv } from '../../../lib/csv'
import { PropertiesView } from '../PropertiesView'

const co1 = { id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }
const co2 = { id: 'c2', name: 'Beta Ltd', abbr: 'BET' }
const seed = [
  { id: '1', company_id: 'c1', company: co1, name: 'Oak House', address: '1 Oak St', status: 'rented', rent_pcm: 500 },
  { id: '2', company_id: 'c1', company: co1, name: 'Elm House', address: '2 Elm St', status: 'vacant', rent_pcm: 0 },
  { id: '3', company_id: 'c2', company: co2, name: 'Rose Cottage', address: '9 Lane', status: 'vacant', rent_pcm: 0 },
]
const showToast = vi.fn()

function Harness({ permissionsMap = { __owner: { c1: true }, c2: {} }, companies = [co1, co2] }) {
  const { T } = useTheme()
  const [properties, setProperties] = useState(seed)
  const noop = () => {}
  return <PropertiesView isMobile={false} T={T} filtered={properties.filter(p => !p.archived_at)} properties={properties}
    setPortfolioTab={noop} portfolioTab="properties" companies={companies} showToast={showToast}
    setCoFilter={noop} coFilter="all" setProperties={setProperties}
    permissionsMap={permissionsMap} activeCoTab={null} devModeActive={false}
    searchQ="" setSearchQ={noop} setStatusFilter={noop} statusFilter="all" archivedCount={0}
    setShowArchived={noop} showArchived={false} setSortBy={noop} sortBy="name" propLayout="list" setPropLayout={noop}
    openDetail={noop} yieldBasis="cost"/>
}
const show = (props) => render(<ThemeProvider><Harness {...props}/></ThemeProvider>)

describe('Portfolio bulk actions and export', () => {
  beforeEach(() => { window.localStorage.clear(); vi.clearAllMocks(); globalThis.__confirm = vi.fn(() => Promise.resolve(true)) })

  it('exports the list shown as CSV', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV of the properties shown' }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const rows = downloadCsv.mock.calls[0][1]
    expect(rows).toHaveLength(4)
    expect(rows[0][1]).toBe('Property')
  })

  it('archives the ticked properties one by one after confirming, and reports failures', async () => {
    api.archiveProperty.mockImplementation(id => id === '2' ? Promise.reject(new Error('nope')) : Promise.resolve({ id, archived_at: '2026-01-01' }))
    show()
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull()
    // A property the user may not edit cannot be ticked.
    expect(screen.getByRole('checkbox', { name: 'Select Rose Cottage' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all properties shown' }))
    expect(screen.getByText('2 selected')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    expect(globalThis.__confirm).toHaveBeenCalledTimes(1)
    expect(api.archiveProperty.mock.calls.map(c => c[0])).toEqual(['1', '2'])
    expect(showToast).toHaveBeenCalledWith('1 archived, 1 failed (Elm House)', 'error')
    expect(screen.queryByText('Oak House')).toBeNull()
    expect(screen.getByText('1 selected')).toBeTruthy()
  })

  it('does nothing when the confirm is cancelled', async () => {
    globalThis.__confirm = vi.fn(() => Promise.resolve(false))
    show()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Change status of the selected properties' }), { target: { value: 'vacant' } })
    await waitFor(() => expect(globalThis.__confirm).toHaveBeenCalled())
    expect(api.updateProperty).not.toHaveBeenCalled()
  })

  it('changes status through updateProperty and clears the selection', async () => {
    api.updateProperty.mockImplementation((id, u) => Promise.resolve({ id, ...u }))
    show()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Change status of the selected properties' }), { target: { value: 'vacant' } })
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('1 set to Vacant', 'success'))
    expect(api.updateProperty).toHaveBeenCalledWith('1', { status: 'vacant' })
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull()
  })

  describe('Move to company', () => {
    const co3 = { id: 'c3', name: 'Gamma Holdings', company_type: 'holding' }
    const ownsBoth = { permissionsMap: { __owner: { c1: true, c2: true, c3: true } }, companies: [co1, co2, co3] }
    const moveSelect = () => screen.getByRole('combobox', { name: 'Move the selected properties to another company' })

    it('offers only companies the user administers, and never a holding company', () => {
      show(ownsBoth)
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
      expect([...moveSelect().options].map(o => o.textContent)).toEqual(['Move to company…', 'Alpha Ltd', 'Beta Ltd'])
    })

    it('lists only the one company when the user administers one', () => {
      show()
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
      expect([...moveSelect().options].map(o => o.textContent)).toEqual(['Move to company…', 'Alpha Ltd'])
    })

    it('confirms with what moves and what blocks, then does nothing on cancel', async () => {
      globalThis.__confirm = vi.fn(() => Promise.resolve(false))
      show(ownsBoth)
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
      fireEvent.change(moveSelect(), { target: { value: 'c2' } })
      await waitFor(() => expect(globalThis.__confirm).toHaveBeenCalled())
      const opts = globalThis.__confirm.mock.calls[0][0]
      expect(opts.title).toBe('Move 1 property to Beta Ltd?')
      expect(opts.body).toMatch(/Moves with the property/)
      expect(opts.body).toMatch(/left where it is/)
      expect(api.movePropertyToCompany).not.toHaveBeenCalled()
    })

    it('moves each property in turn, reports refusals with the reason and keeps them ticked', async () => {
      api.movePropertyToCompany.mockImplementation(id => id === '2'
        ? Promise.reject(Object.assign(new Error('Cannot move this property: it has an active or pending rent collection mandate'), { refused: true }))
        : Promise.resolve({ property_id: id }))
      show(ownsBoth)
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select all properties shown' }))
      expect(screen.getByText('3 selected')).toBeTruthy()
      fireEvent.change(moveSelect(), { target: { value: 'c2' } })
      await waitFor(() => expect(showToast).toHaveBeenCalled())
      // Rose Cottage is already in Beta Ltd, so it is never sent.
      expect(api.movePropertyToCompany.mock.calls).toEqual([['1', 'c2'], ['2', 'c2']])
      expect(showToast).toHaveBeenCalledWith(
        '1 moved to Beta Ltd, 1 skipped, 1 refused. Elm House: it has an active or pending rent collection mandate', 'error')
      expect(screen.getByText('1 selected')).toBeTruthy()
    })

    it('says so when everything chosen is already in that company', async () => {
      show(ownsBoth)
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Rose Cottage' }))
      fireEvent.change(moveSelect(), { target: { value: 'c2' } })
      await waitFor(() => expect(showToast).toHaveBeenCalledWith('Nothing to move. 1 property is already in that company.', 'error'))
      expect(globalThis.__confirm).not.toHaveBeenCalled()
      expect(api.movePropertyToCompany).not.toHaveBeenCalled()
    })

    it('stops with a clear message when the database function is not there yet', async () => {
      api.movePropertyToCompany.mockRejectedValue(Object.assign(new Error('not available'), { unavailable: true }))
      show(ownsBoth)
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak House' }))
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Elm House' }))
      fireEvent.change(moveSelect(), { target: { value: 'c2' } })
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(
        'Moving a property to another company is not available yet. Nothing was changed.', 'error'))
      // One attempt only, and the selection is kept for later.
      expect(api.movePropertyToCompany).toHaveBeenCalledTimes(1)
      expect(screen.getByText('2 selected')).toBeTruthy()
    })
  })
})
