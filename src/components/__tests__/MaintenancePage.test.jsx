import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import * as api from '../../lib/api'
import MaintenancePage from '../maintenance/MaintenancePage'
import { PropertyStepper, BuildingUnitsCard, PropertyLoansCard } from '../app/PropertyPageExtras'

vi.mock('../../lib/api', () => ({
  fetchAllMaintenanceJobs: vi.fn(async () => []),
  fetchExternalLoans: vi.fn(async () => []),
}))

const companies = [{ id: 'c1', name: 'Alpha Ltd' }, { id: 'c2', name: 'Beta Ltd' }]
const properties = [
  { id: 'p1', name: 'Flat 1, Elm House', company_id: 'c1', company: { name: 'Alpha Ltd' }, status: 'let' },
  { id: 'p2', name: 'Flat 2, Elm House', company_id: 'c1', company: { name: 'Alpha Ltd' }, status: 'let' },
  { id: 'p3', name: '13 Lumley Street', company_id: 'c2', company: { name: 'Beta Ltd' }, status: 'let' },
]
const jobs = [
  { id: 'j1', property_id: 'p1', title: 'Leaking tap', priority: 'medium', status: 'open', contractor: 'Bob Smith' },
  { id: 'j2', property_id: 'p3', title: 'No heating', priority: 'urgent', status: 'open' },
  { id: 'j3', property_id: 'p3', title: 'Roof tile', priority: 'high', status: 'complete' },
]
const T = new Proxy({}, { get: () => '#333333' })

beforeEach(() => { window.localStorage.clear(); vi.clearAllMocks() })

describe('MaintenancePage', () => {
  function renderPage(props = {}) {
    const openDetail = vi.fn()
    render(<ThemeProvider><MaintenancePage user={{ id: 'u1' }} companies={companies} properties={properties} companySettings={{}} openDetail={openDetail} showToast={vi.fn()} {...props} /></ThemeProvider>)
    return openDetail
  }

  it('lists open jobs by default, scoped to the visible properties, and links to the property tab', async () => {
    api.fetchAllMaintenanceJobs.mockResolvedValueOnce(jobs)
    const openDetail = renderPage()
    expect(await screen.findByText('Leaking tap')).toBeInTheDocument()
    expect(api.fetchAllMaintenanceJobs).toHaveBeenCalledWith('u1', { propertyIds: ['p1', 'p2', 'p3'] })
    expect(screen.queryByText('Roof tile')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('No heating'))
    expect(openDetail).toHaveBeenCalledWith(properties[2], 'maintenance')
  })

  it('switches between Urgent and All, and searches', async () => {
    api.fetchAllMaintenanceJobs.mockResolvedValueOnce(jobs)
    renderPage()
    await screen.findByText('Leaking tap')
    fireEvent.click(screen.getByRole('button', { name: /^Urgent/ }))
    expect(screen.queryByText('Leaking tap')).not.toBeInTheDocument()
    expect(screen.getByText('No heating')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: 'Show jobs' })).getByRole('button', { name: /^All/ }))
    expect(screen.getByText('Roof tile')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search maintenance jobs'), { target: { value: 'bob' } })
    expect(screen.queryByText('Roof tile')).not.toBeInTheDocument()
    expect(screen.getByText('Leaking tap')).toBeInTheDocument()
  })

  it('leaves out companies with Maintenance switched off', async () => {
    api.fetchAllMaintenanceJobs.mockResolvedValueOnce([])
    renderPage({ companySettings: { c2: { feature_maintenance: false } } })
    expect(await screen.findByText('No maintenance jobs logged yet')).toBeInTheDocument()
    expect(api.fetchAllMaintenanceJobs).toHaveBeenCalledWith('u1', { propertyIds: ['p1', 'p2'] })
  })

  describe('on a phone', () => {
    const realMatchMedia = window.matchMedia
    const realWidth = window.innerWidth
    beforeEach(() => {
      window.innerWidth = 375
      window.matchMedia = q => {
        const max = Number(/max-width:\s*(\d+)px/.exec(q)?.[1])
        return { matches: 375 <= max, media: q, addEventListener() {}, removeEventListener() {} }
      }
    })
    afterEach(() => { window.matchMedia = realMatchMedia; window.innerWidth = realWidth })

    it('shows one card per job instead of the table, with the same details and link', async () => {
      api.fetchAllMaintenanceJobs.mockResolvedValueOnce(jobs)
      const openDetail = renderPage()
      expect(await screen.findByText('Leaking tap')).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      const card = screen.getByText('Leaking tap').closest('li')
      expect(within(card).getByText('medium')).toBeInTheDocument()
      expect(within(card).getByText('Open')).toBeInTheDocument()
      expect(within(card).getByText('Bob Smith')).toBeInTheDocument()
      expect(within(card).getByText('Contractor')).toBeInTheDocument()
      expect(within(card).getByText('Cost')).toBeInTheDocument()
      fireEvent.click(screen.getByText('No heating'))
      expect(openDetail).toHaveBeenCalledWith(properties[2], 'maintenance')
      // Grouped by property: the group heading opens the property too.
      fireEvent.click(screen.getByRole('button', { name: 'Open maintenance for Flat 1, Elm House' }))
      expect(openDetail).toHaveBeenCalledWith(properties[0], 'maintenance')
    })
  })

  it('keeps the table on a wide screen', async () => {
    api.fetchAllMaintenanceJobs.mockResolvedValueOnce(jobs)
    renderPage()
    await screen.findByText('Leaking tap')
    expect(screen.getByRole('table')).toBeInTheDocument()
  })
})

