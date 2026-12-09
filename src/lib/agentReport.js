// Agent weekly report: the Rent Tracker for every property one letting agent
// looks after. Built for Gareth (Propertunity), who gets it by email every
// Monday, and downloadable from Reports as the same PDF.
//
// Pure functions, no React, no Supabase. The in-app report and the
// agent-weekly-report edge function both call buildAgentReport() on the
// fetchProperties shape (properties with rent_payments, tenancies,
// rent_receipts, non_chargeable_periods, rent_overrides, stl_bookings), so the
// email can never disagree with the Rent Tracker.
//
// Laid out like the Rent Tracker page (App.jsx RentTrackerView): company by
// company, buildings grouped under a header, one card per property with the
// calendar year's month tiles, the property status, the paid / due / missed /
// n/c counts and what came in this year. The counts follow engineSummary()
// there: every month of the year that has started, from the rent engine.
// On top of the tracker it shows what is owed: outstanding on every missed
// month since go-live plus any open historic arrears balance, and for the last
// four months the rent due against the rent collected, per property and per
// company, so a shortfall is visible month by month.
//
// It goes to the managing agent, who already deals with the tenants, so the
// tenant's name is shown to say who to chase. No notes, values or mortgage
// figures.

import { evaluateProperty, groupByMonth, arrearsSummary, isoToday, monthlyRent, monthBounds, STATE, GO_LIVE, missedOwed, rateContribution, agedFromEvals, sumAged } from './rentEngine'
import { summariseStl, managerPayouts, observedChannelRates, unitCount } from './stlIncome'
import { tenancyForDate } from './tenancyUtils'
import { buildingTailFromName, buildingKeyFromName } from './addressUtils'
import { explanationLabel, explanationText } from './arrearsNotes'

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const round2 = n => Math.round((Number(n) || 0) * 100) / 100

// Statuses that are in the report. Purchased (not yet ours to let) and sold
// properties are left out.
const REPORTED = ['rented', 'notice_given', 'let_agreed', 'on_rental_market', 'vacant', 'refurb', 'short_term_let']

// Same words as the Rent Tracker's status pill (App.jsx STATUS_CFG).
export const LET_LABEL = {
  rented: 'Rented',
  notice_given: 'Notice given',
  short_term_let: 'Short-Term Let',
  let_agreed: 'Let agreed',
  on_rental_market: 'On rental market',
  vacant: 'Vacant',
  refurb: 'Refurbing',
}
export const isLet = status => status === 'rented' || status === 'notice_given' || status === 'short_term_let'

export const RENT_LABEL = {
  paid: 'Paid', due: 'Due', part_paid: 'Part paid', missed: 'Missed',
  not_collectible: '-', stl: 'STL', legacy: '-', future: '-',
}

// Does this agent look after the property? The agent id is the source of
// truth; the older free-text managed_by is honoured only where no agent is
// linked, so a property moved to another agent never lingers here.
export function managedByAgent(p, agent) {
  if (!agent) return false
  if (p.managed_by_agent_id) return p.managed_by_agent_id === agent.id
  const name = String(p.managed_by || '').trim().toLowerCase()
  return !!name && name === String(agent.name || '').trim().toLowerCase()
}

// "28" -> "28th", "28th" stays, blank -> null.
export function dueDayLabel(v) {
  if (v == null || v === '') return null
  const s = String(v).trim()
  if (!/^\d{1,2}$/.test(s)) return s
  const n = Number(s), t = n % 100
  const suf = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')
  return `${n}${suf}`
}

function monthKey(iso) { const [y, m] = iso.split('-').map(Number); return { year: y, month: m } }
export function monthName({ year, month }) { return `${MONTH_SHORT[month - 1]} ${year}` }

// properties.tenancy_end is free text: an ISO date, "2nd August 2025", or
// words like "Monthly Rolling". Returns the ISO date when it is a date.
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
export function looseDate(v) {
  const s = String(v || '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return Number.isNaN(Date.parse(s.slice(0, 10))) ? null : s.slice(0, 10)
  const m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})$/)
  if (!m) return null
  const mi = MONTH_NAMES.findIndex(n => n.startsWith(m[2].toLowerCase().slice(0, 3)))
  const d = Number(m[1])
  if (mi < 0 || d < 1 || d > 31) return null
  return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// How far the amount owed on a property can be relied on. "Reviewed" means
