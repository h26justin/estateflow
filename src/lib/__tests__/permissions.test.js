import { describe, it, expect } from 'vitest'
import {
  canDo, roleFromAccessRow, roleUpdateFor, isAdminDemotion, withReadOnly, canWriteCompany, canAdminCompany,
  ROLE_OPTIONS, ROLE_OPTION_LABELS, RENT_EDITOR_OVERRIDES,
} from '../permissions'

describe('canDo', () => {
  const map = {
    __owner: { 'co-owned': true },
    'co-editor': { edit_rent: true, view_rent: true, manage_users: false },
    'co-viewer': { edit_rent: false, view_rent: true },
  }

  it('allows actions with no company context', () => {
    expect(canDo(map, null, 'edit_rent')).toBe(true)
    expect(canDo(null, undefined, 'edit_rent')).toBe(true)
  })

  it('denies everything until the map is loaded', () => {
    expect(canDo(null, 'co-editor', 'edit_rent')).toBe(false)
    expect(canDo(undefined, 'co-editor', 'edit_rent')).toBe(false)
  })

  it('grants the owner everything via the __owner stamp', () => {
    expect(canDo(map, 'co-owned', 'edit_rent')).toBe(true)
    expect(canDo(map, 'co-owned', 'delete_company')).toBe(true)
  })

  it('reads the effective key for a collaborator and fails closed otherwise', () => {
    expect(canDo(map, 'co-editor', 'edit_rent')).toBe(true)
    expect(canDo(map, 'co-editor', 'manage_users')).toBe(false)
    expect(canDo(map, 'co-editor', 'not_a_key')).toBe(false)
    expect(canDo(map, 'co-viewer', 'edit_rent')).toBe(false)
    expect(canDo(map, 'co-unknown', 'view_rent')).toBe(false)
  })
})

describe('roleFromAccessRow', () => {
  it('maps the three stored roles straight through', () => {
    expect(roleFromAccessRow({ role: 'admin' })).toBe('admin')
    expect(roleFromAccessRow({ role: 'editor' })).toBe('editor')
    expect(roleFromAccessRow({ role: 'viewer' })).toBe('viewer')
  })

  it('recognises the Rent Tracker Editor preset (viewer + edit_rent override)', () => {
    expect(roleFromAccessRow({ role: 'viewer', permissions: { view_rent: true, edit_rent: true } })).toBe('rent_editor')
    expect(roleFromAccessRow({ role: 'viewer', permissions: { edit_rent: true } })).toBe('rent_editor')
  })

  it('does not call an editor or admin with edit_rent a rent editor', () => {
    expect(roleFromAccessRow({ role: 'editor', permissions: { edit_rent: true } })).toBe('editor')
    expect(roleFromAccessRow({ role: 'admin', permissions: { edit_rent: true } })).toBe('admin')
  })

  it('treats a viewer with edit_rent explicitly false, or absent, as a plain viewer', () => {
    expect(roleFromAccessRow({ role: 'viewer', permissions: { edit_rent: false } })).toBe('viewer')
    expect(roleFromAccessRow({ role: 'viewer', permissions: null })).toBe('viewer')
    expect(roleFromAccessRow({ role: 'viewer' })).toBe('viewer')
  })

  it('falls back like getEffectivePermissions for legacy rows without a role', () => {
    expect(roleFromAccessRow({ role: null, is_admin: true })).toBe('admin')
    expect(roleFromAccessRow({ role: null, is_admin: false })).toBe('editor')
    expect(roleFromAccessRow({})).toBe('editor')
  })

  it('flags an is_owner row as owner and a missing row as viewer', () => {
    expect(roleFromAccessRow({ role: 'admin', is_owner: true })).toBe('owner')
    expect(roleFromAccessRow(null)).toBe('viewer')
    expect(roleFromAccessRow(undefined)).toBe('viewer')
  })

  it('never returns a value outside the labelled set', () => {
    expect(roleFromAccessRow({ role: 'superuser' })).toBe('editor')
    for (const v of ['admin', 'editor', 'viewer', 'rent_editor', 'owner']) {
      expect(ROLE_OPTION_LABELS[v]).toBeTruthy()
    }
  })
})

