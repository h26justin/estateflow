// ── COMPLIANCE PAGE ──────────────────────────────────────────────────────────
// Top-level portfolio compliance home (replaced the old top-level Insurance
// tab — insurance is now a sub-view here). Three sub-views:
//   • Overview  — one card per property: every tracked requirement with a
//                 tick / cross / countdown, so the whole portfolio's position
//                 is readable in one scroll.
//   • Matrix    — the dense properties × certificates grid (moved out of
//                 Portfolio → Compliance, which this page supersedes).
//   • Insurance — the full policy register (InsurancePage, embedded).
//
// What each property is judged against comes from lib/complianceCatalogue.js
// filtered by (a) the company's Settings → Compliance Tracking toggles and
// (b) the property's applicability flags (gas supply, heating type, HMO,
// licensing scheme). Sub-view is addressable: #/compliance/<sub>.

import { useState, useEffect, useMemo } from 'react'
import { useTheme } from '../lib/ThemeContext'
import { Icon } from '../lib/icons'
import * as api from '../lib/api'
import { MONO, FS, SANS } from '../lib/styles'
import InsurancePage from './InsurancePage'
import { COMPLIANCE_CATALOGUE, TIER_LABELS, trackedRequirements, isOptedOut, EPC_BAND_COLOR, MEES_DEADLINE_ISO, epcBand, epcNeedsUpgrade, epcBelowLegalMinimum, isLetProperty, meesTargetLabel } from '../lib/complianceCatalogue'
import { propertyComplianceSummary, certTypeStatus, insuranceStatusFor, daysUntilDate, prsReadiness, addMonths } from '../lib/complianceStatus'
import { groupPropertiesByBuilding } from '../lib/addressUtils'
import { pressable } from '../lib/pressable'
import { plural } from '../lib/format'
import { isoToday } from '../lib/rentEngine'
import { readableOn } from '../lib/contrast'
import { Button, EmptyState } from './ui'
import { useClosedGroups } from '../lib/navGroups'
import { usePersistedCompanyFilter } from '../lib/companyFilter'
import { downloadCsv } from '../lib/csv'
import { propertyMatchesSearch, hasProblem, buildMatrixCsvRows } from '../lib/complianceView'

const mono = MONO
const SUBS = [['overview', 'Overview'], ['matrix', 'Matrix'], ['insurance', 'Insurance']]

// Small local company pill (CompanyPill lives in App.jsx; not worth a
// cross-module export for two colour spans).
function CoPill({ company, T }) {
  if (!company) return null
  const col = company.color || T.gold
  return <span style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 700, color: company.color || T.goldText, background: col + '1A', padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap' }}>{company.abbr || company.name}</span>
}

// Company section heading that folds its properties away (same pattern as
// the Portfolio list's CompanyHeader). The first heading also carries the
// Collapse all / Expand all control.
function CoFoldHeader({ co, count, closed, onToggle, allIds, setAllClosed, anyOpen, showAll, T, style }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, ...style }}>
      <button type="button" onClick={onToggle} aria-expanded={!closed}
        style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', textAlign: 'left' }}>
        <span aria-hidden="true" style={{ display: 'flex', color: T.muted, transform: closed ? 'rotate(-90deg)' : 'none', transition: 'transform 160ms ease' }}><Icon name="chevron-down" size={15} /></span>
        <span style={{ width: 3, height: 14, borderRadius: 2, background: co.color || T.gold, flexShrink: 0 }} />
        <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, color: co.color || T.goldText }}>{co.abbr}</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: T.text }}>{co.name}</span>
        <span style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted }}>{plural(count, 'property', 'properties')}</span>
      </button>
      {showAll && allIds.length > 1 && (
        <button type="button" onClick={() => setAllClosed(anyOpen ? allIds : [])}
          style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.goldText, padding: '4px 0', flexShrink: 0 }}>
          {anyOpen ? 'Collapse all' : 'Expand all'}
        </button>
      )}
    </div>
  )
}