// someone has written an explanation for it; everything else is to verify.
//   no_record  part of it is on months with no tenancy record: an estimate
//   disputed   the written note itself says nothing is owed
//   query      the note is marked needs investigation
//   review     nobody has written an explanation yet
// Without the notes (includeNotes off) only no_record can be told apart.
export const OWED_STATUS = {
  reviewed:  { key: 'reviewed',  label: 'Reviewed',          verify: false },
  review:    { key: 'review',    label: 'Awaiting review',   verify: true },
  no_record: { key: 'no_record', label: 'No tenancy record', verify: true },
  disputed:  { key: 'disputed',  label: 'Note says not owed', verify: true },
  query:     { key: 'query',     label: 'Being investigated', verify: true },
  unknown:   { key: 'unknown',   label: '',                  verify: false },
}
export const OWED_STATUS_ORDER = ['reviewed', 'review', 'no_record', 'disputed', 'query']
// A note that opens by saying there is nothing to chase.
const DENIES = /\b(no arrears|not in arrears|paid up|nothing owed|no rent due|not owed)\b/i
export function owedStatus(card, note, notesKnown) {
  if (card.assumedOwed > 0) return OWED_STATUS.no_record
  if (!notesKnown) return OWED_STATUS.unknown
  const reason = explanationText(note)
  if (reason && DENIES.test(reason)) return OWED_STATUS.disputed
  if (note?.status === 'needs_investigation') return OWED_STATUS.query
  return reason ? OWED_STATUS.reviewed : OWED_STATUS.review
}

