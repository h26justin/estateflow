import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import ConvertTargetModal from '../ConvertTargetModal'

describe('ConvertTargetModal', () => {
  it('offers to update the matching property, or create a new one anyway', () => {
    const onUpdate = vi.fn(), onCreate = vi.fn()
    const match = { id: 'p1', name: '12 Example Terrace', company_id: 'c1', status: 'purchased', purchase_price: 75000 }
    render(<ThemeProvider><ConvertTargetModal deal={{ name: '12 Example Terrace' }} matches={[match]}
      companies={[{ id: 'c1', name: 'Alpha Ltd' }]} onUpdate={onUpdate} onCreate={onCreate} onCancel={() => {}}/></ThemeProvider>)
    expect(screen.getByText(/Alpha Ltd · purchased · bought £75,000/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update this property' }))
    expect(onUpdate).toHaveBeenCalledWith(match)
    fireEvent.click(screen.getByRole('button', { name: 'Create a new property anyway' }))
    expect(onCreate).toHaveBeenCalled()
  })
})
