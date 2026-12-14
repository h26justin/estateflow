// ── MORTGAGE PRODUCT TRACKER ENGINE ─────────────────────────────────────────
// Pure functions behind the mortgage tracker: one product per loan, linked to
// one or more units (mortgage_products + mortgage_product_properties). No
// React, no DB.
//
// Units of measure (match the database and properties.mortgage_rate):
//   initial_rate, reversion_margin, index rates  DECIMAL  (0.0459 = 4.59%)
//   erc_schedule[].percent                       PERCENT  (5 = 5%)
// Dates are ISO yyyy-mm-dd strings throughout.
//
// The monthly payment shown is the one recorded from the statement whenever
// there is one; the formula is only a fallback (and for the estimate after
// the fix ends). Interest only = balance × rate ÷ 12; amortisation is used
// only when repayment_type is 'repayment'.
import { addMonths } from './externalLoans'
import { isoToday } from './rentEngine'
import { propValue } from './propertyValue'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const numOrNull = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)
const day = d => (isISO(d) ? d.slice(0, 10) : null)
const toUTC = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) }

export const REPAYMENT_TYPES = [
  { value: 'interest_only', label: 'Interest only' },
  { value: 'repayment', label: 'Repayment' },
]
export const RATE_TYPES = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'tracker', label: 'Tracker' },
  { value: 'discounted_variable', label: 'Discounted variable' },
  { value: 'svr', label: 'Standard variable (SVR)' },
]
export const DOCUMENT_KINDS = [
  { value: 'offer', label: 'Mortgage offer' },
  { value: 'statement', label: 'Statement' },
  { value: 'redemption', label: 'Redemption statement' },
  { value: 'other', label: 'Other' },
]
// Fields a product can mark as an estimate until a document confirms them.
export const CONFIRMABLE_FIELDS = [
  'current_balance', 'initial_rate', 'fixed_until', 'repayment_type', 'monthly_payment',
  'reversion_basis', 'erc_schedule', 'lender', 'fees_added_to_loan',
]

export const repaymentLabel = v => REPAYMENT_TYPES.find(t => t.value === v)?.label || '—'
export const rateTypeLabel = v => RATE_TYPES.find(t => t.value === v)?.label || '—'

// ── Dates ───────────────────────────────────────────────────────────────────

export function daysUntil(date, today = isoToday()) {
  const d = day(date), t = day(today)
  if (!d || !t) return null
  return Math.round((toUTC(d) - toUTC(t)) / 86400000)
}

// Whole calendar months from today until the date (negative once passed):
// 14 Dec 2026 → 31 Mar 2027 is 3 months (and 17 days). Counts a month only
// once its day of the month has been reached, clamped in short months.
export function monthsUntil(date, today = isoToday()) {
  const d = day(date), t = day(today)
  if (!d || !t) return null
  if (d < t) return -monthsUntil(t, d)
  const [ty, tm] = t.split('-').map(Number)
  const [dy, dm] = d.split('-').map(Number)
  let months = (dy - ty) * 12 + (dm - tm)
  if (addMonths(t, months) > d) months -= 1
  return months
}

// ── Status ──────────────────────────────────────────────────────────────────
// green  more than 12 months of the fixed rate left
// amber  6 to 12 months
// red    under 6 months
// reverted  the fixed/discounted period has ended: on the reversion rate
// none   no end date (a lifetime tracker, an SVR loan, or not entered yet)
export const STATUS = {
  green: { key: 'green', label: 'More than 12 months' },
  amber: { key: 'amber', label: '6 to 12 months' },
  red: { key: 'red', label: 'Under 6 months' },
  reverted: { key: 'reverted', label: 'On reversion rate' },
  none: { key: 'none', label: 'No end date' },
}

export function productStatus(product, today = isoToday()) {
  const end = day(product?.fixed_until)
  if (product?.rate_type === 'svr') return STATUS.reverted
  if (!end) return STATUS.none
  const t = day(today)
  if (end < t) return STATUS.reverted
  if (end <= addMonths(t, 6)) return STATUS.red
  if (end <= addMonths(t, 12)) return STATUS.amber
  return STATUS.green
}

// ── ERC ─────────────────────────────────────────────────────────────────────
// Bands are { from, to, percent }, both ends inclusive; a missing from means
// "since the start". Returns the band that covers today, a zero band once the
// last band has ended, or null when no schedule has been entered.
export function normaliseErcSchedule(schedule) {
  if (!Array.isArray(schedule)) return []
  return schedule
    .map(b => ({ from: day(b?.from), to: day(b?.to), percent: numOrNull(b?.percent) }))
    .filter(b => b.to && b.percent !== null)
    .sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0))
}

