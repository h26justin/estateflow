import { describe, it, expect } from 'vitest'
import {
  isOpenJob, isUrgentJob, jobCost, attachProperties, filterJobs, sortJobs, groupJobsByProperty, summariseJobs,
  maintenanceCsvRows, contractorOptions, directoryMatch,
} from '../maintenanceJobs'
import { toCsv } from '../csv'
import { ALL_NAV, AUTO_ENABLE_NAV_KEYS, DEFAULT_NAV_KEYS, NAV_TOGGLE_OPTIONS } from '../nav'
import { ICON_NAMES } from '../icons'

const properties = [
  { id: 'p1', name: 'Flat 10, Elm House', address: '1 Elm Road', company_id: 'c1', company: { name: 'Alpha Ltd' } },
  { id: 'p2', name: 'Flat 2, Elm House', address: '1 Elm Road', company_id: 'c1', company: { name: 'Alpha Ltd' } },
  { id: 'p3', name: '13 Lumley Street', address: 'Durham', company_id: 'c2', company: { name: 'Beta Ltd' } },
]
const raw = [
  { id: 'j1', property_id: 'p1', title: 'Leaking tap', category: 'plumbing', priority: 'medium', status: 'open', contractor: 'Bob Smith', date_raised: '2026-10-01', quoted_cost: 120 },
  { id: 'j2', property_id: 'p2', title: 'No heating', category: 'plumbing', priority: 'urgent', status: 'in-progress', date_raised: '2026-11-20', actual_cost: 300, quoted_cost: 250 },
  { id: 'j3', property_id: 'p3', title: 'Roof tile', category: 'roofing', priority: 'high', status: 'complete', date_raised: '2026-09-01', date_resolved: '2026-09-10', actual_cost: 500 },
  { id: 'j4', property_id: 'p3', title: 'Damp patch', description: 'bedroom wall', priority: 'low', status: 'open', created_at: '2026-11-25T10:00:00Z', reported_by_tenant: true },
  { id: 'j5', property_id: 'gone', title: 'Orphan', priority: 'urgent', status: 'open' },
]
const jobs = attachProperties(raw, properties)
const ids = list => list.map(j => j.id)

describe('maintenance job predicates', () => {
  it('open means not complete; urgent means open at high or urgent priority', () => {
    expect(ids(jobs.filter(isOpenJob))).toEqual(['j1', 'j2', 'j4'])
    expect(ids(jobs.filter(isUrgentJob))).toEqual(['j2']) // j3 is high but complete
  })
  it('cost is actual, else quoted', () => {
    expect(jobCost(jobs[0])).toBe(120); expect(jobCost(jobs[1])).toBe(300); expect(jobCost(jobs[3])).toBe(0)
  })
})

describe('attachProperties', () => {
  it('drops jobs on properties the caller does not hold', () => {
    expect(ids(jobs)).toEqual(['j1', 'j2', 'j3', 'j4'])
    expect(jobs[0].property.name).toBe('Flat 10, Elm House')
  })
})

describe('filterJobs', () => {
  it('filters Open / Urgent / All', () => {
    expect(ids(filterJobs(jobs, { filter: 'open' }))).toEqual(['j1', 'j2', 'j4'])
    expect(ids(filterJobs(jobs, { filter: 'urgent' }))).toEqual(['j2'])
    expect(ids(filterJobs(jobs, { filter: 'all' }))).toEqual(['j1', 'j2', 'j3', 'j4'])
  })
  it('filters by company', () => {
    expect(ids(filterJobs(jobs, { filter: 'all', companyId: 'c2' }))).toEqual(['j3', 'j4'])
    expect(ids(filterJobs(jobs, { filter: 'all', companyIds: ['c2'] }))).toEqual(['j3', 'j4'])
    expect(ids(filterJobs(jobs, { filter: 'all', companyIds: [] }))).toEqual(['j1', 'j2', 'j3', 'j4'])
    expect(ids(filterJobs(jobs, { filter: 'all', companyIds: ['c1', 'c2'] }))).toEqual(['j1', 'j2', 'j3', 'j4'])
    expect(filterJobs(jobs, { filter: 'all', companyIds: ['nope'] })).toEqual([])
  })
  it('searches job, contractor and property text, every word required', () => {
    expect(ids(filterJobs(jobs, { filter: 'all', q: 'bob' }))).toEqual(['j1'])
    expect(ids(filterJobs(jobs, { filter: 'all', q: 'elm plumbing' }))).toEqual(['j1', 'j2'])
    expect(ids(filterJobs(jobs, { filter: 'all', q: 'LUMLEY damp' }))).toEqual(['j4'])
    expect(filterJobs(jobs, { filter: 'all', q: 'elm roofing' })).toEqual([])
  })
})