// One property's card.
function propertyCard(p, { asOf, year, thisMo }) {
  const evals = evaluateProperty(p, { today: asOf })
  const tiles = groupByMonth(evals)
  const isStl = p.status === 'short_term_let'

  // Calendar year tiles, Jan to Dec, like the tracker.
  const months = []
  const counts = { paid: 0, due: 0, missed: 0, nc: 0, backfill: 0 }
  let received = 0
  for (let m = 1; m <= 12; m++) {
    const t = tiles.find(x => x.year === year && x.month === m)
    const future = year > thisMo.year || (year === thisMo.year && m > thisMo.month)
    const state = future ? 'future' : (t ? t.state : null)
    months.push({
      month: m, label: MONTH_SHORT[m - 1], state, future,
      current: year === thisMo.year && m === thisMo.month,
      received: t?.received || 0, expected: t?.expected || 0, outstanding: t?.outstanding || 0,
      needsBackfill: !!t?.needsBackfill, override: !!t?.override,
      legacyStatus: t?.evals?.[0]?.legacyStatus || null,
    })
    if (!t || future) continue
    // engineSummary(): legacy months count by their old status.
    if (t.state === STATE.LEGACY) {
      const ls = t.evals?.[0]?.legacyStatus
      if (ls === 'paid') counts.paid++
      else if (ls === 'overdue' || ls === 'missed') counts.missed++
      else if (ls === 'late' || ls === 'partial') counts.due++
      received += t.evals.reduce((s, e) => s + (e.legacyAmount || 0), 0)
      continue
    }
    if (t.state === STATE.PAID) counts.paid++
    else if (t.state === STATE.DUE || t.state === STATE.PART_PAID) counts.due++
    else if (t.state === STATE.MISSED) counts.missed++
    else if (t.state === STATE.NOT_COLLECTIBLE) counts.nc++
    if (t.needsBackfill) counts.backfill++
    received += t.received || 0
  }

  // Owed = missed balances on closed periods, not rent still in its window.
  // assumedOwed: the part of it on periods with no tenancy record, where the
  // engine assumes a tenancy from go-live at the property's rent (rulings of
  // 15 and 25 Sep 2026). It is an estimate until the tenancy is recorded, and
  // the report says so.
  let owed = 0, missedMonths = 0, assumedOwed = 0
  for (const e of evals) {
    const o = missedOwed(e, asOf)
    if (o > 0) { owed = round2(owed + o); missedMonths++; if (e.fallback) assumedOwed = round2(assumedOwed + o) }
  }
  // Decision 4, 19 Nov 2026: two charged rent periods covering the same days
  // (an agent cycle, 6th to 5th, next to a calendar month) may charge the
  // same rent twice. Not changed automatically: listed for review.
  const charged = evals.filter(e => !e.superseded && e.expected > 0 && e.periodStart >= GO_LIVE &&
    [STATE.PAID, STATE.DUE, STATE.PART_PAID, STATE.MISSED].includes(e.state))
    .sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1))
  const overlaps = []
  for (let i = 0; i < charged.length; i++) for (let j = i + 1; j < charged.length; j++) {
    const a = charged[i], b = charged[j]
    if (b.periodStart > a.periodEnd) break
    const from = b.periodStart, to = a.periodEnd < b.periodEnd ? a.periodEnd : b.periodEnd
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1
    if (days >= 3) overlaps.push({ a: `${a.periodStart} to ${a.periodEnd}`, b: `${b.periodStart} to ${b.periodEnd}`, days })
  }
  // Months this year marked paid with no amount: counted as collected in full
  // below, so the value is reported alongside rather than hidden.
  const paidNoAmount = evals.filter(e => e.needsBackfill && e.periodStart >= `${year}-01-01` && e.periodStart <= asOf && e.state === STATE.PAID)
  const paidNoAmountValue = round2(paidNoAmount.reduce((s, e) => s + (Number(e.expected) || 0), 0))
  const arrears = Math.max(0, arrearsSummary(p).balance)
  const t = tenancyForDate(p.tenancies || [], asOf)

  // Shortfall = rent still unpaid on months whose payment window has closed
  // (Missed), measured two ways: this calendar year, and since the current
  // tenancy began. Rent is only tracked from go-live, so a tenancy that
  // started earlier is measured from go-live and says so.
  const tenancy = t || [...(p.tenancies || [])].filter(x => x.status !== 'ended' && x.tenancy_start)
    .sort((a, b) => (a.tenancy_start < b.tenancy_start ? 1 : -1))[0] || null
  const tenancyStart = tenancy?.tenancy_start || (p.tenant_since ? String(p.tenant_since).slice(0, 10) : null)
  const yearStart = `${year}-01-01`
  let shortfallYear = 0, shortfallTenancy = 0
  for (const e of evals) {
    const o = missedOwed(e, asOf)
    if (!(o > 0)) continue
    if (e.periodStart >= yearStart) shortfallYear = round2(shortfallYear + o)
    if (tenancyStart && e.periodEnd >= tenancyStart) shortfallTenancy = round2(shortfallTenancy + o)
  }

  // Last 4 months (this month and the three before): rent due to be
  // collected against what came in, so the shortfall shows month by month.
  // A month the tracker shows Paid without the money recorded against it
  // (marked paid with no amount, or overridden to Paid) counts as collected
  // in full so the strip never contradicts its tile; it is flagged so the
  // reader knows the amount was not entered.
  // Decision 1, 19 Nov 2026: same basis as the Rent Tracker. A month paid
  // with no amount, or with an unverified shortfall, is left out of both due
  // and collected (rateContribution) and counted separately, never assumed in.
  const recent = recentMonths(thisMo).map(mo => {
    const r = tiles.find(x => x.year === mo.year && x.month === mo.month)
    let due = 0, collected = 0, paidUnrecorded = false
    for (const e of r?.evals || []) {
      if (e.needsBackfill) { paidUnrecorded = true; continue }
      const c = rateContribution(e)
      if (!c) continue
      due = round2(due + c.due); collected = round2(collected + Math.min(c.received, c.due))
    }
    const gap = round2(Math.max(0, due - collected))
    // Rent still inside its payment window is not a shortfall yet.
    const open = r && (r.state === STATE.DUE || r.state === STATE.PART_PAID)
    return { ...mo, state: r?.state || null, due, collected, shortfall: open ? 0 : gap, stillDue: open ? gap : 0, assumed: paidUnrecorded }
  })
  const cur = tiles.find(x => x.year === thisMo.year && x.month === thisMo.month) || null

  // Year to date and this month, on the Rent Tracker's collection basis:
  // collectible rent whose due date has been reached, and what came in
  // against it (capped per period, so an overpayment never hides arrears).
  // Paid with no amount and unverified shortfalls are left out of both sides
  // (decision 1, 19 Nov 2026), exactly as the tracker's collection rate.
  const RATED = [STATE.PAID, STATE.DUE, STATE.PART_PAID, STATE.MISSED]
  const contrib = e => (e.needsBackfill ? null : rateContribution(e))
  // Year to date counts settled periods only: paid, or missed (payment
  // window closed). Rent still inside its window is neither late nor in, so
  // it stays out and due = collected + owed exactly.
  let yearDue = 0, yearCollected = 0
  if (!isStl) for (const e of evals) {
    if (![STATE.PAID, STATE.MISSED].includes(e.state) || e.expected == null || e.periodStart < yearStart) continue
    const c = contrib(e); if (!c) continue
    yearDue = round2(yearDue + c.due); yearCollected = round2(yearCollected + Math.min(c.received, c.due))
  }
  const mb = monthBounds(thisMo.year, thisMo.month)
  let monthDue = 0, monthCollected = 0
  if (!isStl) for (const e of evals) {
    if (e.periodStart < mb.start || e.periodStart > mb.end || !RATED.includes(e.state) || e.expected == null) continue
    const c = contrib(e); if (!c) continue
    monthDue = round2(monthDue + c.due); monthCollected = round2(monthCollected + Math.min(c.received, c.due))
  }
  // Arrears by age (rent brief C7): owed split by how long ago each payment
  // window closed, with the historic opening balance in its own bucket.
  // Adds up to owed + arrears to the penny.
  const aged = agedFromEvals(evals, asOf, arrears)
  const firstMissed = evals.filter(e => missedOwed(e, asOf) > 0).sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1))[0]

  const noticeEnd = p.status === 'notice_given' ? (t?.expected_move_out || t?.tenancy_end || p.tenancy_end || null) : null

  return {
    id: p.id,
    name: String(p.name || p.address || 'Property').trim(),
    companyId: p.company_id || null,
    company: p.company?.name || '',
    status: p.status,
    letLabel: LET_LABEL[p.status] || p.status,
    let: isLet(p.status),
    stl: isStl,
    vacantSince: !isLet(p.status) ? (p.vacant_since || null) : null,
    tenancyEnd: noticeEnd,
    // The same date as ISO when it can be read as one, and whether it has
    // already gone by (a record that was never updated).
    tenancyEndIso: looseDate(noticeEnd),
    tenancyEndPassed: !!(looseDate(noticeEnd) && looseDate(noticeEnd) < asOf),
    // The tracker shows the property's own rent and due day.
    rent: Number(p.rent_pcm) || (t ? round2(monthlyRent(t)) : 0),
    dueDay: dueDayLabel(p.rent_due_day),
    months,
    counts,
    received: round2(received),
    thisMonth: cur ? { state: cur.state, expected: cur.expected, received: cur.received, needsBackfill: cur.needsBackfill } : null,
    owed,
    assumedOwed,
    overlaps,
    paidNoAmountMonths: paidNoAmount.length,
    paidNoAmountValue,
    missedMonths,
    arrears: round2(arrears),
    aged,
    recent,
    shortfallYear,
    shortfallTenancy: tenancyStart ? shortfallTenancy : null,
    tenancyStart,
    // The tenancy began before rent tracking did, so its shortfall is from go-live.
    tenancyBeforeTracking: !!(tenancyStart && tenancyStart < GO_LIVE),
    tenant: isLet(p.status) && !isStl ? (t?.tenant_name || tenancy?.tenant_name || p.tenant_name || null) : null,
    yearDue,
    yearCollected,
    monthDue, monthCollected, monthStill: round2(Math.max(0, monthDue - monthCollected)),
    oldestMissed: firstMissed ? monthName({ year: Number(firstMissed.periodStart.slice(0, 4)), month: Number(firstMissed.periodStart.slice(5, 7)) }) : null,
    lettable: !['refurb'].includes(p.status),
  }
}

