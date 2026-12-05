import { useCallback, useMemo } from 'react'
import { usePersistedState } from './usePersistedState'

// A page's company filter is a SET of company ids, held as an array.
// An empty array means "all companies".
//
// Pages may add their own members to the set through CompanyFilter's
// `extraOptions` (Deals' "Unassigned", id ''); pass those ids as `extraIds`.

// Read whatever an older build stored: a single id ('abc'), the word 'all',
// or already an array. Anything else reads as "all".
export function migrateCompanySelection(stored) {
  if (Array.isArray(stored)) return [...new Set(stored.filter(v => typeof v === 'string'))]
  if (typeof stored === 'string') return stored === 'all' ? [] : [stored]
  return []
}

// Drop ids that no longer exist (company deleted, or a different account on
// the same browser), and read "every option ticked" as all ([]). The result
// follows the order the chips are shown in.
export function normaliseCompanySelection(selection, companies, extraIds = []) {
  const sel = new Set(migrateCompanySelection(selection))
  const options = [...(companies || []).map(c => c.id), ...extraIds]
  const kept = options.filter(id => sel.has(id))
  return kept.length === options.length ? [] : kept
}

// As above, but the stored value is left alone while the company list is
// still empty, so a slow first load doesn't wipe the choice.
export function validCompanySelection(selection, companies, extraIds = []) {
  if (!companies || companies.length === 0) return migrateCompanySelection(selection)
  return normaliseCompanySelection(selection, companies, extraIds)
}

// True when a row belonging to `companyId` passes the filter.
export function inCompanySelection(selection, companyId) {
  return !selection || selection.length === 0 || selection.includes(companyId)
}

// The one selected id, or null when none or several are selected. For the
// places that only make sense for a single company (pre-filling a form, a
// company's own settings): they keep that behaviour with exactly one company
// selected and otherwise do what "all" does.
export function soleCompany(selection) {
  return selection && selection.length === 1 ? selection[0] : null
}

// The same, as the 'all' | id value older single-company code paths expect.
export function soleCompanyOrAll(selection) {
  return soleCompany(selection) ?? 'all'
}

// What tapping a chip does: 'all' clears, anything else toggles.
export function toggleCompanySelection(selection, id, companies, extraIds = []) {
  if (id === 'all') return []
  const cur = migrateCompanySelection(selection)
  const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]
  return normaliseCompanySelection(next, companies, extraIds)
}

const storable = v => typeof v === 'string' || Array.isArray(v)
const NO_EXTRA = []

// Returns [selection, setSelection]. Keys: 'properly.<page>.company'.
// setSelection also accepts an old-style single id or 'all'.
export function usePersistedCompanyFilter(key, companies, extraIds = NO_EXTRA) {
  const [stored, setStored] = usePersistedState(key, [], storable)
  const set = useCallback(v => setStored(migrateCompanySelection(v)), [setStored])
  const extraKey = extraIds.join('\u0000')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- extraIds compared by content
  const selection = useMemo(() => validCompanySelection(stored, companies, extraIds), [stored, companies, extraKey])
  return [selection, set]
}
