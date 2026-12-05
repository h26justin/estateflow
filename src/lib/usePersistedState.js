import { useCallback, useState } from 'react'

// useState that remembers its value on this device (localStorage), so a page
// opens with the filters, sort and folds the user left it with. Values are
// JSON. `validate(v)` (optional) must return true for a stored value to be
// used; anything else falls back to `initial`. Keys: 'properly.<page>.<thing>'.
export function readPersisted(key, initial, validate) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw == null) return initial
    const v = JSON.parse(raw)
    return !validate || validate(v) ? v : initial
  } catch { return initial }
}

export function usePersistedState(key, initial, validate) {
  const [value, setValue] = useState(() => readPersisted(key, initial, validate))
  const set = useCallback(next => {
    setValue(prev => {
      const v = typeof next === 'function' ? next(prev) : next
      try { window.localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode: keep it for this visit only */ }
      return v
    })
  }, [key])
  return [value, set]
}
