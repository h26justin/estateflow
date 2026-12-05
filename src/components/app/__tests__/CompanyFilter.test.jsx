import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import CompanyFilter from '../CompanyFilter'

const T = { gold: '#A85546', goldText: '#9A4B3D', border: '#E6DFD8', text: '#2A343C', muted: '#5A6269' }
const cos = [
  { id: 'a', name: 'Alpha Lettings Ltd', abbr: 'ALP', color: '#336699' },
  { id: 'b', name: 'Beta Homes Ltd', abbr: 'BET' },
  { id: 'c', name: 'Gamma Estates' },
]

const realMatchMedia = window.matchMedia
const realWidth = window.innerWidth
function setWidth(w) {
  window.innerWidth = w
  window.matchMedia = q => {
    const max = Number(/max-width:\s*(\d+)px/.exec(q)?.[1])
    return { matches: w <= max, media: q, addEventListener() {}, removeEventListener() {} }
  }
}
afterEach(() => { window.matchMedia = realMatchMedia; window.innerWidth = realWidth })

describe('CompanyFilter', () => {
  it('shows All companies and one chip per company, marking the selected one', () => {
    render(<CompanyFilter companies={cos} value="b" onChange={() => {}} T={T} />)
    expect(screen.getByRole('group', { name: 'Company' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Alpha Lettings Ltd' })).toHaveAttribute('aria-pressed', 'false')
    const beta = screen.getByRole('button', { name: 'Beta Homes Ltd' })
    expect(beta).toHaveAttribute('aria-pressed', 'true')
    expect(beta).toHaveTextContent('BET')
    expect(beta).toHaveAttribute('title', 'Beta Homes Ltd')
    expect(screen.getByRole('button', { name: 'Gamma Estates' })).toHaveTextContent('Gamma Estates')
    expect(screen.getAllByRole('button')).toHaveLength(4)
  })

  it('reports the picked company id, and "all"', () => {
    const onChange = vi.fn()
    render(<CompanyFilter companies={cos} value="all" onChange={onChange} T={T} />)
    expect(screen.getByRole('button', { name: 'All companies' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Lettings Ltd' }))
    expect(onChange).toHaveBeenLastCalledWith('a')
    fireEvent.click(screen.getByRole('button', { name: 'All companies' }))
    expect(onChange).toHaveBeenLastCalledWith('all')
  })

  it('uses real buttons, so the chips are reachable by keyboard', () => {
    render(<CompanyFilter companies={cos} value="all" onChange={() => {}} T={T} />)
    for (const b of screen.getAllByRole('button')) {
      expect(b.tagName).toBe('BUTTON')
      expect(b).toHaveAttribute('type', 'button')
      expect(b).not.toHaveAttribute('tabindex', '-1')
    }
  })

  it('renders nothing with one company or none', () => {
    const { container, rerender } = render(<CompanyFilter companies={[cos[0]]} value="all" onChange={() => {}} T={T} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<CompanyFilter companies={[]} value="all" onChange={() => {}} T={T} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('keeps the chips on one scrolling row, however many companies there are', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, name: `Company ${i}` }))
    render(<CompanyFilter companies={many} value="all" onChange={() => {}} T={T} />)
    const row = screen.getByRole('button', { name: 'All companies' }).parentElement
    expect(row.style.flexWrap).toBe('nowrap')
    expect(row.style.overflowX).toBe('auto')
  })

  it('gives each chip a 44px touch target on a phone', () => {
    setWidth(390)
    render(<CompanyFilter companies={cos} value="all" onChange={() => {}} T={T} />)
    expect(screen.getByRole('group', { name: 'Company' })).toHaveAttribute('data-company-filter', 'phone')
    for (const b of screen.getAllByRole('button')) expect(b.style.minHeight).toBe('44px')
    expect(screen.getByRole('button', { name: 'All companies' }).parentElement.style.flexWrap).toBe('nowrap')
  })

  it('is compact on a wide screen', () => {
    setWidth(1200)
    render(<CompanyFilter companies={cos} value="all" onChange={() => {}} T={T} />)
    expect(screen.getByRole('group', { name: 'Company' })).toHaveAttribute('data-company-filter', 'wide')
    expect(screen.getByRole('button', { name: 'All companies' }).style.minHeight).toBe('30px')
  })

  it('supports a custom label, extra options and counts', () => {
    const onChange = vi.fn()
    render(<CompanyFilter companies={cos} value="" onChange={onChange} T={T} label="Owner"
      extraOptions={[{ id: '', label: 'Unassigned' }]} counts={{ all: 5, a: 2, b: 0 }} />)
    expect(screen.getByRole('group', { name: 'Owner' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unassigned' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Alpha Lettings Ltd (2)' })).toHaveTextContent('ALP (2)')
    expect(screen.getByRole('button', { name: 'Beta Homes Ltd' })).toHaveTextContent(/^BET$/)
    fireEvent.click(screen.getByRole('button', { name: 'Unassigned' }))
    expect(onChange).toHaveBeenCalledWith('')
  })
})
