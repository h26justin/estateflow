import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { ConfirmProvider } from '../../lib/ConfirmContext'
import TrashPage from '../TrashPage'

const now = new Date().toISOString()
const data = () => ({
  properties: [{ id: 'p1', _type: 'properties', _name: 'Flat 1', deleted_at: now }],
  companies: [{ id: 'c1', _type: 'companies', _name: 'Alpha Ltd', deleted_at: now }],
  deals: [{ id: 'd1', _type: 'deals', _name: 'Garfield St', deleted_at: now }, { id: 'd2', _type: 'deals', _name: 'Douro Terrace', deleted_at: now }],
})
vi.mock('../../lib/api', () => ({
  fetchAllDeleted: vi.fn(),
  restoreEntity: vi.fn(),
  restoreCompanyAndCascade: vi.fn(),
  hardDeleteEntity: vi.fn(),
  hardDeleteDocument: vi.fn(),
}))
vi.mock('../../lib/toast', () => ({ showAppToast: vi.fn() }))

// The confirm dialog's button carries the same label as the bar's; it is the
// second one once the dialog is open.
async function confirmButton() {
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Restore selected' })).toHaveLength(2))
  return screen.getAllByRole('button', { name: 'Restore selected' })[1]
}

async function setup() {
  const api = await import('../../lib/api')
  const { showAppToast } = await import('../../lib/toast')
  const onRestored = vi.fn()
  render(<ThemeProvider><ConfirmProvider><TrashPage user={{ id: 'u1' }} onRestored={onRestored} /></ConfirmProvider></ThemeProvider>)
  await screen.findByText('Garfield St')
  return { api, showAppToast, onRestored }
}

beforeEach(async () => {
  const api = await import('../../lib/api')
  vi.clearAllMocks()
  api.fetchAllDeleted.mockImplementation(async () => data())
  api.restoreEntity.mockResolvedValue(null)
  api.restoreCompanyAndCascade.mockResolvedValue(null)
})

describe('Trash: restore selected', () => {
  it('restores each ticked item through the existing restore functions, parents first, after one confirm', async () => {
    const { api, showAppToast, onRestored } = await setup()
    expect(screen.queryByRole('button', { name: 'Restore selected' })).toBeNull()
    fireEvent.click(screen.getByLabelText('Select Deal Garfield St'))
    fireEvent.click(screen.getByLabelText('Select Property Flat 1'))
    fireEvent.click(screen.getByLabelText('Select Company Alpha Ltd'))
    expect(screen.getByText('3 selected')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restore selected' }))
    expect(api.restoreEntity).not.toHaveBeenCalled()   // nothing until confirmed
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(showAppToast).toHaveBeenCalledWith('3 items restored', undefined))
    expect(api.restoreCompanyAndCascade).toHaveBeenCalledWith('c1', 'u1')
    expect(api.restoreEntity.mock.calls).toEqual([['properties', 'p1'], ['deals', 'd1']])
    expect(api.restoreCompanyAndCascade.mock.invocationCallOrder[0]).toBeLessThan(api.restoreEntity.mock.invocationCallOrder[0])
    expect(api.hardDeleteEntity).not.toHaveBeenCalled()
    expect(onRestored).toHaveBeenCalledTimes(1)
  })

  it('carries on past a failure, reports the counts and keeps the failed one ticked', async () => {
    const { api, showAppToast } = await setup()
    api.restoreEntity.mockImplementation(async (type, id) => { if (id === 'd1') throw new Error('no permission') })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(screen.getByRole('button', { name: /^Deal \(2\)/ }))
    fireEvent.click(screen.getByLabelText('Select all shown'))
    expect(screen.getByText('2 selected')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restore selected' }))
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(showAppToast).toHaveBeenCalledWith('1 restored, 1 failed. The ones that failed are still ticked.', 'error'))
    expect(api.restoreEntity).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('Select Deal Garfield St')).toBeChecked()
    expect(screen.getByLabelText('Select Deal Douro Terrace')).not.toBeChecked()
    err.mockRestore()
  })

  it('changing the type filter clears the ticks, so nothing hidden is restored', async () => {
    await setup()
    fireEvent.click(screen.getByLabelText('Select Property Flat 1'))
    fireEvent.click(screen.getByRole('button', { name: /^Deal \(2\)/ }))
    expect(screen.queryByText(/selected$/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Restore selected' })).toBeNull()
  })
})