// This month and the three before it, oldest first.
function recentMonths(thisMo, count = 4) {
  const out = []
  for (let i = count - 1; i >= 0; i--) {
    const idx = thisMo.year * 12 + thisMo.month - 1 - i
    const year = Math.floor(idx / 12), month = (idx % 12) + 1
    out.push({ year, month, label: MONTH_SHORT[month - 1] })
  }
  return out
}

// Buildings: 2+ units sharing a name tail ("Room 1, Piers View") group under
// one header, singles stay flat. Same keys as the tracker.
function groupBuildings(cards) {
  const groups = [], byKey = new Map()
  for (const c of cards) {
    const key = buildingKeyFromName(c.name) || `__solo__${c.id}`
    if (!byKey.has(key)) { byKey.set(key, groups.length); groups.push({ key, name: buildingTailFromName(c.name) || c.name, cards: [] }) }
    groups[byKey.get(key)].cards.push(c)
  }
  for (const g of groups) {
    g.building = g.cards.length > 1
    if (g.building) {
      g.cards.sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { numeric: true }))
      g.rent = round2(g.cards.reduce((s, c) => s + c.rent, 0))
      g.received = round2(g.cards.reduce((s, c) => s + c.received, 0))
      g.missed = g.cards.reduce((s, c) => s + c.counts.missed, 0)
      g.due = g.cards.reduce((s, c) => s + c.counts.due, 0)
    }
  }
  return groups
}

// Whether the agent report (the emailed PDF and the Reports download, which
// must stay identical) carries the arrears Reason column. Ruled on by Justin,
// 20 Nov 2026: on. Notes are written knowing agents will read the reason text.
export const AGENT_REPORT_INCLUDE_NOTES = true

