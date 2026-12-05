import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { ConfirmProvider } from '../../lib/ConfirmContext'
import CompliancePage from '../CompliancePage'
import * as csv from '../../lib/csv'

const iso = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10) }
const policy = {
  id: 'pol1', company_id: 'cA', policy_name: 'Alpha block policy', policy_type: 'building', provider: 'Acme', premium: 1200, payment_freq: 'monthly',
  start_date: iso(-100), expiry_date: iso(200), company: { name: 'Alpha Lets Ltd', abbr: 'ALPHA' }, properties: [{ id: 'p1', name: 'Alpha Flat' }],
}
const oldPolicy = { ...policy, id: 'pol0', policy_name: 'Last year', premium: 1100, start_date: iso(-465), expiry_date: iso(-101) }
const betaPolicy = { id: 'pol2', company_id: 'cB', policy_name: 'Beta cover', policy_type: 'building', provider: 'Zed', premium: 300, payment_freq: 'annual',
  start_date: iso(-10), expiry_date: iso(300), company: { name: 'Beta Homes Ltd', abbr: 'BETA' }, properties: [] }

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const [k, v] of Object.entries(actual)) mocked[k] = typeof v === 'function' ? vi.fn().mockResolvedValue([]) : v
  return mocked
})
import * as api from '../../lib/api'

const companies = [{ id: 'cA', name: 'Alpha Lets Ltd', abbr: 'ALPHA' }, { id: 'cB', name: 'Beta Homes Ltd', abbr: 'BETA' }]
const properties = [
  { id: 'p1', name: 'Alpha Flat', address: '1 Mill Lane', company_id: 'cA', status: 'rented', has_gas_supply: true,
    compliance_items: [{ id: 'g1', cert_type: 'gas_safety', expiry_date: iso(-5) }] },
  { id: 'p2', name: 'Beta House', address: '9 Quay Road', company_id: 'cB', status: 'rented', has_gas_supply: true,
    compliance_items: [{ id: 'g2', cert_type: 'gas_safety', expiry_date: iso(300) }] },
]
const openDetail = vi.fn()
const openReport = vi.fn()

function renderPage() {
  return render(
    <ThemeProvider><ConfirmProvider>
      <CompliancePage user={{ id: 'u1' }} companies={companies} properties={properties} companySettings={{}} showToast={() => {}} openDetail={openDetail} openReport={openReport} />
    </ConfirmProvider></ThemeProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear(); window.location.hash = '#/compliance'; vi.clearAllMocks()
  api.fetchInsurancePolicies.mockResolvedValue([policy, oldPolicy, betaPolicy])
})

