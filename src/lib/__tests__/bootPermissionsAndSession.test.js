import { describe, it, expect, vi } from 'vitest'

const auth = {
  getSession: vi.fn(),
  getUser: vi.fn(),
}
vi.mock('../supabase', () => ({ supabase: { auth, from: () => { throw new Error('no queries expected') } } }))

const { buildPermissionsMap } = await import('../api/featureFlags')
const { ROLE_DEFAULTS } = await import('../api/roles')
const { sessionUser } = await import('../api/_shared')

describe('buildPermissionsMap (boot builds permissions from rows it already has)', () => {
  it('gives owners the owner preset and access rows their role, owner wins', () => {
    const map = buildPermissionsMap({
      ownedIds: ['c1'],
      accessRows: [
        { company_id: 'c1', role: 'viewer' },
        { company_id: 'c2', role: 'viewer', permissions: { edit_rent: true } },
        { company_id: 'c3', is_admin: true },
      ],
    })
    expect(map.c1).toEqual({ ...ROLE_DEFAULTS.owner, _role: 'owner' })
    expect(map.c2).toEqual({ ...ROLE_DEFAULTS.viewer, edit_rent: true, _role: 'viewer' })
    expect(map.c3._role).toBe('admin')
  })

  it('developer mode grants the owner preset on every visible company', () => {
    const map = buildPermissionsMap({ isDeveloper: true, companyIds: ['a', 'b'], ownedIds: ['x'] })
    expect(Object.keys(map)).toEqual(['a', 'b'])
    expect(map.a).toEqual({ ...ROLE_DEFAULTS.owner, _role: 'developer' })
  })
})

describe('sessionUser (no auth round trip when a session is cached)', () => {
  it('reads the cached session without calling getUser', async () => {
    auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
    auth.getUser.mockClear()
    expect((await sessionUser()).id).toBe('u1')
    expect(auth.getUser).not.toHaveBeenCalled()
  })

  it('falls back to getUser when there is no cached session', async () => {
    auth.getSession.mockResolvedValueOnce({ data: { session: null } })
    auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'u2' } } })
    expect((await sessionUser()).id).toBe('u2')
  })
})