/**
 * Build the report.
 * @param {object[]} properties  fetchProperties shape
 * @param {object}   opts
 * @param {object}   opts.agent      { id, name } estate_agents row
 * @param {object[]} [opts.companies] company rows ({ id, name, color, logo_url })
 * @param {string}   [opts.asOf]     ISO date, default today
 * @param {boolean}  [opts.includeNotes] add each owing property's arrears
 *   explanation (rent brief C6) to the Rent owed table. Off by default: notes
 *   can hold sensitive text, so nothing from them reaches the emailed report
 *   unless a caller asks for it.
 * @param {Map}      [opts.notesByProperty] currentNotes() output, fetched by
 *   the caller. A property with no written reason shows "Awaiting review";
 *   no text is ever made up.
 * @param {object}   [opts.previous] the weekly snapshot of the last report
 *   sent (weeklySnapshot() below, as stored in report_snapshots). With it the
 *   model carries `changes`: what moved since then.
 */
export function buildAgentReport(properties, { agent, companies = [], asOf = isoToday(), stl = null, includeNotes = false, notesByProperty = null, previous = null } = {}) {
  const thisMo = monthKey(asOf)
  const year = thisMo.year
  const scoped = (properties || []).filter(p =>
    !p.deleted_at && !p.archived_at && REPORTED.includes(p.status) && managedByAgent(p, agent))
  const cards = scoped.map(p => propertyCard(p, { asOf, year, thisMo }))
    .sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name, 'en-GB', { numeric: true }))

  const coById = new Map((companies || []).map(c => [c.id, c]))
  const byCompany = []
  for (const c of cards) {
    let g = byCompany.find(x => x.companyId === c.companyId)
    if (!g) {
      const co = coById.get(c.companyId) || {}
      g = { companyId: c.companyId, company: c.company || co.name || 'No company', color: co.color || null, logoUrl: co.logo_url || null, cards: [] }
      byCompany.push(g)
    }
    g.cards.push(c)
  }
  for (const g of byCompany) {
    const sum = k => g.cards.reduce((s, c) => s + c.counts[k], 0)
    g.counts = { paid: sum('paid'), due: sum('due'), missed: sum('missed'), nc: sum('nc'), backfill: sum('backfill') }
    // The tracker's company total leaves short-term lets out.
    g.received = round2(g.cards.filter(c => !c.stl).reduce((s, c) => s + c.received, 0))
    g.owed = round2(g.cards.reduce((s, c) => s + c.owed + c.arrears, 0))
    g.aged = sumAged(g.cards.map(c => c.aged))
    g.groups = groupBuildings(g.cards)
    // Company last-4-months totals, long-term lets only (as the tracker).
    // The shortfall is summed property by property, so one tenant's
    // overpayment never hides another's shortfall.
    const lt = g.cards.filter(c => !c.stl)
    g.recent = recentMonths(thisMo).map((mo, i) => ({
      ...mo,
      due: round2(lt.reduce((s, c) => s + c.recent[i].due, 0)),
      collected: round2(lt.reduce((s, c) => s + c.recent[i].collected, 0)),
      shortfall: round2(lt.reduce((s, c) => s + c.recent[i].shortfall, 0)),
      stillDue: round2(lt.reduce((s, c) => s + c.recent[i].stillDue, 0)),
    }))
    g.shortfall4 = round2(g.recent.reduce((s, r) => s + r.shortfall, 0))
    g.shortfallYear = round2(g.cards.reduce((s, c) => s + c.shortfallYear, 0))
    g.shortfallTenancy = round2(g.cards.reduce((s, c) => s + (c.shortfallTenancy || 0), 0))
    g.noTenancyStart = g.cards.filter(c => c.let && !c.stl && !c.tenancyStart).length
    Object.assign(g, rollUp(g.cards))
    g.missedMonths = g.cards.reduce((s, c) => s + c.missedMonths, 0)
    g.notLet = g.cards.filter(c => !c.let).length
  }

  const units = cards.length
  const letUnits = cards.filter(c => c.let).length
  let expected = 0, received = 0
  for (const c of cards) {
    const m = c.thisMonth
    if (!m || c.stl || [STATE.STL, STATE.NOT_COLLECTIBLE, STATE.LEGACY, STATE.FUTURE].includes(m.state) || m.needsBackfill) continue
    expected = round2(expected + (m.expected || 0))
    received = round2(received + Math.min(m.received || 0, m.expected || 0))
  }
  const owing = cards.filter(c => c.owed > 0 || c.arrears > 0).sort((a, b) => (b.owed + b.arrears) - (a.owed + a.arrears))
  for (const c of owing) {
    const note = includeNotes ? notesByProperty?.get?.(c.id)?.current || null : null
    if (includeNotes) {
      c.explanation = explanationLabel(note)
      // What happens next, when the note says: the action, who has it, and by when.
      c.nextAction = String(note?.next_action || '').trim() || null
      c.actionOwner = String(note?.owner || '').trim() || null
      c.followUp = looseDate(note?.follow_up_date)
    }
    c.owedStatus = owedStatus(c, note, !!includeNotes)
  }
  // Owed, split by how far it can be relied on.
  const owedOf = c => round2(c.shortfallYear + c.arrears)
  const owedSplit = {
    notesKnown: !!includeNotes,
    reviewed: round2(owing.filter(c => !c.owedStatus.verify).reduce((s, c) => s + owedOf(c), 0)),
    toVerify: round2(owing.filter(c => c.owedStatus.verify).reduce((s, c) => s + owedOf(c), 0)),
    toVerifyCount: owing.filter(c => c.owedStatus.verify).length,
    parts: OWED_STATUS_ORDER.map(k => {
      const list = owing.filter(c => c.owedStatus.key === k)
      return { ...OWED_STATUS[k], count: list.length, amount: round2(list.reduce((s, c) => s + owedOf(c), 0)) }
    }).filter(x => x.count),
  }
  for (const g of byCompany) g.toVerify = round2(g.cards.filter(c => c.owedStatus?.verify).reduce((s, c) => s + owedOf(c), 0))
  const changes = changesSince(previous, cards, { asOf, year })
  if (changes) for (const c of owing) c.newOwing = changes.newIds.has(c.id)
  const notLet = cards.filter(c => !c.let)

  return {
    agent: agent ? { id: agent.id, name: agent.name } : null,
    asOf,
    year,
    includeNotes: !!includeNotes,
    thisMonth: { ...thisMo, label: monthName(thisMo) },
    months: MONTH_SHORT.map((label, i) => ({ month: i + 1, label })),
    recentMonths: recentMonths(thisMo),
    lines: cards,
    byCompany,
    stl: stl ? stlSection(scoped.filter(p => p.status === 'short_term_let'), stl, { asOf, year }) : [],
    owing,
    notLet,
    changes,
    records: recordsToComplete(cards, { year }),
    summary: {
      owedSplit,
      units,
      letUnits,
      notLetUnits: units - letUnits,
      occupancy: units ? Math.round((letUnits / units) * 100) : null,
      expected,
      received,
      rate: expected > 0 ? Math.min(100, Math.round((received / expected) * 100)) : null,
      owed: round2(cards.reduce((s, c) => s + c.owed, 0)),
      arrears: round2(cards.reduce((s, c) => s + c.arrears, 0)),
      aged: sumAged(cards.map(c => c.aged)),
      owingCount: owing.length,
      yearReceived: round2(byCompany.reduce((s, g) => s + g.received, 0)),
      // Last 4 months across every company: what fell short once the payment
      // window closed, and what is still inside it.
      shortfall4: round2(byCompany.reduce((s, g) => s + g.recent.reduce((t, r) => t + r.shortfall, 0), 0)),
      stillDue4: round2(byCompany.reduce((s, g) => s + g.recent.reduce((t, r) => t + r.stillDue, 0), 0)),
      due4: round2(byCompany.reduce((s, g) => s + g.recent.reduce((t, r) => t + r.due, 0), 0)),
      missedMonths: cards.reduce((s, c) => s + c.missedMonths, 0),
      shortfallYear: round2(cards.reduce((s, c) => s + c.shortfallYear, 0)),
      shortfallTenancy: round2(cards.reduce((s, c) => s + (c.shortfallTenancy || 0), 0)),
      noTenancyStart: cards.filter(c => c.let && !c.stl && !c.tenancyStart).length,
      assumedOwed: round2(cards.reduce((s, c) => s + c.assumedOwed, 0)),
      assumedOwedCount: cards.filter(c => c.assumedOwed > 0).length,
      overlapProperties: cards.filter(c => c.overlaps.length).map(c => c.name),
      paidNoAmountMonths: cards.reduce((s, c) => s + c.paidNoAmountMonths, 0),
      paidNoAmountValue: round2(cards.reduce((s, c) => s + c.paidNoAmountValue, 0)),
      ...rollUp(cards),
    },
  }
}

