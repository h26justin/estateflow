// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildAgentReport, managedByAgent, dueDayLabel, weeklySnapshot, WEEKLY_SNAPSHOT_KIND, looseDate } from '../agentReport'
import { emailSubject, emailHeadlines, emailHtml, emailChanges, topOwing } from '../agentReportEmail'
import { bundleAgentReport, OUT } from '../../../scripts/build-agent-report.mjs'
import { readFileSync } from 'node:fs'

const AGENT = { id: 'ag1', name: 'Propertunity' }
const RMS = { id: 'ag2', name: 'RMS Letting' }

function prop(id, over = {}) {
  return {
    id, name: `Flat ${id}`, company_id: 'c1', company: { name: 'ExH Property Group' },
    status: 'rented', rent_pcm: 500, rent_due_day: 1, managed_by_agent_id: AGENT.id,
    rent_payments: [], tenancies: [], rent_receipts: [], non_chargeable_periods: [], rent_overrides: [], stl_bookings: [],
    ...over,
  }
}
const month = (id, m, status, amount = null) => ({ id: `${id}-${m}`, year: 2026, month: m, status, amount })

describe('managedByAgent', () => {
  it('uses the agent id, falling back to the managed_by text only when no agent is linked', () => {
    expect(managedByAgent(prop('a'), AGENT)).toBe(true)
    expect(managedByAgent(prop('b', { managed_by_agent_id: RMS.id, managed_by: 'Propertunity' }), AGENT)).toBe(false)
    expect(managedByAgent(prop('c', { managed_by_agent_id: null, managed_by: ' propertunity ' }), AGENT)).toBe(true)
    expect(managedByAgent(prop('d', { managed_by_agent_id: null, managed_by: null }), AGENT)).toBe(false)
  })
})

