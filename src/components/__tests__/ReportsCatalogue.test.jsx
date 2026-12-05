import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import ReportsPage from '../ReportsPage'

vi.mock('../../lib/api', () => ({
  fetchAllComplianceItems: vi.fn().mockResolvedValue([]),
  fetchAllMaintenanceJobs: vi.fn().mockResolvedValue([]),
  fetchAllTenancies: vi.fn().mockResolvedValue([]),
  fetchAllRentPayments: vi.fn().mockResolvedValue([]),
  fetchAllExpenses: vi.fn().mockResolvedValue([]),
  fetchAllShareholders: vi.fn().mockResolvedValue([]),
  fetchEstateAgents: vi.fn().mockResolvedValue([]),
  fetchAllEpcCertificates: vi.fn().mockResolvedValue([]),
  saveCompanyYearType: vi.fn().mockResolvedValue(null),
  upsertCompanySettings: vi.fn().mockResolvedValue(null),
  POLICY_TYPES: [{ v: 'buildings', l: 'Buildings' }],
  fetchInsurancePolicies: vi.fn().mockResolvedValue([
    { id: 'i1', company_id: 'cA', policy_name: 'Block policy', policy_type: 'buildings', provider: 'Aviva', premium: 1200, start_date: '2020-01-01', expiry_date: '2099-01-01', properties: [] },
    { id: 'i2', company_id: 'cB', policy_name: 'Beta cover', policy_type: 'buildings', provider: 'AXA', premium: 800, start_date: '2020-01-01', expiry_date: '2099-01-01', properties: [] },
  ]),
  fetchExternalLoans: vi.fn().mockResolvedValue([
    { id: 'l1', company_id: 'cA', lender_name: 'J Smith', lender_type: 'private', principal: 12000, annual_rate: 6, term_months: 12, repayment_type: 'interest_only', received_date: '2020-01-01', external_loan_payments: [] },
  ]),
}))

const companies = [{ id: 'cA', name: 'Alpha Ltd' }, { id: 'cB', name: 'Beta Ltd' }]
const properties = [{ id: 'p1', name: 'Flat 1', company_id: 'cA', status: 'rented' }]

function renderPage(props = {}) {
  return render(<ThemeProvider>
    <ReportsPage properties={properties} companies={companies} companySettings={{}} user={{ id: 'u1' }} {...props} />
  </ThemeProvider>)
}

beforeEach(() => { localStorage.clear() })

describe('Reports catalogue', () => {
  it('searches the report list and says so when nothing matches', () => {
    renderPage()
    fireEvent.change(screen.getByLabelText('Search reports'), { target: { value: 'insurance' } })
    expect(screen.getByText('Insurance premiums')).toBeInTheDocument()
    expect(screen.queryByText('Annual P&L')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search reports'), { target: { value: 'zzz' } })
    expect(screen.getByRole('status')).toHaveTextContent('No reports match')
    fireEvent.click(screen.getByRole('button', { name: 'Show all reports' }))
    expect(screen.getByText('Annual P&L')).toBeInTheDocument()
  })

  it('pins a report to the top without opening it, and remembers it', () => {
    const onSelectReport = vi.fn()
    const first = renderPage({ onSelectReport })
    expect(screen.queryByRole('heading', { name: 'Pinned' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pin Equity report' }))
    expect(onSelectReport).not.toHaveBeenCalled()
    const pinnedSection = screen.getByRole('heading', { name: 'Pinned' }).parentElement.parentElement
    expect(within(pinnedSection).getByText('Equity report')).toBeInTheDocument()
    expect(screen.getAllByText('Equity report')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Unpin Equity report' })).toHaveAttribute('aria-pressed', 'true')
    first.unmount()
    renderPage()
    expect(screen.getByRole('heading', { name: 'Pinned' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Unpin Equity report' }))
    expect(screen.queryByRole('heading', { name: 'Pinned' })).toBeNull()
  })

  it('ignores a stored pin list that is not a list of known reports', () => {
    localStorage.setItem('properly.reports.pinned', JSON.stringify(['not_a_report', 42]))
    renderPage()
    expect(screen.queryByRole('heading', { name: 'Pinned' })).toBeNull()
  })

  it('remembers company, year type and year, and falls back when they are no longer valid', () => {
    const first = renderPage({ selectedReportId: 'equity', onSelectReport: () => {} })
    fireEvent.click(screen.getByRole('button', { name: 'Beta Ltd' }))
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
    fireEvent.change(screen.getByLabelText('Report year'), { target: { value: '2024' } })
    first.unmount()
    const second = renderPage({ selectedReportId: 'equity', onSelectReport: () => {} })
    expect(screen.getByRole('button', { name: 'Beta Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Report year')).toHaveValue('2024')
    second.unmount()
    localStorage.setItem('properly.reports.company', JSON.stringify('cGone'))
    localStorage.setItem('properly.reports.yearType', JSON.stringify('lunar'))
    localStorage.setItem('properly.reports.year', JSON.stringify(1850))
    renderPage({ selectedReportId: 'equity', onSelectReport: () => {} })
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Tax year/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Report year')).not.toHaveValue('1850')
  })
})

describe('Insurance premiums and External loans reports', () => {
  it('shows premiums in force, filtered by company', async () => {
    renderPage({ selectedReportId: 'insurance_premiums', onSelectReport: () => {} })
    expect(await screen.findByText('Block policy')).toBeInTheDocument()
    expect(screen.getByText('Beta cover')).toBeInTheDocument()
    expect(screen.getAllByText('£2,000').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Ltd' }))
    expect(screen.queryByText('Beta cover')).not.toBeInTheDocument()
    expect(screen.getAllByText('£1,200').length).toBeGreaterThan(0)
  })

  it('shows external loans from the loan schedule', async () => {
    renderPage({ selectedReportId: 'external_loans', onSelectReport: () => {} })
    expect(await screen.findByText('J Smith')).toBeInTheDocument()
    expect(screen.getAllByText('£12,000').length).toBeGreaterThan(0)
    expect(screen.getByText('Interest only')).toBeInTheDocument()
  })

  it('a failed load shows an error with Retry, never an empty report, and holds the exports', async () => {
    const api = await import('../../lib/api')
    api.fetchExternalLoans.mockRejectedValueOnce(new Error('boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderPage({ selectedReportId: 'external_loans', onSelectReport: () => {} })
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load external loans")
    expect(screen.queryByText('No external loans recorded')).toBeNull()
    expect(screen.getByRole('button', { name: '↓ CSV' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('J Smith')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '↓ CSV' })).not.toBeDisabled()
    err.mockRestore()
  })
})