// The figures a later report compares itself with: the report_snapshots row
// the edge function stores each time the weekly email goes out. A compact
// copy, as snapshotFromAgentReport(): no tenant names, notes or month tiles.
export const WEEKLY_SNAPSHOT_KIND = 'agent_weekly'
export function weeklySnapshot(model) {
  const s = model.summary
  return {
    kind: WEEKLY_SNAPSHOT_KIND,
    agent_id: model.agent?.id || null,
    as_of: model.asOf,
    period: String(model.asOf).slice(0, 7),
    summary: { agentName: model.agent?.name || null, year: model.year, units: s.units, notLetUnits: s.notLetUnits, totalOwed: round2(s.shortfallYear + s.arrears), yearCollected: s.yearCollected, yearDue: s.yearDue },
    lines: model.lines.map(c => ({ id: c.id, owed: round2(c.shortfallYear + c.arrears), received: c.stl ? 0 : c.received, let: c.let })),
  }
}

// What moved since the last report, property by property, over the
// properties in this report only (so a report for part of a portfolio
// compares like with like). Null when there is nothing to compare with: no
// earlier snapshot, one from today or later, or one more than five weeks old.
function changesSince(previous, cards, { asOf, year }) {
  const since = String(previous?.as_of || '').slice(0, 10)
  if (!since || !Array.isArray(previous?.lines) || since >= asOf) return null
  const days = Math.round((Date.parse(asOf) - Date.parse(since)) / 864e5)
  if (!(days > 0) || days > 35) return null
  const old = new Map(previous.lines.map(l => [l.id, l]))
  const sameYear = Number(previous.summary?.year) === year
  let owedOld = 0, owedNew = 0, received = 0, notLetOld = 0, notLetNew = 0
  const fresh = [], cleared = []
  for (const c of cards) {
    const now = round2(c.shortfallYear + c.arrears), o = old.get(c.id)
    owedNew = round2(owedNew + now)
    if (!c.let) notLetNew++
    // A property that was not in the last report has nothing to compare.
    if (!o) continue
    const was = round2(o.owed)
    owedOld = round2(owedOld + was)
    if (o.let === false) notLetOld++
    if (sameYear && !c.stl) received = round2(received + Math.max(0, c.received - (Number(o.received) || 0)))
    if (was <= 0 && now > 0) fresh.push({ id: c.id, name: c.name, amount: now })
    if (was > 0 && now <= 0) cleared.push({ id: c.id, name: c.name, amount: was })
  }
  const known = cards.filter(c => old.has(c.id))
  const owedKnown = round2(known.reduce((s, c) => s + c.shortfallYear + c.arrears, 0))
  const by = (a, b) => b.amount - a.amount
  return {
    since, days,
    // Rent recorded as received since then. Null across a new year, where
    // the year's running total starts again.
    received: sameYear ? received : null,
    owed: { old: owedOld, new: owedKnown, delta: round2(owedKnown - owedOld) },
    newOwing: fresh.sort(by), newOwingTotal: round2(fresh.reduce((s, x) => s + x.amount, 0)),
    cleared: cleared.sort(by), clearedTotal: round2(cleared.reduce((s, x) => s + x.amount, 0)),
    notLet: { old: notLetOld, new: known.filter(c => !c.let).length },
    added: cards.length - known.length,
    newIds: new Set(fresh.map(x => x.id)),
  }
}

