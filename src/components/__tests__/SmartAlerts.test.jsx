import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import { HIDDEN_ALERTS_KEY } from '../../lib/alertHides'

// No rows from the server: the alerts under test come from the properties.
vi.mock('../../lib/supabase', () => {
  const q = { select: () => q, is: () => q, not: () => q, neq: () => q, order: () => Promise.resolve({ data: [] }) }
  return { supabase: { from: () => q } }
})

import { SmartAlerts } from '../DashboardComponents'

const props = [
  { id: 'p1', name: 'Flat 1', status: 'vacant', rent_pcm: 500 },
  { id: 'p2', name: 'Flat 2', status: 'vacant', rent_pcm: 600 },
]
const fmt = n => '£' + n
const show = (openDetail = () => {}) => render(<ThemeProvider><SmartAlerts properties={props} companies={[]} fmt={fmt} openDetail={openDetail}/></ThemeProvider>)

describe('SmartAlerts dismiss / snooze', () => {
  beforeEach(() => { window.localStorage.clear() })

  it('dismisses an alert without opening the property, and brings it back', () => {
    const openDetail = vi.fn()
    show(openDetail)
    expect(screen.getByText('Flat 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss: Flat 1/ }))
    expect(openDetail).not.toHaveBeenCalled()
    expect(screen.queryByText('Flat 1')).toBeNull()
    expect(screen.getByText('Flat 2')).toBeTruthy()
    expect(JSON.parse(window.localStorage.getItem(HIDDEN_ALERTS_KEY))).toEqual({ 'vacant:p1': 0 })
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 hidden' }))
    expect(screen.getByText('Flat 1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /hidden/ })).toBeNull()
  })

  it('snoozes for 7 days and stays hidden on the next visit', () => {
    const first = show()
    fireEvent.click(screen.getByRole('button', { name: /^Snooze 7 days: Flat 2/ }))
    const until = JSON.parse(window.localStorage.getItem(HIDDEN_ALERTS_KEY))['vacant:p2']
    expect(until).toBeGreaterThan(Date.now() + 6.9 * 86400000)
    first.unmount()
    show()
    expect(screen.queryByText('Flat 2')).toBeNull()
    expect(screen.getByRole('button', { name: 'Show 1 hidden' })).toBeTruthy()
  })

  it('shows an alert again once its snooze has run out', () => {
    window.localStorage.setItem(HIDDEN_ALERTS_KEY, JSON.stringify({ 'vacant:p1': Date.now() - 1000 }))
    show()
    expect(screen.getByText('Flat 1')).toBeTruthy()
    expect(JSON.parse(window.localStorage.getItem(HIDDEN_ALERTS_KEY))).toEqual({})
  })
})
