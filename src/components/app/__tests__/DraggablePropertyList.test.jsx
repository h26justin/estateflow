import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../lib/ThemeContext'

vi.mock('../../../lib/api', () => ({ updatePropertySortOrder: vi.fn(() => Promise.resolve()) }))
vi.mock('../../../lib/useWindowSize', () => ({ useIsMobile: () => globalThis.__stacked === true }))

import { DraggablePropertyList } from '../DraggablePropertyList'

const co1 = { id: 'c1', name: 'Alpha Ltd', abbr: 'ALP' }
const co2 = { id: 'c2', name: 'Beta Ltd', abbr: 'BET' }
const props = [
  { id: '1', company_id: 'c1', company: co1, name: 'Flat 1, 1 Park Place West', address: '1 Park Place West', status: 'rented', rent_pcm: 500, est_value: 100000 },
  { id: '2', company_id: 'c1', company: co1, name: 'Flat 2, 1 Park Place West', address: '1 Park Place West', status: 'rented', rent_pcm: 600, est_value: 110000 },
  { id: '3', company_id: 'c2', company: co2, name: 'Rose Cottage', address: '9 Lane', status: 'vacant', rent_pcm: 0, est_value: 200000 },
]
const fmt = n => '£' + Number(n || 0).toLocaleString('en-GB')

function show(extra = {}) {
  return render(<ThemeProvider><DraggablePropertyList filtered={props} properties={props} fmt={fmt} openDetail={() => {}}
    calcGrossYield={() => 0} setProperties={() => {}} sortBy="company-name" {...extra}/></ThemeProvider>)
}

describe('DraggablePropertyList', () => {
  beforeEach(() => { window.localStorage.clear(); globalThis.__stacked = false })

  it('shows company subtotals (also when folded) and a grand total', () => {
    show()
    expect(screen.getByText(/£1,100\/mo/)).toBeTruthy()
    const total = screen.getByRole('group', { name: 'Total for the properties shown' })
    expect(within(total).getByText(/3 properties/)).toBeTruthy()
    expect(total.textContent).toContain('£1,100')
    expect(total.textContent).toContain('£410,000')
    fireEvent.click(screen.getByRole('button', { name: /Alpha Ltd/ }))
    expect(screen.queryByText('Flat 1')).toBeNull()
    expect(screen.getByText(/£1,100\/mo/)).toBeTruthy()
  })

  it('folds a building group and remembers it, in the table and the stacked layout', () => {
    const { unmount } = show()
    const b = screen.getByRole('button', { name: /2 units/ })
    expect(b.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(b)
    expect(b.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Flat 1')).toBeNull()
    expect(screen.getByText('Rose Cottage')).toBeTruthy()
    expect(JSON.parse(window.localStorage.getItem('properly.portfolio.closedBuildings'))).toHaveLength(1)
    unmount()
    globalThis.__stacked = true
    show()
    expect(screen.queryByText('Flat 1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /2 units/ }))
    expect(screen.getByText('Flat 1')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Total for the properties shown' }).textContent).toContain('£410,000')
  })

  it('offers tick-boxes only for editable rows and a select-all per table', () => {
    const onToggle = vi.fn(), onToggleMany = vi.fn()
    show({ selection: { selected: ['1'], onToggle, onToggleMany, canSelect: p => p.company_id === 'c1' } })
    expect(screen.getByRole('checkbox', { name: /Select Flat 1,/ }).checked).toBe(true)
    expect(screen.getByRole('checkbox', { name: 'Select Rose Cottage' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Select Flat 2,/ }))
    expect(onToggle).toHaveBeenCalledWith('2')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all Alpha Ltd properties' }))
    expect(onToggleMany).toHaveBeenCalledWith(['1', '2'], true)
  })

  it('has no tick-boxes without a selection prop', () => {
    show()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('renders nothing for rows folded under a company in the stacked layout', () => {
    globalThis.__stacked = true
    const { container } = show()
    const grid = container.querySelector('[role="group"][aria-label="Total for the properties shown"]').parentElement
    const before = grid.children.length
    fireEvent.click(screen.getByRole('button', { name: /Alpha Ltd/ }))
    // Flat 2 (not the heading row) is gone entirely, not left as an empty box.
    expect(grid.children.length).toBe(before - 1)
    expect(screen.getByRole('button', { name: /Alpha Ltd/ }).textContent).toContain('£1,100/mo')
  })

  it('shows card ticks only while selecting, and a tick never opens the property', () => {
    globalThis.__stacked = true
    const openDetail = vi.fn(), onToggle = vi.fn()
    const selection = { selected: ['3'], canSelect: p => p.id !== '2', onToggle, onToggleMany: vi.fn() }
    const { unmount } = show({ selection, openDetail })
    expect(screen.queryByRole('checkbox')).toBeNull()
    unmount()
    show({ selection, selecting: true, openDetail })
    expect(screen.getByRole('checkbox', { name: 'Select Rose Cottage' }).checked).toBe(true)
    expect(screen.getByRole('checkbox', { name: 'Select Flat 2, 1 Park Place West' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Flat 1, 1 Park Place West' }))
    expect(onToggle).toHaveBeenCalledWith('1')
    expect(openDetail).not.toHaveBeenCalled()
  })
})
