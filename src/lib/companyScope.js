// Keep only the rows that belong to the companies the current view shows.
//
// Some lists (insurance policies, the contractors directory) are fetched with
// no company filter and rely on RLS to scope them. That is right for a
// customer, but a platform admin can read every account's rows, so in
// "Regular user" view the demo account's policies were counted in the
// insurance totals and its contractors filled the directory. The app's
// `companies` list already follows the view (all companies in Developer view,
// the target's when viewing as a specific user, your own otherwise), so
// scoping by it gives each view the right rows.
//
// A row with no company is kept only when `userId` created it (RLS already
// limits such rows to their creator for a customer).

const idOf = c => (typeof c === 'string' ? c : c?.id)

export function scopeToCompanies(rows, companies, userId, companyIdsOf = r => (r?.company_id ? [r.company_id] : [])) {
  const visible = new Set((companies || []).map(idOf).filter(Boolean))
  return (rows || []).filter(r => {
    if (!r) return false
    const ids = companyIdsOf(r)
    if (ids.length) return ids.some(id => visible.has(id))
    return !!userId && r.user_id === userId
  })
}

// Companies a contractor is linked to: the JSON list when present, else the
// single company_id. Tolerates a malformed stored value.
export function contractorCompanyIds(c) {
  if (c?.company_ids_json) {
    try {
      const ids = JSON.parse(c.company_ids_json)
      if (Array.isArray(ids)) return ids.filter(Boolean)
    } catch { /* fall through */ }
  }
  return c?.company_id ? [c.company_id] : []
}

export const policiesForCompanies = (policies, companies, userId) =>
  scopeToCompanies(policies, companies, userId)

export const contractorsForCompanies = (contractors, companies, userId) =>
  scopeToCompanies(contractors, companies, userId, contractorCompanyIds)
