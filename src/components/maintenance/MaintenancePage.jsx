// ── MAINTENANCE PAGE ─────────────────────────────────────────────────────────
// Every maintenance job across the portfolio in one table (stacked cards on
// phones, where seven columns do not fit). Read-only: jobs
// are logged and edited on each property's Maintenance tab, which every row
// links to. Jobs come from the same query the reports use, scoped to the
// properties this user can see (row security does the rest).
import CompanyFilter from '../app/CompanyFilter'
import { useEffect, useMemo, useState } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import * as api from '../../lib/api'
import { MONO, FS, SANS, R } from '../../lib/styles'
import { fmt } from '../../lib/appFmt'
import { fmtDate } from '../../lib/format'
import { downloadCsv } from '../../lib/csv'
import { usePersistedState } from '../../lib/usePersistedState'
import { usePersistedCompanyFilter } from '../../lib/companyFilter'
import { useIsMobile } from '../../lib/useWindowSize'
import { SkeletonList } from '../../lib/Skeleton'
import { Button, EmptyState } from '../ui'
import {
  JOB_FILTERS, JOB_SORTS, STATUS_LABELS, attachProperties, filterJobs, sortJobs, groupJobsByProperty,
  summariseJobs, maintenanceCsvRows, jobCost, jobRaised, isOpenJob,
} from '../../lib/maintenanceJobs'

const isFilter = v => JOB_FILTERS.some(f => f.key === v)
const isSort = v => JOB_SORTS.some(s => s.key === v)
// Below this width the table becomes one card per job. Phones get cards; an
// opened folding phone (~717px) and anything wider keeps the table.
export const CARD_BREAKPOINT = 640

