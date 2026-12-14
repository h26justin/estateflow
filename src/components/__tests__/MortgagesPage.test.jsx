import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import * as api from '../../lib/api'
import MortgagesPage from '../MortgagesPage'

vi.mock('../../lib/api', () => ({
  createMortgageProduct: vi.fn(async fields => ({ id: 'new', ...fields })),
  updateMortgageProduct: vi.fn(async (id, fields) => ({ id, ...fields })),
  deleteMortgageProduct: vi.fn(async () => true),
  setMortgageProductUnits: vi.fn(async () => true),
  switchMortgageProduct: vi.fn(async () => true),
  resolveMortgageUnitConflicts: vi.fn(async () => true),
  uploadMortgageDocument: vi.fn(),
  addMortgageDocumentLink: vi.fn(),
  removeMortgageDocument: vi.fn(),
  saveMortgageRateIndex: vi.fn(),
  deleteMortgageRateIndex: vi.fn(),
  uploadAndExtractMortgageDocument: vi.fn(),
}))

const companies = [{ id: 'c1', name: 'A Property Co', abbr: 'APC', color: '#2ECC8A' }]
const properties = [
  { id: 'p1', company_id: 'c1', name: '17 Example Road', est_value: 200000, status: 'rented' },
  { id: 'p2', company_id: 'c1', name: 'Flat 1, Example House', est_value: 150000, status: 'rented' },
  { id: 'p3', company_id: 'c1', name: 'Flat 2, Example House', est_value: 150000, status: 'rented' },
]
const product = {
  id: 'm1', company_id: 'c1', lender: 'A Lender', account_number: '12345673002', status: 'active',
  current_balance: 101000, balance_as_of: '2026-03-31', repayment_type: 'interest_only', rate_type: 'fixed',
  initial_rate: 0.0468, fixed_until: '2027-06-30', erc_schedule: [{ from: '2026-01-01', to: '2027-06-30', percent: 2 }],
  fees_added_to_loan: 1000, unconfirmed_fields: [], mortgage_product_properties: [{ property_id: 'p1', apportionment_pct: null }],
  mortgage_product_history: [], mortgage_product_documents: [],
}
const permissionsMap = { __owner: { c1: true } }

function renderPage(products = [product]) {
  const mortgages = { products, indices: [], status: 'ready', reload: vi.fn(), afterWrite: vi.fn(async () => {}) }
  return render(<ThemeProvider><MortgagesPage companies={companies} properties={properties} mortgages={mortgages} permissionsMap={permissionsMap} showToast={vi.fn()} openDetail={vi.fn()} /></ThemeProvider>)
}

beforeEach(() => { window.location.hash = '#/mortgages'; vi.clearAllMocks() })

describe('MortgagesPage', () => {
  it('lists a loan with its lender and masked account number', async () => {
    renderPage()
    expect((await screen.findAllByText('A Lender')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/12345673002/)).toBeNull()
  })

  it('shows the detail page with the ERC today and a masked account until revealed', async () => {
    window.location.hash = '#/mortgages/m1'
    renderPage()
    expect(await screen.findByText(/••••3002/)).toBeInTheDocument()
    expect(screen.queryByText(/12345673002/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show the full account number' }))
    expect(screen.getByText(/12345673002/)).toBeInTheDocument()
  })

  it('ticks every unit in a building from the new loan form', async () => {
    window.location.hash = '#/mortgages/new'
    renderPage([])
    const picker = await screen.findByLabelText('Tick every unit in a building')
    const option = [...picker.querySelectorAll('option')].find(o => o.value)
    fireEvent.change(picker, { target: { value: option.value } })
    await waitFor(() => expect(screen.getByLabelText('Flat 1, Example House')).toBeChecked())
    expect(screen.getByLabelText('Flat 2, Example House')).toBeChecked()
    expect(screen.getByLabelText('17 Example Road')).not.toBeChecked()
    expect(api.createMortgageProduct).not.toHaveBeenCalled()
  })
})
