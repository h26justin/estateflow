import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { ConfirmProvider } from '../../lib/ConfirmContext'
import DealDocumentExtract from '../DealDocumentExtract'
import * as api from '../../lib/api'
import { extractPdfPagesFromFile } from '../../lib/pdfExtract'

// 3 Park Row, as the brief's example (document text, not live data).
const PAGES = [[
  'COMPLETION STATEMENT',
  'Purchase price £15,000.00',
  'Stamp Duty Land Tax £0.00',
  'Our legal fees £1,450.00 plus VAT £290.00',
  'Searches £249.00',
  'Land Registry fee £50.00',
  'Total £17,039.00',
  'Less: monies received on account (£300.00)',
  'Balance due £16,739.00',
]]

let stored = []
vi.mock('../../lib/api', () => ({
  getDocumentSignedUrl: vi.fn(async () => 'https://storage.example/doc.pdf'),
  fetchExtractedFields: vi.fn(async () => stored),
  addExtractedFields: vi.fn(async rows => rows.map((r, i) => ({ ...r, id: `e${i}`, status: 'pending' }))),
  reviewExtractedField: vi.fn(async (id, { status, applied_to, value_number }) => {
    const row = stored.find(r => r.id === id) || {}
    return { ...row, id, status, applied_to: status === 'approved' ? applied_to : null, value_number: value_number ?? row.value_number }
  }),
  fetchDealCostLines: vi.fn(async () => []),
  upsertDealCostLine: vi.fn(async (dealId, row) => ({ id: row.id || 'line-new', deal_id: dealId, ...row })),
  deleteDealCostLine: vi.fn(async () => {}),
  transcribeDealDocument: vi.fn(async () => PAGES),
  updateDeal: vi.fn(async (id, fields) => ({ id, ...fields })),
}))
vi.mock('../../lib/pdfExtract', () => ({ extractPdfPagesFromFile: vi.fn(async () => PAGES) }))

const doc = { id: 'doc1', name: 'Completion statement.pdf', file_path: 'u/deals/d1/x.pdf', type: 'application/pdf' }
const wrap = ui => render(<ThemeProvider><ConfirmProvider>{ui}</ConfirmProvider></ThemeProvider>)

beforeEach(() => {
  vi.clearAllMocks()
  stored = []
  globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['%PDF']) }))
})

