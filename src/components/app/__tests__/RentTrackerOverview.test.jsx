import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../lib/ThemeContext'

vi.mock('../../../lib/api', () => ({}))
vi.mock('../../../lib/supabase', () => ({ supabase: {} }))
vi.mock('../../../lib/useWindowSize', () => ({ useIsMobile: () => false }))
vi.mock('../lazyViews', () => ({ ReviewQueuePanel: () => null, MonthEndReviewPanel: () => null, BankConnectionsModal: () => null, BankInboxModal: () => null }))
vi.mock('../../DashboardComponents', () => ({ RentReviewModal: () => null }))
vi.mock('../RentDots', () => ({ RentDots: () => null }))

import { RentTrackerOverview } from '../RentTrackerOverview'

const companies = [{ id: 'c1', name: 'Alpha Ltd', color: '#335577' }, { id: 'c2', name: 'Beta Ltd', color: '#557733' }]
const properties = [
  { id: '1', company_id: 'c1', name: 'Rose Cottage', status: 'rented', rent_pcm: 500 },
  { id: '2', company_id: 'c2', name: 'Mill House', status: 'vacant', rent_pcm: 600, rent_payments: [{ id: 'r', year: 2020, month: 1, status: 'paid', amount: 600 }] },
]
const fmt = n => '£' + Number(n || 0)
const show = (extra = {}) => render(<ThemeProvider><RentTrackerOverview companies={companies} properties={properties} fmt={fmt} openDetail={() => {}} {...extra}/></ThemeProvider>)
const header = name => screen.getByRole('heading', { name }).closest('[role="button"]')

describe('RentTrackerOverview', () => {
  beforeEach(() => { window.localStorage.clear() })

  it('opens every company for a first-time user and remembers a fold', () => {
    const first = show()
    expect(header('Alpha Ltd').getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Rose Cottage')).toBeTruthy()
    fireEvent.click(header('Alpha Ltd'))
    expect(screen.queryByText('Rose Cottage')).toBeNull()
    first.unmount()
    show()
    expect(header('Alpha Ltd').getAttribute('aria-expanded')).toBe('false')
    expect(header('Beta Ltd').getAttribute('aria-expanded')).toBe('true')
  })

  it('collapses and expands all', () => {
    show()
    expect(screen.getByRole('button', { name: 'Expand all' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('Rose Cottage')).toBeNull()
    expect(screen.queryByText('Mill House')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('Rose Cottage')).toBeTruthy()
    expect(screen.getByText('Mill House')).toBeTruthy()
  })

  it('remembers the status and company filters, ignoring companies that no longer exist', () => {
    const first = show()
    fireEvent.click(screen.getByRole('button', { name: 'Beta Ltd' }))
    expect(screen.queryByText('Rose Cottage')).toBeNull()
    first.unmount()
    const second = show()
    expect(screen.queryByText('Rose Cottage')).toBeNull()
    expect(screen.getByText('Mill House')).toBeTruthy()
    second.unmount()
    window.localStorage.setItem('properly.rent.coFilter', JSON.stringify(['gone']))
    window.localStorage.setItem('properly.rent.statusFilter', JSON.stringify('rented'))
    show()
    expect(screen.getByText('Rose Cottage')).toBeTruthy()
    expect(screen.queryByText('Mill House')).toBeNull()
    expect(screen.getByRole('button', { name: 'All companies' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('applies a one-shot arrears preset from the dashboard', () => {
    window.localStorage.setItem('properly.rent.statusFilter', JSON.stringify('vacant'))
    const onPresetUsed = vi.fn()
    show({ preset: { arrearsOnly: true, companyIds: [] }, onPresetUsed })
    expect(screen.getByRole('button', { name: /Arrears/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'All Status' }).getAttribute('aria-pressed')).toBe('true')
    expect(onPresetUsed).toHaveBeenCalled()
  })

  it('offers a CSV export of the listed properties', () => {
    show()
    expect(screen.getByRole('button', { name: 'Export CSV' }).disabled).toBe(false)
  })
})
