import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ViewAsSwitcher, viewAsMode, viewAsLabel } from '../app/ViewAsSwitcher'

const T = { surface:'#fff', border:'#ddd', card:'#eee', text:'#222', muted:'#555', faint:'#666', goldText:'#9A4B3D' }
const setup = (props = {}) => {
  const fns = { onSelectMode: vi.fn(), onStopImpersonating: vi.fn(), onPickUser: vi.fn(), onPreviewRole: vi.fn(), onStopPreview: vi.fn() }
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
  it('previews a role and says so on the button', () => {
    const fns = setup()
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Regular user/ }))
    expect(screen.getByText('Preview a role')).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /Stop previewing/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Rent tracker editor/ }))
    expect(fns.onPreviewRole).toHaveBeenCalledWith('rent_editor')
    expect(screen.queryByRole('menu')).toBeNull()
  })
  it('shows the previewed role in the accent colour and offers to stop', () => {
    const fns = setup({ rolePreview: 'viewer' })
    const btn = screen.getByRole('button', { name: /Viewing as Viewer \(preview\)/ })
    expect(screen.getByText('Viewer (preview)').style.color).toBe('rgb(154, 75, 61)')
    fireEvent.click(btn)
    expect(screen.getByRole('menuitemradio', { name: /^Viewer/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('menuitemradio', { name: /Regular user/ }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Viewer/ }))
    expect(fns.onPreviewRole).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Viewer/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Stop previewing/ }))
    expect(fns.onStopPreview).toHaveBeenCalled()
  })
  it('leaves the role preview out when it is not wired, and ignores an unknown role', () => {
    render(<ViewAsSwitcher T={T} devModeActive={false} impersonatingUser={null} rolePreview="superuser" onSelectMode={vi.fn()} onStopImpersonating={vi.fn()} onPickUser={vi.fn()}/>)
    fireEvent.click(screen.getByRole('button', { name: /Viewing as Regular user/ }))
    expect(screen.queryByText('Preview a role')).toBeNull()
  })
})

describe('viewAsMode with a role preview', () => {
  it('reports the role, unless a user is being viewed', () => {
    expect(viewAsMode({ devModeActive: false, impersonatingUser: null, rolePreview: 'editor' })).toBe('role')
    expect(viewAsMode({ devModeActive: false, impersonatingUser: { email: 'a@b.c' }, rolePreview: 'editor' })).toBe('user')
    expect(viewAsMode({ devModeActive: true, impersonatingUser: null, rolePreview: 'nonsense' })).toBe('developer')
    expect(viewAsLabel('role', null, 'rent_editor')).toBe('Rent tracker editor (preview)')
  })
})
