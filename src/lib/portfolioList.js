// Pure helpers for the Portfolio list: totals, CSV rows, remembered filters
// and bulk-selection bookkeeping. No React, no network.
import { propValue } from './propertyValue'
import { PROPERTY_STATUSES, PROPERTY_STATUS_LABELS } from './propertyStatus'
import { hasYield, fmtYield } from './format'

export const PORTFOLIO_SORT_OPTIONS = [
  {v:'company-name', l:'Company'},
  {v:'name',         l:'Name A–Z'},
  {v:'status',       l:'Status'},
  {v:'rent-high',    l:'Rent (high–low)'},
  {v:'yield-high',   l:'Yield (high–low)'},
  {v:'arrears',      l:'Arrears'},
  {v:'value-high',   l:'Value (high–low)'},
  {v:'custom',       l:'Custom order'},
]

// Validators for values remembered on this device (usePersistedState).
export const isPortfolioSort = v => PORTFOLIO_SORT_OPTIONS.some(o => o.v === v)
export const isPortfolioStatusFilter = v => v === 'all' || PROPERTY_STATUSES.includes(v)
export const isCoFilterShape = v => typeof v === 'string' && v.length > 0

// A remembered company filter is only good while that company still exists
// for this user. `companies` empty means "not loaded yet": keep the value.
export function resolveCoFilter(coFilter, companies) {
  if (coFilter === 'all' || !companies || companies.length === 0) return coFilter
  return companies.some(c => c.id === coFilter) ? coFilter : 'all'
}

// The figures a row shows: rent is p.rent_pcm when above zero, value is
// propValue(p). Totals add exactly those.
const rentOf = p => { const n = Number(p?.rent_pcm); return n > 0 ? n : 0 }
const valueOf = p => { const n = Number(propValue(p)); return n > 0 ? n : 0 }

export function portfolioTotals(items) {
  let rent = 0, value = 0
  for (const p of items || []) { rent += rentOf(p); value += valueOf(p) }
  return { count: (items || []).length, rent, value }
}

// company id -> { count, rent, value } for the list as shown.
export function companyTotals(items) {
  const out = new Map()
  for (const p of items || []) {
    const t = out.get(p.company_id) || { count: 0, rent: 0, value: 0 }
    t.count += 1; t.rent += rentOf(p); t.value += valueOf(p)
    out.set(p.company_id, t)
  }
  return out
}

export const PORTFOLIO_CSV_HEADER = ['Company', 'Property', 'Address', 'Type', 'Status', 'Rent pcm', 'Value', 'Yield']

// Rows for the Portfolio CSV: header first, one row per property in the
// order given. `yieldOf(p)` is the same gross-yield figure the list shows;
// a property with no yield exports an empty cell rather than a dash.
export function portfolioCsvRows(items, yieldOf = () => null) {
  const rows = [PORTFOLIO_CSV_HEADER]
  for (const p of items || []) {
    const gy = yieldOf(p)
    rows.push([
      p.company?.name || '',
      p.name || '',
      p.address || '',
      p.prop_type || '',
      PROPERTY_STATUS_LABELS[p.status] || p.status || '',
      rentOf(p) || '',
      valueOf(p) || '',
      hasYield(gy) ? fmtYield(gy) : '',
    ])
  }
  return rows
}

// ── Bulk selection ───────────────────────────────────────────────────────
export function toggleSelected(selected, id) {
  return selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]
}

// Tick (on) or untick (off) every id in `ids`, keeping the rest as it was.
export function setManySelected(selected, ids, on) {
  const set = new Set(ids)
  const kept = selected.filter(x => !set.has(x))
  return on ? [...kept, ...ids.filter((x, i) => ids.indexOf(x) === i)] : kept
}

// Only ids still in the list (and allowed) stay selected.
export function pruneSelected(selected, allowedIds) {
  const set = new Set(allowedIds)
  return selected.filter(x => set.has(x))
}

// 'all' | 'some' | 'none' for a select-all box over `ids`.
export function selectionState(selected, ids) {
  if (!ids.length) return 'none'
  const n = ids.filter(x => selected.includes(x)).length
  return n === 0 ? 'none' : n === ids.length ? 'all' : 'some'
}

// Statuses offered for a bulk change. Sold needs a sale price and date
// (Mark as sold), and going on / off the rental market needs a date for the
// non-chargeable period, so both stay one-property-at-a-time.
export const BULK_STATUS_TARGETS = PROPERTY_STATUSES.filter(s => s !== 'sold' && s !== 'on_rental_market')

// Split the chosen properties into those a bulk status change applies to and
// those it leaves alone, with the reason.
export function planBulkStatus(props, status) {
  const apply = [], skip = []
  for (const p of props || []) {
    if (p.status === status) skip.push({ p, why: 'already' })
    else if (p.status === 'on_rental_market') skip.push({ p, why: 'on_market' })
    else if (p.status === 'sold') skip.push({ p, why: 'sold' })
    else apply.push(p)
  }
  return { apply, skip }
}

// "3 archived", "2 archived, 1 failed (Flat 2)" — the toast after a bulk run.
export function bulkResultMessage(verb, done, failedNames = [], skipped = 0) {
  const parts = [`${done} ${verb}`]
  if (skipped) parts.push(`${skipped} skipped`)
  if (failedNames.length) {
    const shown = failedNames.slice(0, 3).join(', ') + (failedNames.length > 3 ? '…' : '')
    parts.push(`${failedNames.length} failed (${shown})`)
  }
  return parts.join(', ')
}