export function ercBand(product, today = isoToday()) {
  const bands = normaliseErcSchedule(product?.erc_schedule)
  if (!bands.length) return null
  const t = day(today)
  const hit = bands.find(b => (!b.from || b.from <= t) && t <= b.to)
  if (hit) return hit
  if (t > bands[bands.length - 1].to) return { from: null, to: null, percent: 0 }
  return null // today falls in a gap between bands: unknown rather than 0
}

export function ercToday(product, today = isoToday()) {
  const band = ercBand(product, today)
  if (!band) return null
  const balance = numOrNull(product?.current_balance)
  return { percent: band.percent, until: band.to, amount: balance === null ? null : round2(balance * band.percent / 100) }
}

// ── Payments ────────────────────────────────────────────────────────────────

export function interestOnlyPayment(balance, rate) {
  return round2(num(balance) * num(rate) / 12)
}

// Standard annuity: P·r / (1 − (1+r)^−n), or P/n at 0%.
export function repaymentPayment(balance, rate, months) {
  const P = num(balance), n = Math.max(1, Math.round(num(months))), r = num(rate) / 12
  if (P <= 0) return 0
  if (r === 0) return round2(P / n)
  return round2(P * r / (1 - Math.pow(1 + r, -n)))
}

// Months left on the whole term at a date (for repayment estimates). Falls
// back to 25 years from term start, then 20 years, when no end is recorded.
export function termMonthsRemaining(product, from = isoToday()) {
  const end = day(product?.term_end) || (day(product?.term_start) ? addMonths(day(product.term_start), 300) : null)
  if (!end) return 240
  return Math.max(1, monthsUntil(end, from))
}

export function paymentAt(product, rate, from = isoToday()) {
  if (rate === null || rate === undefined) return null
  const balance = numOrNull(product?.current_balance)
  if (balance === null) return null
  return product?.repayment_type === 'repayment'
    ? repaymentPayment(balance, rate, termMonthsRemaining(product, from))
    : interestOnlyPayment(balance, rate)
}

// The current monthly payment: the statement figure when recorded, else the
// formula at the current rate.
export function monthlyPayment(product, today = isoToday()) {
  const recorded = numOrNull(product?.monthly_payment)
  if (recorded !== null && recorded > 0) return { amount: round2(recorded), recorded: true }
  const calc = paymentAt(product, numOrNull(product?.initial_rate), today)
  return calc === null ? { amount: null, recorded: false } : { amount: calc, recorded: false }
}

// ── Reversion ───────────────────────────────────────────────────────────────
// The index rate for a key: the company's own figure wins over the shared one.
export function indexRate(key, indices = [], companyId = null) {
  if (!key) return null
  const own = indices.find(i => i.key === key && companyId && i.company_id === companyId)
  const shared = indices.find(i => i.key === key && !i.company_id)
  const hit = own || shared
  return hit ? { rate: num(hit.rate), asOf: hit.as_of || null, label: hit.label || key } : null
}

// Estimated rate after the fix: index + margin. Null when the index has no
// figure yet (the UI then shows the reversion basis text only).
export function reversionRate(product, indices = []) {
  const idx = indexRate(product?.reversion_index, indices, product?.company_id)
  if (!idx) return null
  const rate = Math.max(0, idx.rate + num(product?.reversion_margin))
  return { rate: Math.round(rate * 1e6) / 1e6, asOf: idx.asOf, indexLabel: idx.label }
}

export function paymentAfterFix(product, indices = []) {
  const rev = reversionRate(product, indices)
  if (!rev) return null
  const from = day(product?.fixed_until) || isoToday()
  const amount = paymentAt(product, rev.rate, from)
  return amount === null ? null : { amount, rate: rev.rate, asOf: rev.asOf }
}

// Yearly interest at the current rate, and the yearly increase if the loan
// moves to the reversion rate. Interest on a repayment loan is the year-one
// approximation (balance × rate), as elsewhere in the app.
export function interestFigures(product, indices = []) {
  const balance = numOrNull(product?.current_balance)
  const rate = numOrNull(product?.initial_rate)
  const yearly = balance === null || rate === null ? null : round2(balance * rate)
  const rev = reversionRate(product, indices)
  const afterFix = balance === null || !rev ? null : round2(balance * rev.rate)
  return { yearly, afterFix, increase: yearly === null || afterFix === null ? null : round2(afterFix - yearly) }
}