// One requirement line on a property card: status glyph + label + detail.
// tick = in date, amber = due soon, red cross = expired or missing-required,
// muted cross = recommended-but-absent (tier 3). The EPC chip additionally
// carries the register-synced band letter and, when the band is below the
// 2030 MEES target of C, swaps its detail for the "Nd to C" upgrade
// countdown (certificate expiry/missing problems still take precedence).
function ReqRow({ req, status, T, onClick, property }) {
  const days = status.days
  const band = req.key === 'epc' ? epcBand(property) : null
  let color, iconName, detail
  if (status.state === 'off') {
    // Switched off for this property (per-property toggle on the
    // Compliance tab) — visible but dimmed, so the card still shows what's
    // deliberately not tracked without shouting about it.
    return (
      <button onClick={onClick} title={`${req.label} — switched off for this property`}
        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 6, cursor: 'pointer', textAlign: 'left', width: '100%', background: 'transparent', border: `1px dashed ${T.border}`, opacity: 0.45 }}>
        <Icon name="bell-off" size={14} color={T.faint} />
        <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: T.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{req.short}</span>
        <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, color: T.faint, whiteSpace: 'nowrap' }}>Off</span>
      </button>
    )
  }
  if (status.state === 'valid') {
    color = T.green; iconName = 'check-circle'
    detail = days === null ? 'On file' : `${days}d`
  } else if (status.state === 'expiring') {
    color = T.amber; iconName = 'alert-circle'; detail = `${days}d left`
  } else if (status.state === 'expired') {
    color = T.red; iconName = 'alert-triangle'; detail = `${Math.abs(days)}d overdue`
  } else {
    // missing — severity depends on the tier. Insurance isn't statutory but
    // a gap is money-serious, so it warns amber rather than reading muted.
    const required = req.tier <= 2
    color = required ? T.red : (req.key === 'insurance' ? T.amber : T.faint)
    iconName = 'x'
    detail = required ? 'Missing' : (req.key === 'insurance' ? 'None on file' : 'Not on file')
  }
  // EPC MEES messaging. An F/G band on a let property is a LIVE breach
  // (band E is the legal minimum to let today) — red, and it outranks even
  // certificate problems. Otherwise the amber 2030 band-C countdown shows
  // only when the certificate itself is fine — an expiring/expired/missing
  // cert is the more urgent message.
  let title = `${req.label} — ${TIER_LABELS[req.tier]}`
  if (band && epcBelowLegalMinimum(band)) {
    color = T.red
    iconName = 'alert-triangle'
    detail = isLetProperty(property) ? 'below min E' : 'below legal min E'
    title = `${req.label} — band ${band} is below the current legal minimum of E (MEES)${isLetProperty(property) ? '; this property cannot legally be let' : ''}.`
  } else if (band && epcNeedsUpgrade(band) && status.state === 'valid') {
    const meesDays = daysUntilDate(MEES_DEADLINE_ISO)
    if (meesDays !== null) {
      color = T.amber
      detail = meesTargetLabel()
      title = `${req.label} — band ${band}, below the 2030 MEES target of C. Certificate valid ${days}d.`
    }
  }
  return (
    <button onClick={onClick} title={title}
      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 6, cursor: 'pointer', textAlign: 'left', width: '100%', background: 'transparent', border: `1px solid ${T.border}`, transition: 'border-color 0.15s' }}
      onMouseEnter={e => { e.currentTarget.style.borderColor = color + '88' }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = T.border }}>
      <Icon name={iconName} size={14} color={color} />
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, fontSize: 12, color: T.text, overflow: 'hidden', whiteSpace: 'nowrap' }}>
        {req.short}
        {band && <span style={{ width: 16, height: 16, borderRadius: 4, background: EPC_BAND_COLOR[band], color: readableOn(EPC_BAND_COLOR[band]), display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: mono, fontSize: FS.xs, fontWeight: 700, flexShrink: 0 }}>{band}</span>}
      </span>
      <span style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 700, color, whiteSpace: 'nowrap' }}>{detail}</span>
    </button>
  )
}

// PRS database readiness pill — the Renters' Rights Act database (late
// 2026) will require registering each let property with its compliance
// record. Green "PRS ready" only when the statutory set is in date AND the
// card itself has no expired or missing legal item, so it can never sit in
// green beside a red "4/14 in date". Otherwise red, listing every gap
// (PRS core items first, then the card's other legal gaps). Hidden for
// non-let properties.
function PrsPill({ property, legalGaps, T }) {
  const prs = prsReadiness(property)
  if (!prs) return null
  // De-duplicate: prsReadiness already reports gas/EICR/EPC/licences.
  const prsLabels = new Set(['gas_safety', 'eicr', 'epc', 'hmo', 'selective_licence'])
  const others = (legalGaps || []).filter(g => !prsLabels.has(g.key)).map(g => `${g.label} ${g.state}`)
  const gaps = [...prs.gaps, ...others]
  const ready = gaps.length === 0
  const color = ready ? T.green : T.red
  return (
    <span title={ready ? 'Gas, EICR, EPC, licensing and every other legal item in date — ready for PRS database registration' : `Not PRS ready:\n• ${gaps.join('\n• ')}`}
      style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color, background: color + '1A', padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap' }}>
      {ready ? 'PRS ready' : `Not PRS ready · ${gaps.length} gap${gaps.length === 1 ? '' : 's'}`}
    </span>
  )
}

