import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { ConfirmProvider } from '../../lib/ConfirmContext'
import DealsPage from '../DealsPage'

const DEAL = { id: 'd1', name: 'Example Terrace', address: '12 Example Terrace', status: 'ready_to_exchange', company_id: 'c1', purchase_price: 75000 }

// Every api call the deal editor makes resolves empty unless set below.
vi.mock('../../lib/api', () => {
  const fns = {
    fetchDeals: vi.fn(async () => [DEAL]),
    calcDealScore: vi.fn(() => ({ score: null, reason: 'Not assessed' })),
    updateDeal: vi.fn(async (id, fields) => ({ ...DEAL, ...fields })),
    fetchDealDocumentCounts: vi.fn(async () => ({})),
    fetchCostLinesForDeals: vi.fn(async () => ({})),
    fetchFundingForDeals: vi.fn(async () => ({})),
  }
  return new Proxy(fns, {
    has: () => true,
    get: (t, k) => (k in t || typeof k !== 'string' || k === 'then' ? t[k] : (t[k] = vi.fn(async () => []))),
  })
})

beforeEach(() => { vi.clearAllMocks(); window.location.hash = '#/deals/deal/d1' })

async function openDeal() {
  const api = await import('../../lib/api')
  render(<ThemeProvider><ConfirmProvider>
    <DealsPage user={{ id: 'u1' }} companies={[{ id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }]} properties={[]} showToast={() => {}}/>
  </ConfirmProvider></ThemeProvider>)
  return { api, picker: await screen.findByLabelText('Deal stage') }
}

describe('Deal editor: moving to Exchanged / Completed asks for the real date', () => {
  it('asks for the exchange date with the insurance reminder, then saves it with the stage', async () => {
    const { api, picker } = await openDeal()
    fireEvent.change(picker, { target: { value: 'exchanged' } })
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('insurance-reminder')).toBeTruthy()
    expect(api.updateDeal).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText('Exchanged on'), { target: { value: '2026-11-27' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.updateDeal).toHaveBeenCalledWith('d1', expect.objectContaining({ status: 'exchanged', exchanged_date: '2026-11-27' })))
  })

  it('cancel leaves the stage unchanged and saves nothing', async () => {
    const { api, picker } = await openDeal()
    fireEvent.change(picker, { target: { value: 'completed' } })
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.updateDeal).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Deal stage').value).toBe('ready_to_exchange')
  })
})
