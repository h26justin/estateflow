import { describe, it, expect, vi, beforeEach } from 'vitest'

// The four problems found in live testing on 5 Dec 2026:
//   1. Trash would not load (three tables have no deleted_by column).
//   2. The demo account's insurance policies were counted in the totals.
//   3. The demo account's contractors filled the directory and suggestions.
//   4. The Viewer role preview still offered every "+ New" action.

const mock = vi.hoisted(() => {
  const m = { calls: [] }
  m.builder = (table) => {
    const st = { table, op: 'select', select: null, payload: null }
    const q = {}
    q.select = (s) => { if (st.op === 'select') st.select = s; return q }
    q.update = (p) => { st.op = 'update'; st.payload = p; return q }
    q.delete = () => { st.op = 'delete'; return q }
    for (const f of ['in', 'eq', 'not', 'lt', 'order']) q[f] = () => q
    q.then = (res, rej) => { m.calls.push(st); return Promise.resolve({ data: [], error: null }).then(res, rej) }
    return q
  }
  return m
})
vi.mock('../supabase', () => ({
  supabase: { from: (t) => mock.builder(t), storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) } },
}))
vi.mock('../api/access', () => ({ fetchAccessibleCompanyIds: async () => ['co1'] }))
vi.mock('../api/audit', () => ({ logAction: vi.fn() }))

import { fetchAllDeleted, restoreEntity, restoreFields, TABLES_WITHOUT_DELETED_BY } from '../api/trash'
import { scopeToCompanies, policiesForCompanies, contractorsForCompanies, contractorCompanyIds } from '../companyScope'
import { newMenuPermissions, NEW_ACTION_PERMISSIONS, NEW_MENU_ACTIONS } from '../newMenu'
import { rolePreviewPermissionsMap, withReadOnly } from '../permissions'

beforeEach(() => { mock.calls.length = 0 })

describe('Trash', () => {
  it('never selects deleted_by from a table that does not have it', async () => {
    await fetchAllDeleted('u1')
    const listed = mock.calls.filter(c => c.op === 'select' && c.select?.includes('deleted_at'))
    for (const t of TABLES_WITHOUT_DELETED_BY) {
      const call = listed.find(c => c.table === t)
      expect(call, t).toBeTruthy()
      expect(call.select).not.toMatch(/deleted_by/)
    }
    // Tables that have the column still report who deleted the row.
    expect(listed.find(c => c.table === 'properties').select).toMatch(/deleted_by/)
  })

  it('restores without writing deleted_by where the column is missing', async () => {
    expect(restoreFields('maintenance_jobs')).toEqual({ deleted_at: null })
    expect(restoreFields('properties')).toEqual({ deleted_at: null, deleted_by: null })
    await restoreEntity('compliance_items', 'x1')
    await restoreEntity('deals', 'd1')
    const updates = mock.calls.filter(c => c.op === 'update')
    expect(updates.map(u => [u.table, u.payload])).toEqual([
      ['compliance_items', { deleted_at: null }],
      ['deals', { deleted_at: null, deleted_by: null }],
    ])
  })
})

describe('company scoping', () => {
  const mine = [{ id: 'co1' }, { id: 'co2' }]
  const policies = [
    { id: 'p1', company_id: 'co1' },
    { id: 'p2', company_id: 'demo' },
    { id: 'p3', company_id: null, user_id: 'u1' },
    { id: 'p4', company_id: null, user_id: 'someone-else' },
  ]

  it('keeps only policies of the companies in view', () => {
    expect(policiesForCompanies(policies, mine, 'u1').map(p => p.id)).toEqual(['p1', 'p3'])
  })

  it('accepts company ids as well as company objects, and tolerates empty input', () => {
    expect(scopeToCompanies(policies, ['co1'], null).map(p => p.id)).toEqual(['p1'])
    expect(scopeToCompanies(null, mine, 'u1')).toEqual([])
    expect(scopeToCompanies([null, ...policies], [], 'u1').map(p => p.id)).toEqual(['p3'])
  })

  it('keeps a contractor linked to any company in view', () => {
    const contractors = [
      { id: 'c1', company_ids_json: JSON.stringify(['demo', 'co2']) },
      { id: 'c2', company_ids_json: JSON.stringify(['demo']) },
      { id: 'c3', company_id: 'co1' },
      { id: 'c4', company_ids_json: 'not json', company_id: 'demo' },
      { id: 'c5', user_id: 'u1' },
    ]
    expect(contractorsForCompanies(contractors, mine, 'u1').map(c => c.id)).toEqual(['c1', 'c3', 'c5'])
    expect(contractorCompanyIds({ company_ids_json: '[null,"a"]' })).toEqual(['a'])
  })
})

describe('"+ New" menu permissions', () => {
  const companies = [{ id: 'co1' }]
  const ownerMap = { __owner: { co1: true } }
  const allActions = [...Object.keys(NEW_ACTION_PERMISSIONS), 'add-company', 'statement-audit']

  it('offers everything to the owner and in Developer view', () => {
    const owner = newMenuPermissions({ permissionsMap: ownerMap, companies })
    const dev = newMenuPermissions({ permissionsMap: null, companies, devModeActive: true })
    for (const a of allActions) { expect(owner(a), a).toBe(true); expect(dev(a), a).toBe(true) }
  })

  it('offers a Viewer preview only the statement audit register', () => {
    const can = newMenuPermissions({ permissionsMap: rolePreviewPermissionsMap('viewer', ownerMap), companies })
    expect(allActions.filter(can)).toEqual(['statement-audit'])
  })

  it('offers the Rent tracker editor preview the rent imports only', () => {
    const can = newMenuPermissions({ permissionsMap: rolePreviewPermissionsMap('rent_editor', ownerMap), companies })
    expect(allActions.filter(can).sort()).toEqual(['import', 'import-data', 'statement-audit'])
  })

  it('offers Add company in the Admin preview only', () => {
    expect(newMenuPermissions({ permissionsMap: rolePreviewPermissionsMap('admin', ownerMap), companies })('add-company')).toBe(true)
  })

  it('lists every action the permission rules know', () => {
    expect([...NEW_MENU_ACTIONS].sort()).toEqual([...allActions].sort())
  })

  it('gives an Editor preview the record actions but not Add company', () => {
    const can = newMenuPermissions({ permissionsMap: rolePreviewPermissionsMap('editor', ownerMap), companies })
    expect(can('add-property')).toBe(true)
    expect(can('log-expense')).toBe(true)
    expect(can('add-company')).toBe(false)
  })

  it('follows per-company permissions for a real member', () => {
    const map = { co1: { edit_maintenance: true }, co2: { edit_properties: true } }
    const can = newMenuPermissions({ permissionsMap: map, companies: [{ id: 'co1' }, { id: 'co2' }] })
    expect(can('log-maintenance')).toBe(true)
    expect(can('add-property')).toBe(true)
    expect(can('log-expense')).toBe(false)
    expect(can('add-company')).toBe(true)
  })

  it('offers nothing in a read-only session', () => {
    const can = newMenuPermissions({ permissionsMap: withReadOnly(ownerMap), companies })
    expect(allActions.filter(can)).toEqual([])
  })

  it('lets a brand-new account with no companies get started', () => {
    const can = newMenuPermissions({ permissionsMap: {}, companies: [] })
    expect(can('add-company')).toBe(true)
    expect(can('add-property')).toBe(true)
    expect(can('unknown-action')).toBe(false)
  })
})
