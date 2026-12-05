// A company filter kept between visits can name a company that has since been
// deleted or that this user can no longer see. Keep only the ids that still
// exist; a filter that ends up naming every company (or none) means "all",
// which is stored as [].
export function keepKnownIds(ids, known) {
  if (!Array.isArray(ids)) return []
  const set = new Set((known || []).map(k => (k && typeof k === 'object' ? k.id : k)))
  const kept = [...new Set(ids)].filter(id => set.has(id))
  return kept.length === set.size ? [] : kept
}

export function sameIds(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i])
}
