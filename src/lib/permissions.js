// Client-side permission helpers shared by App.jsx and the components that
// gate write surfaces (Day Tracker, importers, Team & Access).
//
// The source of truth for what a role may do is ROLE_DEFAULTS in
// src/lib/api/roles.js; the permissions JSONB on a user_company_access row
// overrides individual keys. This module only knows how to READ a loaded
// permissions map and how to describe a member's row as one of the four
// role presets shown in the Team & Access tab.

import { ROLE_DEFAULTS } from './api/roles'

// Read-only session (a platform admin impersonating a customer): the map
// carries `__readOnly: true` and every write action is denied whatever the
// per-company permissions say; only view_* keys are answered from the map.
export const READ_ONLY_KEY = '__readOnly'
export function withReadOnly(permissionsMap) {
  return { ...(permissionsMap || {}), [READ_ONLY_KEY]: true }
}
function isReadOnlyMap(permissionsMap) { return permissionsMap?.[READ_ONLY_KEY] === true }
function isViewKey(permissionKey) { return typeof permissionKey === 'string' && permissionKey.startsWith('view_') }

// Check if the current user can perform an action on a company.
// permissionsMap: { [companyId]: { edit_properties: true, view_financial: false, ... } }
// Fail-CLOSED: if we have no permission record for the company, deny the action.
// The map is loaded together with the user's companies; once it's loaded but
// missing a company entry that means the user is not a collaborator on it.
// (The OWNER of a company gets an implicit allow via `permissionsMap.__owner`
// stamped by the loader. Platform admins bypass canDo entirely at the call
// site via devModeActive.)
export function canDo(permissionsMap, companyId, permissionKey) {
  if (!companyId) return true  // no company context = global / personal action
  if (!permissionsMap) return false  // not loaded yet -> deny by default
  if (isReadOnlyMap(permissionsMap) && !isViewKey(permissionKey)) return false
  if (permissionsMap.__owner?.[companyId]) return true  // owner can do anything
  const perms = permissionsMap[companyId]
  if (!perms) return false  // collaborator row missing -> no access
  return perms[permissionKey] === true
}

// ── Role presets ─────────────────────────────────────────────────────────────
// The DB role column only allows admin | editor | viewer. "Rent Tracker
// Editor" is not a fourth role: it is a viewer whose permissions JSONB grants
// the rent pair. Storing it that way keeps the DB role check unchanged and
// lets has_rent_permission() read `permissions->>'edit_rent'` directly.
export const RENT_EDITOR_OVERRIDES = Object.freeze({ view_rent: true, edit_rent: true })

export const ROLE_OPTIONS = Object.freeze([
  { value: 'viewer',      label: 'Viewer',              hint: 'Read-only across the company' },
  { value: 'rent_editor', label: 'Rent Tracker Editor', hint: 'Read-only, plus can log and edit rent' },
  { value: 'editor',      label: 'Editor',              hint: 'Can add and edit records; no user management' },
  { value: 'admin',       label: 'Admin',               hint: 'Full access, can manage the team' },
])

export const ROLE_OPTION_LABELS = Object.freeze(
  ROLE_OPTIONS.reduce((acc, o) => ({ ...acc, [o.value]: o.label }), { owner: 'Owner' })
)

// Map a user_company_access row to one of the four preset values (or 'owner'
// for a row flagged is_owner, which the UI renders as a locked pill).
// A viewer whose overrides grant edit_rent is the Rent Tracker Editor preset,
// regardless of whatever else the overrides say. Legacy rows with no role
// fall back the same way getEffectivePermissions does: is_admin -> admin,
// otherwise editor.
export function roleFromAccessRow(row) {
  if (!row) return 'viewer'
  if (row.is_owner === true) return 'owner'
  const role = row.role || (row.is_admin ? 'admin' : 'editor')
  const perms = row.permissions || {}
  if (role === 'viewer' && perms.edit_rent === true) return 'rent_editor'
  if (role === 'admin' || role === 'editor' || role === 'viewer') return role
  return 'editor'
}

// The (role, overrides) pair to persist for a chosen preset. Choosing a plain
// role clears any per-key overrides, matching RolePermissionsModal, so a
// member switched from Rent Tracker Editor to Viewer really does lose
// edit_rent. Unknown values throw rather than silently writing 'editor'.
export function roleUpdateFor(option) {
  switch (option) {
    case 'rent_editor': return { role: 'viewer', overrides: { ...RENT_EDITOR_OVERRIDES } }
    case 'viewer':
    case 'editor':
    case 'admin':
      return { role: option, overrides: {} }
    default:
      throw new Error('Unknown role option: ' + option)
  }
}

// True when moving from `fromOption` to `toOption` takes away admin rights,
// which is the one change the Team tab confirms before saving.
export function isAdminDemotion(fromOption, toOption) {
  return fromOption === 'admin' && toOption !== 'admin'
}