describe('roleUpdateFor', () => {
  it('persists Rent Tracker Editor as viewer plus the rent override pair', () => {
    expect(roleUpdateFor('rent_editor')).toEqual({ role: 'viewer', overrides: { view_rent: true, edit_rent: true } })
    expect(roleUpdateFor('rent_editor').overrides).toEqual(RENT_EDITOR_OVERRIDES)
  })

  it('returns a fresh overrides object each time so callers cannot mutate the preset', () => {
    const a = roleUpdateFor('rent_editor')
    a.overrides.edit_rent = false
    expect(roleUpdateFor('rent_editor').overrides.edit_rent).toBe(true)
    expect(RENT_EDITOR_OVERRIDES.edit_rent).toBe(true)
  })

  it('clears overrides for the plain roles', () => {
    expect(roleUpdateFor('viewer')).toEqual({ role: 'viewer', overrides: {} })
    expect(roleUpdateFor('editor')).toEqual({ role: 'editor', overrides: {} })
    expect(roleUpdateFor('admin')).toEqual({ role: 'admin', overrides: {} })
  })

  it('rejects unknown options instead of guessing', () => {
    expect(() => roleUpdateFor('owner')).toThrow(/Unknown role option/)
    expect(() => roleUpdateFor('')).toThrow()
  })

  it('round-trips every selectable option through roleFromAccessRow', () => {
    for (const o of ROLE_OPTIONS) {
      const { role, overrides } = roleUpdateFor(o.value)
      expect(roleFromAccessRow({ role, permissions: overrides })).toBe(o.value)
    }
  })
})

describe('isAdminDemotion', () => {
  it('is true only when leaving admin', () => {
    expect(isAdminDemotion('admin', 'editor')).toBe(true)
    expect(isAdminDemotion('admin', 'rent_editor')).toBe(true)
    expect(isAdminDemotion('admin', 'admin')).toBe(false)
    expect(isAdminDemotion('editor', 'viewer')).toBe(false)
    expect(isAdminDemotion('viewer', 'admin')).toBe(false)
  })
})

describe('read-only flag (impersonation)', () => {
  const base = { __owner: { own: true }, c1: { _role: 'admin', view_rent: true, edit_rent: true, edit_properties: true } }
  const ro = withReadOnly(base)

  it('denies every write action, even for an owner or admin', () => {
    expect(canDo(ro, 'c1', 'edit_rent')).toBe(false)
    expect(canDo(ro, 'c1', 'edit_properties')).toBe(false)
    expect(canDo(ro, 'own', 'manage_users')).toBe(false)
    expect(canWriteCompany(ro, 'c1')).toBe(false)
    expect(canWriteCompany(ro, 'own')).toBe(false)
    expect(canAdminCompany(ro, 'c1')).toBe(false)
  })

  it('still answers view keys from the map', () => {
    expect(canDo(ro, 'c1', 'view_rent')).toBe(true)
    expect(canDo(ro, 'c1', 'view_financial')).toBe(false)
    expect(canDo(ro, 'own', 'view_financial')).toBe(true)
  })

  it('leaves the normal map behaviour unchanged without the flag', () => {
    expect(canDo(base, 'c1', 'edit_rent')).toBe(true)
    expect(canWriteCompany(base, 'c1')).toBe(true)
    expect(canAdminCompany(base, 'own')).toBe(true)
    expect(base.__readOnly).toBeUndefined()   // withReadOnly does not mutate
  })
})

import {
  rolePreviewPermissions, rolePreviewPermissionsMap, previewedRole, readRolePreview, writeRolePreview,
  ROLE_PREVIEW_OPTIONS, ROLE_PREVIEW_STORAGE_KEY, companyRole,
} from '../permissions'
import { ROLE_DEFAULTS } from '../api/roles'