// ── Units ───────────────────────────────────────────────────────────────────

export function linkedPropertyIds(product) {
  return (product?.mortgage_product_properties || product?.links || []).map(l => l.property_id)
}

// LTV on the summed value of every linked unit (the loan is secured on all
// of them, whatever the reporting split).
export function productLtv(product, propertiesById) {
  const balance = numOrNull(product?.current_balance)
  if (balance === null) return null
  const value = linkedPropertyIds(product).reduce((s, id) => s + num(propValue(propertiesById.get(id))), 0)
  return value > 0 ? (balance / value) * 100 : null
}

// "12 Chester Grove", "5 Jubilee Road & 7 Jubilee Road", or for a building
// "Esplanade West (11 units)" when the unit names share a leading phrase.
export function productLabel(product, propertiesById) {
  const names = linkedPropertyIds(product).map(id => propertiesById.get(id)?.name).filter(Boolean).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (!names.length) return product?.lender ? `${product.lender} loan (no property linked)` : 'Loan (no property linked)'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} & ${names[1]}`
  const words = names.map(n => n.split(/\s+/))
  const common = []
  for (let i = 0; i < words[0].length; i++) {
    const w = words[0][i]
    if (words.every(ws => ws[i] === w)) common.push(w)
    else break
  }
  // Drop a trailing generic word ("Flat", "Unit") left over from "Flat 1".
  while (common.length && /^(flat|unit|apartment|apt|room)$/i.test(common[common.length - 1])) common.pop()
  const stem = common.join(' ').replace(/[,\-–]+$/, '').trim()
  return stem ? `${stem} (${names.length} units)` : `${names[0]} + ${names.length - 1} more`
}

// ── Account numbers ─────────────────────────────────────────────────────────
// Stored in full; shown as ••••1234 everywhere except an explicit "show".
export function maskAccount(acc) {
  const s = String(acc || '').replace(/\s+/g, '')
  if (!s) return ''
  return `••••${s.slice(-4)}`
}

export const isUnconfirmed = (product, field) => Array.isArray(product?.unconfirmed_fields) && product.unconfirmed_fields.includes(field)

// ── Portfolio model ─────────────────────────────────────────────────────────
// One row per live, active product, sorted by fixed_until (soonest first, no
// date last). Everything the report, the dashboard card and the exports need,
// computed once so screen, PDF and CSV agree.
export function buildMortgageProductRows(products = [], properties = [], { indices = [], today = isoToday() } = {}) {
  const byId = new Map(properties.map(p => [p.id, p]))
  const rows = products
    .filter(m => !m.deleted_at && m.status !== 'redeemed')
    .map(m => {
      const pay = monthlyPayment(m, today)
      const erc = ercToday(m, today)
      const after = paymentAfterFix(m, indices)
      const rev = reversionRate(m, indices)
      const interest = interestFigures(m, indices)
      const status = productStatus(m, today)
      return {
        m,
        id: m.id,
        label: productLabel(m, byId),
        propertyIds: linkedPropertyIds(m),
        lender: m.lender || '',
        account: maskAccount(m.account_number),
        balance: numOrNull(m.current_balance),
        balanceAsOf: day(m.balance_as_of),
        rate: numOrNull(m.initial_rate),
        rateType: m.rate_type,
        repaymentType: m.repayment_type,
        fixedUntil: day(m.fixed_until),
        monthsLeft: day(m.fixed_until) ? monthsUntil(m.fixed_until, today) : null,
        daysLeft: day(m.fixed_until) ? daysUntil(m.fixed_until, today) : null,
        status,
        erc,
        revertsTo: m.reversion_basis || '',
        reversionRate: rev?.rate ?? null,
        paymentAfter: after?.amount ?? null,
        feesAdded: num(m.fees_added_to_loan),
        monthly: pay.amount,
        monthlyRecorded: pay.recorded,
        yearly: pay.amount === null ? null : round2(pay.amount * 12),
        yearlyInterest: interest.yearly,
        yearlyIncrease: interest.increase,
        ltv: productLtv(m, byId),
        unconfirmed: Array.isArray(m.unconfirmed_fields) ? m.unconfirmed_fields : [],
      }
    })
    .sort((a, b) => {
      if (a.fixedUntil && b.fixedUntil) return a.fixedUntil < b.fixedUntil ? -1 : a.fixedUntil > b.fixedUntil ? 1 : a.label.localeCompare(b.label)
      if (a.fixedUntil) return -1
      if (b.fixedUntil) return 1
      return a.label.localeCompare(b.label)
    })
  const sum = k => round2(rows.reduce((s, r) => s + (r[k] || 0), 0))
  return {
    rows,
    totals: {
      balance: sum('balance'), monthly: sum('monthly'), yearly: sum('yearly'), feesAdded: sum('feesAdded'),
      paymentAfter: sum('paymentAfter'), yearlyIncrease: sum('yearlyIncrease'),
      missingPayment: rows.filter(r => r.monthly === null).length,
    },
  }
}

// The next N products whose fix ends, soonest first; ended ones are left out
// (they are on the reversion rate and show as grey in the report).
export function upcomingFixedRates(products, properties, { indices = [], today = isoToday(), limit = 5 } = {}) {
  return buildMortgageProductRows(products, properties, { indices, today }).rows
    .filter(r => r.fixedUntil && r.fixedUntil >= day(today))
    .slice(0, limit)
}

// ── Alerts ──────────────────────────────────────────────────────────────────
// A reminder at 6 months, 3 months and 30 days before fixed_until. Only the
// tightest window that applies fires; each fires once per product and date.
export const ALERT_TIERS = [
  { key: '30d', within: t => addDaysISO(t, 30) },
  { key: '3m', within: t => addMonths(t, 3) },
  { key: '6m', within: t => addMonths(t, 6) },
]
function addDaysISO(iso, n) { const d = new Date(toUTC(iso) + n * 86400000); return d.toISOString().slice(0, 10) }

const fmtLongDate = iso => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function fixedRateAlerts(products, properties, { today = isoToday() } = {}) {
  const byId = new Map(properties.map(p => [p.id, p]))
  const t = day(today)
  const out = []
  for (const m of products) {
    if (m.deleted_at || m.status === 'redeemed' || m.rate_type === 'svr') continue
    const end = day(m.fixed_until)
    if (!end || end < t) continue
    const tier = ALERT_TIERS.find(x => end <= x.within(t))
    if (!tier) continue
    const label = productLabel(m, byId)
    const lender = m.lender ? ` (${m.lender})` : ''
    const est = isUnconfirmed(m, 'fixed_until') ? ' The end date is an estimate: check the offer.' : ''
    out.push({
      productId: m.id,
      tier: tier.key,
      dedupeKey: `mortgage_product:${m.id}:${tier.key}:${end}`,
      title: `Fixed rate on ${label} ends ${fmtLongDate(end)}${lender}. Review with broker`,
      body: `${daysUntil(end, t)} days left.${est}`,
      fixedUntil: end,
    })
  }
  return out.sort((a, b) => (a.fixedUntil < b.fixedUntil ? -1 : 1))
}

// ── CSV import ──────────────────────────────────────────────────────────────
// Turns parsed CSV rows (objects keyed by header) into product drafts. Units
// are matched by name; several units go in one cell separated by ";" or "|".
// ERC bands are written "2024-06-30:5; 2025-06-30:4" (to-date:percent, each
// band running from the day after the previous one). Rates and margins may be
// given as percents (4.59) or decimals (0.0459).
export const IMPORT_COLUMNS = [
  'properties', 'lender', 'account_number', 'current_balance', 'balance_as_of', 'repayment_type', 'rate_type',
  'initial_rate', 'fixed_until', 'reversion_basis', 'reversion_index', 'reversion_margin', 'erc_schedule',
  'original_advance', 'fees_added_to_loan', 'fees_added_detail', 'fees_paid_upfront', 'broker_name', 'broker_fee',
  'term_start', 'term_end', 'monthly_payment', 'unconfirmed_fields', 'notes',
]

const asRate = v => {
  const n = numOrNull(String(v ?? '').replace(/[%\s]/g, ''))
  if (n === null) return null
  return Math.abs(n) >= 1 ? n / 100 : n
}
const asMoney = v => numOrNull(String(v ?? '').replace(/[£,\s]/g, ''))
const asDate = v => {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) // UK dd/mm/yyyy
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : undefined
}
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function parseErcCell(cell) {
  const parts = String(cell || '').split(/[;|]/).map(s => s.trim()).filter(Boolean)
  const bands = []
  let prevTo = null
  for (const part of parts) {
    const m = part.match(/^(\S+)\s*:\s*([\d.]+)\s*%?$/)
    if (!m) return { bands: [], error: `Couldn't read ERC band "${part}" (use to-date:percent, e.g. 2027-06-30:2).` }
    const to = asDate(m[1])
    if (!to) return { bands: [], error: `ERC band "${part}" has an unreadable date.` }
    bands.push({ from: prevTo ? addDaysISO(prevTo, 1) : null, to, percent: Number(m[2]) })
    prevTo = to
  }
  return { bands, error: null }
}

