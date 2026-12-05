import { useCallback } from 'react'
import { usePersistedState } from './usePersistedState'

// A page's company filter ('all' or a company id), remembered on this device.
//
// validCompanyFilter drops an id that no longer exists (company deleted, or a
// different account on the same browser) back to 'all'. The stored value is
// left alone while the company list is still empty, so a slow first load
// doesn't wipe the choice.
export function validCompanyFilter(value, companies) {
  if (value === 'all' || value == null) return 'all'
  return (companies || []).some(c => c.id === value) ? value : 'all'
}

// Returns [filter, setFilter]. Keys: 'properly.<page>.company'.
export function usePersistedCompanyFilter(key, companies) {
  const [stored, setStored] = usePersistedState(key, 'all', v => typeof v === 'string')
  const set = useCallback(v => setStored(v || 'all'), [setStored])
  return [validCompanyFilter(stored, companies), set]
}
