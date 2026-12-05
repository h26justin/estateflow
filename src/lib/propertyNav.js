// Pure helpers for moving around from a property page: the previous / next
// property in the list the Portfolio is showing, the other units in the same
// building, and the external loans linked to a property.
import { buildingKeyFromName, naturalCompare } from './addressUtils'

// The list Previous / Next steps through. `ordered` is the Portfolio's
// filtered + sorted list; when the open property is not in it (opened from
// another page while a Portfolio filter hides it) fall back to every active
// property, plus the open one if it is archived.
export function steppingList(ordered, all, selectedId) {
  const list = Array.isArray(ordered) ? ordered : []
  if (list.some(p => p.id === selectedId)) return list
  return (all || []).filter(p => !p.archived_at || p.id === selectedId)
}

// { prev, next, index, total } for `selectedId` within `list`. No wrap-around:
// prev is null on the first property and next is null on the last, so the
// buttons disable at the ends. index is -1 when the property is not listed.
export function adjacentProperties(list, selectedId) {
  const arr = Array.isArray(list) ? list : []
  const index = arr.findIndex(p => p.id === selectedId)
  if (index < 0) return { prev: null, next: null, index: -1, total: arr.length }
  return { prev: arr[index - 1] || null, next: arr[index + 1] || null, index, total: arr.length }
}

// Other properties in the same building as `selected`: same company and same
// building key (the part of the name after the first comma, normalised).
// Archived units are left out. Natural unit order ("Flat 2" before "Flat 10").
export function otherUnitsInBuilding(properties, selected) {
  const key = buildingKeyFromName(selected?.name)
  if (!key) return []
  return (properties || [])
    .filter(p => p.id !== selected.id && !p.archived_at
      && (p.company_id || null) === (selected.company_id || null)
      && buildingKeyFromName(p.name) === key)
    .sort((a, b) => naturalCompare(a.name || '', b.name || ''))
}

// External loans recorded against a property (external_loans.property_id).
export function loansForProperty(loans, propertyId) {
  if (!propertyId) return []
  return (loans || []).filter(l => l.property_id === propertyId && !l.deleted_at)
}