export function importDraftsFromRows(rows, { properties = [], companyId } = {}) {
  const byName = new Map()
  for (const p of properties) {
    if (companyId && p.company_id !== companyId) continue
    byName.set(norm(p.name), p)
    if (p.address) byName.set(norm(p.address), p)
  }
  return rows.map((row, i) => {
    const errors = []
    const get = k => row[k] ?? row[k.replace(/_/g, ' ')] ?? ''
    const unitNames = String(get('properties')).split(/[;|]/).map(s => s.trim()).filter(Boolean)
    const links = []
    for (const n of unitNames) {
      const hit = byName.get(norm(n))
      if (hit) links.push({ property_id: hit.id, name: hit.name })
      else errors.push(`No property called "${n}"`)
    }
    if (!unitNames.length) errors.push('No property given')
    const dates = {}
    for (const k of ['balance_as_of', 'fixed_until', 'term_start', 'term_end']) {
      const d = asDate(get(k))
      if (d === undefined) errors.push(`${k} isn't a date (use yyyy-mm-dd or dd/mm/yyyy)`)
      dates[k] = d || null
    }
    const erc = parseErcCell(get('erc_schedule'))
    if (erc.error) errors.push(erc.error)
    const rt = String(get('repayment_type')).toLowerCase().replace(/[\s-]+/g, '_')
    const repayment_type = rt.startsWith('interest') || rt === 'io' ? 'interest_only' : rt ? 'repayment' : 'repayment'
    const rateTypeIn = String(get('rate_type')).toLowerCase().replace(/[\s-]+/g, '_')
    const rate_type = RATE_TYPES.some(t => t.value === rateTypeIn) ? rateTypeIn : 'fixed'
    if (rateTypeIn && rate_type !== rateTypeIn) errors.push(`Unknown rate type "${get('rate_type')}"`)
    const unconfirmed = String(get('unconfirmed_fields')).split(/[;|,]/).map(s => s.trim()).filter(f => CONFIRMABLE_FIELDS.includes(f))
    const product = {
      company_id: companyId,
      lender: String(get('lender')).trim() || null,
      account_number: String(get('account_number')).trim() || null,
      current_balance: asMoney(get('current_balance')),
      repayment_type, rate_type,
      initial_rate: asRate(get('initial_rate')),
      reversion_basis: String(get('reversion_basis')).trim() || null,
      reversion_index: String(get('reversion_index')).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') || null,
      reversion_margin: asRate(get('reversion_margin')),
      erc_schedule: erc.bands,
      original_advance: asMoney(get('original_advance')),
      fees_added_to_loan: asMoney(get('fees_added_to_loan')) || 0,
      fees_added_detail: String(get('fees_added_detail')).trim() || null,
      fees_paid_upfront: asMoney(get('fees_paid_upfront')) || 0,
      broker_name: String(get('broker_name')).trim() || null,
      broker_fee: asMoney(get('broker_fee')) || 0,
      monthly_payment: asMoney(get('monthly_payment')),
      unconfirmed_fields: unconfirmed,
      notes: String(get('notes')).trim() || null,
      source: 'CSV import',
      ...dates,
    }
    if (product.initial_rate !== null && (product.initial_rate < 0 || product.initial_rate >= 1)) errors.push('Rate out of range')
    return { row: i + 2, product, links, errors }
  })
}

// ── Unit conflicts ──────────────────────────────────────────────────────────
// Saving a loan over units that another live loan already covers (the
// backfill gives every mortgaged unit its own loan) would count the debt
// twice. For each other loan touched: retire it when every one of its units
// moves to the new loan, otherwise just unlink the units that move.
export function unitConflicts(propertyIds, products = [], { excludeId = null } = {}) {
  const wanted = new Set(propertyIds)
  const out = []
  for (const m of products) {
    if (m.id === excludeId || m.deleted_at || m.status === 'redeemed') continue
    const units = linkedPropertyIds(m)
    const moving = units.filter(id => wanted.has(id))
    if (!moving.length) continue
    out.push({ product: m, moving, retire: moving.length === units.length })
  }
  return out
}