// Gaps in the records that make the report less reliable, each with the
// properties it applies to: what to fill in, not what to chase.
function recordsToComplete(cards, { year }) {
  const lt = cards.filter(c => !c.stl)
  const names = list => list.map(c => c.name)
  const out = []
  const add = (key, label, list, extra = {}) => { if (list.length) out.push({ key, label, count: list.length, names: names(list), ...extra }) }
  const assumed = lt.filter(c => c.assumedOwed > 0)
  add('no_tenancy', 'No tenancy record: the amount owed is an estimate, rent assumed from 1 Jan at the listed rent', assumed,
    { amount: round2(assumed.reduce((s, c) => s + c.assumedOwed, 0)) })
  add('notice_passed', 'Notice given, but the leaving date has passed', cards.filter(c => c.status === 'notice_given' && c.tenancyEndPassed))
  add('notice_no_date', 'Notice given with no leaving date', cards.filter(c => c.status === 'notice_given' && !c.tenancyEndIso))
  add('no_start', 'Let, with no tenancy start date', lt.filter(c => c.let && !c.tenancyStart))
  add('no_tenant', 'Let, with no tenant name', lt.filter(c => c.let && !c.tenant))
  add('no_rent', 'No monthly rent set', lt.filter(c => !c.rent))
  add('no_empty_since', 'Not let, with no date it became empty (so the rent lost cannot be worked out)', lt.filter(c => !c.let && !c.vacantSince))
  add('overlap', 'Possible rent charged twice (overlapping rent periods)', lt.filter(c => c.overlaps.length))
  const noAmount = lt.filter(c => c.paidNoAmountMonths > 0)
  add('paid_no_amount', `Months marked paid in ${year} with no amount entered (left out of due and collected)`, noAmount,
    { months: noAmount.reduce((s, c) => s + c.paidNoAmountMonths, 0), amount: round2(noAmount.reduce((s, c) => s + c.paidNoAmountValue, 0)) })
  return out
}