describe('buildAgentReport', () => {
  const asOf = '2026-10-05'
  const props = [
    // Paid through September, October due on the 1st, window still open on the 5th? default 5 days -> closes 6th
    prop('1', { rent_payments: [month('1', 8, 'paid', 500), month('1', 9, 'paid', 500), month('1', 10, 'unpaid')] }),
    // Missed September
    prop('2', { rent_payments: [month('2', 8, 'paid', 500), month('2', 9, 'unpaid'), month('2', 10, 'unpaid')] }),
    prop('3', { status: 'vacant', vacant_since: '2026-08-01', rent_payments: [month('3', 9, 'unpaid')] }),
    prop('4', { managed_by_agent_id: RMS.id }),                  // someone else's
    prop('5', { status: 'sold' }),                               // not reported
    prop('6', { status: 'short_term_let', name: 'Room 1, Piers View', rent_payments: [month('6', 10, 'paid', 120)] }),
    prop('7', { status: 'short_term_let', name: 'Room 2, Piers View', rent_payments: [month('7', 10, 'paid', 80)] }),
  ]
  const r = buildAgentReport(props, { agent: AGENT, asOf })

  it('scopes to the agent and counts units', () => {
    expect(r.summary.units).toBe(5)
    expect(r.summary.letUnits).toBe(4)
    expect(r.lines.map(l => l.name)).not.toContain('Flat 4')
    expect(r.lines.map(l => l.name)).not.toContain('Flat 5')
  })

  it('groups by company with the company logo, and buildings within a company', () => {
    const withCo = buildAgentReport(props, { agent: AGENT, asOf, companies: [{ id: 'c1', name: 'ExH Property Group', color: '#3b4a3f', logo_url: 'https://x/logo.png' }] })
    expect(withCo.byCompany).toHaveLength(1)
    const g = withCo.byCompany[0]
    expect(g).toMatchObject({ company: 'ExH Property Group', color: '#3b4a3f', logoUrl: 'https://x/logo.png' })
    const piers = g.groups.find(gr => gr.building)
    expect(piers.name).toBe('Piers View')
    expect(piers.cards).toHaveLength(2)
    // Short-term lets stay out of the company's received total, as on the tracker.
    expect(g.received).toBe(1500)
  })

  it('reports missed rent as owed but not rent that is still in its window', () => {
    expect(r.owing.map(l => l.name)).toEqual(['Flat 2'])
    expect(r.summary.owed).toBe(500)
    const f1 = r.lines.find(l => l.name === 'Flat 1')
    expect(f1.thisMonth.state).toBe('due')
  })

  it('lists properties that are not let', () => {
    expect(r.notLet.map(l => l.name)).toEqual(['Flat 3'])
    expect(r.notLet[0].vacantSince).toBe('2026-08-01')
  })

  it('lays out Jan to Dec of this year with the tracker counts', () => {
    const f2 = r.lines.find(l => l.name === 'Flat 2')
    expect(f2.months.map(m => m.label)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
    expect(f2.months[8]).toMatchObject({ state: 'missed' })
    expect(f2.months[9]).toMatchObject({ current: true, state: 'due' })
    expect(f2.months[10].future).toBe(true)
    expect(f2.counts).toMatchObject({ paid: 1, due: 1, missed: 1 })
    expect(f2.received).toBe(500)
    expect(f2.letLabel).toBe('Rented')
  })

  it('shows the last 4 months as due against collected, shortfall only once the window has closed', () => {
    const f2 = r.lines.find(l => l.name === 'Flat 2')
    expect(f2.recent.map(m => m.label)).toEqual(['Jul', 'Aug', 'Sep', 'Oct'])
    expect(f2.recent[1]).toMatchObject({ due: 500, collected: 500, shortfall: 0 })
    expect(f2.recent[2]).toMatchObject({ due: 500, collected: 0, shortfall: 500, stillDue: 0 })
    expect(f2.recent[3]).toMatchObject({ due: 500, collected: 0, shortfall: 0, stillDue: 500 })
    const g = r.byCompany[0]
    expect(g.recent[2].shortfall).toBe(500)
    expect(g.recent[3].stillDue).toBe(1000)
  })

  it('leaves a month paid with no amount out of due and collected, as the tracker does (decision 1, 19 Nov 2026)', () => {
    const over = buildAgentReport([prop('o', {
      rent_payments: [month('o', 7, 'unpaid'), month('o', 8, 'unpaid')],
      rent_overrides: [{ id: 'x1', rent_payment_id: 'o-7', state: 'paid', reason: 'agent confirmed', created_at: '2026-08-01' }],
    })], { agent: AGENT, asOf })
    const jul = over.lines[0].recent.find(m => m.label === 'Jul')
    expect(jul).toMatchObject({ state: 'paid', due: 0, collected: 0, shortfall: 0, assumed: true })
    expect(over.summary.paidNoAmountMonths).toBe(1)
    expect(over.summary.paidNoAmountValue).toBe(500)
    const aug = over.lines[0].recent.find(m => m.label === 'Aug')
    expect(aug).toMatchObject({ state: 'missed', collected: 0, shortfall: 500 })
  })

  it('measures the shortfall for the year and since the current tenancy began', () => {
    const t = buildAgentReport([prop('t', {
      rent_payments: [month('t', 5, 'unpaid'), month('t', 6, 'unpaid'), month('t', 7, 'paid', 500)],
      tenancies: [{ id: 'tn', tenancy_start: '2026-06-01', rent_amount: 500, rent_frequency: 'monthly', rent_due_day: 1, status: 'rented' }],
    })], { agent: AGENT, asOf })
    const c = t.lines[0]
    expect(c.tenancyStart).toBe('2026-06-01')
    expect(c.shortfallTenancy).toBe(500)   // June only; May was before this tenancy
    expect(c.shortfallYear).toBe(500)      // May is not collectible (before the tenancy), June missed
    const none = buildAgentReport([prop('n', { rent_payments: [month('n', 8, 'unpaid')] })], { agent: AGENT, asOf })
    expect(none.lines[0]).toMatchObject({ tenancyStart: null, shortfallTenancy: null, shortfallYear: 500 })
    const since = buildAgentReport([prop('s', { tenant_since: '2024-03-01', rent_payments: [month('s', 8, 'unpaid')] })], { agent: AGENT, asOf })
    expect(since.lines[0]).toMatchObject({ tenancyStart: '2024-03-01', tenancyBeforeTracking: true, shortfallTenancy: 500 })
  })

  it('formats the due day like the tracker', () => {
    expect(dueDayLabel('28')).toBe('28th')
    expect(dueDayLabel(2)).toBe('2nd')
    expect(dueDayLabel(11)).toBe('11th')
    expect(dueDayLabel('1st')).toBe('1st')
    expect(dueDayLabel(null)).toBe(null)
  })

  it('names the tenant on let properties only, so the agent knows who to chase', () => {
    const r2 = buildAgentReport([prop('9', { tenant_name: 'Jane Tenant' }), prop('8', { status: 'vacant', tenant_name: 'Old Tenant' })], { agent: AGENT, asOf })
    expect(r2.lines.find(l => l.name === 'Flat 9').tenant).toBe('Jane Tenant')
    expect(r2.lines.find(l => l.name === 'Flat 8').tenant).toBe(null)
  })

  it('totals the year to date, this month, the rent roll and what empty properties cost', () => {
    expect(r.summary.rentRoll).toBe(1000)          // Flat 1 + Flat 2 (STL rooms excluded)
    expect(r.summary.emptyCost).toBe(500)          // Flat 3 vacant
    expect(r.summary.yearDue).toBe(2000)           // Aug + Sep for Flats 1 and 2; October is still in its window
    expect(r.summary.yearCollected).toBe(1500)
    expect(r.summary.yearRate).toBe(75)
    expect(r.summary.yearDue).toBe(r.summary.yearCollected + r.summary.shortfallYear)
    expect(r.summary.monthDue).toBe(1000)
    expect(r.summary.monthStill).toBe(1000)
    expect(r.lines.find(l => l.name === 'Flat 2').oldestMissed).toBe('Sep 2026')
  })

  it('builds the short-term let section from bookings, fees and the manager', () => {
    const bookings = [
      { id: 'b1', property_id: '6', status: 'confirmed', source: 'airbnb', arrival: '2026-10-01', departure: '2026-10-03', total_amount: 200, channel_commission: 30, hostaway_listing_id: 'L6' },
      { id: 'b2', property_id: '7', status: 'confirmed', source: 'airbnb', arrival: '2026-09-10', departure: '2026-09-12', total_amount: 100, channel_commission: 15, hostaway_listing_id: 'L7' },
    ]
    const withStl = buildAgentReport(props.map(p => p.status === 'short_term_let' ? { ...p, stl_manager_id: 'm1' } : p), {
      agent: AGENT, asOf, stl: { bookings, adjustments: [], managers: [{ id: 'm1', name: 'Stacey', percentage: 10, basis: 'net_after_platform_fees', active: true }], mappings: [] },
    })
    const b = withStl.stl[0]
    expect(b.name).toBe('Piers View')
    expect(b.rooms).toBe(2)
    expect(b.month).toMatchObject({ gross: 200, platformFees: 30, netAfterFees: 170, managerFee: 17, toOwner: 153 })
    expect(b.year).toMatchObject({ gross: 300, netAfterFees: 255, toOwner: 229.5, nights: 4 })
    expect(b.year.adr).toBe(75)
  })
})

describe('agent-weekly-report edge function bundle', () => {
  it('is up to date with src/lib (run node scripts/build-agent-report.mjs)', async () => {
    expect(readFileSync(OUT, 'utf8')).toBe(await bundleAgentReport())
  })

  it('exports what index.ts imports for the Reason column, and the switch is on', async () => {
    const bundle = await import(OUT)
    expect(typeof bundle.currentNotes).toBe('function')
    expect(bundle.AGENT_REPORT_INCLUDE_NOTES).toBe(true)
    const index = readFileSync(OUT.replace('report.bundle.js', 'index.ts'), 'utf8')
    expect(index).toMatch(/includeNotes: AGENT_REPORT_INCLUDE_NOTES, notesByProperty/)
    // The email and the week-on-week snapshot come from the bundle too.
    for (const fn of ['emailSubject', 'emailHtml', 'weeklySnapshot']) expect(typeof bundle[fn]).toBe('function')
    expect(bundle.WEEKLY_SNAPSHOT_KIND).toBe('agent_weekly')
  })
})

describe('report dates', () => {
  it('shows free-text end dates as written, never "undefined undefined"', async () => {
    const { dateShort, dateLong } = await import('../agentReportPdf')
    expect(dateShort('2026-11-26')).toBe('26 Nov 2026')
    expect(dateShort('Monthly Rolling')).toBe('Monthly Rolling')
    expect(dateShort('2nd August 2025')).toBe('2nd August 2025')
    expect(dateShort(null)).toBe('-')
    expect(dateLong('16 Dec 2024')).toBe('16 Dec 2024')
    expect(dateShort('Monthly Rolling')).not.toMatch(/undefined|NaN/)
  })
})

describe('overlapping rent periods (decision 4)', () => {
  it('lists a property whose agent cycle overlaps a charged calendar month', () => {
    const p = { id: 'ov', name: 'Flat OV', status: 'rented', rent_pcm: 650, managed_by_agent_id: 'ag', company: { name: 'Co' }, company_id: 'c',
      tenancies: [], rent_receipts: [], non_chargeable_periods: [], rent_overrides: [], stl_bookings: [],
      rent_payments: [
        { id: 'r1', year: 2026, month: 9, status: 'paid', amount: 650, period_start: '2026-09-06', period_end: '2026-10-05' },
        { id: 'r2', year: 2026, month: 10, status: 'void', amount: null, period_start: '2026-10-01', period_end: '2026-10-31' },
      ] }
    const rep = buildAgentReport([p], { agent: { id: 'ag', name: 'A' }, asOf: '2026-11-18' })
    expect(rep.lines[0].overlaps).toEqual([{ a: '2026-09-06 to 2026-10-05', b: '2026-10-01 to 2026-10-31', days: 5 }])
    expect(rep.summary.overlapProperties).toEqual(['Flat OV'])
  })
})

describe('how far the amount owed can be relied on', () => {
  const asOf = '2026-10-05'
  const tenancy = id => [{ id: `t${id}`, tenancy_start: '2026-01-01', rent_amount: 500, rent_frequency: 'monthly', rent_due_day: 1, status: 'active' }]
  const owes = (id, over = {}) => prop(id, { tenancies: tenancy(id), rent_payments: [month(id, 8, 'paid', 500), month(id, 9, 'unpaid')], ...over })
  const note = (id, f) => [id, { current: { id: `n${id}`, property_id: id, period: '2026-10', created_at: '2026-10-01', ...f } }]
  const notes = new Map([
    note('a', { reason: 'Tenant lost their job, payment plan agreed.', status: 'open', next_action: 'Review the plan', owner: 'Gareth', follow_up_date: '2026-10-20' }),
    note('b', { reason: 'No arrears. September paid on the 28th, not matched yet.', status: 'open' }),
    note('c', { reason: 'Tenant says it was paid in cash.', status: 'needs_investigation' }),
  ])
  const r = buildAgentReport([owes('a'), owes('b'), owes('c'), owes('d'), owes('e', { tenancies: [] })], { agent: AGENT, asOf, includeNotes: true, notesByProperty: notes })
  const status = id => r.owing.find(c => c.id === id).owedStatus.key

  it('gives every owing property a status from its tenancy record and its note', () => {
    expect(status('a')).toBe('reviewed')     // a written explanation
    expect(status('b')).toBe('disputed')     // the note itself says nothing is owed
    expect(status('c')).toBe('query')        // marked needs investigation
    expect(status('d')).toBe('review')       // nobody has written anything
    expect(status('e')).toBe('no_record')    // no tenancy: the amount is an estimate
  })

  it('splits the total into reviewed and to verify, adding back up to the penny', () => {
    const s = r.summary
    expect(s.owedSplit.reviewed).toBe(500)
    expect(s.owedSplit.toVerify).toBe(2000)
    expect(s.owedSplit.reviewed + s.owedSplit.toVerify).toBe(s.shortfallYear + s.arrears)
    expect(s.owedSplit.parts.map(p => [p.key, p.count])).toEqual([['reviewed', 1], ['review', 1], ['no_record', 1], ['disputed', 1], ['query', 1]])
    expect(r.byCompany[0].toVerify).toBe(2000)
  })

  it('carries the next step from the note, and nothing when notes are off', () => {
    expect(r.owing.find(c => c.id === 'a')).toMatchObject({ nextAction: 'Review the plan', actionOwner: 'Gareth', followUp: '2026-10-20' })
    const off = buildAgentReport([owes('a'), owes('e', { tenancies: [] })], { agent: AGENT, asOf, notesByProperty: notes })
    const a = off.owing.find(c => c.id === 'a')
    expect(a.explanation).toBeUndefined()
    expect(a.nextAction).toBeUndefined()
    expect(a.owedStatus.key).toBe('unknown')
    expect(off.owing.find(c => c.id === 'e').owedStatus.key).toBe('no_record')
  })
})

describe('since the last report', () => {
  const tenancy = id => [{ id: `t${id}`, tenancy_start: '2026-01-01', rent_amount: 500, rent_frequency: 'monthly', rent_due_day: 1, status: 'active' }]
  const p = (id, months) => prop(id, { tenancies: tenancy(id), rent_payments: months })
  // Last week: Flat 1 owed September, Flat 2 was up to date.
  const before = [p('1', [month('1', 8, 'paid', 500), month('1', 9, 'unpaid')]), p('2', [month('2', 8, 'paid', 500)])]
  // This week: Flat 1 has paid September, Flat 2 has missed it, Flat 3 is new.
  const after = [p('1', [month('1', 8, 'paid', 500), month('1', 9, 'paid', 500)]), p('2', [month('2', 8, 'paid', 500), month('2', 9, 'unpaid')]), p('3', [month('3', 9, 'unpaid')])]
  const last = weeklySnapshot(buildAgentReport(before, { agent: AGENT, asOf: '2026-10-07' }))
  const r = buildAgentReport(after, { agent: AGENT, asOf: '2026-10-14', previous: last })

  it('keeps a snapshot with no tenant names or notes', () => {
    expect(last).toMatchObject({ kind: WEEKLY_SNAPSHOT_KIND, agent_id: AGENT.id, as_of: '2026-10-07', period: '2026-10' })
    expect(Object.keys(last.lines[0]).sort()).toEqual(['id', 'let', 'owed', 'received'])
    expect(JSON.stringify(last)).not.toMatch(/tenant/i)
  })

  it('reports what was received, cleared and newly owed, over properties in both reports', () => {
    const ch = r.changes
    expect(ch).toMatchObject({ since: '2026-10-07', days: 7, received: 500, clearedTotal: 500, newOwingTotal: 500, added: 1 })
    expect(ch.cleared.map(x => x.name)).toEqual(['Flat 1'])
    expect(ch.newOwing.map(x => x.name)).toEqual(['Flat 2'])
    // Flat 3 was not in the last report, so its debt is not a change.
    expect(ch.owed).toEqual({ old: 500, new: 500, delta: 0 })
    expect(r.owing.find(c => c.name === 'Flat 2').newOwing).toBe(true)
    expect(r.owing.find(c => c.name === 'Flat 3').newOwing).toBe(false)
  })

  it('compares with nothing when there is no earlier report, or only a stale one', () => {
    expect(buildAgentReport(after, { agent: AGENT, asOf: '2026-10-14' }).changes).toBe(null)
    expect(buildAgentReport(after, { agent: AGENT, asOf: '2026-10-07', previous: last }).changes).toBe(null)
    expect(buildAgentReport(after, { agent: AGENT, asOf: '2026-12-14', previous: last }).changes).toBe(null)
  })
})

describe('records to complete and stale dates', () => {
  const asOf = '2026-10-05'
  it('reads a free-text date and flags a leaving date that has passed', () => {
    expect(looseDate('2nd August 2025')).toBe('2025-08-02')
    expect(looseDate('16 Dec 2024')).toBe('2024-12-16')
    expect(looseDate('2027-01-12')).toBe('2027-01-12')
    expect(looseDate('Monthly Rolling')).toBe(null)
    const r = buildAgentReport([
      prop('1', { status: 'notice_given', tenancy_end: '2nd August 2025', tenant_name: 'A Tenant' }),
      prop('2', { status: 'notice_given', tenancy_end: '2027-01-12', tenant_name: 'B Tenant' }),
      prop('3', { status: 'vacant' }),
    ], { agent: AGENT, asOf })
    expect(r.lines.find(c => c.id === '1')).toMatchObject({ tenancyEndIso: '2025-08-02', tenancyEndPassed: true })
    expect(r.lines.find(c => c.id === '2')).toMatchObject({ tenancyEndIso: '2027-01-12', tenancyEndPassed: false })
    const rec = Object.fromEntries(r.records.map(x => [x.key, x]))
    expect(rec.notice_passed.names).toEqual(['Flat 1'])
    expect(rec.no_empty_since.names).toEqual(['Flat 3'])
    expect(rec.no_start.count).toBe(2)
    expect(rec.no_tenant).toBeUndefined()
  })

  it('measures short-let occupancy from the first month with a booking', () => {
    const rooms = [prop('6', { status: 'short_term_let', name: 'Room 1, Piers View' })]
    const bookings = [{ id: 'b1', property_id: '6', status: 'confirmed', source: 'airbnb', arrival: '2026-09-01', departure: '2026-09-16', total_amount: 900, channel_commission: 90, hostaway_listing_id: 'L6' }]
    const b = buildAgentReport(rooms, { agent: AGENT, asOf, stl: { bookings, adjustments: [], managers: [], mappings: [] } }).stl[0]
    // 15 nights of the 34 from 1 Sep to 4 Oct, not of the 277 since 1 Jan.
    expect(b.year.occupancyFrom).toBe('Sep')
    expect(b.year.occupancy).toBeGreaterThan(40)
  })
})

describe('the email around the report', () => {
  const tenancy = id => [{ id: `t${id}`, tenant_name: 'Private Person', tenancy_start: '2026-01-01', rent_amount: 500, rent_frequency: 'monthly', rent_due_day: 1, status: 'active' }]
  const props = [
    prop('1', { tenant_name: 'Private Person', tenancies: tenancy('1'), rent_payments: [month('1', 8, 'paid', 500), month('1', 9, 'unpaid')] }),
    prop('2', { status: 'notice_given', tenancy_end: '2nd August 2025' }),
    prop('3', { status: 'vacant', name: 'Flat <3>' }),
  ]
  const last = weeklySnapshot(buildAgentReport(props, { agent: AGENT, asOf: '2026-09-03' }))
  const model = buildAgentReport(props, { agent: AGENT, asOf: '2026-10-05', includeNotes: true, notesByProperty: new Map(), previous: last })

  it('leads with the amount owed and says how much is to verify', () => {
    expect(emailSubject(model)).toBe('Rent report Mon 5 October 2026: £500 owed across 1 property')
    expect(emailSubject(model, true)).toMatch(/^\[Preview\] /)
    const owed = emailHeadlines(model).find(h => h.title === 'Rent owed')
    expect(owed.text).toBe('£500 across 1 property. £500 of it is still to verify.')
    expect(topOwing(model)).toEqual([{ name: 'Flat 1', since: 'Sep 2026', owed: 500, status: 'Awaiting review', statusKey: 'review', isNew: true }])
  })

  it('does not call a leaving date that has passed the next tenant to leave', () => {
    const notice = emailHeadlines(model).find(h => h.title === 'Notice given')
    expect(notice.text).toBe('1 tenant leaving. 1 leaving date has already passed (Flat 2): the record needs updating.')
  })

  it('reports the week, keeps tenant names out of the body and escapes names', () => {
    expect(emailChanges(model).map(c => [c.label, c.value])).toEqual([['Rent received', '£0'], ['Arrears cleared', 'None'], ['New arrears', '£500'], ['Rent owed', 'Up £500']])
    const html = emailHtml(model)
    expect(html).toContain('Since the last report')
    // Every style value is filled in: no template placeholder reaches the reader.
    expect(html).not.toContain('${')
    expect(html).toContain('3 Sep 2026')
    expect(html).toContain('October so far')
    expect(html).toContain('Open the Rent Tracker')
    expect(html).not.toContain('Private Person')
    expect(html).not.toContain('Flat <3>')
    expect(emailHtml(buildAgentReport(props, { agent: AGENT, asOf: '2026-10-05' }))).not.toContain('Since the last report')
  })
})
