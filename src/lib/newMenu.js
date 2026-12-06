// Which "+ New" actions the current user may start. The header menu, the
// mobile drawer and the command palette all offered every action whatever
// the role, so a Viewer (and the Viewer role preview) saw Add property, Log
// expense, Import statement and the rest. Each action now needs the same
// permission key the page behind it checks, on at least one of the user's
// companies; the database's RLS remains the real gate.

import { canDo, previewedRole, READ_ONLY_KEY } from './permissions'

// Action -> the permission key its page checks before writing.
export const NEW_ACTION_PERMISSIONS = Object.freeze({
  'add-property':    'edit_properties',
  'bulk-add':        'edit_properties',
  'import':          'edit_rent',        // StatementImporter's canEditRent
  'import-data':     'edit_rent',        // DataImporter's canEditRent
  'scan-receipt':    'edit_expenses',
  'log-expense':     'edit_expenses',
  'add-compliance':  'edit_compliance',
  'log-maintenance': 'edit_maintenance',
})

// Every action key the menus can offer, in menu order.
export const NEW_MENU_ACTIONS = Object.freeze(['add-property', 'bulk-add', 'add-company', 'import', 'statement-audit', 'import-data', 'scan-receipt', 'log-expense', 'add-compliance', 'log-maintenance'])

// Returns a function: action key -> boolean.
//   - Developer view (devModeActive) may do everything.
//   - A read-only session (impersonating a customer) may start nothing.
//   - Add company creates a company the user would own. Any real member may
//     do that, but a role preview shows the account as a member of it, so
//     only the Admin preview offers it.
//   - Rental statement audit is the user's own register, not company data.
//   - With no companies yet, the property actions stay available so a new
//     account can get started (the property form asks for a company).
export function newMenuPermissions({ permissionsMap, companies, devModeActive = false }) {
  const readOnly = permissionsMap?.[READ_ONLY_KEY] === true
  const preview = previewedRole(permissionsMap)
  const ids = (companies || []).map(c => c?.id).filter(Boolean)
  return (action) => {
    if (devModeActive) return true
    if (readOnly) return false
    if (action === 'add-company') return !preview || preview === 'admin'
    if (action === 'statement-audit') return true
    const key = NEW_ACTION_PERMISSIONS[action]
    if (!key) return false
    if (ids.length === 0) return !preview
    return ids.some(id => canDo(permissionsMap, id, key))
  }
}
