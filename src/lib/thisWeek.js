// "This week" on the dashboard: a short, prioritised list of what needs the
// landlord now. Pure selection and sorting only, no React, no I/O.
//
// No rules of its own. Every figure comes from the helper that already
// decides it elsewhere, so this list cannot disagree with the tiles:
//   overdue rent        propertyArrears() (rent engine), as the Total Arrears
//                       tile and the Rent Tracker
//   certificates        the per-property rollup from complianceSummariesFor()
//                       (propertyComplianceSummary), as the Portfolio
//                       Compliance tile and the health ring; "legal" is the
//                       same tier 1-2 test as dashboardKpis
//   insurance           the insurance row of that same rollup
//                       (insuranceStatusFor, from the policy register)
//   tenancies ending    buildWeeklySummary().tenancies, as the weekly email
//   fixed rates ending  fixedRateAlerts() (lib/mortgageProducts), as the
//                       bell: 6 months, 3 months and 30 days before the end
//
// Order: overdue rent, expired legal certificates, certificates and insurance
// expiring within WINDOW_DAYS, tenancies ending within WINDOW_DAYS.

import { propertyArrears, isoToday } from './rentEngine'
import { buildWeeklySummary } from './weeklySummary'
import { fmt } from './appFmt'
import { fixedRateAlerts } from './mortgageProducts'

export const WINDOW_DAYS = 30
// Rows shown before the "Show all" toggle.
export const MAX_ROWS = 6

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const byName = (a, b) => String(a).localeCompare(String(b))
const nameOf = p => p?.name || 'Property'

const agoText = days => (days >= 0 ? 'expired today' : `expired ${plural(-days, 'day', 'days')} ago`)
const inText = days => (days <= 0 ? 'today' : `in ${plural(days, 'day', 'days')}`)

//   properties  fetchProperties-shaped rows (rent_payments, tenancies,
//               compliance_items joined), as the dashboard holds them
//   summaries   Map(property -> propertyComplianceSummary), i.e. the output
//               of complianceSummariesFor() for the same property objects
//   companyIds  the dashboard's company filter; empty or missing = all
//   today       ISO yyyy-mm-dd
//
// Returns [{ kind, severity: 'bad' | 'warn', title, detail, target }] where
// target is { view: 'rent' | 'compliance' | 'insurance' | 'property', propertyId? }.
export function thisWeekItems({ properties = [], summaries = null, companyIds = [], today = isoToday(), mortgageProducts = [] } = {}) {
  const only = companyIds && companyIds.length ? new Set(companyIds) : null
  const props = (properties || []).filter(p => p && !p.archived_at && (!only || only.has(p.company_id)))

  // 1. Overdue rent, largest first.
  const rent = []
  for (const p of props) {
    if (p.status === 'short_term_let') continue
    const owed = propertyArrears(p, today)
    if (owed > 0) rent.push({ owed, name: nameOf(p), item: {
      kind: 'rent_overdue', severity: 'bad', title: nameOf(p), detail: `${fmt(owed)} rent overdue`,
      target: { view: 'rent', propertyId: p.id },
    } })
  }
  rent.sort((a, b) => b.owed - a.owed || byName(a.name, b.name))

  // 2 + 3. Certificates and insurance, from the shared compliance rollup.
  const expired = [], expiring = []
  const insurance = new Map() // company + days -> one row, however many properties the policy covers
  for (const p of props) {
    const s = summaries?.get(p)
    for (const r of s?.rows || []) {
      const { state, days } = r.status || {}
      const label = r.req?.label || 'Certificate'
      if (state === 'expired' && r.req?.tier <= 2) {
        expired.push({ days, name: nameOf(p), item: {
          kind: 'compliance_expired', severity: 'bad', title: nameOf(p), detail: `${label} ${agoText(days)}`,
          target: { view: 'compliance', propertyId: p.id },
        } })
      } else if (state === 'expiring' && days <= WINDOW_DAYS) {
        if (r.req?.group === 'insurance') {
          const k = `${p.company_id}|${days}`
          if (!insurance.has(k)) insurance.set(k, { days, label, names: [] })
          insurance.get(k).names.push(nameOf(p))
        } else {
          expiring.push({ days, name: nameOf(p), item: {
            kind: 'compliance_expiring', severity: 'warn', title: nameOf(p), detail: `${label} expires ${inText(days)}`,
            target: { view: 'compliance', propertyId: p.id },
          } })
        }
      }
    }
  }
  for (const g of insurance.values()) {
    const title = g.names.length === 1 ? g.names[0] : `${g.names.length} properties`
    expiring.push({ days: g.days, name: title, item: {
      kind: 'insurance_expiring', severity: 'warn', title, detail: `${g.label} expires ${inText(g.days)}`,
      target: { view: 'insurance' },
    } })
  }
  const soonest = (a, b) => a.days - b.days || byName(a.name, b.name)
  expired.sort(soonest) // most overdue first (days are negative)
  expiring.sort(soonest)

  // 4. Tenancies ending. The weekly email's rule, narrowed to WINDOW_DAYS;
  // only its tenancy section is switched on here.
  const scope = [...new Set(props.map(p => p.company_id))].map(id => ({ id, perms: { view_properties: true, view_tenancies: true } }))
  const ending = (scope.length ? buildWeeklySummary({ properties: props, companies: scope, asOf: today }).tenancies || [] : [])
    .filter(t => t.days <= WINDOW_DAYS)
    .map(t => ({
      kind: 'tenancy_ending', severity: 'warn', title: t.property,
      detail: t.notice ? `Tenant on notice, moving out ${inText(t.days)}` : `Tenancy ends ${inText(t.days)}`,
      target: { view: 'property', propertyId: t.propertyId },
    }))

  // 5. Fixed rates ending: one row per loan, for loans on a property shown.
  // Inside 3 months is red, inside 6 months amber.
  const shownIds = new Set(props.map(p => p.id))
  const products = (mortgageProducts || []).filter(m => (m.mortgage_product_properties || []).some(l => shownIds.has(l.property_id)))
  const fixes = fixedRateAlerts(products, props, { today }).map(a => ({
    kind: 'fixed_rate_ending', severity: a.tier === '6m' ? 'warn' : 'bad',
    title: a.title.replace(/^Fixed rate on (.*?) ends .*$/, '$1'),
    detail: a.title.replace(/^Fixed rate on .*? (ends .*)$/, 'Fixed rate $1'),
    target: { view: 'mortgages', productId: a.productId },
  }))

  return [...rent.map(x => x.item), ...expired.map(x => x.item), ...expiring.map(x => x.item), ...ending, ...fixes]
}

// "3 things need you" for the panel heading.
export function thisWeekCount(n) {
  return n === 1 ? '1 thing needs you' : `${n} things need you`
}