describe('sortJobs / groupJobsByProperty', () => {
  it('sorts by property in natural order and groups one block per property', () => {
    const groups = groupJobsByProperty(sortJobs(jobs, 'property'))
    expect(groups.map(g => g.property.name)).toEqual(['13 Lumley Street', 'Flat 2, Elm House', 'Flat 10, Elm House'])
    expect(ids(groups[0].jobs)).toEqual(['j4', 'j3']) // open before complete
  })
  it('sorts by priority with open jobs first', () => {
    expect(ids(sortJobs(jobs, 'priority'))).toEqual(['j2', 'j1', 'j4', 'j3'])
  })
  it('sorts by date raised, newest first, and by cost, highest first', () => {
    expect(ids(sortJobs(jobs, 'raised'))).toEqual(['j4', 'j2', 'j1', 'j3'])
    expect(ids(sortJobs(jobs, 'cost'))).toEqual(['j3', 'j2', 'j1', 'j4'])
  })
  it('does not mutate its input', () => {
    const before = ids(jobs); sortJobs(jobs, 'cost'); expect(ids(jobs)).toEqual(before)
  })
})

describe('summariseJobs', () => {
  it('counts open and urgent and totals the cost of open jobs', () => {
    expect(summariseJobs(jobs)).toEqual({ total: 4, open: 3, urgent: 1, openCost: 420 })
  })
})

describe('maintenanceCsvRows', () => {
  const rows = maintenanceCsvRows(jobs)
  it('has a header and one row per job', () => {
    expect(rows).toHaveLength(5)
    expect(rows[0].slice(0, 4)).toEqual(['Property', 'Company', 'Job', 'Category'])
    expect(rows.every(r => r.length === rows[0].length)).toBe(true)
  })
  it('writes labels, dates and numeric costs', () => {
    expect(rows[2]).toEqual(['Flat 2, Elm House', 'Alpha Ltd', 'No heating', 'plumbing', 'urgent', 'In progress', '', '',
      '2026-11-20', '', 250, 300, 'No', ''])
    expect(rows[4][8]).toBe('2026-11-25') // falls back to created_at
    expect(rows[4][12]).toBe('Yes')
  })
  it('serialises through the shared CSV writer', () => {
    expect(toCsv(rows).split('\n')).toHaveLength(5)
  })
})

describe('contractor suggestions', () => {
  const directory = [{ name: 'Zed Roofing', trade: 'Roofer' }, { name: ' Bob Smith ', trade: 'Plumber', phone: '07000 000000' },
    { name: 'bob smith', trade: 'Handyman' }, { name: '' }]
  it('offers unique names, sorted', () => {
    expect(contractorOptions(directory).map(c => c.name)).toEqual(['Bob Smith', 'Zed Roofing'])
  })
  it('matches a typed name exactly, ignoring case and spacing', () => {
    expect(directoryMatch(directory, 'BOB SMITH').phone).toBe('07000 000000')
    expect(directoryMatch(directory, 'Bob')).toBeNull()
    expect(directoryMatch(directory, '')).toBeNull()
  })
})

describe('Maintenance nav registration', () => {
  const item = ALL_NAV.find(n => n.key === 'maintenance')
  it('is registered next to Compliance in the Portfolio group', () => {
    expect(item).toMatchObject({ label: 'Maintenance', icon: 'wrench', group: 'Portfolio', required: false })
    expect(ICON_NAMES).toContain('wrench')
    const keys = ALL_NAV.map(n => n.key)
    expect(keys.indexOf('maintenance')).toBe(keys.indexOf('compliance') + 1)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('is on for new accounts, toggleable, and auto-enabled once for existing ones', () => {
    expect(DEFAULT_NAV_KEYS).toContain('maintenance')
    expect(NAV_TOGGLE_OPTIONS.map(n => n.key)).toContain('maintenance')
    expect(AUTO_ENABLE_NAV_KEYS).toContain('maintenance')
  })
  it('never takes a mobile bottom-bar slot from an existing item', () => {
    // Items added after it (Mortgages, 2026-12) rank later still.
    const LATER = ['mortgages']
    const others = ALL_NAV.filter(n => n.key !== 'maintenance' && !LATER.includes(n.key) && n.mobileRank).map(n => n.mobileRank)
    expect(item.mobileRank).toBeGreaterThan(Math.max(...others))
    const mortgages = ALL_NAV.find(n => n.key === 'mortgages')
    expect(mortgages.mobileRank).toBeGreaterThan(Math.max(...ALL_NAV.filter(n => n.key !== 'mortgages' && n.mobileRank).map(n => n.mobileRank)))
  })
})
