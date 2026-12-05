// Refurbs: rows for the CSV exports and the company grouping of the list
// view. Pure — figures come from projectTotals (lib/refurbs.js), so an export
// or a subtotal can never disagree with the row it was read from.
import { projectTotals, STAGE_CFG } from './refurbs'

const propName = p => p?.property?.name || p?.property?.address || ''
const coName = p => p?.property?.company?.name || p?.property?.company?.abbr || ''

/** Payments ledger → rows (header first) for lib/csv. Credits are negative. */
export function ledgerCsvRows(lines) {
  const head = ['Date', 'Property', 'Company', 'Type', 'Paid to', 'Note', 'Amount']
  return [head, ...(lines || []).map(l => [
    l.date || '', propName(l.project), l.project?.property?.company?.abbr || '', l.kind || '',
    l.payee || '', l.description || '', l.kind === 'credit' ? -Number(l.amount) : Number(l.amount),
  ])]
}

/** Projects as listed → rows (header first) for lib/csv. */
export function projectsCsvRows(projects) {
  const head = ['Company', 'Property', 'Address', 'Project', 'Stage', 'Contractor', 'Project manager', 'Target finish',
    'Original price', 'Extras', 'Agreed', 'Paid', 'Left to pay', 'Overpaid', 'Paid %']
  return [head, ...(projects || []).map(p => {
    const t = projectTotals(p)
    return [coName(p), propName(p), p.property?.address || '', p.title || 'Refurbishment', STAGE_CFG[p.stage]?.label || p.stage || '',
      p.contractor_name || '', p.project_manager_name || '', p.target_end_date ? String(p.target_end_date).slice(0, 10) : '',
      t.original, t.extras, t.agreed, t.paid, t.remaining, t.overpaid, t.pct]
  })]
}

/**
 * Group projects by owning company, keeping the incoming order inside each
 * group. Groups are ordered by company name; projects with no company come
 * last under key 'none'. Each group carries subtotals summed from
 * projectTotals: { key, company, projects, agreed, paid, remaining }.
 */
export function groupProjectsByCompany(projects) {
  const map = new Map()
  for (const p of projects || []) {
    const co = p.property?.company || null
    const key = co?.id || p.property?.company_id || 'none'
    if (!map.has(key)) map.set(key, { key, company: co, projects: [], agreed: 0, paid: 0, remaining: 0 })
    const g = map.get(key)
    if (!g.company && co) g.company = co
    const t = projectTotals(p)
    g.projects.push(p); g.agreed += t.agreed; g.paid += t.paid; g.remaining += t.remaining
  }
  return [...map.values()].sort((a, b) => (a.key === 'none') - (b.key === 'none')
    || String(a.company?.name || a.company?.abbr || '').localeCompare(String(b.company?.name || b.company?.abbr || '')))
}
