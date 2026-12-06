import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { ConfirmProvider } from '../../lib/ConfirmContext'
import DealsPage from '../DealsPage'

const deals = () => [
  { id: 'd1', name: 'Garfield Street HMO', address: '6 Garfield Street, Kettering', status: 'analysing', company_id: 'c1', purchase_price: 150000 },
  { id: 'd2', name: 'Douro Terrace', address: '4 Douro Terrace, Sunderland', status: 'analysing', company_id: 'c1', purchase_price: 90000 },
  { id: 'd3', name: 'Park Road', address: '12 Park Road, Leeds', status: 'offer_made', company_id: 'c1', purchase_price: 120000 },
  { id: 'd4', name: 'Mill Lane', address: '1 Mill Lane, Leeds', status: 'analysing', company_id: 'c1', purchase_price: 80000 },
]

vi.mock('../../lib/api', () => ({
  fetchDeals: vi.fn(),
  fetchDealDocumentCounts: vi.fn(async () => ({})),
  fetchDealSavedViews: vi.fn(async () => []),
  fetchCostLinesForDeals: vi.fn(async () => ({})),
  fetchFundingForDeals: vi.fn(async () => ({})),
  fetchCompanyCashPositions: vi.fn(async () => []),
  fetchMilestoneDefaults: vi.fn(async () => []),
  calcDealScore: vi.fn(() => ({ score: null, reason: 'Not assessed' })),
  updateDeal: vi.fn(),
  deleteDeal: vi.fn(),
}))

const companies = [{ id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }]

async function setup() {
  const api = await import('../../lib/api')
  const showToast = vi.fn()
  render(<ThemeProvider><ConfirmProvider>
    <DealsPage user={{ id: 'u1' }} companies={companies} properties={[]} showToast={showToast} />
  </ConfirmProvider></ThemeProvider>)
  await screen.findByText('Garfield Street HMO')
  return { api, showToast }
}
const select = name => fireEvent.click(screen.getByRole('button', { name: `Select ${name}` }))

beforeEach(async () => {
  const api = await import('../../lib/api')
  vi.clearAllMocks()
  window.location.hash = '#/deals'
  api.fetchDeals.mockImplementation(async () => deals())
  api.updateDeal.mockImplementation(async (id, fields) => ({ ...deals().find(d => d.id === id), ...fields }))
  api.deleteDeal.mockResolvedValue(undefined)
})

describe('Deals list: search and bulk actions', () => {
  it('searches by deal name or address', async () => {
    await setup()
    fireEvent.change(screen.getByLabelText('Search deals'), { target: { value: 'leeds' } })
    expect(screen.getByText('Park Road')).toBeInTheDocument()
    expect(screen.getByText('Mill Lane')).toBeInTheDocument()
    expect(screen.queryByText('Garfield Street HMO')).toBeNull()
    fireEvent.change(screen.getByLabelText('Search deals'), { target: { value: 'garfield hmo' } })
    expect(screen.getByText('Garfield Street HMO')).toBeInTheDocument()
    expect(screen.queryByText('Park Road')).toBeNull()
  })

  it('one selection drives Compare (2 or 3) and the bulk bar (any number)', async () => {
    await setup()
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull()
    select('Garfield Street HMO'); select('Douro Terrace')
    expect(screen.getByRole('button', { name: 'Select Douro Terrace' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Compare (2)' })).not.toBeDisabled()
    select('Park Road'); select('Mill Lane')
    expect(screen.getByRole('button', { name: 'Compare (4)' })).toBeDisabled()
    expect(within(screen.getByRole('region', { name: 'Bulk actions' })).getByText('4 selected')).toBeInTheDocument()
  })

  it('moves the selected deals to a stage after a confirm, skipping ones already there, and reports failures', async () => {
    const { api, showToast } = await setup()
    api.updateDeal.mockImplementation(async (id, fields) => { if (id === 'd2') throw new Error('no permission'); return { ...deals().find(d => d.id === id), ...fields } })
    select('Garfield Street HMO'); select('Douro Terrace'); select('Park Road')
    fireEvent.change(screen.getByLabelText('Move selected deals to stage'), { target: { value: 'offer_made' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change stage' }))
    expect(api.updateDeal).not.toHaveBeenCalled()   // nothing until confirmed
    fireEvent.click(await screen.findByRole('button', { name: 'Move to Offer made' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('1 deal moved to Offer made, 1 failed', 'error'))
    // Park Road was already at Offer made: not written.
    expect(api.updateDeal.mock.calls).toEqual([['d1', { status: 'offer_made' }], ['d2', { status: 'offer_made' }]])
    // The failed one stays selected for another go.
    expect(screen.getByRole('button', { name: 'Select Douro Terrace' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Select Garfield Street HMO' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('asks for the real exchange and completion dates when moving deals to Completed, with the insurance reminder', async () => {
    const { api, showToast } = await setup()
    select('Garfield Street HMO'); select('Park Road')
    fireEvent.change(screen.getByLabelText('Move selected deals to stage'), { target: { value: 'completed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change stage' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('insurance-reminder')).toHaveTextContent(/arrange buildings insurance/)
    fireEvent.change(within(dialog).getByLabelText('Exchanged on'), { target: { value: '2026-11-27' } })
    fireEvent.change(within(dialog).getByLabelText('Completed on'), { target: { value: '2026-12-04' } })
    expect(api.updateDeal).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('2 deals moved to Completed', undefined))
    expect(api.updateDeal.mock.calls).toEqual([
      ['d1', { status: 'completed', exchanged_date: '2026-11-27', actual_completion_date: '2026-12-04' }],
      ['d3', { status: 'completed', exchanged_date: '2026-11-27', actual_completion_date: '2026-12-04' }],
    ])
  })

  it('cancelling the date prompt moves nothing', async () => {
    const { api } = await setup()
    select('Mill Lane')
    fireEvent.change(screen.getByLabelText('Move selected deals to stage'), { target: { value: 'exchanged' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change stage' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText('Completed on')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.updateDeal).not.toHaveBeenCalled()
  })

  it('moves the selected deals to Trash through the single-deal delete, after a confirm', async () => {
    const { api, showToast } = await setup()
    select('Garfield Street HMO'); select('Mill Lane')
    fireEvent.click(within(screen.getByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Move to Trash' }))
    expect(api.deleteDeal).not.toHaveBeenCalled()
    const buttons = await waitFor(() => { const b = screen.getAllByRole('button', { name: 'Move to Trash' }); expect(b).toHaveLength(2); return b })
    fireEvent.click(buttons[1])
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('2 deals moved to Trash', undefined))
    expect(api.deleteDeal.mock.calls).toEqual([['d1', 'u1'], ['d4', 'u1']])
    expect(screen.queryByText('Garfield Street HMO')).toBeNull()
    expect(screen.getByText('Douro Terrace')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull()
  })

  it('cancelling the confirm changes nothing', async () => {
    const { api } = await setup()
    select('Garfield Street HMO')
    fireEvent.click(within(screen.getByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Move to Trash' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Move to Trash' })).toHaveLength(1))
    expect(api.deleteDeal).not.toHaveBeenCalled()
    expect(screen.getByText('1 selected')).toBeInTheDocument()
  })
})