// One property's compliance card: header (name / company / score) + a
// responsive grid of every tracked requirement that applies to it.
function PropertyCard({ property, company, settings, policies, T, openDetail, gotoInsurance }) {
  const summary = propertyComplianceSummary(property, settings, policies)
  const missingRequired = summary.rows.filter(r => r.status.state === 'missing' && r.req.tier <= 2).length
  const legalGaps = summary.rows
    .filter(r => r.req.tier <= 2 && (r.status.state === 'missing' || r.status.state === 'expired'))
    .map(r => ({ key: r.req.key, label: r.req.short, state: r.status.state }))
  const scoreColor = (summary.expired > 0 || missingRequired > 0) ? T.red
    : (summary.expiring > 0 || summary.missing > 0) ? T.amber : T.green
  const allGood = summary.expired === 0 && summary.expiring === 0 && missingRequired === 0   // advisory gaps do not spoil a tick
  return (
    <div className="card" style={{ padding: '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <button onClick={() => openDetail(property)} style={{ background: 'transparent', border: 'none', padding: '4px 0', minHeight: 24, cursor: 'pointer', textAlign: 'left', minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: T.text }}>{property.name}</span>
        </button>
        <CoPill company={company} T={T} />
        {property.prop_type && <span style={{ fontFamily: SANS, fontSize: FS.sm, color: T.faint }}>{property.prop_type}</span>}
        <span style={{ flex: 1 }} />
        <PrsPill property={property} legalGaps={legalGaps} T={T} />
        {allGood && <Icon name="check-circle" size={15} color={T.green} />}
        <span style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: scoreColor, background: scoreColor + '1A', padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>
          {summary.held}/{summary.total} in date
        </span>
      </div>
      {summary.total === 0
        ? <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.faint }}>Nothing tracked for this property — check Settings → Compliance Tracking.</div>
        : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
            {summary.rows.map(({ req, status }) => (
              <ReqRow key={req.key} req={req} status={status} T={T} property={property}
                onClick={() => req.group === 'insurance' ? gotoInsurance() : openDetail(property)} />
            ))}
          </div>}
    </div>
  )
}

