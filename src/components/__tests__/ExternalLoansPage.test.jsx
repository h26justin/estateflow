import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import * as api from '../../lib/api'
import ExternalLoansPage from '../ExternalLoansPage'

const loan = {
  id: 'L1', company_id: 'c1', lender_name: 'A Private Lender', lender_type: 'private',
  principal: 50000, received_date: '2099-01-15', term_months: 24, annual_rate: 8, repayment_type: 'repayment',
  external_loan_payments: [],
}

vi.mock('../../lib/api', () => ({
  fetchExternalLoans: vi.fn(async () => []),
  createExternalLoan: vi.fn(async fields => ({ id: 'new', external_loan_payments: [], ...fields })),
  updateExternalLoan: vi.fn(async (id, fields) => ({ id, external_loan_payments: [], ...fields })),
  deleteExternalLoan: vi.fn(async () => true),
  tickExternalLoanPayment: vi.fn(async (loanId, t) => ({ id: 't-' + t.period, loan_id: loanId, ...t })),
  untickExternalLoanPayment: vi.fn(async () => true),
  updateExternalLoanPayment: vi.fn(async (id, f) => ({ id, ...f })),
}))

const companies = [{ id: 'c1', name: 'ExH Property Group', abbr: 'EXH', color: '#2ECC8A' }]
const permissionsMap = { __owner: { c1: true } }

function renderPage() {
  return render(<ThemeProvider><ExternalLoansPage companies={companies} properties={[]} permissionsMap={permissionsMap} showToast={vi.fn()} /></ThemeProvider>)
}

beforeEach(() => { window.location.hash = '#/loans'; vi.clearAllMocks() })

describe('ExternalLoansPage', () => {
  it('shows the empty state and works out the monthly payment while typing', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce([])
    renderPage()
    expect(await screen.findByText('No external loans yet')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /New loan/ }))
    fireEvent.change(screen.getByPlaceholderText('Lender name'), { target: { value: 'A Private Lender' } })
    const [amount, rate] = screen.getAllByPlaceholderText('0')
    fireEvent.change(amount, { target: { value: '50000' } })
    fireEvent.change(rate, { target: { value: '8' } })
    // 12 months by default is 1 year; switch to 24 months.
    fireEvent.change(screen.getByDisplayValue('years'), { target: { value: 'months' } })
    fireEvent.change(screen.getByDisplayValue('12'), { target: { value: '24' } })
    expect(screen.getByText('£2,261.36')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Add loan'))
    await waitFor(() => expect(api.createExternalLoan).toHaveBeenCalled())
    expect(api.createExternalLoan.mock.calls[0][0]).toMatchObject({ company_id: 'c1', lender_name: 'A Private Lender', principal: 50000, annual_rate: 8, term_months: 24 })
  })

  it('offers capital + interest or interest only, each with its monthly payment', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce([])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /New loan/ }))
    fireEvent.change(screen.getByPlaceholderText('Lender name'), { target: { value: 'A Lender' } })
    const [amount, rate] = screen.getAllByPlaceholderText('0')
    fireEvent.change(amount, { target: { value: '500000' } })
    fireEvent.change(rate, { target: { value: '3' } })
    fireEvent.change(screen.getByDisplayValue('1'), { target: { value: '6' } }) // 6 years
    const radios = screen.getAllByRole('radio')
    expect(radios.map(r => r.textContent)).toEqual([
      expect.stringContaining('Capital + interest'), expect.stringContaining('Interest only'),
    ])
    expect(radios[0]).toHaveTextContent('£7,596.84 a month')
    expect(radios[1]).toHaveTextContent('£1,250.00 a month')
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(radios[1])
    expect(screen.getByRole('radio', { name: /Interest only/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByText('Add loan'))
    await waitFor(() => expect(api.createExternalLoan).toHaveBeenCalled())
    expect(api.createExternalLoan.mock.calls[0][0]).toMatchObject({ repayment_type: 'interest_only', term_months: 72, principal: 500000 })
  })

  it('ticks a month off from the schedule', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce([loan])
    window.location.hash = '#/loans/L1'
    renderPage()
    expect(await screen.findByText('Payment schedule')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Tick off payment 1 as paid'))
    await waitFor(() => expect(api.tickExternalLoanPayment).toHaveBeenCalledWith('L1', expect.objectContaining({ period: 1, amount: 2261.36, due_date: '2099-02-15' })))
    expect(await screen.findByLabelText('Untick payment 1')).toBeChecked()
  })
})

describe('ExternalLoansPage PDF', () => {
  it('downloads a statement for the loan on screen', async () => {
    const exportLoansPdf = vi.fn(async () => ({ pages: 1 }))
    vi.doMock('../../lib/loanPdf', () => ({ exportLoansPdf }))
    api.fetchExternalLoans.mockResolvedValueOnce([loan])
    window.location.hash = '#/loans/L1'
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Download PDF statement/ }))
    await waitFor(() => expect(exportLoansPdf).toHaveBeenCalled())
    expect(exportLoansPdf.mock.calls[0][0].loans.map(l => l.id)).toEqual(['L1'])
  })
})