describe('DealDocumentExtract', () => {
  it('extracts, stores pending suggestions and shows the balance check', async () => {
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}}/>)
    expect(await screen.findByTestId('suggestion-balance_due')).toBeTruthy()
    const inserted = api.addExtractedFields.mock.calls[0][0]
    expect(inserted.every(r => r.deal_id === 'd1' && r.document_id === 'doc1')).toBe(true)
    expect(inserted.find(r => r.field === 'balance_due')).toMatchObject({ value_number: 16739, page: 1 })
    expect(screen.getAllByText(/matches the balance due £16,739/).length).toBeGreaterThan(0)
  })

  it('approving writes a source-linked cost line, then marks the suggestion approved', async () => {
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}} showToast={() => {}}/>)
    const card = await screen.findByTestId('suggestion-sdlt')
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.reviewExtractedField).toHaveBeenCalled())
    expect(api.upsertDealCostLine).toHaveBeenCalledWith('d1', expect.objectContaining({
      category: 'sdlt', amount: 0, state: 'quoted', source: 'Completion statement.pdf p.1', notes: 'Stamp Duty Land Tax £0.00',
    }))
    expect(api.reviewExtractedField).toHaveBeenCalledWith(expect.any(String), { status: 'approved', applied_to: 'line-new', value_number: 0 })
  })

  it('asks before replacing an existing cost line of the same category', async () => {
    api.fetchDealCostLines.mockResolvedValueOnce([{ id: 'old', category: 'purchase_price', amount: 14000, state: 'estimate' }])
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}} showToast={() => {}}/>)
    const card = await screen.findByTestId('suggestion-purchase_price')
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }))
    const prompt = await within(card).findByRole('alertdialog')
    expect(api.upsertDealCostLine).not.toHaveBeenCalled()
    fireEvent.click(within(prompt).getByRole('button', { name: /Replace £14,000/ }))
    await waitFor(() => expect(api.upsertDealCostLine).toHaveBeenCalledWith('d1', expect.objectContaining({ id: 'old', amount: 15000, category: 'purchase_price' })))
  })

  it('rejecting marks the row rejected and writes nothing else', async () => {
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}}/>)
    const card = await screen.findByTestId('suggestion-searches')
    fireEvent.click(within(card).getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(api.reviewExtractedField).toHaveBeenCalledWith(expect.any(String), { status: 'rejected' }))
    expect(api.upsertDealCostLine).not.toHaveBeenCalled()
  })

  it('shows stored suggestions after a reload without extracting again', async () => {
    stored = [{ id: 's1', deal_id: 'd1', document_id: 'doc1', field: 'total', value_number: 17039, page: 1, quote: 'Total £17,039.00', confidence: 0.9, status: 'pending' }]
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}}/>)
    expect(await screen.findByTestId('suggestion-total')).toBeTruthy()
    expect(api.addExtractedFields).not.toHaveBeenCalled()
  })

  it('says so when a scan has no text', async () => {
    extractPdfPagesFromFile.mockResolvedValueOnce([[]])
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}}/>)
    expect(await screen.findByText('No text found in this PDF.')).toBeTruthy()
    expect(api.addExtractedFields).not.toHaveBeenCalled()
  })

  it('reads a scan only when asked, caps confidence and turns off bulk approval', async () => {
    extractPdfPagesFromFile.mockResolvedValueOnce([[]])
    wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}} showToast={() => {}}/>)
    const button = await screen.findByRole('button', { name: 'Read the scan' })
    expect(api.transcribeDealDocument).not.toHaveBeenCalled()
    expect(api.addExtractedFields).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(await screen.findByTestId('suggestion-balance_due')).toBeTruthy()
    expect(api.transcribeDealDocument).toHaveBeenCalledWith('doc1')
    const inserted = api.addExtractedFields.mock.calls[0][0]
    expect(inserted.length).toBeGreaterThan(0)
    expect(inserted.every(r => r.confidence == null || r.confidence <= 0.6)).toBe(true)
    expect(screen.getByText(/Text read from a scan by AI/)).toBeTruthy()
    const bulkBtn = screen.getByRole('button', { name: /Approve all valid/ })
    expect(bulkBtn.disabled).toBe(true)
  })

  describe('a NET | VAT statement for a purchase that has completed', () => {
    // Layout of a real conveyancer's statement; address and firm made up.
    const NET_VAT = [[
      'Completion Statement',
      'Dated:  2 December 2026  Date of completion:  4 December 2026',
      'PURCHASE PRICE as per sellers completion  £74,990.51',
      'Plus  NET  V.A.T.',
      'Firm Solicitors Legal Fees  £875.00  £175.00',
      'Firm Solicitors Fees - Electronic Payment/s  £35.00  £7.00',
      'Land Registry Registration Fee  £20.00',
      'Stamp Duty  £3,750.00',
      'Search Indemnity  £29.75',
      '£78,752.26  £182.00  £78,934.26',
      'Less',
      'Monies on Account  £300.00',
      'BALANCE DUE FROM YOU IN ORDER TO COMPLETE  £78,634.26',
    ]]
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-05T10:00:00'))
      extractPdfPagesFromFile.mockResolvedValue(NET_VAT)
    })
    afterEach(() => { vi.useRealTimers(); extractPdfPagesFromFile.mockResolvedValue(PAGES) })

    it('records the costs as Paid and approves every itemised fee, VAT included', async () => {
      wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}} showToast={() => {}}/>)
      expect(await screen.findAllByTestId('suggestion-legal_fee')).toHaveLength(2)
      expect(screen.getByLabelText('Record approved costs as').value).toBe('paid')
      expect(screen.getAllByText(/matches the balance due £78,634.26/).length).toBeGreaterThan(0)
      fireEvent.click(screen.getByRole('button', { name: /Approve all valid/ }))
      await waitFor(() => expect(api.upsertDealCostLine).toHaveBeenCalledTimes(9))
      const written = api.upsertDealCostLine.mock.calls.map(c => c[1])
      expect(written.every(l => l.state === 'paid')).toBe(true)
      expect(written.filter(l => l.category === 'legal_vat').map(l => l.amount)).toEqual([175, 7])
      expect(written.find(l => l.category === 'sdlt').amount).toBe(3750)
      // The £300 paid on account is a credit against the total, recorded too.
      expect(written.find(l => l.category === 'on_account').amount).toBe(300)
      expect(written.find(l => l.label === 'Firm Solicitors Fees - Electronic Payment/s')).toMatchObject({ amount: 35, vat_included: false })
    })

    it('can switch every row back to Quoted', async () => {
      wrap(<DealDocumentExtract dealId="d1" doc={doc} onClose={() => {}} showToast={() => {}}/>)
      await screen.findAllByTestId('suggestion-legal_fee')
      fireEvent.change(screen.getByLabelText('Record approved costs as'), { target: { value: 'quoted' } })
      fireEvent.click(screen.getByRole('button', { name: /Approve all valid/ }))
      await waitFor(() => expect(api.upsertDealCostLine).toHaveBeenCalledTimes(9))
      expect(api.upsertDealCostLine.mock.calls.every(c => c[1].state === 'quoted')).toBe(true)
    })

    it('marks the deal completed on the statement date when asked', async () => {
      const onDealUpdate = vi.fn()
      wrap(<DealDocumentExtract dealId="d1" doc={doc} deal={{ id: 'd1', status: 'ready_to_exchange' }}
        onDealUpdate={onDealUpdate} onClose={() => {}} showToast={() => {}}/>)
      const box = await screen.findByTestId('statement-completion')
      expect(api.updateDeal).not.toHaveBeenCalled()
      fireEvent.click(within(box).getByRole('button', { name: /Mark the deal completed on 4 Dec 2026/ }))
      await waitFor(() => expect(api.updateDeal).toHaveBeenCalledWith('d1', { actual_completion_date: '2026-12-04', status: 'completed' }))
      expect(onDealUpdate).toHaveBeenCalledWith({ actual_completion_date: '2026-12-04', status: 'completed' })
      expect(await within(box).findByText('Saved on the deal')).toBeTruthy()
    })

    it('only sets the date on a deal that is already completed', async () => {
      wrap(<DealDocumentExtract dealId="d1" doc={doc} deal={{ id: 'd1', status: 'completed' }} onClose={() => {}} showToast={() => {}}/>)
      const box = await screen.findByTestId('statement-completion')
      fireEvent.click(within(box).getByRole('button', { name: 'Save as the completion date' }))
      await waitFor(() => expect(api.updateDeal).toHaveBeenCalledWith('d1', { actual_completion_date: '2026-12-04' }))
    })
  })
})