// ── MATRIX (moved from App.jsx's Portfolio → Compliance sub-tab) ─────────────
// Dense properties × requirement grid. Columns come from the catalogue
// (certificates + licences + insurance — tenancy paperwork stays on the
// Overview cards where there's room to read it), filtered to what at least
// one visible company still tracks. n/a cells mark not-applicable, so a
// gas-free flat isn't "missing" a CP12.
function ComplianceMatrix({ properties, companies, settingsFor, policies, openDetail, openReport, fold, filtersActive, T }) {
  const trackedAnywhere = useMemo(() => {
    const keys = new Set()
    const lists = companies.length ? companies.map(c => trackedRequirements(settingsFor(c.id))) : [trackedRequirements({})]
    for (const list of lists) for (const r of list) keys.add(r.key)
    return keys
  }, [companies, settingsFor])
  const cols = COMPLIANCE_CATALOGUE.filter(r => r.group !== 'tenancy' && trackedAnywhere.has(r.key))

  const cellFor = (p, req) => {
    if (req.applies && !req.applies(p)) return { state: 'na' }
    if (!trackedRequirements(settingsFor(p.company_id)).some(r => r.key === req.key)) return { state: 'na' }
    if (isOptedOut(p, req.key)) return { state: 'off' }
    return req.group === 'insurance' ? insuranceStatusFor(p, policies) : certTypeStatus(p, req.key)
  }

  let expired = 0, expiring = 0, valid = 0
  properties.forEach(p => cols.forEach(req => { const c = cellFor(p, req); if (c.state === 'expired') expired++; else if (c.state === 'expiring') expiring++; else if (c.state === 'valid') valid++ }))
  const attention = properties.map(p => ({ p, issues: cols.map(req => ({ lbl: req.short, ...cellFor(p, req) })).filter(c => c.state === 'expired' || c.state === 'expiring') }))
    .filter(x => x.issues.length)
    .sort((a, b) => Math.min(...a.issues.map(i => i.days)) - Math.min(...b.issues.map(i => i.days)))
  const tiles = [{ l: 'Expired', v: expired, c: T.red }, { l: 'Expiring soon', v: expiring, c: T.amber }, { l: 'Valid', v: valid, c: T.green }]

  const cellPill = (c) => {
    if (c.state === 'na') return <span style={{ color: T.faint, fontFamily: mono, fontSize: FS.xs }}>n/a</span>
    if (c.state === 'off') return <span style={{ color: T.faint, fontFamily: mono, fontSize: FS.xs, opacity: 0.6 }}>off</span>
    if (c.state === 'missing') return <span style={{ color: T.faint, fontFamily: mono, fontSize: 12 }}>—</span>
    const map = { expired: [T.red, 'Expired'], expiring: [T.amber, `${c.days}d`], valid: [T.green, 'Valid'] }
    const [col, txt] = map[c.state]
    return <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '3px 8px', borderRadius: 999, background: col + '1A', color: col, fontFamily: mono, fontSize: FS.xs, fontWeight: 700, whiteSpace: 'nowrap' }}>{txt}</span>
  }

  const GRID = `minmax(150px,1.4fr) repeat(${cols.length}, minmax(58px,1fr))`
  if (!properties.length) return filtersActive
    ? <EmptyState compact icon="search" title="No properties match the search."/>
    : <EmptyState compact icon="shield-check" title="No properties to track compliance for yet." body="Add a property and its certificates will be tracked here."/>
  const ordered = [...companies, { id: null }].flatMap(co => properties.filter(p => p.company_id === co.id).map(p => ({ ...p, _co: co })))
  const exportCsv = () => downloadCsv(`compliance-matrix-${isoToday()}.csv`,
    buildMatrixCsvRows(ordered, cols, cellFor, id => companies.find(c => c.id === id)?.name || ''))
  return (
    <div className="fade">
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        {openReport && <Button variant="secondary" size="sm" onClick={() => openReport('compliance')} title="Open the Compliance status report (PDF and CSV of every certificate)">
          <Icon name="file-text" size={13} /> Compliance report
        </Button>}
        <Button variant="secondary" size="sm" onClick={exportCsv} title="Download this grid as a spreadsheet">
          <Icon name="download" size={13} /> Export CSV
        </Button>
      </div>
      <div className="summary-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12, marginBottom: 18 }}>
        {tiles.map(t => (
          <div key={t.l} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, padding: '16px 18px' }}>
            <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6 }}>{t.l}</div>
            <div style={{ fontFamily: mono, fontSize: 24, fontWeight: 500, color: t.c }}>{t.v}</div>
          </div>
        ))}
      </div>
      {attention.length > 0 && (
        <div style={{ marginBottom: 22 }}>
          <h2 style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.02em', marginBottom: 10 }}>Needs attention</h2>
          <div style={{ display: 'grid', gap: 8 }}>
            {attention.slice(0, 8).map(({ p, issues }) => (
              <div key={p.id} className="card pcard" {...pressable(() => openDetail(p))} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 16px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{p.name}</span>
                <CoPill company={p._co?.id ? p._co : null} T={T} />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                  {issues.map(i => (
                    <span key={i.lbl} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, background: (i.state === 'expired' ? T.red : T.amber) + '1A', color: i.state === 'expired' ? T.red : T.amber, fontFamily: mono, fontSize: FS.xs, fontWeight: 700 }}>
                      {i.lbl} {i.state === 'expired' ? 'expired' : `${i.days}d`}
                    </span>
                  ))}
                </div>
                <span style={{ fontFamily: SANS, fontSize: FS.sm, color: T.goldText, whiteSpace: 'nowrap' }}>Review →</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div style={{ overflowX: 'auto', border: `1px solid ${T.border}`, borderRadius: 8, background: T.card }}>
        <div style={{ minWidth: 380 + cols.length * 62 }}>
          <div style={{ display: 'grid', gridTemplateColumns: GRID, alignItems: 'center', padding: '10px 14px', borderBottom: `1px solid ${T.border}`, position: 'sticky', top: 0, background: T.card }}>
            <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Property</div>
            {cols.map(req => <div key={req.key} title={req.label} style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.04em', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 2px' }}>{req.short}</div>)}
          </div>
          {ordered.map((p, i) => {
            const prev = i > 0 ? ordered[i - 1] : null
            const showCo = !prev || prev.company_id !== p.company_id
            const coClosed = !!p._co?.id && fold.isClosed(p._co.id)
            if (coClosed && !showCo) return null
            return (
              <div key={p.id}>
                {showCo && p._co?.id && (
                  <CoFoldHeader co={p._co} T={T} count={ordered.filter(x => x.company_id === p._co.id).length}
                    closed={coClosed} onToggle={() => fold.toggle(p._co.id)}
                    allIds={fold.ids} setAllClosed={fold.setAll} anyOpen={fold.anyOpen} showAll={i === 0}
                    style={{ padding: '4px 14px', background: T.bg, borderBottom: `1px solid ${T.border}` }} />
                )}
                {!coClosed && <div {...pressable(() => openDetail(p))} className="pcard" style={{ display: 'grid', gridTemplateColumns: GRID, alignItems: 'center', padding: '9px 14px', borderBottom: `1px solid ${T.border}`, cursor: 'pointer' }}>
                  <div style={{ minWidth: 0, paddingRight: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                    <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.faint, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.prop_type}</div>
                  </div>
                  {cols.map(req => <div key={req.key} style={{ textAlign: 'center' }}>{cellPill(cellFor(p, req))}</div>)}
                </div>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// Expiry `months` after `iso` for the bulk form: the shared helper clamps to
// month end (31 Jan + 1 month is 28/29 Feb, not 3 Mar); '' while no date.
const addMonthsISO = (iso, months) => (iso && addMonths(iso, months)) || ''

export default function CompliancePage({ user, companies = [], properties = [], companySettings = {}, showToast, openDetail, openReport }) {
  const { T } = useTheme()
  // Sub-view is addressable (#/compliance/<sub>) so deep links from the old
  // #/insurance route and the dashboard widget land on the right pane.
  // App.jsx maps legacy hashes and dispatches set-compliance-tab on popstate.
  const initialSub = () => {
    const m = window.location.hash.match(/^#\/compliance\/([a-z]+)/)
    return m && SUBS.some(([k]) => k === m[1]) ? m[1] : 'overview'
  }
  const [sub, setSub] = useState(initialSub)
  const [policies, setPolicies] = useState([])
  const [coFilter, setCoFilter] = usePersistedCompanyFilter('properly.compliance.company', companies)
  const [query, setQuery] = useState('')
  // 'all' | 'expired' | 'expiring' | 'missing': set from the summary tiles.
  const [problem, setProblem] = useState('all')
  const [closedCos, toggleCo, setClosedCos] = useClosedGroups('properly.compliance.closedCompanies')

  useEffect(() => {
    const handler = (e) => { const t = e.detail?.tab; if (t && SUBS.some(([k]) => k === t)) setSub(t) }
    window.addEventListener('ownproperly:set-compliance-tab', handler)
    return () => window.removeEventListener('ownproperly:set-compliance-tab', handler)
  }, [])

  useEffect(() => {
    api.fetchInsurancePolicies().then(setPolicies).catch(() => setPolicies([]))
  }, [])

  function changeSub(k) {
    setSub(k)
    window.history.replaceState(null, '', k === 'overview' ? '#/compliance' : `#/compliance/${k}`)
  }

  const settingsFor = (companyId) => companySettings[companyId] || {}
  // Sold/archived properties don't need live compliance (matches the old
  // Portfolio matrix behaviour).
  const active = useMemo(() => (properties || []).filter(p => p.status !== 'sold' && !p.archived_at), [properties])
  const filtered = useMemo(() => coFilter === 'all' ? active : active.filter(p => p.company_id === coFilter), [active, coFilter])
  // Search narrows both sub-views and the tiles; the building-wide form keeps
  // working from the company's full list so a search can't shrink a building.
  const searched = useMemo(() => filtered.filter(p => propertyMatchesSearch(p, query)), [filtered, query])

  // Items logged from this page in this session, merged into each property so
  // the cards and tiles update without a reload (properties arrive as props).
  const [added, setAdded] = useState({})
  const withAdded = p => added[p.id] ? { ...p, compliance_items: [...(p.compliance_items || []), ...added[p.id]] } : p

  // ── Log one certificate for a whole building ────────────────────────────
  // A Gas Safe engineer does the block in one visit; entering that fifteen
  // times per flat is why the register stays empty. Pick the building, the
  // requirement, the dates, and every unit that is not already in date gets
  // the same item.
  const buildings = useMemo(() => groupPropertiesByBuilding(filtered).filter(g => g.isBuilding), [filtered])
  const [bulk, setBulk] = useState(null)   // null | { building, key, issue, expiry }
  const [bulkSaving, setBulkSaving] = useState(false)
  const bulkReqs = COMPLIANCE_CATALOGUE.filter(r => r.tier <= 2 && r.group !== 'tenancy' && r.group !== 'insurance')
  const REMINDER_DAYS = { gas_safety: 30, eicr: 60, epc: 90, hmo: 90, selective_licence: 90 }
  const openBulk = () => {
    const today = isoToday()
    setBulk({ building: buildings[0]?.tail || '', key: 'gas_safety', issue: today, expiry: addMonthsISO(today, 12) })
  }
  const setBulkKey = key => setBulk(b => { const req = bulkReqs.find(r => r.key === key); return { ...b, key, expiry: addMonthsISO(b.issue, req?.cycleMonths || 12) } })
  const setBulkIssue = issue => setBulk(b => { const req = bulkReqs.find(r => r.key === b.key); return { ...b, issue, expiry: addMonthsISO(issue, req?.cycleMonths || 12) } })
  const bulkTargets = useMemo(() => {
    if (!bulk) return []
    const g = buildings.find(x => x.tail === bulk.building)
    if (!g) return []
    // Units where this certificate is not already valid or merely expiring.
    return g.items.map(withAdded).filter(p => {
      const st = certTypeStatus(p, bulk.key)
      return !(st?.state === 'valid' || st?.state === 'expiring')
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulk, buildings, added])
  async function saveBulk() {
    if (!bulk || bulkTargets.length === 0) return
    const req = bulkReqs.find(r => r.key === bulk.key)
    setBulkSaving(true)
    let done = 0, failed = 0
    const next = { ...added }
    for (const p of bulkTargets) {
      try {
        const row = await api.createCompliance(p.id, {
          cert_type: req.key, cert_name: req.label, issue_date: bulk.issue || null, expiry_date: bulk.expiry || null,
          reminder_days: REMINDER_DAYS[req.key] || 30, notes: `Logged for the whole building (${bulk.building}) on ${isoToday()}`,
        })
        next[p.id] = [...(next[p.id] || []), row]
        done++
      } catch (e) { failed++; showToast?.(`${p.name}: ${e.message || 'could not save'}`, 'error') }
    }
    setAdded(next); setBulkSaving(false)
    if (done === 0) {
      // Nothing saved: report the failure and keep the form open to retry.
      showToast?.(`${req.short} was not logged — all ${failed} unit${failed === 1 ? '' : 's'} failed to save`, 'error')
      return
    }
    setBulk(null)
    if (failed > 0) showToast?.(`${req.short} logged for ${done} of ${done + failed} units in ${bulk.building} — ${failed} failed`, 'error')
    else showToast?.(`${req.short} logged for ${done} unit${done === 1 ? '' : 's'} in ${bulk.building}`, 'success')
  }
  const lbl = { fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.muted, display: 'block', marginBottom: 4 }
  const inp = { width: '100%', padding: '7px 8px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.bg, color: T.text, fontFamily: mono, fontSize: 12 }

  // Portfolio-level summary tiles for the overview.
  const totals = useMemo(() => {
    // Legal (tier 1 and 2) and advisory (tier 3: PAT, boiler service,
    // inventory, insurance) are counted apart. Until 2026-09 a single missing
    // advisory item stopped a property ever reading as "fully in date", which
    // is how a 153-property portfolio showed 0 in date and 1,221 missing.
    let expired = 0, expiring = 0, missingRequired = 0, advisoryGaps = 0, fullyInDate = 0
    for (const p of searched.map(withAdded)) {
      const s = propertyComplianceSummary(p, settingsFor(p.company_id), policies)
      expired += s.expired
      expiring += s.expiring
      const missingLegal = s.rows.filter(r => r.status.state === 'missing' && r.req.tier <= 2).length
      missingRequired += missingLegal
      advisoryGaps += s.rows.filter(r => r.status.state === 'missing' && r.req.tier === 3).length
      if (s.total > 0 && s.expired === 0 && s.expiring === 0 && missingLegal === 0) fullyInDate++
    }
    return { expired, expiring, missingRequired, advisoryGaps, fullyInDate }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searched, policies, companySettings, added])

  // Overview list: search, then the problem picked on a tile, grouped by
  // company (properties without a company last, with no heading).
  const groups = [...companies, { id: null }].map(co => ({
    co: co.id ? co : null,
    items: searched.filter(p => p.company_id === co.id).map(withAdded)
      .filter(p => problem === 'all' || hasProblem(propertyComplianceSummary(p, settingsFor(p.company_id), policies), problem)),
  })).filter(g => g.items.length > 0)
  const shownCount = groups.reduce((n, g) => n + g.items.length, 0)
  const searching = query.trim() !== ''
  // Folds are ignored while searching, so a match is never hidden in a
  // folded company.
  const foldFor = list => {
    const ids = companies.filter(c => list.some(p => p.company_id === c.id)).map(c => c.id)
    return {
      ids, toggle: toggleCo, setAll: setClosedCos,
      isClosed: id => !searching && closedCos.includes(id),
      anyOpen: ids.some(id => !closedCos.includes(id)),
    }
  }
  const overviewFold = foldFor(groups.flatMap(g => g.items))
  const PROBLEM_LABEL = { expired: 'expired', expiring: 'expiring soon', missing: 'missing a legal item' }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-0.03em', marginBottom: 4 }}>Compliance</h1>
          <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>
            Certificates, licences, tenancy paperwork and insurance across {active.length} {active.length === 1 ? 'property' : 'properties'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {SUBS.map(([k, l]) => (
            <button key={k} onClick={() => changeSub(k)}
              style={{
                fontFamily: SANS, fontSize: FS.sm, padding: '6px 14px', borderRadius: 6, cursor: 'pointer',
                border: `1px solid ${sub === k ? T.gold : T.border}`,
                background: sub === k ? T.gold + '22' : 'transparent',
                color: sub === k ? T.goldText : T.muted, fontWeight: sub === k ? 700 : 400,
              }}>{l}</button>
          ))}
        </div>
      </div>

      {sub === 'insurance' ? (
        <InsurancePage embedded user={user} companies={companies} properties={properties} showToast={showToast} openDetail={openDetail} />
      ) : (
        <>
          {companies.length > 1 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
              <span style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginRight: 4 }}>Filter:</span>
              {[{ id: 'all', abbr: 'All', color: T.goldText }, ...companies].map(c => (
                <button key={c.id} type="button" onClick={() => setCoFilter(c.id)} aria-pressed={coFilter === c.id}
                  style={{
                    fontFamily: SANS, fontSize: FS.sm, padding: '5px 12px', borderRadius: 4, cursor: 'pointer',
                    border: `1px solid ${coFilter === c.id ? (c.color || T.gold) : T.border}`,
                    background: coFilter === c.id ? (c.color || T.gold) + '22' : 'transparent',
                    color: coFilter === c.id ? (c.color || T.goldText) : T.muted, transition: 'all 0.18s',
                  }}>{c.abbr || c.name}</button>
              ))}
            </div>
          )}

          <div style={{ position: 'relative', maxWidth: 360, marginBottom: 14 }}>
            <span aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', display: 'flex', color: T.muted, pointerEvents: 'none' }}><Icon name="search" size={14} /></span>
            <input type="search" aria-label="Search properties by name or address" placeholder="Search name or address" value={query} onChange={e => setQuery(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '7px 10px 7px 30px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.bg, color: T.text, fontFamily: SANS, fontSize: FS.base }} />
          </div>

          {sub === 'matrix' ? (
            <ComplianceMatrix properties={searched} companies={companies} settingsFor={settingsFor} policies={policies} openDetail={openDetail}
              openReport={openReport} fold={foldFor(searched)} filtersActive={searching} T={T} />
          ) : (
            <div className="fade">
              {buildings.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                  {!bulk && <Button variant="primary" size="sm" onClick={openBulk}>Log a certificate for a whole building</Button>}
                </div>
              )}
              {bulk && (
                <div style={{ background: T.card, border: `1px solid ${T.gold}`, borderRadius: 8, padding: '14px 16px', marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}>
                  <div><label style={lbl}>Building</label>
                    <select aria-label="Building" value={bulk.building} onChange={e => setBulk(b => ({ ...b, building: e.target.value }))} style={inp}>
                      {buildings.map(g => <option key={g.tail} value={g.tail}>{g.tail} · {plural(g.items.length,'unit')}</option>)}
                    </select></div>
                  <div><label style={lbl}>Certificate</label>
                    <select aria-label="Certificate" value={bulk.key} onChange={e => setBulkKey(e.target.value)} style={inp}>
                      {bulkReqs.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
                    </select></div>
                  <div><label style={lbl}>Issued</label>
                    <input aria-label="Issued" type="date" value={bulk.issue} onChange={e => setBulkIssue(e.target.value)} style={inp} /></div>
                  <div><label style={lbl}>Expires</label>
                    <input aria-label="Expires" type="date" value={bulk.expiry} onChange={e => setBulk(b => ({ ...b, expiry: e.target.value }))} style={inp} /></div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Button variant="primary" size="sm" disabled={bulkSaving || bulkTargets.length === 0} onClick={saveBulk}>{bulkSaving ? 'Saving…' : `Log for ${bulkTargets.length} unit${bulkTargets.length === 1 ? '' : 's'}`}</Button>
                    <Button variant="secondary" size="sm" onClick={() => setBulk(null)} disabled={bulkSaving}>Cancel</Button>
                  </div>
                  <div style={{ gridColumn: '1 / -1', fontFamily: SANS, fontSize: FS.sm, color: T.faint }}>
                    Units already in date for this certificate are skipped.{bulkTargets.length === 0 && bulk.building ? ' Every unit in this building is already covered.' : ''}
                  </div>
                </div>
              )}
              <div className="summary-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
                {[
                  { l: 'Expired', v: totals.expired, c: T.red, k: 'expired', hint: 'Show only properties with an expired item' },
                  { l: 'Expiring soon', v: totals.expiring, c: T.amber, k: 'expiring', hint: 'Show only properties with an item expiring soon' },
                  { l: 'Missing (legal)', v: totals.missingRequired, c: T.red, k: 'missing', hint: 'Tier 1 and 2: required by law for this property. Show only properties missing one' },
                  { l: 'Advisory gaps', v: totals.advisoryGaps, c: T.muted, hint: 'Tier 3: recommended or lender-required, not statutory' },
                  { l: 'Legally in date', v: totals.fullyInDate, c: T.green, hint: 'Properties with every legal requirement valid' },
                ].map(t => {
                  const on = !!t.k && problem === t.k
                  const tileStyle = { background: T.card, border: `1px solid ${on ? T.gold : T.border}`, boxShadow: on ? `inset 0 0 0 1px ${T.gold}` : 'none', borderRadius: 8, padding: '16px 18px', textAlign: 'left', display: 'block', width: '100%', font: 'inherit' }
                  const inner = <>
                    <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6 }}>{t.l}</div>
                    <div style={{ fontFamily: mono, fontSize: 24, fontWeight: 500, color: t.c }}>{t.v}</div>
                  </>
                  return t.k
                    ? <button key={t.l} type="button" title={t.hint} aria-pressed={on} onClick={() => setProblem(on ? 'all' : t.k)} style={{ ...tileStyle, cursor: 'pointer' }}>{inner}</button>
                    : <div key={t.l} title={t.hint || ''} style={tileStyle}>{inner}</div>
                })}
              </div>
              {(problem !== 'all' || searching) && (
                <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12, fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>
                  <span>
                    Showing {shownCount} of {filtered.length} {filtered.length === 1 ? 'property' : 'properties'}
                    {problem !== 'all' ? `: ${PROBLEM_LABEL[problem]}` : ''}{searching ? ` matching "${query.trim()}"` : ''}
                  </span>
                  <Button variant="secondary" size="sm" onClick={() => { setProblem('all'); setQuery('') }}>Show all properties</Button>
                </div>
              )}
              {shownCount === 0
                ? (problem !== 'all' || searching
                  ? <EmptyState compact icon="search" title="No properties match." body="Clear the search or the tile filter to see every property."/>
                  : <EmptyState compact icon="shield-check" title="No properties to track compliance for yet." body="Add a property and its certificates will be tracked here."/>)
                : <div style={{ display: 'grid', gap: 12 }}>
                    {groups.map(({ co, items }, gi) => {
                      const closed = !!co && overviewFold.isClosed(co.id)
                      return (
                        <div key={co?.id || 'none'} style={{ display: 'grid', gap: 12 }}>
                          {co && (
                            <CoFoldHeader co={co} T={T} count={items.length} closed={closed} onToggle={() => toggleCo(co.id)}
                              allIds={overviewFold.ids} setAllClosed={setClosedCos} anyOpen={overviewFold.anyOpen} showAll={gi === 0}
                              style={{ margin: '6px 0 0 2px' }} />
                          )}
                          {!closed && items.map(p => (
                            <PropertyCard key={p.id} property={p} company={co} settings={settingsFor(p.company_id)} policies={policies}
                              T={T} openDetail={openDetail} gotoInsurance={() => changeSub('insurance')} />
                          ))}
                        </div>
                      )
                    })}
                  </div>}
            </div>
          )}
        </>
      )}
    </div>
  )
}