describe('ExternalLoansPage list: outstanding, grouping, CSV', () => {
  const two = [{ id: 'c1', name: 'ExH Property Group', abbr: 'EXH' }, { id: 'c2', name: 'Second Co Ltd', abbr: 'SEC' }]
  const loans = [loan, { ...loan, id: 'L2', company_id: 'c2', lender_name: 'Another Lender', principal: 20000 }]
  const renderTwo = () => render(<ThemeProvider><ExternalLoansPage companies={two} properties={[]} permissionsMap={{ __owner: { c1: true, c2: true } }} showToast={vi.fn()} /></ThemeProvider>)
  beforeEach(() => { window.localStorage.clear() })

  it('shows an outstanding column, company subtotals and a totals row, and folds a company', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce(loans)
    renderTwo()
    const table = (await screen.findByRole('columnheader', { name: 'Outstanding' })).closest('table')
    expect(within(table).getByText('A Private Lender')).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: 'EXH subtotal' }).closest('tr')).toHaveTextContent('£50,000')
    expect(screen.getByRole('rowheader', { name: 'SEC subtotal' }).closest('tr')).toHaveTextContent('£20,000')
    expect(screen.getByRole('rowheader', { name: 'Total · 2 loans' }).closest('tr')).toHaveTextContent('£70,000')
    const head = screen.getAllByRole('button', { name: /Second Co Ltd/ }).find(b => b.hasAttribute('aria-expanded'))
    fireEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(within(table).queryByText('Another Lender')).toBeNull()
    expect(screen.getByRole('rowheader', { name: 'Total · 2 loans' })).toBeInTheDocument()
  })

  it('remembers the company filter and marks it pressed', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce(loans)
    const { unmount } = renderTwo()
    await screen.findByRole('columnheader', { name: 'Outstanding' })
    fireEvent.click(screen.getByRole('button', { name: 'Second Co Ltd' }))
    expect(screen.getByRole('button', { name: 'Second Co Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('A Private Lender')).toBeNull()
    unmount()
    api.fetchExternalLoans.mockResolvedValueOnce(loans)
    renderTwo()
    expect((await screen.findAllByText('Another Lender')).length).toBeGreaterThan(0)
    expect(screen.queryByText('A Private Lender')).toBeNull()
  })

  it('filters to several companies at once: list, totals, CSV and PDF follow the set', async () => {
    const three = [...two, { id: 'c3', name: 'Third Co Ltd', abbr: 'THI' }]
    const threeLoans = [...loans, { ...loan, id: 'L3', company_id: 'c3', lender_name: 'Third Lender', principal: 5000 }]
    const exportLoansPdf = vi.fn(async () => ({ pages: 1 }))
    vi.doMock('../../lib/loanPdf', () => ({ exportLoansPdf }))
    const csv = await import('../../lib/csv')
    const spy = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    api.fetchExternalLoans.mockResolvedValueOnce(threeLoans)
    render(<ThemeProvider><ExternalLoansPage companies={three} properties={[]} permissionsMap={{ __owner: { c1: true, c2: true, c3: true } }} showToast={vi.fn()} /></ThemeProvider>)
    const table = (await screen.findByRole('columnheader', { name: 'Outstanding' })).closest('table')
    expect(screen.getByRole('rowheader', { name: 'Total · 3 loans' }).closest('tr')).toHaveTextContent('£75,000')

    fireEvent.click(screen.getByRole('button', { name: 'ExH Property Group' }))
    fireEvent.click(screen.getByRole('button', { name: 'Third Co Ltd' }))
    expect(screen.getByRole('button', { name: 'ExH Property Group' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Third Co Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Second Co Ltd' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(table).getByText('A Private Lender')).toBeInTheDocument()
    expect(within(table).getByText('Third Lender')).toBeInTheDocument()
    expect(within(table).queryByText('Another Lender')).toBeNull()
    expect(screen.getByRole('rowheader', { name: 'Total · 2 loans' }).closest('tr')).toHaveTextContent('£55,000')
    expect(screen.queryByRole('rowheader', { name: 'SEC subtotal' })).toBeNull()
    expect(JSON.parse(window.localStorage.getItem('properly.loans.company'))).toEqual(['c1', 'c3'])

    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))
    expect(spy.mock.calls[0][1].slice(1).map(r => [r[0], r[13]])).toEqual([['A Private Lender', 50000], ['Third Lender', 5000], ['Total', 55000]])
    spy.mockRestore()

    // The PDF covers the same loans; with two companies it carries no single
    // company's header.
    fireEvent.click(screen.getByRole('button', { name: /PDF/ }))
    await waitFor(() => expect(exportLoansPdf).toHaveBeenCalled())
    expect(exportLoansPdf.mock.calls[0][0].loans.map(l => l.id)).toEqual(['L1', 'L3'])
    expect(exportLoansPdf.mock.calls[0][0].companyId).toBeNull()

    // Ticking the last company is the same as all.
    fireEvent.click(screen.getByRole('button', { name: 'Second Co Ltd' }))
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('rowheader', { name: 'Total · 3 loans' })).toBeInTheDocument()
    expect(JSON.parse(window.localStorage.getItem('properly.loans.company'))).toEqual([])
  })

  it('reads a company filter stored by an older build as a single id', async () => {
    window.localStorage.setItem('properly.loans.company', JSON.stringify('c2'))
    api.fetchExternalLoans.mockResolvedValueOnce(loans)
    renderTwo()
    expect((await screen.findAllByText('Another Lender')).length).toBeGreaterThan(0)
    expect(screen.queryByText('A Private Lender')).toBeNull()
    expect(screen.getByRole('button', { name: 'Second Co Ltd' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('exports the loans as CSV with a total line', async () => {
    const csv = await import('../../lib/csv')
    const spy = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    api.fetchExternalLoans.mockResolvedValueOnce(loans)
    renderTwo()
    await screen.findByRole('columnheader', { name: 'Outstanding' })
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))
    const [name, rows] = spy.mock.calls[0]
    expect(name).toMatch(/^external-loans-/)
    expect(rows.slice(1).map(r => [r[0], r[2], r[13]])).toEqual([
      ['A Private Lender', 'ExH Property Group', 50000], ['Another Lender', 'Second Co Ltd', 20000], ['Total', '', 70000],
    ])
    spy.mockRestore()
  })
})