describe('Compliance page filters', () => {
  it('searches by name or address and clears back to all', async () => {
    renderPage()
    await screen.findByText('Missing (legal)')
    fireEvent.change(screen.getByRole('searchbox', { name: /Search properties/ }), { target: { value: 'quay' } })
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    expect(screen.getByText('Beta House')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show all properties' }))
    expect(screen.getByText('Alpha Flat')).toBeInTheDocument()
  })

  it('tiles toggle a problem filter', async () => {
    renderPage()
    const tile = (await screen.findByText('Expired')).closest('button')
    expect(tile).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(tile)
    expect(tile).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Alpha Flat')).toBeInTheDocument()
    expect(screen.queryByText('Beta House')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Showing 1 of 2 properties: expired')
    fireEvent.click(tile)
    expect(screen.getByText('Beta House')).toBeInTheDocument()
  })

  it('folds company sections and remembers them, with collapse all', async () => {
    const { unmount } = renderPage()
    await screen.findByText('Missing (legal)')
    const alpha = screen.getAllByRole('button', { name: /Alpha Lets Ltd/ }).find(b => b.hasAttribute('aria-expanded'))
    expect(alpha).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(alpha)
    expect(alpha).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    unmount()
    renderPage()
    await screen.findByText('Missing (legal)')
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('Beta House')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('Alpha Flat')).toBeInTheDocument()
  })

  it('remembers the company filter, marks it pressed, and drops an id that no longer exists', async () => {
    const { unmount } = renderPage()
    await screen.findByText('Missing (legal)')
    fireEvent.click(screen.getByRole('button', { name: 'Beta Homes Ltd' }))
    expect(screen.getByRole('button', { name: 'Beta Homes Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    unmount()
    const second = renderPage()
    await screen.findByText('Missing (legal)')
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    second.unmount()
    window.localStorage.setItem('properly.compliance.company', JSON.stringify('deleted-co'))
    renderPage()
    await screen.findByText('Missing (legal)')
    expect(screen.getByText('Alpha Flat')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('filters to several companies at once, on the overview and in the matrix export', async () => {
    const three = [...companies, { id: 'cC', name: 'Gamma Estates Ltd', abbr: 'GAMMA' }]
    const props3 = [...properties, { id: 'p3', name: 'Gamma Lodge', address: '3 Dock Street', company_id: 'cC', status: 'rented', has_gas_supply: true,
      compliance_items: [{ id: 'g3', cert_type: 'gas_safety', expiry_date: iso(300) }] }]
    const renderThree = () => render(
      <ThemeProvider><ConfirmProvider>
        <CompliancePage user={{ id: 'u1' }} companies={three} properties={props3} companySettings={{}} showToast={() => {}} openDetail={openDetail} openReport={openReport} />
      </ConfirmProvider></ThemeProvider>
    )
    const first = renderThree()
    await screen.findByText('Missing (legal)')
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Lets Ltd' }))
    fireEvent.click(screen.getByRole('button', { name: 'Gamma Estates Ltd' }))
    expect(screen.getByRole('button', { name: 'Alpha Lets Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Gamma Estates Ltd' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Beta Homes Ltd' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Alpha Flat')).toBeInTheDocument()
    expect(screen.getByText('Gamma Lodge')).toBeInTheDocument()
    expect(screen.queryByText('Beta House')).toBeNull()
    expect(JSON.parse(window.localStorage.getItem('properly.compliance.company'))).toEqual(['cA', 'cC'])
    // Taking one off again leaves the other.
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Lets Ltd' }))
    expect(screen.queryByText('Alpha Flat')).toBeNull()
    expect(screen.getByText('Gamma Lodge')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Lets Ltd' }))
    first.unmount()

    // Remembered, and the matrix CSV covers the same set.
    const spy = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    window.location.hash = '#/compliance/matrix'
    renderThree()
    fireEvent.click(await screen.findByRole('button', { name: /Export CSV/ }))
    expect(spy.mock.calls[0][1].slice(1).map(r => r[0])).toEqual(['Alpha Flat', 'Gamma Lodge'])
    spy.mockRestore()
    // All companies clears it.
    fireEvent.click(screen.getByRole('button', { name: 'All companies' }))
    expect(JSON.parse(window.localStorage.getItem('properly.compliance.company'))).toEqual([])
  })

  it('matrix links to the Compliance report and exports the grid as CSV', async () => {
    const spy = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    window.location.hash = '#/compliance/matrix'
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Compliance report/ }))
    expect(openReport).toHaveBeenCalledWith('compliance')
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))
    const [name, rows] = spy.mock.calls[0]
    expect(name).toMatch(/^compliance-matrix-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(rows[0].slice(0, 4)).toEqual(['Property', 'Address', 'Company', 'Type'])
    expect(rows.slice(1).map(r => r[0])).toEqual(['Alpha Flat', 'Beta House'])
    expect(rows[1]).toContain('Expired')
    spy.mockRestore()
  })
})

describe('Insurance sub-view', () => {
  async function openInsurance() {
    window.location.hash = '#/compliance/insurance'
    renderPage()
    return await screen.findByTestId('premium-total')
  }

  it('totals the annual premium of policies in force, per company', async () => {
    const total = await openInsurance()
    // 1200 (monthly-paid, still 1200 a year) + 300; last year's 1100 is expired.
    expect(total).toHaveTextContent('£1,500/yr')
    expect(screen.getByText(/2 policies in force today/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Beta Homes Ltd' }))
    expect(screen.getByTestId('premium-total')).toHaveTextContent('£300/yr')
  })

  it('opens a property page from By Property and from a policy row', async () => {
    await openInsurance()
    fireEvent.click(screen.getByRole('button', { name: 'Open property page for Beta House' }))
    expect(openDetail).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p2' }))
    fireEvent.click(screen.getByRole('button', { name: 'All' }))   // the view tab (the company filter's is "All companies")
    const row = screen.getByText('Alpha block policy').closest('div').parentElement
    fireEvent.click(within(row).getByRole('button', { name: 'Alpha Flat' }))
    expect(openDetail).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p1', address: '1 Mill Lane' }))
  })

  it('searches and exports the policies shown', async () => {
    const spy = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    await openInsurance()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))   // the view tab (the company filter's is "All companies")
    fireEvent.change(screen.getByRole('searchbox', { name: /Search policies/ }), { target: { value: 'zed' } })
    expect(screen.queryByText('Alpha block policy')).toBeNull()
    expect(screen.getByText('Beta cover')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))
    const [name, rows] = spy.mock.calls[0]
    expect(name).toMatch(/^insurance-policies-/)
    expect(rows.slice(1).map(r => r[0])).toEqual(['Beta cover'])
    expect(rows[1][9]).toBe(300)
    spy.mockRestore()
  })
})