describe('role preview', () => {
  const real = {
    __owner: { owned: true },
    owned: { ...ROLE_DEFAULTS.owner, _role: 'owner' },
    viewerCo: { ...ROLE_DEFAULTS.viewer, _role: 'viewer' },
    editorCo: { ...ROLE_DEFAULTS.editor, _role: 'editor' },
  }
  it('offers the four roles', () => {
    expect(ROLE_PREVIEW_OPTIONS.map(o => o.value)).toEqual(['admin', 'editor', 'viewer', 'rent_editor'])
  })
  it('maps a role to its default permissions', () => {
    expect(rolePreviewPermissions('viewer')).toEqual({ ...ROLE_DEFAULTS.viewer, _role: 'viewer' })
    expect(rolePreviewPermissions('admin')).toEqual({ ...ROLE_DEFAULTS.admin, _role: 'admin' })
    const rent = rolePreviewPermissions('rent_editor')
    expect(rent._role).toBe('viewer')
    expect(rent.edit_rent).toBe(true)
    expect(rent.edit_properties).toBe(false)
    expect(() => rolePreviewPermissions('owner')).toThrow()
    expect(() => rolePreviewPermissions('developer')).toThrow()
  })
  it('replaces the map for every company and drops the owner shortcut', () => {
    const m = rolePreviewPermissionsMap('viewer', real)
    expect(previewedRole(m)).toBe('viewer')
    expect(previewedRole(real)).toBeNull()
    expect(m.__owner).toEqual({})
    for (const id of ['owned', 'viewerCo', 'editorCo']) {
      expect(canDo(m, id, 'view_rent')).toBe(true)
      expect(canDo(m, id, 'edit_rent')).toBe(false)
      expect(canDo(m, id, 'view_financial')).toBe(false)
      expect(canWriteCompany(m, id)).toBe(false)
      expect(canAdminCompany(m, id)).toBe(false)
    }
    expect(companyRole(m, 'owned')).toBe('viewer')
    expect(canDo(m, 'unknown', 'view_rent')).toBe(false)
  })
  it('previews editor, admin and rent tracker editor on an owned company', () => {
    const e = rolePreviewPermissionsMap('editor', real)
    expect(canDo(e, 'owned', 'edit_properties')).toBe(true)
    expect(canDo(e, 'owned', 'view_financial')).toBe(false)
    expect(canDo(e, 'owned', 'manage_users')).toBe(false)
    expect(canWriteCompany(e, 'owned')).toBe(true)
    expect(canAdminCompany(e, 'owned')).toBe(false)
    const a = rolePreviewPermissionsMap('admin', real)
    expect(canDo(a, 'owned', 'manage_users')).toBe(true)
    expect(canDo(a, 'owned', 'access_billing')).toBe(false)
    expect(canDo(a, 'owned', 'delete_company')).toBe(false)
    expect(canAdminCompany(a, 'owned')).toBe(true)
    const r = rolePreviewPermissionsMap('rent_editor', real)
    expect(canDo(r, 'owned', 'edit_rent')).toBe(true)
    expect(canDo(r, 'owned', 'edit_tenancies')).toBe(false)
    expect(canWriteCompany(r, 'owned')).toBe(false)
  })
  it('never adds to what the real map allows', () => {
    for (const { value } of ROLE_PREVIEW_OPTIONS) {
      const m = rolePreviewPermissionsMap(value, real)
      for (const id of ['owned', 'viewerCo', 'editorCo', 'unknown']) {
        for (const key of Object.keys(ROLE_DEFAULTS.owner)) {
          if (canDo(m, id, key)) expect(canDo(real, id, key)).toBe(true)
        }
        if (canWriteCompany(m, id)) expect(canWriteCompany(real, id)).toBe(true)
        if (canAdminCompany(m, id)) expect(canAdminCompany(real, id)).toBe(true)
      }
    }
    // Admin preview on a company where the account is only a viewer stays a viewer.
    const a = rolePreviewPermissionsMap('admin', real)
    expect(canDo(a, 'viewerCo', 'edit_properties')).toBe(false)
    expect(companyRole(a, 'viewerCo')).toBe('viewer')
    expect(companyRole(a, 'editorCo')).toBe('editor')
  })
  it('keeps a read-only session read-only and copes with an empty map', () => {
    const m = rolePreviewPermissionsMap('admin', withReadOnly(real))
    expect(canDo(m, 'owned', 'edit_rent')).toBe(false)
    expect(canWriteCompany(m, 'owned')).toBe(false)
    expect(rolePreviewPermissionsMap('viewer', null).__owner).toEqual({})
    expect(() => rolePreviewPermissionsMap('owner', real)).toThrow()
  })
  it('stores only a known role', () => {
    const data = {}
    const st = { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v }, removeItem: k => { delete data[k] } }
    expect(readRolePreview(st)).toBeNull()
    writeRolePreview('editor', st)
    expect(data[ROLE_PREVIEW_STORAGE_KEY]).toBe('editor')
    expect(readRolePreview(st)).toBe('editor')
    data[ROLE_PREVIEW_STORAGE_KEY] = 'owner'
    expect(readRolePreview(st)).toBeNull()
    writeRolePreview(null, st)
    expect(ROLE_PREVIEW_STORAGE_KEY in data).toBe(false)
    expect(readRolePreview({ getItem: () => { throw new Error('blocked') } })).toBeNull()
  })
})