export default function MaintenancePage({ user, companies = [], properties = [], companySettings = {}, openDetail, showToast }) {
  const { T } = useTheme()
  const [jobs, setJobs] = useState([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = usePersistedState('properly.maintenance.filter', 'open', isFilter)
  const [sort, setSort] = usePersistedState('properly.maintenance.sort', 'property', isSort)
  const [q, setQ] = useState('')
  const stacked = useIsMobile(CARD_BREAKPOINT)
  // Table shown on a touch-sized screen (opened folding phone, small tablet):
  // the 44px-high links sit on their own line.
  const touchTable = useIsMobile() && !stacked

  // Only properties whose company has Maintenance switched on: the rows link
  // to the property's Maintenance tab, which does not exist otherwise.
  const scoped = useMemo(
    () => properties.filter(p => companySettings[p.company_id]?.feature_maintenance !== false),
    [properties, companySettings])
  const idsKey = useMemo(() => scoped.map(p => p.id).sort().join(','), [scoped])

  useEffect(() => {
    let live = true
    const ids = idsKey ? idsKey.split(',') : []
    setLoading(true); setFailed(false)
    api.fetchAllMaintenanceJobs(user?.id, { propertyIds: ids })
      .then(rows => { if (live) { setJobs(rows || []); setLoading(false) } })
      .catch(e => {
        if (!live) return
        setFailed(true); setLoading(false)
        showToast?.(e?.message || 'Failed to load maintenance jobs', 'error')
      })
    return () => { live = false }
  }, [idsKey, user?.id, showToast])

  const withProps = useMemo(() => attachProperties(jobs, scoped), [jobs, scoped])
  const usedCompanies = useMemo(() => {
    const ids = new Set(scoped.map(p => p.company_id))
    return companies.filter(c => ids.has(c.id))
  }, [companies, scoped])
  // The selected companies ([] = all). A remembered company that no longer
  // exists is dropped, so it cannot hide everything.
  const [companyIds, setCompanyIds] = usePersistedCompanyFilter('properly.maintenance.company', usedCompanies)

  const inCompany = useMemo(() => filterJobs(withProps, { filter: 'all', companyIds }), [withProps, companyIds])
  const summary = useMemo(() => summariseJobs(inCompany), [inCompany])
  const counts = { open: summary.open, urgent: summary.urgent, all: summary.total }
  const shown = useMemo(() => sortJobs(filterJobs(withProps, { filter, companyIds, q }), sort), [withProps, filter, companyIds, q, sort])
  const grouped = sort === 'property'
  const groups = useMemo(() => grouped ? groupJobsByProperty(shown) : [{ property: null, jobs: shown }], [grouped, shown])

  const exportCsv = () => downloadCsv(`maintenance-${new Date().toISOString().slice(0, 10)}.csv`, maintenanceCsvRows(shown))
  const openJob = j => openDetail?.(j.property, 'maintenance')

  const PRIORITY_COLOR = { urgent: T.red, high: T.red, medium: T.amber, low: T.muted }
  const STATUS_COLOR = { open: T.red, 'in-progress': T.amber, complete: T.green }
  const th = { fontFamily: MONO, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 600, textAlign: 'left', padding: '10px 12px', borderBottom: `1px solid ${T.border}`, whiteSpace: 'nowrap' }
  const td = { fontFamily: SANS, fontSize: FS.sm, color: T.text, padding: '10px 12px', borderBottom: `1px solid ${T.border}`, verticalAlign: 'top' }
  const control = { fontFamily: SANS, fontSize: FS.sm, padding: '7px 10px', borderRadius: R.sm, border: `1px solid ${T.border}`, background: T.card, color: T.text, width: 'auto' }
  const linkBtn = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.text, textAlign: 'left', textDecoration: 'underline', textDecorationColor: T.border, textUnderlineOffset: 3 }
  const cols = grouped ? 6 : 7
  const chip = color => ({ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, lineHeight: 1.2, padding: '4px 9px', borderRadius: R.sm, border: `1px solid ${color}55`, background: color + '14', color, whiteSpace: 'nowrap' })
  const fact = { fontFamily: MONO, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }

  return (
    <div className="fade">
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-0.03em', marginBottom: 4 }}>Maintenance</h1>
          <p style={{ fontFamily: MONO, color: T.muted, fontSize: 12 }}>
            {summary.open} open · {summary.urgent} urgent · {fmt(summary.openCost)} quoted or spent on open jobs
          </p>
        </div>
        <Button variant="secondary" size="sm" icon="download" onClick={exportCsv} disabled={shown.length === 0}>Export CSV</Button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <div role="group" aria-label="Show jobs" style={{ display: 'flex', gap: 4 }}>
          {JOB_FILTERS.map(f => (
            <button key={f.key} type="button" className={`tab ${filter === f.key ? 'active' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label} <span style={{ fontFamily: MONO, fontSize: FS.xs, opacity: 0.8 }}>{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search job, property, contractor…" aria-label="Search maintenance jobs" style={{ ...control, flex: '1 1 200px', maxWidth: stacked ? '100%' : 320 }} />
        <CompanyFilter companies={usedCompanies} value={companyIds} onChange={setCompanyIds} T={T} />
        <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort by" style={{ ...control, ...(stacked ? { flex: '1 1 100%' } : null) }}>
          {JOB_SORTS.map(s => <option key={s.key} value={s.key}>{s.key === 'property' ? 'Group by property' : `Sort by ${s.label.toLowerCase()}`}</option>)}
        </select>
      </div>

      {loading ? <SkeletonList count={4} />
        : failed ? <EmptyState compact icon="wrench" title="Maintenance jobs could not be loaded" body="Check your connection and reload the page." />
        : withProps.length === 0 ? <EmptyState icon="wrench" title="No maintenance jobs logged yet" body="Log a job from a property's Maintenance tab and it will appear here." />
        // Only the default Open filter, nothing else narrowed: say so plainly.
        : shown.length === 0 && filter === 'open' && !q && companyIds.length === 0
          ? <EmptyState compact icon="wrench" title="No open jobs" body="Every logged job is complete."
              action={<Button variant="secondary" size="sm" onClick={() => setFilter('all')}>Show all jobs</Button>} />
        : shown.length === 0 ? <EmptyState compact icon="wrench" title="No jobs match these filters"
            action={<Button variant="secondary" size="sm" onClick={() => { setFilter('all'); setCompanyIds([]); setQ('') }}>Clear filters</Button>} />
        : stacked ? (
          <div data-maintenance-layout="cards">
            {groups.map((g, gi) => (
              <section key={g.property?.id || `flat-${gi}`} style={{ marginBottom: grouped ? 18 : 0 }}>
                {grouped && (
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0 10px', marginBottom: 4 }}>
                    <button type="button" onClick={() => openDetail?.(g.property, 'maintenance')} style={{ ...linkBtn, fontSize: FS.body, fontWeight: 700 }}
                      aria-label={`Open maintenance for ${g.property.name}`}>{g.property.name}</button>
                    <span style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted }}>
                      {g.property.company?.name ? `${g.property.company.name} · ` : ''}{g.jobs.length} {g.jobs.length === 1 ? 'job' : 'jobs'}
                    </span>
                  </div>
                )}
                <ul style={{ listStyle: 'none', display: 'grid', gap: 8 }}>
                  {g.jobs.map(j => {
                    const cost = jobCost(j)
                    const pc = PRIORITY_COLOR[j.priority] || T.muted
                    const sc = STATUS_COLOR[j.status] || T.muted
                    return (
                      <li key={j.id} className="card" style={{ padding: '10px 14px 12px', opacity: isOpenJob(j) ? 1 : 0.75 }}>
                        <button type="button" onClick={() => openJob(j)} style={{ ...linkBtn, fontSize: FS.body, width: '100%', overflowWrap: 'anywhere' }}
                          aria-label={`${j.title || 'Job'} at ${j.property.name}: open the property's maintenance`}>{j.title || 'Untitled job'}</button>
                        {(!grouped || j.category || j.reported_by_tenant) && (
                          <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginBottom: 8, overflowWrap: 'anywhere' }}>
                            {[!grouped && j.property.name, !grouped && j.property.company?.name,
                              j.category && j.category.charAt(0).toUpperCase() + j.category.slice(1),
                              j.reported_by_tenant && 'Tenant reported'].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                          <span style={{ ...chip(pc), textTransform: 'capitalize' }}>{j.priority || 'No priority'}</span>
                          <span style={chip(sc)}>
                            <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 999, background: sc }} />
                            {STATUS_LABELS[j.status] || j.status || 'No status'}
                          </span>
                        </div>
                        <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) auto', gap: 10, alignItems: 'start' }}>
                          <div style={{ minWidth: 0 }}>
                            <dt style={fact}>Contractor</dt>
                            <dd style={{ fontFamily: SANS, fontSize: FS.base, color: j.contractor ? T.text : T.muted, overflowWrap: 'anywhere' }}>{j.contractor || '—'}</dd>
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <dt style={fact}>Raised</dt>
                            <dd style={{ fontFamily: MONO, fontSize: FS.base, color: T.text }}>{jobRaised(j) ? fmtDate(jobRaised(j)) : '—'}</dd>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <dt style={fact}>Cost</dt>
                            <dd style={{ fontFamily: MONO, fontSize: FS.base, fontWeight: 700, color: T.text, whiteSpace: 'nowrap' }}>{cost ? fmt(cost) : '—'}</dd>
                          </div>
                        </dl>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
              <thead>
                <tr>
                  <th scope="col" style={th}>Job</th>
                  {!grouped && <th scope="col" style={th}>Property</th>}
                  <th scope="col" style={th}>Priority</th>
                  <th scope="col" style={th}>Status</th>
                  <th scope="col" style={th}>Contractor</th>
                  <th scope="col" style={th}>Raised</th>
                  <th scope="col" style={{ ...th, textAlign: 'right' }}>Cost</th>
                </tr>
              </thead>
              {groups.map((g, gi) => (
                <tbody key={g.property?.id || `flat-${gi}`}>
                  {grouped && (
                    <tr>
                      <th scope="colgroup" colSpan={cols} style={{ ...td, background: T.bg, textAlign: 'left', ...(touchTable ? { padding: '2px 12px', verticalAlign: 'middle' } : null) }}>
                        <button type="button" onClick={() => openDetail?.(g.property, 'maintenance')} style={{ ...linkBtn, fontWeight: 700 }}
                          aria-label={`Open maintenance for ${g.property.name}`}>{g.property.name}</button>
                        <span style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted, marginLeft: 10, fontWeight: 400 }}>
                          {g.property.company?.name ? `${g.property.company.name} · ` : ''}{g.jobs.length} {g.jobs.length === 1 ? 'job' : 'jobs'}
                        </span>
                      </th>
                    </tr>
                  )}
                  {g.jobs.map(j => {
                    const cost = jobCost(j)
                    return (
                      <tr key={j.id} style={{ opacity: isOpenJob(j) ? 1 : 0.75 }}>
                        <td style={td}>
                          <button type="button" onClick={() => openJob(j)} style={touchTable ? { ...linkBtn, display: 'block' } : linkBtn}
                            aria-label={`${j.title || 'Job'} at ${j.property.name}: open the property's maintenance`}>{j.title || 'Untitled job'}</button>
                          {j.reported_by_tenant && <span style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted, marginLeft: touchTable ? 0 : 8, display: touchTable ? 'block' : undefined }}>Tenant reported</span>}
                          {j.category && <div style={{ fontFamily: SANS, fontSize: FS.xs, color: T.muted, textTransform: 'capitalize', marginTop: 2 }}>{j.category}</div>}
                        </td>
                        {!grouped && <td style={td}>
                          {j.property.name}
                          {j.property.company?.name && <div style={{ fontFamily: SANS, fontSize: FS.xs, color: T.muted, marginTop: 2 }}>{j.property.company.name}</div>}
                        </td>}
                        <td style={{ ...td, fontFamily: MONO, fontSize: FS.xs, fontWeight: 700, textTransform: 'uppercase', color: PRIORITY_COLOR[j.priority] || T.muted }}>{j.priority || '—'}</td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>
                          <span aria-hidden="true" style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 999, background: STATUS_COLOR[j.status] || T.muted, marginRight: 6 }} />
                          {STATUS_LABELS[j.status] || j.status || '—'}
                        </td>
                        <td style={td}>{j.contractor || <span style={{ color: T.muted }}>—</span>}</td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>{jobRaised(j) ? fmtDate(jobRaised(j)) : '—'}</td>
                        <td style={{ ...td, textAlign: 'right', fontFamily: MONO, whiteSpace: 'nowrap' }}>{cost ? fmt(cost) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              ))}
            </table>
          </div>
        )}
      {!loading && shown.length > 0 && (
        <p style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginTop: 10 }}>
          Showing {shown.length} of {inCompany.length} {inCompany.length === 1 ? 'job' : 'jobs'}. Open a job to edit it on its property.
        </p>
      )}
    </div>
  )
}