// Rent roll, year-to-date and this-month figures over a set of cards.
// Long-term lets only; short-term lets have their own section.
function rollUp(cards) {
  const lt = cards.filter(c => !c.stl)
  const sum = f => round2(lt.reduce((s, c) => s + (f(c) || 0), 0))
  const yearDue = sum(c => c.yearDue), yearCollected = sum(c => c.yearCollected)
  return {
    rentRoll: sum(c => (c.let ? c.rent : 0)),
    emptyCost: sum(c => (!c.let && c.lettable ? c.rent : 0)),
    refurbRent: sum(c => (!c.let && !c.lettable ? c.rent : 0)),
    yearDue, yearCollected,
    yearRate: yearDue > 0 ? Math.min(100, Math.round((yearCollected / yearDue) * 1000) / 10) : null,
    monthDue: sum(c => c.monthDue), monthCollected: sum(c => c.monthCollected), monthStill: sum(c => c.monthStill),
  }
}

// Short-term lets, one block per building: this month and the year so far,
// with nights, occupancy, average nightly rate, booking value, platform fees,
// income after fees, the manager's fee and what is left for the owner. Same
// arithmetic as the Short-Term Let Income page (stlIncome.js).
function stlSection(stlProps, { bookings = [], adjustments = [], managers = [], mappings = [] }, { asOf, year }) {
  if (!stlProps.length) return []
  const today = new Date(`${asOf}T12:00:00Z`)
  const rates = observedChannelRates(bookings)
  const groups = new Map()
  for (const p of stlProps) {
    const key = `${p.company_id}|${buildingKeyFromName(p.name) || p.id}`
    if (!groups.has(key)) groups.set(key, { name: buildingTailFromName(p.name) || p.name, company: p.company?.name || '', companyId: p.company_id, props: [] })
    groups.get(key).props.push(p)
  }
  const [y, m] = asOf.split('-').map(Number)
  const monthFrom = `${asOf.slice(0, 7)}-01`
  const monthTo = monthBounds(y, m).end
  const out = []
  for (const g of groups.values()) {
    const ids = new Set(g.props.map(p => p.id))
    const own = bookings.filter(b => ids.has(b.property_id))
    const ownAdj = adjustments.filter(a => ids.has(a.property_id))
    let rooms = 0
    for (const p of g.props) { const u = unitCount(p, bookings, mappings); if (u) rooms += u }
    const period = (from, to) => {
      const sm = summariseStl(own, ownAdj, { from, to, roomCount: rooms || null, rates, today })
      const pay = managerPayouts(own, ownAdj, g.props, managers, { from, to, rates })
      const managerFee = round2(pay.reduce((s, r) => s + r.amount, 0))
      return {
        bookings: sm.bookings, nights: sm.nights,
        occupancy: sm.occupancyToDate ?? sm.occupancyAchieved ?? sm.occupancy,
        achieved: sm.occupancyAchieved,
        adr: sm.adr, gross: sm.gross, platformFees: sm.platformFees, netAfterFees: sm.netAfterFees,
        managerFee, toOwner: round2(sm.netAfterFees - managerFee), months: sm.months,
      }
    }
    // The year's occupancy is measured from the first month with a booking:
    // the months before a building opened are not vacancies (the Short-Term
    // Let Income page's "achieved" basis).
    const yearSum = period(`${year}-01-01`, asOf)
    const traded = (yearSum.months || []).find(mo => mo.occupiedNights > 0 || mo.bookings > 0)
    if (traded && yearSum.achieved != null) { yearSum.occupancy = yearSum.achieved; yearSum.occupancyFrom = MONTH_SHORT[traded.month - 1] }
    out.push({
      ...g, rooms, totalRooms: g.props.length,
      manager: managers.find(mg => g.props.some(p => p.stl_manager_id === mg.id)) || null,
      month: period(monthFrom, monthTo),
      year: yearSum,
      // Month by month from January, each month's own figures.
      byMonth: Array.from({ length: m }, (_, i) => {
        const mm = String(i + 1).padStart(2, '0')
        return { label: MONTH_SHORT[i], ...period(`${y}-${mm}-01`, monthBounds(y, i + 1).end) }
      }),
    })
  }
  return out
}
