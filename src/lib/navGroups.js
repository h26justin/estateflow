import { useCallback, useState } from 'react'

// Collapsible menu sections (the FortaOS pattern): each section heading in
// the app menu is a button that folds its links away. The page you are on
// always stays visible, even inside a folded section. The choice is kept on
// this device so the menu opens the way it was left.
const KEY = 'properly.nav.closedGroups'

export function parseClosedGroups(raw) {
  try {
    const v = JSON.parse(raw || '[]')
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []
  } catch { return [] }
}

export function toggleClosedGroup(closed, group) {
  return closed.includes(group) ? closed.filter(g => g !== group) : [...closed, group]
}

function read(key) {
  try { return parseClosedGroups(window.localStorage.getItem(key)) } catch { return [] }
}

// Folded groups kept on this device under `key`. Returns
// [closed, toggle(group), setAll(groups)].
export function useClosedGroups(key) {
  const [closed, setClosed] = useState(() => read(key))
  const save = useCallback(next => {
    try { window.localStorage.setItem(key, JSON.stringify(next)) } catch { /* private mode: keep it for this visit only */ }
    return next
  }, [key])
  const toggle = useCallback(group => { setClosed(prev => save(toggleClosedGroup(prev, group))) }, [save])
  const setAll = useCallback(groups => { setClosed(save([...groups])) }, [save])
  return [closed, toggle, setAll]
}

export function useClosedNavGroups() {
  return useClosedGroups(KEY)
}