describe('property page extras', () => {
  it('steps to the previous and next property and disables at the ends', () => {
    const onStep = vi.fn()
    const { rerender } = render(<PropertyStepper ordered={properties} properties={properties} selected={properties[0]} onStep={onStep} T={T} />)
    expect(screen.getByRole('button', { name: /Previous property/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next property: Flat 2, Elm House' }))
    expect(onStep).toHaveBeenCalledWith(properties[1])
    rerender(<PropertyStepper ordered={properties} properties={properties} selected={properties[2]} onStep={onStep} T={T} />)
    expect(screen.getByRole('button', { name: /Next property/ })).toBeDisabled()
    expect(screen.getByText('3 of 3')).toBeInTheDocument()
  })

  it('lists the other units in the building and nothing for a standalone property', () => {
    const onOpen = vi.fn()
    const { container, rerender } = render(<BuildingUnitsCard properties={properties} selected={properties[0]} onOpen={onOpen} T={T} />)
    fireEvent.click(screen.getByRole('button', { name: /Flat 2, Elm House/ }))
    expect(onOpen).toHaveBeenCalledWith(properties[1])
    rerender(<BuildingUnitsCard properties={properties} selected={properties[2]} onOpen={onOpen} T={T} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows loans linked to the property with a link to the loan', async () => {
    api.fetchExternalLoans.mockResolvedValueOnce([
      { id: 'L1', property_id: 'p1', lender_name: 'A Private Lender', principal: 50000, received_date: '2099-01-15', term_months: 24, annual_rate: 8, repayment_type: 'repayment', external_loan_payments: [] },
      { id: 'L2', property_id: 'p2', lender_name: 'Someone Else', principal: 1000, received_date: '2099-01-15', term_months: 12, annual_rate: 5, repayment_type: 'repayment', external_loan_payments: [] },
    ])
    render(<PropertyLoansCard propertyId="p1" T={T} />)
    const link = await screen.findByRole('link', { name: /A Private Lender/ })
    expect(link).toHaveAttribute('href', '#/loans/L1')
    expect(screen.queryByText('Someone Else')).not.toBeInTheDocument()
  })
})
