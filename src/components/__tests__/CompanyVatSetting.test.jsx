import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import CompanyVatSetting from '../CompanyVatSetting'
import * as api from '../../lib/api'

vi.mock('../../lib/api', () => ({
  updateCompany: vi.fn(async (id, fields) => ({ id, name: 'Example Ltd', ...fields })),
}))

const T = { muted: '#666', text: '#111', gold: '#b80' }

beforeEach(() => vi.clearAllMocks())

describe('CompanyVatSetting', () => {
  it('is unticked by default and saves the change to the company', async () => {
    const onUpdateCompany = vi.fn()
    const showToast = vi.fn()
    render(<CompanyVatSetting company={{ id: 'c1', name: 'Example Ltd' }} canEdit T={T} onUpdateCompany={onUpdateCompany} showToast={showToast}/>)
    const box = screen.getByLabelText('VAT registered')
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    await waitFor(() => expect(api.updateCompany).toHaveBeenCalledWith('c1', { vat_registered: true }))
    expect(onUpdateCompany).toHaveBeenCalledWith(expect.objectContaining({ vat_registered: true }))
    expect(showToast.mock.calls[0][0]).toMatch(/VAT registered/)
  })

  it('is read-only without edit rights', () => {
    render(<CompanyVatSetting company={{ id: 'c1', name: 'Example Ltd', vat_registered: true }} canEdit={false} T={T}/>)
    const box = screen.getByLabelText('VAT registered')
    expect(box.checked).toBe(true)
    expect(box.disabled).toBe(true)
  })
})
