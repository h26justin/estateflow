import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ViewAsSwitcher, viewAsMode, viewAsLabel } from '../app/ViewAsSwitcher'

const T = { surface:'#fff', border:'#ddd', card:'#eee', text:'#222', muted:'#555', faint:'#666', goldText:'#9A4B3D' }
const setup = (props = {}) => {
  const fns = { onSelectMode: vi.fn(), onStopImpersonating: vi.fn(), onPickUser: vi.fn() }
  render(<ViewAsSwitcher T={T} devModeActive={false} impersonatingUser={null} {...fns} {...props}/>)
  return fns
}

describe('viewAsMode', () => {
  it('reports the mode in force', () => {
    expect(viewAsMode({ devModeActive: true, impersonatingUser: null })).toBe('developer')
    expect(viewAsMode({ devModeActive: false, impersonatingUser: null })).toBe('regular')
    expect(viewAsMode({ devModeActive: true, impersonatingUser: { email: 'a@b.c' } })).toBe('user')
    expect(viewAsLabel('user', { email: 'a@b.c' })).toBe('a@b.c')
  })
})

describe('ViewAsSwitcher', () => {
  it('opens a menu and switches to developer', () => {
    const fns = setup()
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Regular user/ }))
    expect(screen.getByRole('menuitemradio', { name: /Regular user/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Developer/ }))
    expect(fns.onSelectMode).toHaveBeenCalledWith('developer')
    expect(screen.queryByRole('menu')).toBeNull()
  })
  it('does nothing when the current mode is picked again, and closes on Escape', () => {
    const fns = setup({ devModeActive: true })
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Developer/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Developer/ }))
    expect(fns.onSelectMode).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Developer/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })
  it('offers to stop viewing as a user', () => {
    const fns = setup({ impersonatingUser: { name: 'Sam Tenant', email: 's@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Sam Tenant/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Stop viewing as this user/ }))
    expect(fns.onStopImpersonating).toHaveBeenCalled()
  })
})