// ── Company write / admin (mirrors the server) ──────────────────────────────
// permissionsMap[companyId]._role is stamped by fetchMyPermissionsMap:
// 'developer' | 'owner' | 'admin' | 'editor' | 'viewer' (legacy rows with no
// role resolve to admin / editor via is_admin, as has_company_write does).
// The edge functions are the real gate (has_company_write, plus an owner /
// admin check for connecting Xero); these only decide what the UI offers.
export function companyRole(permissionsMap, companyId, devModeActive = false) {
  if (devModeActive) return 'developer'
  if (!companyId || !permissionsMap) return null
  if (permissionsMap.__owner?.[companyId]) return 'owner'
  return permissionsMap[companyId]?._role || null
}

// has_company_write(): owner / admin / editor (and platform developer).
// Viewers — including the Rent Tracker Editor preset — are read-only.
export function canWriteCompany(permissionsMap, companyId, devModeActive = false) {
  if (isReadOnlyMap(permissionsMap)) return false
  const r = companyRole(permissionsMap, companyId, devModeActive)
  return r === 'developer' || r === 'owner' || r === 'admin' || r === 'editor'
}

// Owner / admin (and platform developer): company-level settings such as
// which Xero organisation the company's books are exported to.
export function canAdminCompany(permissionsMap, companyId, devModeActive = false) {
  if (isReadOnlyMap(permissionsMap)) return false
  const r = companyRole(permissionsMap, companyId, devModeActive)
  return r === 'developer' || r === 'owner' || r === 'admin'
}

// ── Role preview (platform admins, "Viewing as" menu) ───────────────────────
// A platform admin can look at their OWN account as a member with a given
// role would. It is a client-side override of the loaded permissions map and
// nothing else: the database's row-level security is untouched and remains
// the real enforcement. The override can only take away: each key is the
// role's default AND what the admin's real map already allows, so a preview
// never offers something the account could not do anyway.
export const ROLE_PREVIEW_STORAGE_KEY = 'ownproperly_role_preview'
export const ROLE_PREVIEW_KEY = '__rolePreview'
export const ROLE_PREVIEW_OPTIONS = Object.freeze([
  { value: 'admin',       label: 'Admin',               desc: 'Full access, can manage the team' },
  { value: 'editor',      label: 'Editor',              desc: 'Adds and edits records; no financials or team' },
  { value: 'viewer',      label: 'Viewer',              desc: 'Read-only across the company' },
  { value: 'rent_editor', label: 'Rent tracker editor', desc: 'Read-only, plus can log and edit rent' },
])
export function isRolePreviewOption(v) { return ROLE_PREVIEW_OPTIONS.some(o => o.value === v) }
export function rolePreviewLabel(v) { return ROLE_PREVIEW_OPTIONS.find(o => o.value === v)?.label || null }

// The stored preview, or null. Anything that is not one of the four options
// (a hand-edited value, an old key) reads as "no preview".
export function readRolePreview(storage) {
  try {
    const st = storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
    const v = st?.getItem(ROLE_PREVIEW_STORAGE_KEY)
    return isRolePreviewOption(v) ? v : null
  } catch (e) { return null }
}
export function writeRolePreview(v, storage) {
  try {
    const st = storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
    if (isRolePreviewOption(v)) st?.setItem(ROLE_PREVIEW_STORAGE_KEY, v)
    else st?.removeItem(ROLE_PREVIEW_STORAGE_KEY)
  } catch (e) { /* non-fatal */ }
}

// One company's permissions for a previewed role: the role's defaults (the
// Rent tracker editor is a viewer plus the rent pair, as it is stored).
export function rolePreviewPermissions(option) {
  if (!isRolePreviewOption(option)) throw new Error('Unknown role preview: ' + option)
  const { role, overrides } = roleUpdateFor(option)
  return { ...ROLE_DEFAULTS[role], ...overrides, _role: role }
}

const ROLE_RANK = { viewer: 0, editor: 1, admin: 2, owner: 3, developer: 3 }

// The permissions map in force while previewing: every company in the real
// map gets the role's defaults, capped by what the real map allows. There is
// no owner map (so no owner shortcut), and the map is flagged so the few
// checks that do not go through it can tell a preview is on.
export function rolePreviewPermissionsMap(option, realMap) {
  const preset = rolePreviewPermissions(option)
  const real = realMap || {}
  const ids = new Set([
    ...Object.keys(real).filter(k => !k.startsWith('__')),
    ...Object.keys(real.__owner || {}).filter(id => real.__owner[id]),
  ])
  const out = { __owner: {}, [ROLE_PREVIEW_KEY]: option }
  if (isReadOnlyMap(real)) out[READ_ONLY_KEY] = true
  for (const id of ids) {
    const realRole = companyRole(real, id)
    if (!realRole) continue
    const perms = {}
    for (const [key, allowed] of Object.entries(preset)) {
      if (key === '_role') continue
      perms[key] = allowed === true && canDo(real, id, key)
    }
    perms._role = (ROLE_RANK[realRole] ?? 0) < ROLE_RANK[preset._role] ? realRole : preset._role
    out[id] = perms
  }
  return out
}

// The role being previewed, read off a permissions map (null when none).
export function previewedRole(permissionsMap) {
  const v = permissionsMap?.[ROLE_PREVIEW_KEY]
  return isRolePreviewOption(v) ? v : null
}
