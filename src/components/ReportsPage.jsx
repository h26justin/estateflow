import CompanyFilter from './app/CompanyFilter'
import { useState, useEffect, useMemo, Fragment, useCallback, useRef } from 'react'
import { MONO, FS, SANS } from '../lib/styles'
import { REPORT_CATALOGUE, searchReports, cleanPinnedReports, togglePinnedReport } from '../lib/reportCatalogue'
import { usePersistedState, readPersisted } from '../lib/usePersistedState'
import { usePersistedCompanyFilter, inCompanySelection, soleCompanyOrAll } from '../lib/companyFilter'
import { SkeletonTiles, SkeletonRows } from '../lib/Skeleton'
import { SOON_DAYS } from '../lib/complianceStatus'
import { useTheme } from '../lib/ThemeContext'
import { Icon } from '../lib/icons'
import * as api from '../lib/api'
import { policiesForCompanies } from '../lib/companyScope'
import { isPropertyEarningRent, isPropertyOccupied, isPropertyLettable, occupancySummary, PROPERTY_STATUS_LABELS } from '../lib/propertyStatus'
import { evaluateProperty, collectionStats, arrearsSummary, periodBreakdown, BUCKET_LABEL, STATE_LABEL, GO_LIVE, isoToday } from '../lib/rentEngine'
import { propValue } from '../lib/propertyValue'
import { CT_MORTGAGE_NOTE, expenseCategoryLabel, buildCompanyPnl, buildPortfolioPnl, scalePortfolioPnl, estimateMissingRents, monthsInRange, viewerEffectiveShares, dividendTax, aggregateShareholdersAcrossCompanies, isHoldingCompany, countAssociatedCompanies, companyEffectiveStakes } from '../lib/companyPnl'
import { renderReportPDF, renderYearEndPackPDF } from '../lib/reportPdf'
import { showAppToast } from '../lib/toast'
import { BarChart, RankedBar, AreaChart, DonutChart } from '../lib/charts.jsx'
import { buildOwnershipRegister, ownersLabel } from '../lib/ownershipReport'
import { planToC, fmtCostRange, BELOW_C } from '../lib/epcUpgrade'
import { EPC_BAND_COLOR } from '../lib/complianceCatalogue'
import { readableOn } from '../lib/contrast'
import { buildAgentReport, managedByAgent, RENT_LABEL, AGENT_REPORT_INCLUDE_NOTES, WEEKLY_SNAPSHOT_KIND } from '../lib/agentReport'
import { currentNotes } from '../lib/arrearsNotes'
import { downloadAgentReportPdf } from '../lib/agentReportPdf'
import { pressable } from '../lib/pressable'
import { plural } from '../lib/format'
import { yearPeriod, yearBasis, yearMonths, TAX_MONTH_NOTE, indexRentReceiptDates, rentRowDate, rentRowColumn, expenseColumn, currentTaxYear, reportYearOptions, rentRowMonth, buildPnlReport, buildIncomeSchedule, buildCashFlow, buildMortgagePortfolio, buildArrearsReport, buildComplianceReport, buildTenancySchedule, maintenanceCost, maintenancePriorityRank, pnlExports, incomeScheduleExports, cashFlowExports, mortgagePortfolioExports, complianceExports, arrearsExports, buildInsurancePremiums, insurancePremiumsExports, INSURANCE_PREMIUMS_NOTE, INSURANCE_SOON_DAYS, buildExternalLoansReport, externalLoansExports, EXTERNAL_LOANS_NOTE, ALL_CONTRACTORS, contractorKey, contractorNamesWithSpend, buildContractorSpend, contractorSpendExports, contractorSpendLabel, contractorSpendHash, contractorFromHash } from '../lib/reportBuilders'
import { EmptyState, Button } from './ui'
import ReportSnapshots from './ReportSnapshots'

// Compact currency formatter for chart Y-axes — "£12k" reads better than
// "£12,000" at small sizes.
function fmtCompact(n) {
  if (n == null || n === 0) return '£0'
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (abs >= 1e6) return `${sign}£${(abs/1e6).toFixed(1)}m`
  if (abs >= 1e3) return `${sign}£${Math.round(abs/1e3)}k`
  return `${sign}£${Math.round(abs)}`
}

const fmt = n => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:0}).format(n||0)
const fmtPct = (n,d=1) => (n||0).toFixed(d)+'%'
const mono = MONO
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

// Natural sort: company name first, then property name with numeric ordering (Flat 1, Flat 2, Flat 10)
function sortByCompanyName(props) {
  const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  return [...props].sort((a, b) => {
    const coA = a.company?.name || ''; const coB = b.company?.name || ''
    if (coA !== coB) return nat(coA, coB)
    return nat(a.name || '', b.name || '')
  })
}

// Tax year: 6 Apr – 5 Apr in twelve tax months (6th to 5th); financial
// year: 1 Apr – 31 Mar in calendar months. Either way the period filter, the
// month columns and every total cover the same twelve columns — see the
// PERIOD RULE in lib/reportBuilders.js. Calendar: Jan → Dec.
function getYearRange(year, type) {
  const p = yearPeriod(year, type)
  return { start: new Date(p.start), end: new Date(p.end), label: p.label }
}
function inRange(dateStr, range) {
  if (!dateStr) return false
  const d = new Date(dateStr)
  return d >= range.start && d <= range.end
}
// Monthly-grid reports cap out here so a very wide (or not-yet-set) custom
// range can't render hundreds of columns.
const MAX_GRID_MONTHS = 36
// Ordered {m,y} month buckets a monthly report should show. Tax and
// financial years run Apr→Mar (tax months keyed by the month they start
// in), calendar Jan→Dec, and custom spans every calendar month the range
// touches (start→end inclusive) so a custom window of any length lines up.
function periodMonths(year, yearType, range) {
  if (yearType === 'tax' || yearType === 'fy' || yearType === 'calendar') return yearMonths(year, yearType)
  const out = []
  const d   = new Date(range.start.getFullYear(), range.start.getMonth(), 1)
  const end = new Date(range.end.getFullYear(),   range.end.getMonth(),   1)
  // +1 past the cap so callers can detect "too wide" and show a notice.
  while (d <= end && out.length <= MAX_GRID_MONTHS) { out.push({ m:d.getMonth(), y:d.getFullYear() }); d.setMonth(d.getMonth()+1) }
  return out.length ? out : [{ m: range.start.getMonth(), y: range.start.getFullYear() }]
}
// Month column label: include a 2-digit year for custom ranges (which can
// cross year boundaries); tax/calendar keep the bare month name as before.
function monthLabel(m, y, yearType) {
  return yearType === 'custom' ? `${MONTHS[m]} ${String(y).slice(2)}` : MONTHS[m]
}
// Effective date of a rent payment row: prefer the dated period, fall back
// to the year/month columns (legacy rows have no period_start).
function rentPaymentDate(r) {
  if (r.period_start) return r.period_start
  if (r.year && r.month) return `${r.year}-${String(r.month).padStart(2,'0')}-01`
  return null
}

const CAT_LABELS = { tax:'Tax & Accounting', performance:'Portfolio Performance', finance:'Cash Flow & Finance', compliance:'Compliance & Legal', maintenance:'Maintenance & Costs' }
// Category accents double as text colour (chips, "View report →"), so they
// map to the theme's AA-checked text tokens (goldText, not gold, for finance).
const catColors = (T) => ({ tax:T.blue, performance:T.green, finance:T.goldText, compliance:T.purple, maintenance:T.amber })

// Internal yearType is 'tax' (HMRC tax year, 6 Apr – 5 Apr — the default) |
// 'fy' (financial year, 1 Apr – 31 Mar) | 'calendar' | 'custom'. The
// settings table stores the longer vocabulary ('tax_year' | 'financial_year'
// | 'calendar_year' | 'custom'), and some legacy rows hold the short form —
// normalise both on the way in. An old stored 'tax' / 'tax_year' is the
// 6 April tax year.
function normType(t) {
  if (t === 'tax_year' || t === 'tax') return 'tax'
  if (t === 'financial_year' || t === 'fy') return 'fy'
  if (t === 'calendar_year' || t === 'calendar') return 'calendar'
  if (t === 'custom') return 'custom'
  return 'tax'
}
const STORE_TYPE = { tax: 'tax_year', fy: 'financial_year', calendar: 'calendar_year', custom: 'custom' }
// Period selector: the two April bases are offered side by side.
const YEAR_TYPE_OPTIONS = [['tax', 'Tax year (6 Apr – 5 Apr)'], ['fy', 'Financial year (1 Apr – 31 Mar)'], ['calendar', 'Calendar'], ['custom', 'Custom']]

// "All companies" has no settings row of its own, so its default period
// type comes from what the companies themselves are set to: the majority
// of saved year_type values (custom ranges are per-company dates, so they
// don't vote). Null when no company has a saved type — leave the default.
const NO_COMPANY_IDS = []

function consensusYearType(companies, companySettings) {
  const votes = { tax: 0, fy: 0, calendar: 0 }
  companies.forEach(c => {
    const t = companySettings?.[c.id]?.year_type
    if (!t) return
    const n = normType(t)
    if (n !== 'custom') votes[n]++
  })
  if (!votes.tax && !votes.fy && !votes.calendar) return null
  // Most votes wins; ties go to the tax year, then the financial year.
  return ['tax', 'fy', 'calendar'].reduce((best, k) => votes[k] > votes[best] ? k : best, 'tax')
}

// What the page remembers on this device between visits. Stored values are
// validated on the way back in; anything unexpected falls back to the default.
const STORE = { company: 'properly.reports.company', yearType: 'properly.reports.yearType', year: 'properly.reports.year',
  customStart: 'properly.reports.customStart', customEnd: 'properly.reports.customEnd', pinned: 'properly.reports.pinned' }
const isYearType = v => YEAR_TYPE_OPTIONS.some(([k]) => k === v)
const isReportYear = v => Number.isInteger(v) && v >= 2000 && v <= currentTaxYear() + 1
const isIsoDateOrBlank = v => v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v).getTime()))
function remember(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode: keep it for this visit only */ }
}
// Reports whose data is loaded only when one of them is opened.
const LENDING_REPORTS = ['insurance_premiums', 'external_loans']
const policyTypeLabel = v => (api.POLICY_TYPES || []).find(t => t.v === v)?.l || v || ''

export default function ReportsPage({ properties, companies, companySettings, user, selectedReportId, onSelectReport, mortgages }) {
  const { T } = useTheme()
  const CAT_COLORS = catColors(T)
  // Local view state: 'catalogue' shows the grid of reports, 'report'
  // shows a specific report's content. Driven by the selectedReportId
  // prop (which is URL-synced) when provided — falls back to local state
  // so older callers / tests still work.
  const [localActiveReport, setLocalActiveReport] = useState(null)
  // Resolve the "active" report from the controlled prop if present.
  // The catalogue is shown whenever selectedReportId is null/undefined.
  const activeReport = selectedReportId
    ? (REPORT_CATALOGUE.find(r => r.id === selectedReportId) || null)
    : localActiveReport
  const view = activeReport ? 'report' : 'catalogue'
  const [catFilter, setCatFilter] = useState('all')
  const [catSearch, setCatSearch] = useState('')
  const [pinnedRaw, setPinnedRaw] = usePersistedState(STORE.pinned, [], Array.isArray)
  const pinned = useMemo(() => cleanPinnedReports(pinnedRaw), [pinnedRaw])
  const togglePin = id => setPinnedRaw(prev => togglePinnedReport(cleanPinnedReports(prev), id))
  // Company, year type and year are remembered on this device. The company
  // filter is a set (companySel; [] = all companies), and a remembered
  // company the user can no longer see is dropped from it.
  // selectedCompany is that set read as one company: the id when exactly one
  // is selected, otherwise 'all'. Everything that only makes sense for a
  // single company (its saved year type, its logo and colour on a PDF, the
  // single-company P&L views) keys off it; with several companies selected
  // those behave as they do for all companies, limited to the selected set.
  const [companySel, setCompanySel] = usePersistedCompanyFilter(STORE.company, companies)
  const selectedCompany = soleCompanyOrAll(companySel)
  const scopeCos = useMemo(() => companies.filter(c => inCompanySelection(companySel, c.id)), [companies, companySel])
  // Year type is written to this device only on an explicit pick (below), not
  // when it is applied from a company's saved setting. A company's saved
  // setting still wins when that company is selected.
  const [yearType, setYearType] = useState(() => readPersisted(STORE.yearType, 'tax', isYearType))
  // Default: the tax year in progress (it starts on 6 April).
  const [year, setYear]         = usePersistedState(STORE.year, currentTaxYear(), isReportYear)
  // Custom reporting period (ISO yyyy-mm-dd). Only used when yearType==='custom'.
  const [customStart, setCustomStart] = useState(() => readPersisted(STORE.customStart, '', isIsoDateOrBlank))
  const [customEnd, setCustomEnd]     = useState(() => readPersisted(STORE.customEnd, '', isIsoDateOrBlank))
  // Full Portfolio P&L: month-by-month column toggle and year-end forecast
  // toggle. Live here (not in the report component) so the PDF/CSV exports
  // see the same mode.
  const [pnlMonthly, setPnlMonthly]   = useState(false)
  const [pnlForecast, setPnlForecast] = useState(false)
  const [pnlMyShare, setPnlMyShare]   = useState(false)
  // Assumption switches: management fees / expenses / mortgage costs /
  // corporation tax / dividend tax (the last only bites in My share mode).
  // Agent weekly report: which letting agent it is for (null = the agent
  // managing the most properties).
  const [reportAgentId, setReportAgentId] = useState(null)
  // Contractor spend: one contractor, or all. The link from the Contractors
  // page pre-selects one through the hash (?contractor=<name>); a pick here
  // is written back to it so the address can be shared or reloaded.
  const [reportContractor, setReportContractorState] = useState(() => contractorFromHash(window.location.hash))
  useEffect(() => {
    const read = () => { if (/^#\/?reports\/contractor_spend/.test(window.location.hash)) setReportContractorState(contractorFromHash(window.location.hash)) }
    window.addEventListener('hashchange', read)
    window.addEventListener('popstate', read)
    return () => { window.removeEventListener('hashchange', read); window.removeEventListener('popstate', read) }
  }, [])
  const setReportContractor = name => {
    setReportContractorState(name || ALL_CONTRACTORS)
    if (/^#\/?reports\/contractor_spend/.test(window.location.hash)) window.history.replaceState(window.history.state, '', contractorSpendHash(name))
  }
  // Short-term-let bookings for the agent report, loaded only when it opens.
  const [agentStl, setAgentStl] = useState(null)
  useEffect(() => {
    if (activeReport?.id !== 'agent_weekly' || agentStl) return
    const stlProps = (properties || []).filter(p => p.status === 'short_term_let' && !p.deleted_at)
    if (!stlProps.length) { setAgentStl({ bookings: [], adjustments: [], managers: [], mappings: [] }); return }
    const ids = stlProps.map(p => p.id)
    const coIds = [...new Set(stlProps.map(p => p.company_id).filter(Boolean))]
    Promise.all([
      api.fetchStlIncomeBookings({ propertyIds: ids }).catch(() => []),
      api.fetchStlAdjustments({ propertyIds: ids }).catch(() => []),
      api.fetchStlManagers(coIds).catch(() => []),
      api.fetchHostawayMappings().catch(() => []),
    ]).then(([bookings, adjustments, managers, mappings]) => setAgentStl({ bookings, adjustments, managers, mappings }))
  }, [activeReport?.id, properties, agentStl])
  // Arrears notes for the agent report's Reason column, loaded with it.
  const [agentNotes, setAgentNotes] = useState(null)
  useEffect(() => {
    if (activeReport?.id !== 'agent_weekly' || agentNotes || !AGENT_REPORT_INCLUDE_NOTES) return
    const ids = (properties || []).filter(p => !p.deleted_at).map(p => p.id)
    api.fetchArrearsNotes(ids).then(rows => setAgentNotes(currentNotes(rows)))
      .catch(e => { console.error('arrears notes', e); setAgentNotes(new Map()) })
  }, [activeReport?.id, properties, agentNotes])
  // The figures of the last weekly email per agent, so the download carries
  // the same "since the last report" comparison the next email will.
  const [agentPrev, setAgentPrev] = useState(null)
  useEffect(() => {
    if (activeReport?.id !== 'agent_weekly' || agentPrev) return
    const today = isoToday()
    api.fetchReportSnapshots({ kind: WEEKLY_SNAPSHOT_KIND }).then(rows => {
      const latest = {}
      for (const r of rows || []) if (r.agent_id && r.as_of < today && (!latest[r.agent_id] || r.as_of > latest[r.agent_id].as_of)) latest[r.agent_id] = r
      setAgentPrev(latest)
    }).catch(e => { console.error('weekly snapshots', e); setAgentPrev({}) })
  }, [activeReport?.id, agentPrev])
  // Insurance policies and external loans: loaded when one of their reports
  // opens (the same fetchers the Insurance and External Loans pages use).
  // A failed load is shown as a failure, never as an empty report.
  const [lending, setLending] = useState({ status: 'idle', policies: [], loans: [] })
  const loadLending = useCallback(async () => {
    setLending(l => ({ ...l, status: 'loading' }))
    try {
      const [policies, loans] = await Promise.all([api.fetchInsurancePolicies(), api.fetchExternalLoans()])
      setLending({ status: 'ready', policies: policies || [], loans: loans || [] })
    } catch (e) {
      console.error('Reports: failed to load insurance / external loans', e)
      setLending({ status: 'error', policies: [], loans: [] })
    }
  }, [])
  const needsLending = LENDING_REPORTS.includes(activeReport?.id)
  useEffect(() => { if (needsLending && lending.status === 'idle') loadLending() }, [needsLending, lending.status, loadLending])
  // Scoped to the view's companies first: RLS alone lets a platform admin read
  // every account's policies (lib/companyScope).
  const filtPolicies = useMemo(() => policiesForCompanies(lending.policies, companies, user?.id).filter(p => inCompanySelection(companySel, p.company_id)), [lending.policies, companies, user?.id, companySel])
  const filtLoans = useMemo(() => lending.loans.filter(l => inCompanySelection(companySel, l.company_id)), [lending.loans, companySel])
  const lendingExtras = { policies: filtPolicies, loans: filtLoans, lendingStatus: lending.status, retryLending: loadLending, properties, mortgageProducts: mortgages?.products || [], mortgageIndices: mortgages?.indices || [] }

  const [pnlInc, setPnlInc] = useState({ fees: true, expenses: true, mortgage: true, ct: true, divTax: false, fullOcc: false, estRents: false })

  // All data
  const [compliance, setCompliance]   = useState([])
  const [maintenance, setMaintenance] = useState([])
  const [tenancies, setTenancies]     = useState([])
  const [rentPayments, setRentPayments] = useState([])
  const [expenses, setExpenses]       = useState([])
  const [shareholders, setShareholders] = useState([])
  const [agents, setAgents]           = useState([])
  const [epcCerts, setEpcCerts]       = useState([])
  const [loading, setLoading]         = useState(false)
  const [dataLoaded, setDataLoaded]   = useState(false)
  const [loadErrors, setLoadErrors]   = useState([])

  // Rows are scoped to the properties this page reports on (not to whoever
  // created them — team-mates' and tenant-reported rows count too). Deleted
  // properties drop out; archived ones stay, as everywhere else on the page.
  // Keyed on the id list so a property patch doesn't refetch everything.
  const propIdsKey = useMemo(() => (properties || []).filter(p => !p.deleted_at).map(p => p.id).sort().join(','), [properties])

  // Load all data on mount and whenever the property set changes.
  // A reload can start while an earlier one is in flight (property list
  // changed); only the newest one may write state.
  const loadSeq = useRef(0)
  const loadAll = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    const scope = { propertyIds: propIdsKey ? propIdsKey.split(',') : [] }
    // Each dataset is fetched independently so one failure doesn't blank
    // every report — failures are surfaced instead of swallowed.
    const sources = [
      { label: 'compliance',    fetch: () => api.fetchAllComplianceItems(user.id, scope), set: setCompliance },
      { label: 'maintenance',   fetch: () => api.fetchAllMaintenanceJobs(user.id, scope), set: setMaintenance },
      { label: 'tenancies',     fetch: () => api.fetchAllTenancies(user.id, scope),       set: setTenancies },
      { label: 'rent payments', fetch: () => api.fetchAllRentPayments(user.id, scope),    set: setRentPayments },
      { label: 'expenses',      fetch: () => api.fetchAllExpenses(user.id, scope),        set: setExpenses },
      { label: 'shareholders',  fetch: () => api.fetchAllShareholders(),           set: setShareholders },
      { label: 'agents',        fetch: () => api.fetchEstateAgents(),              set: setAgents },
      { label: 'EPC register',  fetch: () => api.fetchAllEpcCertificates(user.id), set: setEpcCerts },
    ]
    const results = await Promise.allSettled(sources.map(s => s.fetch()))
    if (seq !== loadSeq.current) return
    const failed = []
    results.forEach((res, i) => {
      if (res.status === 'fulfilled') sources[i].set(res.value || [])
      else { console.error(`Reports: failed to load ${sources[i].label}`, res.reason); failed.push(sources[i].label) }
    })
    setLoadErrors(failed)
    setDataLoaded(true)
    setLoading(false)
  }, [user.id, propIdsKey])
  useEffect(() => { loadAll() }, [loadAll])

  // A manual period pick while on "All companies" can't be persisted
  // anywhere, so remember it in-session and stop re-applying the consensus.
  const [allPeriodTouched, setAllPeriodTouched] = useState(() => readPersisted(STORE.yearType, null, isYearType) != null)

  // Load the saved reporting period from company settings when company changes.
  useEffect(() => {
    if (selectedCompany !== 'all') {
      const cs = companySettings?.[selectedCompany]
      if (cs?.year_type) {
        setYearType(normType(cs.year_type))
        setCustomStart(cs.custom_period_start || '')
        setCustomEnd(cs.custom_period_end || '')
      }
    } else if (!allPeriodTouched) {
      const t = consensusYearType(scopeCos, companySettings)
      if (t) setYearType(t)
    }
  }, [selectedCompany, scopeCos, companySettings, allPeriodTouched])

  // Persist the current selection back to the company (no-op for "all").
  async function persistPeriod(internalType, start, end) {
    if (selectedCompany === 'all') return
    if (internalType === 'custom') {
      const base = companySettings?.[selectedCompany] || {}
      await api.upsertCompanySettings(selectedCompany, {
        ...base, year_type: 'custom',
        custom_period_start: start || null,
        custom_period_end: end || null,
      }).catch(()=>{})
    } else {
      await api.saveCompanyYearType(selectedCompany, STORE_TYPE[internalType]).catch(()=>{})
    }
  }

  function saveYearType(type) {
    setYearType(type); remember(STORE.yearType, type)
    if (selectedCompany === 'all') setAllPeriodTouched(true)
    persistPeriod(type, customStart, customEnd)
  }

  function saveCustomDates(start, end) {
    setCustomStart(start); setCustomEnd(end); setYearType('custom')
    remember(STORE.customStart, start || ''); remember(STORE.customEnd, end || ''); remember(STORE.yearType, 'custom')
    if (selectedCompany === 'all') setAllPeriodTouched(true)
    persistPeriod('custom', start, end)
  }

  const range = useMemo(() => {
    if (yearType === 'custom') {
      // Missing bounds open out to a wide window so a half-set range still
      // renders rather than blanking every report.
      const s = customStart || '2000-01-01'
      const e = customEnd   || '2100-12-31'
      const fmtD = iso => new Date(iso).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' })
      return { start: new Date(s), end: new Date(e), label: `${fmtD(s)} — ${fmtD(e)}` }
    }
    return getYearRange(year, yearType)
  }, [year, yearType, customStart, customEnd])

  // Filtered by company
  const filtProps = useMemo(() => sortByCompanyName(properties.filter(p => inCompanySelection(companySel, p.company_id))), [properties, companySel])
  const filtExp   = useMemo(() => expenses.filter(e => inCompanySelection(companySel, e.property?.company_id) && inRange(e.date, range)), [expenses, companySel, range])
  // Tax year (6 April): a rent row is dated by its receipt when it has one
  // (rentRowDate), so the filter and the tax-month columns agree.
  const receiptDates = useMemo(() => yearType === 'tax' ? indexRentReceiptDates((properties || []).flatMap(p => p.rent_receipts || [])) : null, [properties, yearType])
  const filtRent  = useMemo(() => rentPayments.filter(r => inCompanySelection(companySel, r.property?.company_id) && inRange(yearType === 'tax' ? rentRowDate(r, 'tax', receiptDates) : rentPaymentDate(r), range)), [rentPayments, companySel, range, yearType, receiptDates])
  const filtComp  = useMemo(() => compliance.filter(c => inCompanySelection(companySel, c.property?.company_id)), [compliance, companySel])
  const filtMaint = useMemo(() => maintenance.filter(m => inCompanySelection(companySel, m.property?.company_id)), [maintenance, companySel])
  const filtTen   = useMemo(() => tenancies.filter(t => inCompanySelection(companySel, t.property?.company_id)), [tenancies, companySel])
  const filtEpc   = useMemo(() => epcCerts.filter(c => inCompanySelection(companySel, c.property?.company_id)), [epcCerts, companySel])
  // Period picker years: earliest dated rent/expense row (2022 without data)
  // to the current tax year + 1.
  const years = useMemo(() => reportYearOptions(
    [...rentPayments.map(r => { const mk = rentRowMonth(r); return mk ? String(mk.y) : null }), ...expenses.map(e => e.date)],
    { selected: year }), [rentPayments, expenses, year])

  // Open a specific report. If a parent supplied onSelectReport (the URL
  // sync) we delegate so the URL stays in sync and browser back works.
  // Otherwise fall back to local state.
  function openReport(report) {
    if (onSelectReport) onSelectReport(report.id)
    else setLocalActiveReport(report)
  }
  function backToCatalogue() {
    setReportContractorState(ALL_CONTRACTORS)
    if (onSelectReport) onSelectReport(null)
    else setLocalActiveReport(null)
  }

  const co = companies.find(c => c.id === selectedCompany)
  const cs = companySettings?.[selectedCompany] || {}
  // What the filter covers, in words, for headings and exports.
  const companyLabel = co ? co.name : companySel.length ? scopeCos.map(c => c.name).join(', ') : 'All companies'

  // Shown in both views when one or more datasets failed to load, so a
  // partial failure never masquerades as "no data".
  const errorBanner = loadErrors.length > 0 && (
    <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',background:T.red+'18',border:`1px solid ${T.red}44`,borderRadius:6,padding:'10px 16px',marginBottom:16}}>
      <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.red,flex:1}}>Couldn't load: {loadErrors.join(', ')} — figures shown may be incomplete.</span>
      <button onClick={loadAll} disabled={loading}
        style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,padding:'5px 14px',borderRadius:6,border:`1px solid ${T.red}`,background:'transparent',color:T.red,cursor:loading?'wait':'pointer'}}>
        {loading ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  )

  // ── CATALOGUE VIEW ──────────────────────────────────────────────────────────
  if (view === 'catalogue') {
    const cats = catFilter === 'all' ? Object.keys(CAT_LABELS) : [catFilter]
    // Search and category narrow the list; pinned reports are lifted into
    // their own section at the top and left out of their category below.
    const matching = searchReports(REPORT_CATALOGUE, catSearch).filter(r => cats.includes(r.cat))
    const pinnedReports = pinned.map(id => matching.find(r => r.id === id)).filter(Boolean)
    const reportCard = report => {
      const cat = report.cat, isPinned = pinned.includes(report.id)
      return (
        <div key={report.id}
          {...pressable(()=>openReport(report))}
          style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'18px 20px',cursor:'pointer',transition:'all 0.18s',borderLeft:`3px solid ${CAT_COLORS[cat]}`}}
          onMouseEnter={e=>{e.currentTarget.style.transform='translateY(-2px)';e.currentTarget.style.boxShadow='0 4px 16px rgba(0,0,0,0.08)'}}
          onMouseLeave={e=>{e.currentTarget.style.transform='none';e.currentTarget.style.boxShadow='none'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:8,gap:8}}>
            <span style={{width:38,height:38,borderRadius:6,background:CAT_COLORS[cat]+'18',display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name={report.icon} size={19} color={CAT_COLORS[cat]}/></span>
            <span style={{display:'flex',alignItems:'center',gap:6}}>
              <span style={{fontFamily:mono,fontSize:FS.xs,color:CAT_COLORS[cat],background:CAT_COLORS[cat]+'18',padding:'2px 8px',borderRadius:6,textTransform:'uppercase',letterSpacing:'0.08em'}}>{CAT_LABELS[cat].split(' ')[0]}</span>
              <button type="button" aria-pressed={isPinned} aria-label={`${isPinned?'Unpin':'Pin'} ${report.name}`} title={isPinned?'Unpin from the top':'Pin to the top'}
                onClick={e=>{e.stopPropagation();togglePin(report.id)}}
                style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:28,height:28,borderRadius:6,cursor:'pointer',border:`1px solid ${isPinned?T.gold:T.border}`,background:isPinned?T.gold+'14':'transparent',color:isPinned?T.goldText:T.muted,padding:0}}>
                <Icon name="star" size={15} fill={isPinned?'currentColor':'none'}/>
              </button>
            </span>
          </div>
          <div style={{fontSize:14,fontWeight:700,color:T.text,marginBottom:5}}>{report.name}</div>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.6}}>{report.desc}</div>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:CAT_COLORS[cat],marginTop:12}}>View report →</div>
        </div>
      )
    }
    return (
      <div className="fade">
        {errorBanner}
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:12,marginBottom:24}}>
          <div>
            <h1 style={{fontSize:28,fontWeight:700,letterSpacing:'-0.03em',marginBottom:4}}>Reports & analytics</h1>
            <p style={{fontFamily:SANS,color:T.muted,fontSize:FS.base}}>{REPORT_CATALOGUE.length} reports available · click any report to open full screen</p>
          </div>
          <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}>
            <CompanyFilter companies={companies} value={companySel} onChange={setCompanySel} T={T}/>
            <select value={year} onChange={e=>setYear(Number(e.target.value))}
              aria-label="Year for the Year-End Pack" title="Year (and basis) applied to the Year-End Pack"
              style={{fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'7px 12px'}}>
              {years.map(y=><option key={y} value={y}>{getYearRange(y,yearType).label}</option>)}
            </select>
            <YearEndPackButton
              filtProps={filtProps} filtExp={filtExp} filtRent={filtRent}
              filtComp={filtComp} filtMaint={filtMaint} filtTen={filtTen}
              range={range} year={year} yearType={yearType} co={co} cs={cs} companyLabel={companyLabel}
              T={T}/>
          </div>
        </div>

        {/* Category filter pills */}
        <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBottom:24}}>
          <input type="search" value={catSearch} onChange={e=>setCatSearch(e.target.value)} placeholder="Search reports…" aria-label="Search reports"
            style={{fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'6px 12px',width:220,maxWidth:'100%'}}/>
          <button onClick={()=>setCatFilter('all')} aria-pressed={catFilter==='all'} style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 14px',borderRadius:4,cursor:'pointer',border:`1px solid ${catFilter==='all'?T.gold:T.border}`,background:catFilter==='all'?T.gold+'22':'transparent',color:catFilter==='all'?T.goldText:T.muted}}>All reports</button>
          {Object.entries(CAT_LABELS).map(([k,l])=>(
            <button key={k} onClick={()=>setCatFilter(k)} aria-pressed={catFilter===k} style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 14px',borderRadius:4,cursor:'pointer',border:`1px solid ${catFilter===k?CAT_COLORS[k]:T.border}`,background:catFilter===k?CAT_COLORS[k]+'22':'transparent',color:catFilter===k?CAT_COLORS[k]:T.muted}}>{l}</button>
          ))}
        </div>

        {matching.length === 0 && (
          <div role="status" style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'28px 0'}}>
            No reports match “{catSearch.trim()}”{catFilter!=='all'?` in ${CAT_LABELS[catFilter]}`:''}.{' '}
            <button type="button" onClick={()=>{setCatSearch('');setCatFilter('all')}} style={{fontFamily:SANS,fontSize:FS.base,fontWeight:600,background:'none',border:'none',padding:0,cursor:'pointer',color:T.goldText}}>Show all reports</button>
          </div>
        )}

        {pinnedReports.length > 0 && (
          <div style={{marginBottom:28}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14}}>
              <div style={{width:3,height:20,borderRadius:2,background:T.gold}}/>
              <h2 style={{fontSize:16,fontWeight:700,color:T.text,margin:0}}>Pinned</h2>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(280px,1fr))',gap:12}}>
              {pinnedReports.map(reportCard)}
            </div>
          </div>
        )}

        {cats.map(cat => {
          const list = matching.filter(r => r.cat === cat && !pinned.includes(r.id))
          if (!list.length) return null
          return (
            <div key={cat} style={{marginBottom:28}}>
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14}}>
                <div style={{width:3,height:20,borderRadius:2,background:CAT_COLORS[cat]}}/>
                <h2 style={{fontSize:16,fontWeight:700,color:T.text,margin:0}}>{CAT_LABELS[cat]}</h2>
              </div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(280px,1fr))',gap:12}}>
                {list.map(reportCard)}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  // ── REPORT FULL SCREEN ──────────────────────────────────────────────────────
  const accent = activeReport ? CAT_COLORS[activeReport.cat] : T.gold

  return (
    <div className="fade">
      {/* Header */}
      <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:20,flexWrap:'wrap'}}>
        <button onClick={backToCatalogue} style={{fontFamily:SANS,fontSize:FS.sm,background:'none',border:`1px solid ${T.border}`,color:T.muted,borderRadius:6,padding:'6px 12px',cursor:'pointer'}}>← All reports</button>
        <div style={{flex:1}}>
          <h1 style={{fontSize:22,fontWeight:700,letterSpacing:'-0.02em',margin:0,display:'flex',alignItems:'center',gap:10}}>{activeReport&&<Icon name={activeReport.icon} size={22} color={accent}/>} {activeReport?.name}</h1>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
          <CompanyFilter companies={companies} value={companySel} onChange={setCompanySel} T={T}/>
          {/* Year type toggle */}
          {/* Phones (≤480px) drop the dates in brackets so all four fit; if
              they still do not, the strip scrolls rather than clipping. */}
          <div style={{display:'flex',background:T.surface,border:`1px solid ${T.border}`,borderRadius:6,overflowX:'auto',maxWidth:'100%'}}>
            {YEAR_TYPE_OPTIONS.map(([k,l])=>{
              const cut = l.indexOf(' (')
              return (
              <button key={k} onClick={()=>saveYearType(k)} aria-pressed={yearType===k} aria-label={l} style={{fontFamily:SANS,fontSize:FS.sm,padding:'7px 14px',border:'none',cursor:'pointer',whiteSpace:'nowrap',flex:'1 0 auto',background:yearType===k?accent+'22':'transparent',color:yearType===k?accent:T.muted,fontWeight:yearType===k?700:400}}>
                {cut < 0 ? l : <>{l.slice(0, cut)}<span className="hide-phone">{l.slice(cut)}</span></>}
              </button>
            )})}
          </div>
          {yearType==='custom' ? (
            <div style={{display:'flex',gap:6,alignItems:'center'}}>
              <input type="date" aria-label="Custom range start" value={customStart} max={customEnd||undefined}
                onChange={e=>{
                  const s=e.target.value
                  if(customEnd && s && s>customEnd) return
                  saveCustomDates(s, customEnd)
                }}
                style={{fontFamily:mono,fontSize:12,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'6px 10px'}}/>
              <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>—</span>
              <input type="date" aria-label="Custom range end" value={customEnd} min={customStart||undefined}
                onChange={e=>{
                  const en=e.target.value
                  if(customStart && en && en<customStart) return
                  saveCustomDates(customStart, en)
                }}
                style={{fontFamily:mono,fontSize:12,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'6px 10px'}}/>
            </div>
          ) : (
            <select value={year} onChange={e=>setYear(Number(e.target.value))} aria-label="Report year"
              style={{fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'7px 12px'}}>
              {years.map(y=><option key={y} value={y}>{getYearRange(y,yearType).label}</option>)}
            </select>
          )}
          <ExportButtons reportId={activeReport?.id} filtProps={filtProps} filtExp={filtExp} filtRent={filtRent} filtComp={filtComp} filtMaint={filtMaint} filtTen={filtTen} range={range} companies={companies} co={co} cs={cs} companyLabel={companyLabel} T={T} accent={accent} reportName={activeReport?.name}
            extras={{ shareholders, agents, companies, selectedCompany, companyIds: companySel, user, year, yearType, pnlMonthly, pnlForecast, pnlMyShare, pnlInc, epcCerts: filtEpc, reportAgentId, reportContractor, companySettings, agentStl, agentNotes, agentPrev, ...lendingExtras }}/>
        </div>
      </div>

      {/* Range label */}
      <div style={{fontFamily:mono,fontSize:11,color:T.muted,marginBottom:20}}>
        {range.label} · {filtProps.length} {filtProps.length===1?'property':'properties'}{companySel.length>0?` · ${companyLabel}`:''}{activeReport?.id==='contractor_spend'&&contractorKey(reportContractor)!==ALL_CONTRACTORS?` · Contractor: ${reportContractor}`:''}
        {selectedCompany!=='all' && (
          <button onClick={()=>saveYearType(yearType)} style={{fontFamily:SANS,fontSize:FS.sm,color:accent,background:'none',border:`1px solid ${accent}44`,borderRadius:4,padding:'1px 8px',marginLeft:10,cursor:'pointer'}}>Save year type for {co?.name}</button>
        )}
      </div>

      {errorBanner}
      {loading && <div style={{display:'grid',gap:16}}><SkeletonTiles count={4}/><SkeletonRows rows={6}/></div>}
      {!loading && <ReportBody id={activeReport?.id} filtProps={filtProps} filtExp={filtExp} filtRent={filtRent} filtComp={filtComp} filtMaint={filtMaint} filtTen={filtTen} filtEpc={filtEpc} range={range} year={year} yearType={yearType} T={T} accent={accent} fmt={fmt} fmtPct={fmtPct}
        shareholders={shareholders} agents={agents} companies={companies} selectedCompany={selectedCompany} companyIds={companySel} user={user}
        pnlMonthly={pnlMonthly} setPnlMonthly={setPnlMonthly} pnlForecast={pnlForecast} setPnlForecast={setPnlForecast} pnlMyShare={pnlMyShare} setPnlMyShare={setPnlMyShare} pnlInc={pnlInc} setPnlInc={setPnlInc}
        reportAgentId={reportAgentId} setReportAgentId={setReportAgentId} reportContractor={reportContractor} setReportContractor={setReportContractor} companySettings={companySettings} agentStl={agentStl} agentNotes={agentNotes} agentPrev={agentPrev} lending={lendingExtras}/>}
    </div>
  )
}

// ── REPORT BODY ROUTER ────────────────────────────────────────────────────────
function ReportBody({ id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, filtEpc, range, year, yearType, T, accent, fmt, fmtPct, shareholders, agents, companies, selectedCompany, companyIds, user, pnlMonthly, setPnlMonthly, pnlForecast, setPnlForecast, pnlMyShare, setPnlMyShare, pnlInc, setPnlInc, reportAgentId, setReportAgentId, reportContractor, setReportContractor, companySettings, agentStl, agentNotes, agentPrev, lending }) {
  const props = { filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, filtEpc, range, year, yearType, T, accent, fmt, fmtPct, shareholders, agents, companies, selectedCompany, companyIds, user, pnlMonthly, setPnlMonthly, pnlForecast, setPnlForecast, pnlMyShare, setPnlMyShare, pnlInc, setPnlInc, reportAgentId, setReportAgentId, reportContractor, setReportContractor, companySettings, agentStl, agentNotes, agentPrev, lending }
  const map = {
    pnl: <ReportPnL {...props}/>,
    company_pnl: <ReportCompanyPnL {...props}/>,
    full_pnl: <ReportFullPnL {...props}/>,
    income_sched: <ReportIncomeSchedule {...props}/>,
    expense_breakdown: <ReportExpenseBreakdown {...props}/>,
    mortgage_interest: <ReportMortgageInterest {...props}/>,
    capital_gains: <ReportCapitalGains {...props}/>,
    ownership: <ReportPropertyOwnership {...props}/>,
    yield_compare: <ReportYieldComparison {...props}/>,
    occupancy: <ReportOccupancy {...props}/>,
    rent_collect: <ReportRentCollection {...props}/>,
    agent_weekly: <ReportAgentWeekly {...props}/>,
    rent_outstanding: <ReportRentOutstanding {...props}/>,
    rent_backfill: <ReportRentBackfill {...props}/>,
    cashflow: <ReportCashFlow {...props}/>,
    equity: <ReportEquity {...props}/>,
    mortgage_port: <ReportMortgagePortfolio {...props}/>,
    arrears: <ReportArrears {...props}/>,
    insurance_premiums: <ReportInsurancePremiums {...props}/>,
    external_loans: <ReportExternalLoans {...props}/>,
    compliance: <ReportCompliance {...props}/>,
    epc_upgrade: <ReportEpcUpgrade {...props}/>,
    tenancy_sched: <ReportTenancySchedule {...props}/>,
    maintenance_report: <ReportMaintenance {...props}/>,
    contractor_spend: <ReportContractorSpend {...props}/>,
  }
  return map[id] || <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:40,textAlign:'center'}}>Report not found</div>
}

// ── SHARED COMPONENTS ─────────────────────────────────────────────────────────
function StatCards({ items, T }) {
  return (
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:12,marginBottom:24}}>
      {items.map((item,i)=>(
        <div key={i} style={{background:T.bg,border:`1px solid ${T.border}`,borderRadius:8,padding:'16px 18px'}}>
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:6}}>{item.label}</div>
          <div style={{fontSize:22,fontWeight:700,color:item.color||T.goldText,letterSpacing:'-0.02em'}}>{item.value}</div>
          {item.sub && <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:3}}>{item.sub}</div>}
        </div>
      ))}
    </div>
  )
}

// A real <table> (thead/tbody/tfoot, th scope) so screen readers get the
// column relationships; the look matches the old grid. Right-aligned columns
// are figures and use the mono font. Under 769px the global .table-stack
// rules turn each row into a labelled card (data-label per cell).
function ReportTable({ headers, rows, T, accent, totals }) {
  if (!rows.length) return <EmptyState compact icon="pie-chart" title="No data for this period"/>
  const label = i => typeof headers[i]?.label === 'string' ? headers[i].label : undefined
  const pad = (ci, n, v) => `${v} ${ci === n - 1 ? 20 : 8}px ${v} ${ci === 0 ? 20 : 8}px`
  const cellStyle = (cell, ci, n, { bold, v }) => {
    const right = !!headers[ci]?.right
    return {
      fontFamily: right ? mono : SANS, fontSize: FS.sm,
      color: typeof cell === 'object' && cell !== null ? cell.color || T.text : T.text,
      textAlign: right ? 'right' : 'left',
      fontWeight: bold || (typeof cell === 'object' && cell !== null && cell.bold) ? 700 : 400,
      padding: pad(ci, n, v), verticalAlign: 'middle',
    }
  }
  const val = cell => (typeof cell === 'object' && cell !== null ? cell.v : cell)
  return (
    <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden'}}>
      {/* Horizontal scroll on narrow screens — same pattern as the compliance matrix */}
      <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
        <table className="table-stack" style={{width:'100%',borderCollapse:'collapse'}}>
          <colgroup>
            {headers.map((h,i)=><col key={i} style={h.width && h.width !== '1fr' ? {width:h.width} : undefined}/>)}
          </colgroup>
          <thead>
            <tr style={{background:T.bg,borderBottom:`1px solid ${T.border}`}}>
              {headers.map((h,i)=><th key={i} scope="col" style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',fontWeight:400,textAlign:h.right?'right':'left',padding:pad(i,headers.length,'10px')}}>{h.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row,ri)=>(
              <tr key={ri} style={{borderBottom:`1px solid ${T.border}`}}>
                {row.map((cell,ci)=> ci === 0
                  ? <th key={ci} scope="row" data-label={label(ci)} style={cellStyle(cell,ci,row.length,{v:'11px'})}>{val(cell)}</th>
                  : <td key={ci} data-label={label(ci)} style={cellStyle(cell,ci,row.length,{v:'11px'})}>{val(cell)}</td>)}
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr style={{background:T.bg}}>
                {totals.map((cell,ci)=> ci === 0
                  ? <th key={ci} scope="row" data-label={label(ci)} style={cellStyle(cell,ci,totals.length,{bold:true,v:'12px'})}>{val(cell)}</th>
                  : <td key={ci} data-label={label(ci)} style={cellStyle(cell,ci,totals.length,{bold:true,v:'12px'})}>{val(cell)}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}

function SectionTitle({ title, T }) {
  return <h2 style={{fontSize:16,fontWeight:700,color:T.text,marginBottom:14,marginTop:24}}>{title}</h2>
}

// Card wrapper for in-app charts — keeps visual rhythm with StatCards
// and ReportTable.
function ChartCard({ title, T, children, padding = '16px 18px 20px' }) {
  return (
    <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding,marginBottom:18}}>
      {title && (
        <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:10}}>
          {title}
        </div>
      )}
      {children}
    </div>
  )
}

// ── EXPORT BUTTONS ────────────────────────────────────────────────────────────
// Neutralise CSV formula injection: a cell starting with = + - @ or a tab
// executes as a formula in Excel/Sheets. Prefix a quote unless the value is
// a plain number (negative amounts must stay numeric).
function csvSafe(v) {
  const s = String(v == null ? '' : v)
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) return "'" + s
  return s
}

function ExportButtons({ reportId, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, companies, co, cs, companyLabel, T, accent, reportName, extras }) {
  const [exporting, setExporting] = useState(false)
  // Insurance / loans reports: no export until their data has loaded, so a
  // failed or unfinished load can never be exported as "no policies".
  const notReady = LENDING_REPORTS.includes(reportId) && extras?.lendingStatus !== 'ready'
  function exportCSV() {
    if (reportId === 'agent_weekly') {
      const model = agentReportModel(filtProps, extras?.agents, extras?.reportAgentId, companies, extras?.companySettings, extras?.agentStl, extras?.agentNotes, extras?.agentPrev)
      if (!model) return
      const csv = agentReportCsv(model).map(r=>r.map(v=>`"${csvSafe(v??'').replace(/"/g,'""')}"`).join(',')).join('\n')
      const url = URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
      const a = document.createElement('a'); a.href=url; a.download=`agent-weekly-report-${model.asOf}.csv`; a.click()
      URL.revokeObjectURL(url)
      return
    }
    const rows = buildCSVRows(reportId, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras)
    if (!rows) return
    // ?? not || so a numeric 0 stays 0 instead of becoming an empty cell.
    const csv = rows.map(r=>r.map(v=>`"${csvSafe(v??'').replace(/"/g,'""')}"`).join(',')).join('\n')
    const blob = new Blob([csv],{type:'text/csv'})
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href=url; a.download=`${reportId}${reportId==='contractor_spend'&&contractorKey(extras?.reportContractor)!==ALL_CONTRACTORS?'-'+contractorKey(extras.reportContractor).replace(/[^a-z0-9]+/g,'-'):''}-${range.label}.csv`; a.click()
    URL.revokeObjectURL(url)
  }
  async function exportPDF() {
    setExporting(true)
    if (reportId === 'agent_weekly') {
      try {
        const model = agentReportModel(filtProps, extras?.agents, extras?.reportAgentId, companies, extras?.companySettings, extras?.agentStl, extras?.agentNotes, extras?.agentPrev)
        if (!model) throw new Error('no letting agent manages these properties')
        await downloadAgentReportPdf(model, Object.fromEntries(model.byCompany.map(g => [g.companyId, g.logoUrl]).filter(([, u]) => u)))
      } catch(e) { console.error('PDF export failed', e); showAppToast('PDF export failed — ' + (e?.message || 'unknown'), 'error') }
      setExporting(false)
      return
    }
    try {
      const data = buildReportData(reportId, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras)
      await renderReportPDF({
        ...data,
        reportName: data.reportName || reportName || data.title,
        company: co?.name || companyLabel || 'All companies',
        period: range.label,
        // Use the company's brand colour if set; otherwise fall back to the
        // report category's accent (gold for tax, green for performance,
        // etc) — matches the in-app catalogue card colour.
        companyColor: co?.color,
        categoryAccent: data.useBrandAccent ? undefined : accent,
        logoUrl: cs?.logo_url,
      })
    } catch(e) { console.error('PDF export failed', e); showAppToast('PDF export failed — ' + (e?.message || 'unknown'), 'error') }
    setExporting(false)
  }
  return (
    <div style={{display:'flex',gap:8}}>
      <button onClick={exportPDF} disabled={exporting||notReady}
        style={{fontFamily:SANS,fontSize:FS.sm,padding:'7px 14px',borderRadius:6,border:`1px solid ${T.gold}`,background:T.gold+'22',color:T.goldText,cursor:exporting?'wait':'pointer',fontWeight:700}}>
        {exporting?'Generating...':'↓ PDF'}
      </button>
      <button onClick={exportCSV} disabled={notReady} style={{fontFamily:SANS,fontSize:FS.sm,padding:'7px 14px',borderRadius:6,border:`1px solid ${T.border}`,background:'transparent',color:T.muted,cursor:'pointer'}}>↓ CSV</button>
    </div>
  )
}

// ── YEAR-END TAX PACK ─────────────────────────────────────────────────────────
// One button → one PDF containing the 5 HMRC-relevant reports as
// sections, each on its own page run. Lands at the top of the
// catalogue so accountants don't have to download 5 separate files.
const TAX_PACK_REPORTS = ['pnl','income_sched','expense_breakdown','mortgage_interest','capital_gains','tenancy_sched']

function YearEndPackButton({ filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, year, yearType, co, cs, companyLabel, T }) {
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    try {
      await renderYearEndPackPDF({
        reports: TAX_PACK_REPORTS.map(id => ({
          id,
          name: REPORT_CATALOGUE.find(r => r.id === id)?.name || id,
          data: buildReportData(id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, { year, yearType }),
        })),
        company: co?.name || companyLabel || 'All companies',
        companyColor: co?.color,
        logoUrl: cs?.logo_url,
        period: range.label,
      })
    } catch (e) {
      console.error('Year-End Pack export failed', e)
      showAppToast('Could not generate the pack — ' + (e?.message || 'unknown error'), 'error')
    }
    setBusy(false)
  }
  return (
    <Button size="sm" onClick={run} disabled={busy}
      title={`Bundle the ${TAX_PACK_REPORTS.length} HMRC tax reports into one PDF`}>
      {busy ? 'Generating pack…' : 'Year-end tax pack'}
    </Button>
  )
}

// ── COMPANY P&L (shared compute) ─────────────────────────────────────────────
// One company's P&L + shareholder split for the current period. Used by the
// in-app report component and the PDF/CSV builders so all three agree.
// filtRent/filtExp are already period-filtered; the company_id filter here
// is a no-op when a single company is selected and does the per-company
// scoping when called from the all-companies view.
function computeCompanyPnl(companyId, filtProps, filtExp, filtRent, range, extras) {
  const { shareholders = [], agents = [], companies = [] } = extras || {}
  return buildCompanyPnl({
    properties: filtProps.filter(p => p.company_id === companyId),
    payments: filtRent.filter(r => r.property?.company_id === companyId),
    expenses: filtExp.filter(e => e.property?.company_id === companyId),
    agents,
    shareholders: shareholders.filter(s => s.company_id === companyId),
    months: monthsInRange(range.start, range.end),
    // Companies under one login are treated as associated for the CT
    // threshold split — passive holding companies excluded, per HMRC's
    // associated-company rule. See the report's disclaimer note.
    associatedCompanies: countAssociatedCompanies(companies),
    isEarningRent: p => isPropertyEarningRent(p.status),
    // Receipt allocations (embedded on each property) decide rent received,
    // as the rent engine does; periodEnd picks the dividend-tax rates.
    receipts: propertyReceipts(filtProps.filter(p => p.company_id === companyId)),
    periodEnd: periodEndIso(range),
  })
}

// rent_receipts (with rent_allocations) embedded on the properties by
// fetchProperties — the receipts-aware rent figure every P&L shares.
function propertyReceipts(props) {
  return (props || []).flatMap(p => p.rent_receipts || [])
}
// The period's last day as yyyy-mm-dd (dividend-tax rates depend on it).
function periodEndIso(range) {
  return rangeIso(range).end
}

// ── HOLDING COMPANY P&L (shared compute) ────────────────────────────────────
// A holding company earns dividends, not rent. Its P&L: effective stake in
// each company (via companyEffectiveStakes look-through) × that company's
// profit after ITS corporation tax = the dividend income attributable to
// the holding company — no CT re-charged at this level, because dividends
// between UK companies are normally exempt. That total is then split among
// the holding company's OWN shareholders, with dividend tax estimated for
// individuals with a band (same posture as buildCompanyPnl's split).
function computeHoldingPnl(holdingCo, filtProps, filtExp, filtRent, range, extras) {
  const round2 = n => Math.round(n * 100) / 100
  const { shareholders = [], companies = [] } = extras || {}
  const months = monthsInRange(range.start, range.end)
  const stakes = companyEffectiveStakes(shareholders, holdingCo.id)
  const rows = companies
    .filter(c => stakes[c.id] > 0)
    .map(c => {
      const pnl = computeCompanyPnl(c.id, filtProps, filtExp, filtRent, range, extras)
      const pct = stakes[c.id]
      return { company: c, pct, profitAfterTax: round2(pnl.profitAfterTax), share: round2(pnl.profitAfterTax * pct / 100) }
    })
    .sort((a, b) => b.share - a.share)
  const total = round2(rows.reduce((s, r) => s + r.share, 0))
  const own = shareholders.filter(s => s.company_id === holdingCo.id)
  const split = own.map(s => {
    const corporate = (s.shareholder_type || 'individual') === 'company'
    const pct = Number(s.percentage) || 0
    const share = total * pct / 100
    const divTax = !corporate && s.tax_band ? dividendTax(share, s.tax_band, periodEndIso(range)) : null
    const net = share - (divTax || 0)
    return {
      id: s.id, name: s.name, email: s.email || null, userId: s.user_id || null,
      type: corporate ? 'company' : 'individual', percentage: pct,
      share: round2(share), dividendTax: divTax,
      net: round2(net), netMonthly: round2(net / months),
    }
  }).sort((a, b) => b.percentage - a.percentage)
  const ownershipTotal = round2(split.reduce((s, r) => s + r.percentage, 0))
  return { months, rows, total, split, ownershipTotal }
}

const HOLDING_PNL_NOTE = 'Estimates for planning, not tax advice. Figures are each held company\'s profit AFTER its own corporation tax × this holding company\'s effective stake (look-through via linked companies). No tax is added at the holding level — dividends between UK companies are normally CT-exempt; dividend tax is estimated only where a person\'s tax band is set. Actual dividends depend on what each company declares.'

const COMPANY_PNL_NOTE = 'Estimates for planning, not tax advice. Corporation tax thresholds are split across your companies (associated-company rule); dividend tax applies the band rate flat, ignoring the £500 allowance. Corporate shareholders carry no dividend tax (company-to-company dividends are normally CT-exempt); "via" figures follow your stake through linked holding companies.'

// The viewer's personal take from one company's P&L, using their EFFECTIVE
// shareholding from viewerEffectiveShares (direct + stakes held via linked
// holding companies). Same formula the split table applies to direct rows:
// % of profit after CT, minus dividend tax at their band where one is set.
// Returns null when they hold nothing.
function viewerTakeFromPnl(pnl, companyId, eff, periodEnd = null) {
  const pct = eff.pct[companyId] || 0
  if (!(pct > 0)) return null
  const band = eff.bands[companyId] || null
  const share = pnl.profitAfterTax * (pct / 100)
  const divT = band ? dividendTax(share, band, periodEnd) : null
  const net = share - (divT || 0)
  return {
    percentage: pct, taxBand: band, via: eff.via[companyId] || null,
    share: Math.round(share * 100) / 100, dividendTax: divT,
    net: Math.round(net * 100) / 100,
    netMonthly: Math.round((net / pnl.months) * 100) / 100,
  }
}

// ── FULL PORTFOLIO P&L (shared compute) ──────────────────────────────────────
// Whole-portfolio P&L grouped company → property. Shared by the in-app
// report and the PDF/CSV builders so all three agree. Pass monthKeys for
// the month-by-month variant and forecastNow (a Date) to project expected
// rent over the period's remaining months.
function computePortfolioPnl(filtProps, filtExp, filtRent, range, extras, monthKeys, forecastNow, include, fullOccupancy, rentEstimates) {
  const { agents = [], companies = [], selectedCompany = 'all', companyIds = [] } = extras || {}
  const nat = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' })
  // One company, or the selected set of companies (none selected = all).
  const active = (selectedCompany === 'all' ? companies.filter(c => inCompanySelection(companyIds, c.id)) : companies.filter(c => c.id === selectedCompany))
  // Tax year (6 April): month columns are tax months — place rows the way
  // the period filter dated them.
  const taxBasis = yearBasis(extras?.yearType) === 'tax'
  const receiptDates = taxBasis ? indexRentReceiptDates(propertyReceipts(filtProps)) : null
  return buildPortfolioPnl({
    companies: [...active].sort(nat),
    properties: filtProps, payments: filtRent, expenses: filtExp, agents,
    months: monthKeys ? monthKeys.length : monthsInRange(range.start, range.end),
    monthKeys,
    // Same associated-companies posture as the Company P&L report.
    associatedCompanies: countAssociatedCompanies(companies),
    isEarningRent: p => isPropertyEarningRent(p.status),
    forecast: forecastNow ? { now: forecastNow } : null,
    include,
    fullOccupancy,
    rentEstimates,
    receipts: propertyReceipts(filtProps),
    rentMonthOf: taxBasis ? r => rentRowColumn(r, 'tax', receiptDates) : null,
    expenseMonthOf: taxBasis ? e => expenseColumn(e, 'tax') : null,
  })
}

const FULL_PNL_NOTE = 'Estimates for planning, not tax advice. Costs = logged expenses + calculated management fees. Corporation tax is estimated per company (thresholds split under the associated-company rule) and apportioned to properties by their share of positive profit. Personally-held properties show no tax — personal income tax is not modelled.'
const FULL_PNL_FORECAST_NOTE = 'Forecast: past months keep collected rent; the current month and later use each property\'s expected rent (management fees follow it). Expenses stay as logged — future costs are not projected. '

// The signed-in user's EFFECTIVE shareholding per company (company_id →
// percentage points), matched by linked login then email — and looking
// through corporate shareholders linked to their own company record, so a
// stake held via a holding company still counts (direct % + holding co % ×
// your % of the holding co). See viewerEffectiveShares in companyPnl.js.
function viewerShareByCompany(shareholders, companies, user) {
  return viewerEffectiveShares({ shareholders, companies, user })
}

// ── EPC UPGRADE PLAN (shared compute) ────────────────────────────────────────
// Groups the portfolio by EPC position using the latest register certificate
// per property: below C (with the register's own recommended measures +
// indicative costs to reach band C, via planToC), at C or better, and no EPC
// on record. Shared by the in-app report and the PDF/CSV builders so all
// three agree. Worst band first, then most expensive.
function computeEpcUpgrade(filtProps, epcCerts) {
  const byProp = new Map((epcCerts || []).map(c => [c.property_id, c]))
  const belowC = [], atOrAbove = [], missing = []
  for (const p of filtProps) {
    const cert = byProp.get(p.id)
    if (!cert || (!cert.current_rating && cert.sap_score == null)) { missing.push({ p }); continue }
    const expired = cert.expiry_date ? new Date(cert.expiry_date + 'T00:00:00') < new Date() : false
    if (BELOW_C.has(String(cert.current_rating || '').toUpperCase())) {
      belowC.push({ p, cert, expired, plan: planToC(cert) })
    } else {
      atOrAbove.push({ p, cert, expired })
    }
  }
  const bandRank = { G: 0, F: 1, E: 2, D: 3 }
  belowC.sort((a, b) =>
    (bandRank[a.cert.current_rating] ?? 9) - (bandRank[b.cert.current_rating] ?? 9)
    || b.plan.costHi - a.plan.costHi)
  return {
    belowC, atOrAbove, missing,
    costLo: belowC.reduce((s, r) => s + r.plan.costLo, 0),
    costHi: belowC.reduce((s, r) => s + r.plan.costHi, 0),
    notReachable: belowC.filter(r => r.plan.status === 'not_reachable').length,
    anyUnknownCost: belowC.some(r => r.plan.hasUnknownCost),
  }
}

const EPC_UPGRADE_NOTE = 'Works and costs are the indicative ranges published on each property\'s official EPC (standard register assumptions — not quotes). "SAP after" is the certificate\'s cumulative score once that measure and the ones above it are done; band C starts at SAP 69. Confirm scope and prices with your builder or a qualified retrofit assessor before committing.'

// Month columns for an export of a month-by-month report: the same buckets
// the screen shows. Null when a custom range is too wide for the grid.
function exportMonths(range, extras) {
  const { year, yearType } = extras || {}
  const months = year != null && yearType ? periodMonths(year, yearType, range) : periodMonths(null, 'custom', range)
  return months.length > MAX_GRID_MONTHS ? null : months
}
const exportMonthLabel = extras => ({ m, y }) => monthLabel(m, y, extras?.yearType || 'custom')
const GRID_TOO_WIDE_DATA = title => ({ title, kpis: [], headers: ['Report'], rows: [[`This month-by-month report supports up to ${MAX_GRID_MONTHS} months. Narrow the custom range or switch to a tax or calendar year.`]] })

// ── BUILD REPORT DATA ─────────────────────────────────────────────────────────
function buildReportData(id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras) {
  switch(id) {
    case 'company_pnl': {
      const { companies = [], selectedCompany = 'all', companyIds = [], user } = extras || {}
      const months = monthsInRange(range.start, range.end)
      if (selectedCompany === 'all') {
        // One row per company + cross-company portfolio totals per person.
        // "Your" figures use the effective shareholding, so stakes held via
        // a linked holding company still count.
        const eff = viewerEffectiveShares({ shareholders: extras?.shareholders || [], companies, user })
        // Operating companies only: a holding company's P&L here is all
        // zeros (no properties) and the viewer's take from it arrives via
        // look-through on the operating rows — listing it would double-count.
        const perCo = companies.filter(c => !isHoldingCompany(c) && inCompanySelection(companyIds, c.id)).map(c => {
          const pnl = computeCompanyPnl(c.id, filtProps, filtExp, filtRent, range, extras)
          const viewer = viewerTakeFromPnl(pnl, c.id, eff, periodEndIso(range))
          return { c, pnl, viewer }
        })
        const tNet = perCo.reduce((s, r) => s + (r.viewer?.net || 0), 0)
        const tMonthly = perCo.reduce((s, r) => s + (r.viewer?.netMonthly || 0), 0)
        const portfolio = aggregateShareholdersAcrossCompanies(perCo.map(({ c, pnl }) => ({
          companyName: c.abbr || c.name, shareholders: pnl.shareholders,
        })))
        const companyHeaders = ['Company', 'Profit after tax', 'Your %', 'Your share (net)', 'Your monthly']
        const companyRows = perCo.map(({ c, pnl, viewer }) => [
          c.name, fmt(pnl.profitAfterTax),
          viewer ? fmtPct(viewer.percentage, 2) + (viewer.via ? ` via ${viewer.via.join(' + ')}` : '') : '—',
          viewer ? fmt(viewer.net) : '—', viewer ? fmt(viewer.netMonthly) : '—',
        ])
        const companyTotals = ['Total (you)', '', '', fmt(tNet), fmt(tMonthly)]
        return {
          title: 'Company P&L & Profit Share', note: COMPANY_PNL_NOTE, useBrandAccent: true,
          kpis: [['Your income (period, after tax)', fmt(tNet)], ['Your monthly average', fmt(tMonthly)], ['Companies', companies.length.toString()]],
          headers: companyHeaders, rows: companyRows, totals: companyTotals,
          sections: [
            { title: 'Your share by company', headers: companyHeaders, rows: companyRows, totals: companyTotals },
            ...(portfolio.length ? [{
              title: 'Shareholder portfolio totals — all companies',
              headers: ['Shareholder', 'Holdings', 'Combined %', 'Net income (period)', 'Per month'],
              rows: portfolio.map(g => [
                `${g.name}${g.type === 'company' ? ' [company]' : ''} (${g.companiesCount} ${g.companiesCount === 1 ? 'company' : 'companies'})`,
                g.holdings.map(h => `${h.company} ${h.percentage}%`).join(' · '),
                `${g.totalPercent.toFixed(2)} pts`, fmt(g.totalNet), fmt(g.totalMonthly),
              ]),
            }] : []),
          ],
        }
      }
      const co = companies.find(c => c.id === selectedCompany)
      if (co && isHoldingCompany(co)) {
        const h = computeHoldingPnl(co, filtProps, filtExp, filtRent, range, extras)
        const holdingRows = h.rows.map(r => [r.company.name, fmtPct(r.pct, 2), fmt(r.profitAfterTax), fmt(r.share)])
        const holdingTotals = ['Total', '', '', fmt(h.total)]
        const splitRows = h.split.map(s => [
          s.type === 'company' ? `${s.name} [company]` : s.name, fmtPct(s.percentage, 2), fmt(s.share),
          s.type === 'company' ? 'n/a' : (s.dividendTax != null ? fmt(-s.dividendTax) : '—'), fmt(s.net), fmt(s.netMonthly),
        ])
        return {
          title: `Holding Company P&L — ${co.name}`, note: HOLDING_PNL_NOTE,
          kpis: [['Attributable profit (period)', fmt(h.total)], ['Per month', fmt(h.total / months)], ['Companies held', h.rows.length.toString()]],
          headers: ['Company held', 'Effective %', 'Profit after tax', 'Attributable share'], rows: holdingRows, totals: holdingTotals,
          sections: [
            { title: 'Group holdings', headers: ['Company held', 'Effective %', 'Profit after tax', 'Attributable share'], rows: holdingRows, totals: holdingTotals },
            ...(splitRows.length ? [{
              title: 'Shareholder split',
              headers: ['Shareholder', 'Holding', 'Share of profit', 'Est. dividend tax', 'Net', 'Per month'],
              rows: splitRows,
            }] : []),
          ],
        }
      }
      const pnl = computeCompanyPnl(selectedCompany, filtProps, filtExp, filtRent, range, extras)
      const plRows = [
        ['Rental income' + (pnl.income.usedFallback ? ' (expected — no payment data)' : ' (collected)'), fmt(pnl.income.rentCollected)],
        ...pnl.expenseCategories.map(c => [c.label, fmt(-c.amount)]),
        ...pnl.managementFees.map(f => [`Management fee — ${f.agentName} (${f.feePercent}%${f.vatTreatment === 'ex_vat' ? ' + VAT' : ''}, ${f.propertyCount} ${f.propertyCount === 1 ? 'property' : 'properties'})`, fmt(-f.amount)]),
        ['Total expenses', fmt(-pnl.totalExpenses)],
        ['Operating profit', fmt(pnl.operatingProfit)],
        [`Corporation tax (est., ${(pnl.corporationTax.effectiveRate * 100).toFixed(1)}%)`, fmt(-pnl.corporationTax.tax)],
        ...(pnl.ctNote ? [[`Note: ${pnl.ctNote}`, '']] : []),
        ['Profit after tax', fmt(pnl.profitAfterTax)],
      ]
      const splitRows = pnl.shareholders.map(s => [
        s.type === 'company' ? `${s.name} [company]` : s.name, fmtPct(s.percentage, 2), fmt(s.share),
        s.type === 'company' ? 'n/a' : (s.dividendTax != null ? fmt(-s.dividendTax) : '—'), fmt(s.net), fmt(s.netMonthly),
      ])
      return {
        title: `Company P&L — ${co?.name || ''}`, note: COMPANY_PNL_NOTE,
        kpis: [['Operating profit', fmt(pnl.operatingProfit)], ['Corporation tax (est.)', fmt(pnl.corporationTax.tax)], ['Profit after tax', fmt(pnl.profitAfterTax)], ['Months in period', months.toString()]],
        headers: ['Line item', 'Amount'], rows: plRows, totals: null,
        sections: [
          { title: 'Profit & Loss', headers: ['Line item', 'Amount'], rows: plRows },
          ...(splitRows.length ? [{
            title: 'Shareholder split',
            headers: ['Shareholder', 'Holding', 'Share of profit', 'Est. dividend tax', 'Net', 'Per month'],
            rows: splitRows,
          }] : []),
        ],
      }
    }
    case 'full_pnl': {
      const { year, yearType, pnlMonthly, pnlForecast, pnlMyShare, shareholders = [], companies = [], user } = extras || {}
      const pnlInc = { fees: true, expenses: true, mortgage: true, ct: true, divTax: false, ...(extras?.pnlInc || {}) }
      // Forecast needs month buckets even for the summary export.
      const wantMonths = (pnlMonthly || pnlForecast || pnlInc.fullOcc) && year != null && yearType ? periodMonths(year, yearType, range) : null
      const bucketKeys = wantMonths && wantMonths.length <= MAX_GRID_MONTHS ? wantMonths : null
      const monthKeys = pnlMonthly ? bucketKeys : null
      const rentEstimates = pnlInc.estRents ? estimateMissingRents(filtProps) : null
      let data = computePortfolioPnl(filtProps, filtExp, filtRent, range, extras, bucketKeys, pnlForecast && bucketKeys ? new Date() : null,
        { managementFees: pnlInc.fees, expenses: pnlInc.expenses, mortgage: pnlInc.mortgage, corporationTax: pnlInc.ct }, pnlInc.fullOcc, rentEstimates)
      if (pnlMyShare) {
        const vs = viewerShareByCompany(shareholders, companies, user)
        data = scalePortfolioPnl(data, vs.pct, { dividendTaxBands: pnlInc.divTax ? vs.bands : null, periodEnd: periodEndIso(range) })
      }
      const mine = !!data.scaled
      const months = data.months
      const fc = data.forecast ? ' (forecast)' : ''
      const you = mine ? 'Your ' : ''
      const titleSuffix = (mine ? ' — your share' : '') + (data.forecast ? ' (forecast)' : '')
      const excludedBits = [
        !pnlInc.fees && 'management fees',
        !pnlInc.expenses ? 'all expenses' : (!pnlInc.mortgage && 'mortgage costs'),
        !pnlInc.ct && 'corporation tax',
      ].filter(Boolean)
      const note = (rentEstimates && Object.keys(rentEstimates).length ? `Rents estimated for ${Object.keys(rentEstimates).length} properties from sibling units (display only, marked "est. rent"). ` : '')
        + (data.fullOccupancy ? 'Full occupancy assumed: every property earns at least its expected rent every month (voids filled). ' : '')
        + (excludedBits.length ? `Excluded by assumption switches: ${excludedBits.join(', ')}. ` : '')
        + (mine ? `Figures are scaled to your effective shareholding per company — direct plus stakes via linked holding companies${pnlInc.divTax ? ' (dividend tax estimated from your shareholder tax band)' : ' (before dividend tax)'}; companies where you hold no shares are omitted. ` : '')
        + (data.forecast ? FULL_PNL_FORECAST_NOTE : '')
        + (data.companies.some(b => b.mortgageExcludedFromCt > 0) ? CT_MORTGAGE_NOTE + ' ' : '')
        + FULL_PNL_NOTE
      const coName = b => b.name + (mine && !b.personal && b.sharePercent != null ? ` — your ${b.sharePercent}%` : '')
      const kpis = [
        [you + (mine ? 'income' : 'Income') + fc, fmt(data.grand.income)],
        [you + (mine ? 'pre-tax profit' : 'Pre-tax profit') + fc, fmt(data.grand.pretax)],
        [you + (mine ? 'post-tax profit (est.)' : 'Post-tax profit (est.)'), fmt(data.grand.posttax)],
        [you + (mine ? 'post-tax per month' : 'Post-tax per month'), fmt(data.grand.posttax / months)],
      ]
      if (monthKeys) {
        // Month-by-month: pre-tax net per calendar month per property.
        // Forecast buckets are starred.
        const labels = monthKeys.map(({ m, y }, i) => `${MONTHS[m]} ${String(y).slice(2)}${data.monthFlags?.[i] ? '*' : ''}`)
        const rows = []
        for (const b of data.companies) {
          rows.push([coName(b), ...labels.map(() => ''), '', ''])
          for (const r of b.rows) rows.push([`   ${r.name}${r.rentEstimated ? ' (est. rent)' : ''}`, ...r.monthly.map(v => fmt(v)), fmt(r.pretax), fmt(r.posttax)])
          rows.push([`${b.name} — total`, ...b.totals.monthly.map(v => fmt(v)), fmt(b.totals.pretax), fmt(b.totals.posttax)])
        }
        return {
          title: 'Full Portfolio P&L — by month' + titleSuffix, note, kpis,
          headers: ['Company / Property', ...labels, 'Pre-tax', 'Post-tax'],
          rows,
          totals: ['Total', ...data.grand.monthly.map(v => fmt(v)), fmt(data.grand.pretax), fmt(data.grand.posttax)],
        }
      }
      const rows = []
      for (const b of data.companies) {
        rows.push([coName(b) + (b.usedFallback ? ' (expected rent — no payment data)' : ''), '', '', '', '', '', ''])
        for (const r of b.rows) {
          rows.push([`   ${r.name}${r.rentEstimated ? ' (est. rent)' : ''}`, fmt(r.income), fmt(-(r.expenses + r.fees)), fmt(r.pretax), b.personal ? '—' : fmt(-(r.ctShare + (r.dividendTax || 0))), fmt(r.posttax), fmt(r.posttax / months)])
        }
        rows.push([`${b.name} — total`, fmt(b.totals.income), fmt(-(b.totals.expenses + b.totals.fees)), fmt(b.totals.pretax), b.personal ? '—' : fmt(-(b.totals.ct + (b.totals.dividendTax || 0))), fmt(b.totals.posttax), fmt(b.totals.posttax / months)])
      }
      return {
        title: 'Full Portfolio P&L' + titleSuffix, note, kpis,
        headers: ['Company / Property', 'Income', 'Costs', 'Pre-tax profit', 'Tax (est.)', 'Post-tax', 'Per month'],
        rows,
        totals: ['Total', fmt(data.grand.income), fmt(-(data.grand.expenses + data.grand.fees)), fmt(data.grand.pretax), fmt(-(data.grand.ct + (data.grand.dividendTax || 0))), fmt(data.grand.posttax), fmt(data.grand.posttax / months)],
      }
    }
    case 'pnl': return pnlExports(buildPnlReport({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp }), { fmt, fmtPct }).pdf
    case 'income_sched': {
      const months = exportMonths(range, extras)
      if (!months) return GRID_TOO_WIDE_DATA('Rental Income Schedule')
      return incomeScheduleExports(buildIncomeSchedule({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), months, basis: extras?.yearType }), { fmt, monthLabel: exportMonthLabel(extras) }).pdf
    }
    case 'expense_breakdown': {
      const byCat = filtExp.reduce((a,e)=>{a[e.category||'Other']=(a[e.category||'Other']||0)+(e.amount||0);return a},{})
      const cats = Object.entries(byCat).sort((a,b)=>b[1]-a[1])
      const total = cats.reduce((s,[,v])=>s+v,0)
      return { title:'Expense breakdown', kpis:[['Total expenses',fmt(total)],['Largest category',cats[0]?expenseCategoryLabel(cats[0][0]):'—'],['Items',filtExp.length.toString()]], headers:['Category','Amount','% of Total','Items'], rows:cats.map(([cat,amt])=>[expenseCategoryLabel(cat),fmt(amt),fmtPct(amt/total*100),filtExp.filter(e=>(e.category||'Other')===cat).length.toString()]), totals:['Total',fmt(total),'100%',filtExp.length.toString()] }
    }
    case 'mortgage_interest': {
      // For interest-only mortgages: annual_interest = balance × rate.
      // For repayment mortgages we approximate year-one interest at the
      // same level (true value declines as principal is paid down — the
      // first-year approximation is what most accountants want for
      // Section 24 planning; recommend re-running annually).
      // mortgage_rate is stored as a DECIMAL (e.g. 0.05 for 5%) per
      // PropertyModal which divides user input by 100 before saving.
      // Do NOT divide by 100 again here.
      const rows = filtProps.filter(p=>p.mortgage_amount&&p.mortgage_rate).map(p => {
        const annual = p.mortgage_amount * p.mortgage_rate
        const kind = p.mortgage_type === 'interest_only' ? 'interest-only' : 'repayment'
        return { name:p.name, loan:p.mortgage_amount, rate:p.mortgage_rate, kind, annual, credit:annual*0.2 }
      })
      const tI=rows.reduce((s,r)=>s+r.annual,0), tC=rows.reduce((s,r)=>s+r.credit,0)
      return { title:'Mortgage Interest Summary', note:'Section 24: mortgage interest receives a 20% tax credit, not a deduction. Repayment figures are year-one approximations.', kpis:[['Total interest',fmt(tI)],['20% tax credit',fmt(tC)],['Mortgaged properties',rows.length.toString()]], headers:['Property','Loan Amount','Rate','Type','Annual Interest','20% Credit'], rows:rows.map(r=>[r.name,fmt(r.loan),fmtPct(r.rate*100),r.kind,fmt(r.annual),fmt(r.credit)]), totals:['Total','','','',fmt(tI),fmt(tC)] }
    }
    case 'capital_gains': {
      const rows = filtProps.map(p=>{const c=(p.purchase_price||0)+(p.refurb_cost||0)+(p.stamp_duty||0)+(p.legal_fees||0);return{name:p.name,cost:c,val:propValue(p),gain:propValue(p)-c}}).sort((a,b)=>b.gain-a.gain)
      const tC=rows.reduce((s,r)=>s+r.cost,0),tV=rows.reduce((s,r)=>s+r.val,0)
      return { title:'Capital Gains Summary', note:'Unrealised gains based on estimated values. Consult your accountant for CGT planning.', kpis:[['Cost base',fmt(tC)],['Portfolio value',fmt(tV)],['Unrealised gain',fmt(tV-tC)]], headers:['Property','Cost Base','Est. Value','Gain','Gain %'], rows:rows.map(r=>[r.name,fmt(r.cost),fmt(r.val),fmt(r.gain),r.cost>0?fmtPct(r.gain/r.cost*100):'—']), totals:['Total',fmt(tC),fmt(tV),fmt(tV-tC),''] }
    }
    case 'ownership': {
      const { companies = [], shareholders = [], selectedCompany = 'all', companyIds = [], user } = extras || {}
      const reg = buildOwnershipRegister({
        properties: filtProps, companies, shareholders, user,
        scopeCompanyId: selectedCompany === 'all' ? null : selectedCompany, scopeCompanyIds: companyIds,
      })
      const rows = []
      for (const g of reg.groups) {
        rows.push([`${g.name} — ${g.count} ${g.count === 1 ? 'property' : 'properties'}`, ownershipShareLabel(g, fmtPct), '', fmt(g.value)])
        for (const r of g.properties) rows.push([`   ${r.p.name}`, r.p.address || '', ownershipStatusLabel(r), r.value ? fmt(r.value) : '—'])
      }
      // Holding companies (and empty ones) hold no title, so they have no
      // property rows — list them after the register so the PDF carries the
      // same structure the screen shows.
      if (reg.otherCompanies.length) {
        rows.push(['Companies holding no property directly', '', '', ''])
        for (const c of reg.otherCompanies) {
          rows.push([`   ${c.name} (${OWNERSHIP_TYPE_LABEL[c.type]})`, ownersLabel(c), ownershipHoldsLabel(c, fmtPct), ''])
        }
      }
      return {
        title: 'Property Ownership', note: OWNERSHIP_NOTE,
        kpis: [
          ['Properties', String(reg.totals.properties)],
          ['Companies holding property', String(reg.totals.companiesWithProperty)],
          ['In your own name', String(reg.totals.personallyHeld)],
          ['Estimated value', fmt(reg.totals.value)],
        ],
        headers: ['Property', 'Address', 'Status', 'Est. value'],
        rows,
        totals: ['Total', '', '', fmt(reg.totals.value)],
      }
    }
    case 'yield_compare': {
      const rows = filtProps.map(p=>{const gy=propValue(p)&&p.rent_pcm?((p.rent_pcm*12)/propValue(p))*100:0;return{name:p.name,rent:p.rent_pcm||0,val:propValue(p),gy}}).sort((a,b)=>b.gy-a.gy)
      const avg = rows.length?rows.reduce((s,r)=>s+r.gy,0)/rows.length:0
      return { title:'Yield comparison', kpis:[['Average gross yield',fmtPct(avg)],['Best performer',rows[0]?.name||'—'],['Highest yield',rows[0]?fmtPct(rows[0].gy):'—']], headers:['#','Property','Monthly Rent','Est. Value','Gross Yield'], rows:rows.map((r,i)=>[(i+1).toString(),r.name,fmt(r.rent),fmt(r.val),r.gy>0?fmtPct(r.gy):'—']) }
    }
    case 'occupancy': {
      const o=occupancySummary(filtProps)
      return { title:'Occupancy Rate Report', kpis:[['Occupancy rate',fmtPct(o.rate)],['Occupied',`${o.occupied} of ${o.lettable} lettable`],['Let agreed',o.letAgreed.toString()],['On rental market',o.onMarket.toString()],['Vacant',o.vacant.toString()],['Not lettable (refurb/purchased)',o.notLettable.toString()]], headers:['Property','Status','Monthly Rent','Occupied'], rows:filtProps.map(p=>[p.name,PROPERTY_STATUS_LABELS[p.status]||p.status||'—',fmt(p.rent_pcm),!isPropertyLettable(p.status)?'Not lettable':isPropertyOccupied(p.status)?'Yes':'No']) }
    }
    case 'rent_collect': {
      const d = rentCollectionData(filtProps, filtRent, range)
      if (d.legacy) {
        return { title:'Rent Collection Rate (legacy data, pre-2026 method)', kpis:[['Collection rate',d.rate==null?'—':fmtPct(d.rate)],['Expected',fmt(d.expected)],['Collected on time',fmt(d.collected)],['Missed payments',d.missed.toString()]],
          headers:['Property','Expected','Collected','Late','Missed'],
          rows:d.rows.map(r=>[r.name,fmt(r.expected),fmt(r.paid),r.late.toString(),r.missed.toString()]),
          totals:['Total',fmt(d.expected),fmt(d.collected),'',d.missed.toString()] }
      }
      return { title:'Rent Collection Rate', kpis:[['Collection rate',d.rate==null?'—':`${d.rate}%`],['Collectible rent due',fmt(d.due)],['Current rent received',fmt(d.received)],['Current rent outstanding',fmt(d.outstanding)],['Historic arrears',fmt(d.arrears)],['Not collectible periods',String(d.notCollectible)]],
        headers:['Property','Due','Received','Outstanding','Missed','Not collectible','Historic arrears'],
        rows:d.rows.map(r=>[r.name,fmt(r.due),fmt(r.received),fmt(r.outstanding),String(r.missed),String(r.notCollectible),fmt(r.arrears)]),
        totals:['Total',fmt(d.due),fmt(d.received),fmt(d.outstanding),String(d.missed),String(d.notCollectible),fmt(d.arrears)] }
    }
    case 'rent_outstanding': {
      const d = rentOutstandingData(filtProps)
      return { title:`Rent outstanding breakdown at ${d.asOf}`, kpis:RENT_OUT_KPIS.map(([k,l])=>[l,fmt(d.totals[k])]),
        headers:RENT_OUT_PDF_COLS.map(i=>RENT_OUT_HEADERS[i]),
        rows:d.rows.filter(r=>r.owed>0||r.needsInfo>0).map(r=>{ const c=rentOutstandingCells(r); return RENT_OUT_PDF_COLS.map(i=>c[i]) }) }
    }
    case 'rent_backfill': {
      const rows = rentBackfillRows(filtProps)
      return { title:'Rent months needing backfill', kpis:[['Months needing an amount',String(rows.length)],['Properties affected',String(new Set(rows.map(r=>r.property)).size)]],
        headers:['Company','Property','Month','Period','Expected'],
        rows:rows.map(r=>[r.company,r.property,r.month,r.period,r.expected!=null?fmt(r.expected):'']) }
    }
    case 'cashflow': {
      const months = exportMonths(range, extras)
      if (!months) return GRID_TOO_WIDE_DATA('Monthly Cash Flow')
      return cashFlowExports(buildCashFlow({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp, months, basis: extras?.yearType }), { fmt, monthLabel: exportMonthLabel(extras) }).pdf
    }
    case 'equity': {
      const rows=filtProps.map(p=>({name:p.name,val:propValue(p),debt:p.mortgage_amount||0,eq:propValue(p)-(p.mortgage_amount||0),ltv:propValue(p)?((p.mortgage_amount||0)/propValue(p))*100:0})).sort((a,b)=>b.eq-a.eq)
      const t=rows.reduce((s,r)=>({v:s.v+r.val,d:s.d+r.debt,e:s.e+r.eq}),{v:0,d:0,e:0})
      return { title:'Equity Report', kpis:[['Portfolio value',fmt(t.v)],['Total debt',fmt(t.d)],['Total equity',fmt(t.e)],['Portfolio LTV',t.v>0?fmtPct(t.d/t.v*100):'—']], headers:['Property','Est. Value','Mortgage','Equity','LTV'], rows:rows.map(r=>[r.name,fmt(r.val),fmt(r.debt),fmt(r.eq),r.ltv>0?fmtPct(r.ltv):'—']), totals:['Total',fmt(t.v),fmt(t.d),fmt(t.e),''] }
    }
    case 'mortgage_port': return mortgagePortfolioExports(buildMortgagePortfolio(filtProps, mortgageOpts(extras)), { fmt, fmtPct }).pdf
    case 'arrears': return arrearsExports(buildArrearsReport(filtProps), { fmt }).pdf
    case 'insurance_premiums': return insurancePremiumsExports(insurancePremiumsModel(extras), { fmt }).pdf
    case 'external_loans': return externalLoansExports(externalLoansModel(extras), { fmt, fmtPct }).pdf
    case 'compliance': return complianceExports(buildComplianceReport(filtComp)).pdf
    case 'epc_upgrade': {
      const d = computeEpcUpgrade(filtProps, extras?.epcCerts || [])
      const worksHeaders = ['Property', 'Recommended works (in certificate order)', 'SAP after', 'Indicative cost']
      const worksRows = []
      for (const { p, cert, expired, plan } of d.belowC) {
        const sap = cert.sap_score != null ? `, SAP ${cert.sap_score}` : ''
        worksRows.push([
          `${p.name} — band ${cert.current_rating}${sap}${expired ? ' (EPC expired)' : ''}`,
          cert.register_address || p.address || '',
          '', '',
        ])
        plan.measures.forEach((m, i) => {
          worksRows.push(['', `${i + 1}. ${m.label}`, m.sapAfter != null ? String(m.sapAfter) : '—', fmtCostRange(m.cost)])
        })
        const total = fmtCostRange({ lo: plan.costLo, hi: plan.costHi }) + (plan.hasUnknownCost ? ' + unpriced items' : '')
        if (plan.status === 'not_reachable') {
          worksRows.push(['', plan.measures.length
            ? `All listed measures reach SAP ${plan.sapAfter ?? '?'} — band C needs a further retrofit assessment`
            : 'No measures listed on the certificate — retrofit assessment needed', '', plan.measures.length ? total : '—'])
        } else {
          worksRows.push(['', 'Estimated total to reach band C', '', total])
        }
      }
      const okRows = d.atOrAbove.map(({ p, cert, expired }) => [
        p.name, cert.current_rating || '—', cert.potential_rating || '—',
        cert.expiry_date ? `${cert.expiry_date}${expired ? ' (EXPIRED)' : ''}` : '—',
      ])
      const missingRows = d.missing.map(({ p }) => [p.name, p.address || '—'])
      return {
        title: 'EPC Upgrade Plan', note: EPC_UPGRADE_NOTE,
        kpis: [
          ['Below band C', d.belowC.length.toString()],
          ['Est. cost to reach C', d.belowC.length ? fmtCostRange({ lo: d.costLo, hi: d.costHi }) : '—'],
          ['At C or better', d.atOrAbove.length.toString()],
          ['No EPC on record', d.missing.length.toString()],
        ],
        headers: worksHeaders, rows: worksRows,
        sections: [
          { title: `Below band C — recommended works (${d.belowC.length} ${d.belowC.length === 1 ? 'property' : 'properties'})`, headers: worksHeaders, rows: worksRows.length ? worksRows : [['None — every certified property is already C or better', '', '', '']] },
          ...(d.atOrAbove.length ? [{ title: 'Already band C or better', headers: ['Property', 'Band', 'Potential', 'EPC expiry'], rows: okRows }] : []),
          ...(d.missing.length ? [{ title: 'No EPC on record — assessment needed', headers: ['Property', 'Address'], rows: missingRows }] : []),
        ],
      }
    }
    case 'tenancy_sched': {
      const d = buildTenancySchedule(filtTen)
      return { title:'Tenancy Schedule', kpis:[['Tenancies',d.rows.length.toString()],['Expiring <90 days',d.expiringSoon.toString()]], headers:['Property','Tenant','Start','End','Rent','Days to End'], rows:d.rows.map(r=>[r.property,r.tenant||'—',r.start||'—',r.end||'Rolling',fmt(r.rent),r.days!=null?r.days.toString():'—']) }
    }
    case 'maintenance_report': {
      const byProp=filtMaint.reduce((a,m)=>{const k=m.property?.name||'Unknown';if(!a[k])a[k]={name:k,total:0,jobs:0};a[k].total+=maintenanceCost(m);a[k].jobs++;return a},{})
      const rows=Object.values(byProp).sort((a,b)=>b.total-a.total)
      const total=rows.reduce((s,r)=>s+r.total,0)
      return { title:'Maintenance Cost Report', kpis:[['Total spend',fmt(total)],['Jobs',filtMaint.length.toString()],['Avg cost',filtMaint.length?fmt(Math.round(total/filtMaint.length)):'—']], headers:['Property','Total Spend','Jobs','Avg per Job'], rows:rows.map(r=>[r.name,fmt(r.total),r.jobs.toString(),fmt(Math.round(r.total/r.jobs))]), totals:['Total',fmt(total),filtMaint.length.toString(),''] }
    }
    case 'contractor_spend': return contractorSpendExports(buildContractorSpend(filtMaint, extras?.reportContractor), { fmt }).pdf
    default: return { title:id, kpis:[], headers:['Report'], rows:[[id]] }
  }
}

// ── RENDER PDF ─────────────────────────────────────────────────────────────────

function buildCSVRows(id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras) {
  // Default: drive CSV off the same buildReportData() shape used for PDF
  // — headers row + each data row + an optional totals row. Strips
  // currency formatting so the CSV opens cleanly in Excel/Sheets.
  // Report-specific overrides below add columns useful for accountants
  // that aren't in the on-screen table.
  const stripCurrency = (s) => typeof s === 'string' ? s.replace(/[£,]/g, '').trim() : s

  switch(id) {
    case 'rent_outstanding': {
      // Every period since go-live with tenant, receipts and the full
      // override history (the PDF carries the unpaid lines only).
      const d = rentOutstandingData(filtProps)
      return [
        ...RENT_OUT_KPIS.map(([k, l]) => [l, d.totals[k]]),
        [''],
        RENT_OUT_HEADERS,
        ...d.rows.map(r => rentOutstandingCells(r)),
      ]
    }
    case 'company_pnl':
    case 'epc_upgrade': {
      // Emit each section (per-company summary / portfolio totals, P&L
      // lines / shareholder split, or the EPC works/compliant/missing
      // blocks) as its own titled block.
      const data = buildReportData(id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras)
      const out = []
      for (const sec of (data.sections || [])) {
        out.push([sec.title])
        out.push(sec.headers)
        for (const row of (sec.rows || [])) out.push(row.map(stripCurrency))
        if (sec.totals) out.push(sec.totals.map(stripCurrency))
        out.push([''])
      }
      return out.length ? out : [['Report', id], ['Period', range.label]]
    }
    case 'pnl': return pnlExports(buildPnlReport({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp }), { fmt, fmtPct }).csv
    case 'income_sched': {
      const months = exportMonths(range, extras)
      if (!months) return [['Report', id], ['Period', range.label], [GRID_TOO_WIDE_DATA('').rows[0][0]]]
      return incomeScheduleExports(buildIncomeSchedule({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), months, basis: extras?.yearType }), { fmt }).csv
    }
    case 'cashflow': {
      const months = exportMonths(range, extras)
      if (!months) return [['Report', id], ['Period', range.label], [GRID_TOO_WIDE_DATA('').rows[0][0]]]
      return cashFlowExports(buildCashFlow({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp, months, basis: extras?.yearType }), { fmt }).csv
    }
    case 'arrears': return arrearsExports(buildArrearsReport(filtProps), { fmt }).csv
    case 'insurance_premiums': return insurancePremiumsExports(insurancePremiumsModel(extras), { fmt }).csv
    case 'external_loans': return externalLoansExports(externalLoansModel(extras), { fmt, fmtPct }).csv
    case 'ownership': {
      // Flat — one row per property, owner columns repeated on every row so
      // the sheet pivots and filters cleanly.
      const { companies = [], shareholders = [], selectedCompany = 'all', companyIds = [], user } = extras || {}
      const reg = buildOwnershipRegister({
        properties: filtProps, companies, shareholders, user,
        scopeCompanyId: selectedCompany === 'all' ? null : selectedCompany, scopeCompanyIds: companyIds,
      })
      return [
        ['Property','Address','Owner','Owner type','Owned by','Your effective share %','Held via','Property type','Status','Archived','Sold','Estimated value','Purchase price','Purchase date'],
        ...reg.groups.flatMap(g => g.properties.map(r => [
          r.p.name || '', r.p.address || '', g.name, OWNERSHIP_TYPE_LABEL[g.type], ownersLabel(g),
          g.sharePct == null ? '' : g.sharePct, g.via.join(' + '),
          r.p.prop_type || '', PROPERTY_STATUS_LABELS[r.p.status] || r.p.status || '',
          r.archived ? 'Yes' : 'No', r.sold ? 'Yes' : 'No',
          r.value || 0, r.p.purchase_price || 0, r.p.purchase_date || '',
        ])),
      ]
    }
    case 'compliance': return complianceExports(buildComplianceReport(filtComp)).csv
    case 'tenancy_sched': return [
      ['Property','Tenant','Start date','End date','Monthly rent','Annual rent','Notice period','Days to end'],
      ...buildTenancySchedule(filtTen).rows.map(r => [
        r.property, r.tenant, r.start, r.end || 'Rolling', r.rent, r.rent * 12, r.noticePeriod, r.days ?? '',
      ])
    ]
    case 'mortgage_port': return mortgagePortfolioExports(buildMortgagePortfolio(filtProps, mortgageOpts(extras)), { fmt, fmtPct }).csv
    case 'contractor_spend': return contractorSpendExports(buildContractorSpend(filtMaint, extras?.reportContractor), { fmt }).csv
    default: {
      // Generic path — use buildReportData's headers+rows shape, strip
      // currency formatting on data cells (objects use .v, strings stay).
      const data = buildReportData(id, filtProps, filtExp, filtRent, filtComp, filtMaint, filtTen, range, extras)
      if (!data || !data.headers) return [['Report', id], ['Period', range.label]]
      const out = [data.headers]
      for (const row of (data.rows || [])) {
        out.push(row.map(cell => stripCurrency(typeof cell === 'object' && cell !== null ? cell.v : cell)))
      }
      if (data.totals) out.push(data.totals.map(stripCurrency))
      return out
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// REPORT COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════════

function ReportPnL({ filtProps, filtRent, filtExp, range, T, accent, fmt, fmtPct }) {
  // Rent actually received in the period (paid, or late/partial with an
  // amount — the same test as the Company and Full Portfolio P&Ls). No
  // contracted-rent fallback: this is the SA105 figure, so rent nobody
  // recorded is not income.
  const d = buildPnlReport({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp })
  const rows = d.rows
  const totalRent = d.totals.rent
  const totalExp = d.totals.exp
  const totalNet = d.totals.net
  return (
    <>
      <StatCards T={T} items={[
        {label:'Total rent received',value:fmt(totalRent),color:T.green},
        {label:'Total expenses',value:fmt(totalExp),color:T.red},
        {label:'Net profit',value:fmt(totalNet),color:totalNet>=0?T.green:T.red},
        {label:'Net margin',value:totalRent>0?fmtPct((totalNet/totalRent)*100):'—',color:accent},
      ]}/>
      {d.noRentRecorded && <NoRentNote T={T}/>}

      {rows.length > 0 && (
        <ChartCard title="Net profit by property" T={T}>
          <BarChart T={T} accent={accent} fmt={fmtCompact}
            data={rows.map(r => ({
              label: r.p.name,
              value: r.net,
              color: r.net >= 0 ? T.green : T.red,
            }))}/>
        </ChartCard>
      )}

      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Rent received',right:true,width:'120px'},{label:'Expenses',right:true,width:'120px'},{label:'Net profit',right:true,width:'120px'},{label:'Gross yield',right:true,width:'100px'}]}
        rows={rows.map(r=>[
          r.p.name,
          {v:fmt(r.rent),color:T.green,right:true},
          {v:fmt(r.exp),color:T.red,right:true},
          {v:fmt(r.net),color:r.net>=0?T.green:T.red,bold:true,right:true},
          {v:r.yield>0?fmtPct(r.yield):'—',color:r.yield>=6?T.green:r.yield>=4?T.amber:T.red,right:true},
        ])}
        totals={[
          'Total',
          {v:fmt(totalRent),color:T.green},
          {v:fmt(totalExp),color:T.red},
          {v:fmt(totalNet),color:totalNet>=0?T.green:T.red},
          '',
        ]}
      />
    </>
  )
}

// ── COMPANY P&L & PROFIT SHARE ───────────────────────────────────────────────
// Xero-style single-company P&L (income → expenses → operating profit →
// corporation tax → profit after tax) with a shareholder split table. With
// "All companies" selected it becomes a personal-income summary: your net
// share of every company, side by side, with the monthly total that answers
// "what do I actually take home each month".
function ReportCompanyPnL({ filtProps, filtExp, filtRent, range, T, accent, fmt, fmtPct, shareholders, agents, companies, selectedCompany, companyIds = NO_COMPANY_IDS, user }) {
  const extras = { shareholders, agents, companies, selectedCompany, companyIds, user }
  const months = monthsInRange(range.start, range.end)
  const assocCount = countAssociatedCompanies(companies)
  const passiveHoldcos = companies.length - assocCount

  const disclaimer = (
    <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.7,marginTop:18,padding:'10px 14px',border:`1px dashed ${T.border}`,borderRadius:6}}>
      Estimates for planning, not tax advice. Corporation tax uses the 19% small-profits / 25% main rate with marginal
      relief, thresholds split across {assocCount} associated {assocCount===1?'company':'companies'}
      {passiveHoldcos > 0 && <> ({passiveHoldcos} passive holding {passiveHoldcos===1?'company':'companies'} excluded per HMRC's rule)</>}.
      Dividend tax applies the shareholder's band rate flat and ignores the £500 dividend allowance. Capital allowances,
      disallowables and director salaries are not modelled — confirm figures with your accountant.
    </div>
  )

  // ── Holding company selected → dividend-income view ──
  const selectedCo = selectedCompany !== 'all' ? companies.find(c => c.id === selectedCompany) : null
  if (selectedCo && isHoldingCompany(selectedCo)) {
    const h = computeHoldingPnl(selectedCo, filtProps, filtExp, filtRent, range, extras)
    const totalOk = Math.abs(h.ownershipTotal - 100) < 0.01
    return (
      <>
        <StatCards T={T} items={[
          {label:'Attributable profit (period)', value:fmt(h.total), color:h.total>=0?T.green:T.red},
          {label:'Per month', value:fmt(h.total/months), color:accent},
          {label:'Companies held', value:String(h.rows.length), color:accent},
        ]}/>
        <SectionTitle title="Group holdings" T={T}/>
        {h.rows.length === 0 ? (
          <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'18px 20px',background:T.card,border:`1px solid ${T.border}`,borderRadius:8,lineHeight:1.7}}>
            No holdings linked yet. On each company this one owns, add "{selectedCo.name}" as a Company
            shareholder and link it to this record (Portfolio → Companies → Shareholders) — its stake and
            dividend income will appear here.
          </div>
        ) : (
          <ReportTable T={T} accent={accent}
            headers={[{label:'Company held'},{label:'Effective %',right:true,width:'110px'},{label:'Profit after tax',right:true,width:'140px'},{label:'Attributable share',right:true,width:'150px'}]}
            rows={h.rows.map(r => [
              r.company.name,
              fmtPct(r.pct, 2),
              {v:fmt(r.profitAfterTax), color:r.profitAfterTax>=0?T.green:T.red},
              {v:fmt(r.share), color:r.share>=0?T.green:T.red, bold:true},
            ])}
            totals={['Total', '', '', {v:fmt(h.total), color:h.total>=0?T.green:T.red}]}
          />
        )}
        <SectionTitle title="Shareholder split" T={T}/>
        {h.split.length === 0 ? (
          <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'18px 20px',background:T.card,border:`1px solid ${T.border}`,borderRadius:8,lineHeight:1.7}}>
            No shareholders recorded for this holding company yet — add them under Portfolio → Companies →
            Shareholders to see who the group income flows to.
          </div>
        ) : (
          <>
            {!totalOk && (
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginBottom:10}}>
                Shareholdings sum to {h.ownershipTotal.toFixed(2)}% — the split below covers only the allocated share.
              </div>
            )}
            <ReportTable T={T} accent={accent}
              headers={[{label:'Shareholder'},{label:'Holding',right:true,width:'90px'},{label:'Share of profit',right:true,width:'130px'},{label:'Est. dividend tax',right:true,width:'130px'},{label:'Net',right:true,width:'120px'},{label:'Per month',right:true,width:'110px'}]}
              rows={h.split.map(s => [
                s.type === 'company' ? {v:`${s.name} (company)`, bold:true}
                  : s.userId === user?.id || (s.email && user?.email && s.email.toLowerCase() === user.email.toLowerCase()) ? {v:`${s.name} (you)`, bold:true} : s.name,
                fmtPct(s.percentage, 2),
                {v:fmt(s.share), color:s.share>=0?T.green:T.red},
                s.type === 'company' ? {v:'n/a', color:T.muted}
                  : s.dividendTax != null ? {v:fmt(-s.dividendTax), color:T.red} : {v:'—', color:T.muted},
                {v:fmt(s.net), color:s.net>=0?T.green:T.red, bold:true},
                {v:fmt(s.netMonthly), color:accent, bold:true},
              ])}
            />
          </>
        )}
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.7,marginTop:18,padding:'10px 14px',border:`1px dashed ${T.border}`,borderRadius:6}}>
          {HOLDING_PNL_NOTE}
        </div>
      </>
    )
  }

  // ── All companies → personal income summary ──
  // "Your" figures use the effective shareholding (direct + via linked
  // holding companies), so a company held through a holding co still counts.
  const eff = viewerEffectiveShares({ shareholders, companies, user })
  if (selectedCompany === 'all') {
    // Operating companies only: a holding company's rent P&L is all zeros
    // and your take from it arrives via look-through on the operating rows —
    // listing it here would double-count. Its own view lives under its name.
    const opCos = companies.filter(c => !isHoldingCompany(c) && inCompanySelection(companyIds, c.id))
    const rows = opCos.map(c => {
      const pnl = computeCompanyPnl(c.id, filtProps, filtExp, filtRent, range, extras)
      const viewer = viewerTakeFromPnl(pnl, c.id, eff, periodEndIso(range))
      return { c, pnl, viewer }
    })
    const tNet = rows.reduce((s, r) => s + (r.viewer?.net || 0), 0)
    const tMonthly = rows.reduce((s, r) => s + (r.viewer?.netMonthly || 0), 0)
    const holdings = rows.filter(r => r.viewer).length
    return (
      <>
        <StatCards T={T} items={[
          {label:'Your income (period, after tax)', value:fmt(tNet), color:tNet>=0?T.green:T.red},
          {label:'Your monthly average', value:fmt(tMonthly), color:tMonthly>=0?T.green:T.red},
          {label:'Companies you hold shares in', value:`${holdings} of ${opCos.length}`, color:accent},
        ]}/>
        {holdings === 0 && (
          <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'18px 20px',background:T.card,border:`1px solid ${T.border}`,borderRadius:8,marginBottom:16,lineHeight:1.7}}>
            None of your companies has a shareholder entry linked to you yet. Add yourself (with your login email)
            under Portfolio → Companies → Shareholders and your personal income will appear here. Holdings via a
            holding company count too — add the holding company as a corporate shareholder, link it to its own
            company record, and add yourself as a shareholder of the holding company.
          </div>
        )}
        <ReportTable T={T} accent={accent}
          headers={[{label:'Company'},{label:'Profit after tax',right:true,width:'140px'},{label:'Your %',right:true,width:'90px'},{label:'Your share (net)',right:true,width:'140px'},{label:'Your monthly',right:true,width:'120px'}]}
          rows={rows.map(({c, pnl, viewer}) => [
            c.name,
            {v:fmt(pnl.profitAfterTax), color:pnl.profitAfterTax>=0?T.green:T.red, right:true},
            viewer ? fmtPct(viewer.percentage, 2) + (viewer.via ? ` via ${viewer.via.join(' + ')}` : '') : '—',
            {v:viewer?fmt(viewer.net):'—', color:(viewer?.net||0)>=0?T.green:T.red, bold:true},
            {v:viewer?fmt(viewer.netMonthly):'—', color:accent, bold:true},
          ])}
          totals={['Total', '', '', {v:fmt(tNet),color:tNet>=0?T.green:T.red}, {v:fmt(tMonthly),color:accent}]}
        />
        {(() => {
          const portfolio = aggregateShareholdersAcrossCompanies(rows.map(({c, pnl}) => ({ companyName: c.abbr || c.name, shareholders: pnl.shareholders })))
          if (!portfolio.length) return null
          const isViewer = g => g.userId === user?.id || (g.email && user?.email && g.email.toLowerCase() === user.email.toLowerCase())
          return (
            <>
              <SectionTitle title="Shareholder portfolio overview — all companies" T={T}/>
              <ReportTable T={T} accent={accent}
                headers={[{label:'Shareholder'},{label:'Holdings'},{label:'Combined %',right:true,width:'110px'},{label:'Net income (period)',right:true,width:'150px'},{label:'Per month',right:true,width:'110px'}]}
                rows={portfolio.map(g => [
                  g.type === 'company' ? {v:`${g.name} (company)`, color:T.muted} : isViewer(g) ? {v:`${g.name} (you)`, bold:true} : g.name,
                  {v:g.holdings.map(h => `${h.company} ${Number(h.percentage).toFixed(h.percentage % 1 ? 2 : 0)}%`).join(' · '), color:T.muted},
                  {v:`${g.totalPercent.toFixed(2)} pts`, color:accent, bold:true},
                  {v:fmt(g.totalNet), color:g.totalNet>=0?T.green:T.red, bold:true},
                  {v:fmt(g.totalMonthly), color:accent, bold:true},
                ])}
              />
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8,lineHeight:1.7}}>
                Rows link the same person across companies by linked login, then email, then exact name — use the
                same email on each company's shareholder entry to keep holdings connected. "Combined %" sums
                percentage points across companies (e.g. 75% + 50% = 125 pts), so it can exceed 100.
              </div>
            </>
          )
        })()}
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:12}}>
          Select a single company above for its full P&L and every shareholder's split.
        </div>
        {disclaimer}
      </>
    )
  }

  // ── Single company → full P&L ──
  const pnl = computeCompanyPnl(selectedCompany, filtProps, filtExp, filtRent, range, extras)
  const viewer = viewerTakeFromPnl(pnl, selectedCompany, eff, periodEndIso(range))
  const totalOk = Math.abs(pnl.ownershipTotal - 100) < 0.01

  const lineRows = [
    [{v:'Income', bold:true}, ''],
    [`Rental income${pnl.income.usedFallback ? ' (expected — no payment data yet)' : ' (collected)'}`, {v:fmt(pnl.income.rentCollected), color:T.green, bold:true}],
    [{v:'Less operating expenses', bold:true}, ''],
    ...pnl.expenseCategories.map(c => [c.label, {v:fmt(-c.amount), color:T.red}]),
    ...pnl.managementFees.map(f => [
      `Management fee — ${f.agentName} (${f.feePercent}% of rent${f.vatTreatment === 'ex_vat' ? ' + VAT' : ''}, ${f.propertyCount} ${f.propertyCount === 1 ? 'property' : 'properties'})`,
      {v:fmt(-f.amount), color:T.red},
    ]),
    ['Total expenses', {v:fmt(-pnl.totalExpenses), color:T.red, bold:true}],
    [{v:'Operating profit', bold:true}, {v:fmt(pnl.operatingProfit), color:pnl.operatingProfit>=0?T.green:T.red, bold:true}],
    [`Corporation tax (estimated, effective ${(pnl.corporationTax.effectiveRate*100).toFixed(1)}%)`, {v:fmt(-pnl.corporationTax.tax), color:T.red}],
    ...(pnl.ctNote ? [[{v:pnl.ctNote, color:T.muted}, '']] : []),
    [{v:'Profit after tax', bold:true}, {v:fmt(pnl.profitAfterTax), color:pnl.profitAfterTax>=0?T.green:T.red, bold:true}],
  ]

  return (
    <>
      <StatCards T={T} items={[
        {label:'Operating profit', value:fmt(pnl.operatingProfit), color:pnl.operatingProfit>=0?T.green:T.red},
        {label:'Corporation tax (est.)', value:fmt(pnl.corporationTax.tax), color:T.amber},
        {label:'Profit after tax', value:fmt(pnl.profitAfterTax), color:pnl.profitAfterTax>=0?T.green:T.red},
        viewer
          ? {label:'Your monthly income (est.)', value:fmt(viewer.netMonthly), color:accent, sub:`${fmtPct(viewer.percentage,2)} shareholding${viewer.via ? ` via ${viewer.via.join(' + ')}` : ''}${viewer.taxBand ? ' · after dividend tax' : ''}`}
          : {label:'Months in period', value:String(months), color:accent},
      ]}/>

      {pnl.income.usedFallback && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginBottom:12}}>
          No rent payments recorded for this period — income shown is expected rent from tenancy settings.
        </div>
      )}
      {pnl.actualAgentFeeExpenses > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:12}}>
          {fmt(pnl.actualAgentFeeExpenses)} of logged "Agent / Management Fees" expenses are counted as-invoiced
          across {pnl.actualFeePropertyCount} propert{pnl.actualFeePropertyCount === 1 ? 'y' : 'ies'} — the
          calculated fee percentage is skipped for those, so fees aren't counted twice.
        </div>
      )}
      {pnl.excludedAgentFeeExpenses > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:12}}>
          {fmt(pnl.excludedAgentFeeExpenses)} of logged "Agent / Management Fees" expenses could not be matched to
          a property in this portfolio, so they're excluded to avoid double-counting the calculated fee lines.
        </div>
      )}

      <SectionTitle title="Profit & Loss" T={T}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Line item'},{label:'Amount',right:true,width:'160px'}]}
        rows={lineRows}
      />

      <SectionTitle title="Shareholder split" T={T}/>
      {pnl.shareholders.length === 0 ? (
        <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'18px 20px',background:T.card,border:`1px solid ${T.border}`,borderRadius:8,lineHeight:1.7}}>
          No shareholders recorded for this company. Add them under Portfolio → Companies → Shareholders to see
          each owner's share of the profit here.
        </div>
      ) : (
        <>
          {!totalOk && (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginBottom:10}}>
              Shareholdings sum to {pnl.ownershipTotal.toFixed(2)}% — the split below covers only the allocated share.
            </div>
          )}
          <ReportTable T={T} accent={accent}
            headers={[{label:'Shareholder'},{label:'Holding',right:true,width:'90px'},{label:'Share of profit',right:true,width:'130px'},{label:'Est. dividend tax',right:true,width:'130px'},{label:'Net',right:true,width:'120px'},{label:'Per month',right:true,width:'110px'}]}
            rows={pnl.shareholders.map(s => [
              s.type === 'company' ? {v:`${s.name} (company)`, bold:true}
                : s.userId === user?.id || (s.email && user?.email && s.email.toLowerCase() === user.email.toLowerCase()) ? {v:`${s.name} (you)`, bold:true} : s.name,
              fmtPct(s.percentage, 2),
              {v:fmt(s.share), color:s.share>=0?T.green:T.red},
              s.type === 'company' ? {v:'n/a', color:T.muted}
                : s.dividendTax != null ? {v:fmt(-s.dividendTax), color:T.red} : {v:'—', color:T.muted},
              {v:fmt(s.net), color:s.net>=0?T.green:T.red, bold:true},
              {v:fmt(s.netMonthly), color:accent, bold:true},
            ])}
          />
          {pnl.shareholders.some(s => s.dividendTax == null) && (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>
              "—" = no dividend tax band set for that shareholder (Portfolio → Companies → Shareholders).
              {pnl.shareholders.some(s => s.type === 'company') &&
                ' "n/a" = corporate shareholder — dividends between UK companies are normally CT-exempt, so no dividend tax is estimated; tax arises when the holding company pays its own shareholders.'}
            </div>
          )}
        </>
      )}
      {disclaimer}
    </>
  )
}

// ── FULL PORTFOLIO P&L ───────────────────────────────────────────────────────
// The long-list P&L: every company, every property beneath it, income −
// costs = pre-tax, company corporation tax apportioned back per unit →
// post-tax, plus a per-month average. The "Month by month" toggle swaps
// the columns for one pre-tax net column per calendar month (Xero-style).
function ReportFullPnL({ filtProps, filtExp, filtRent, range, year, yearType, T, accent, fmt, agents, companies, selectedCompany, companyIds = NO_COMPANY_IDS, shareholders, user, pnlMonthly, setPnlMonthly, pnlForecast, setPnlForecast, pnlMyShare, setPnlMyShare, pnlInc, setPnlInc }) {
  // Forecasting needs month buckets even in summary view (actual past +
  // expected future months are combined per bucket).
  const wantMonths = (pnlMonthly || pnlForecast || pnlInc.fullOcc) ? periodMonths(year, yearType, range) : null
  const tooWide = !!wantMonths && wantMonths.length > MAX_GRID_MONTHS
  const bucketKeys = tooWide ? null : wantMonths
  const rentEstimates = pnlInc.estRents ? estimateMissingRents(filtProps) : null
  const raw = computePortfolioPnl(filtProps, filtExp, filtRent, range, { agents, companies, selectedCompany, companyIds, yearType }, bucketKeys, pnlForecast && bucketKeys ? new Date() : null,
    { managementFees: pnlInc.fees, expenses: pnlInc.expenses, mortgage: pnlInc.mortgage, corporationTax: pnlInc.ct }, pnlInc.fullOcc, rentEstimates)
  // "My share" scales every company block by the viewer's shareholding;
  // dividend tax (if switched on) uses the band on their shareholder entry.
  const mine = pnlMyShare
  const vs = mine ? viewerShareByCompany(shareholders, companies, user) : null
  const data = mine ? scalePortfolioPnl(raw, vs.pct, { dividendTaxBands: pnlInc.divTax ? vs.bands : null, periodEnd: periodEndIso(range) }) : raw
  const hiddenCount = mine ? raw.companies.length - data.companies.length : 0
  const months = data.months
  const fc = data.forecast

  const pillGroup = (value, setValue, options) => (
    <div style={{display:'flex',background:T.surface,border:`1px solid ${T.border}`,borderRadius:6,overflow:'hidden'}}>
      {options.map(([v,l])=>(
        <button key={l} onClick={()=>setValue(v)}
          style={{fontFamily:SANS,fontSize:FS.sm,padding:'7px 14px',border:'none',cursor:'pointer',background:value===v?accent+'22':'transparent',color:value===v?accent:T.muted,fontWeight:value===v?700:400}}>
          {l}
        </button>
      ))}
    </div>
  )
  // Assumption chips — tick to include, untick to strip out of the P&L.
  const chipDefs = [
    ['fees', 'Management fees'],
    ['expenses', 'Expenses'],
    ['mortgage', 'Mortgage costs', { disabled: !pnlInc.expenses, title: 'Part of expenses' }],
    ['ct', 'Corporation tax'],
    ['divTax', 'Dividend tax', { disabled: !mine, title: mine ? 'Uses the tax band on your shareholder entry per company' : 'Switch to "My share" — dividend tax is personal to each shareholder' }],
    ['fullOcc', 'Full occupancy', { title: 'No voids: every property earns at least its expected rent every month' }],
    ['estRents', 'Estimate missing rents', { title: 'Properties with no rent recorded borrow the median rent of sibling units at the same address — display only, nothing is saved' }],
  ]
  const controls = (
    <>
      <div style={{display:'flex',justifyContent:'flex-end',gap:10,flexWrap:'wrap',marginBottom:10}}>
        {pillGroup(pnlMyShare, setPnlMyShare, [[false,'Whole portfolio'],[true,'My share']])}
        {pillGroup(pnlForecast, setPnlForecast, [[false,'Actuals'],[true,'Forecast to year end']])}
        {pillGroup(pnlMonthly, setPnlMonthly, [[false,'Summary'],[true,'Month by month']])}
      </div>
      <div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:14}}>
        <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>Assumptions</span>
        {chipDefs.map(([k, l, o = {}]) => {
          const on = !!pnlInc[k]
          return (
            <button key={k} disabled={!!o.disabled} title={o.title}
              onClick={()=>setPnlInc({ ...pnlInc, [k]: !on })}
              style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 12px',borderRadius:4,cursor:o.disabled?'not-allowed':'pointer',opacity:o.disabled?0.4:1,
                border:`1px solid ${on?accent:T.border}`,background:on?accent+'18':'transparent',color:on?accent:T.muted,
                textDecoration:!on&&!o.disabled?'line-through':'none'}}>
              {on ? '✓ ' : ''}{l}
            </button>
          )
        })}
      </div>
    </>
  )

  if (!data.companies.length) {
    return (
      <>
        {controls}
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,padding:32,textAlign:'center',background:T.card,border:`1px solid ${T.border}`,borderRadius:8,lineHeight:1.7}}>
          {mine
            ? <>No shareholder entry is linked to your login, so there's nothing to show for "My share".<br/>
               Add yourself (with your login email) under Portfolio → Companies → Shareholders — directly, or as a
               shareholder of a linked holding company.</>
            : 'No companies or properties for this selection.'}
        </div>
      </>
    )
  }

  // Company-block heading suffix: "· your 75%" in My share mode.
  const shareTag = b => mine && !b.personal && b.sharePercent != null
    ? <span style={{fontSize:FS.xs,fontWeight:400,color:T.muted,marginLeft:8}}>· your {b.sharePercent}%</span>
    : null

  const fallbackCos = data.companies.filter(b => b.usedFallback).map(b => b.name)
  const excludedFees = data.companies.reduce((s, b) => s + b.excludedAgentFeeExpenses, 0)
  const actualFees = data.companies.reduce((s, b) => s + (b.actualAgentFeeExpenses || 0), 0)
  const actualFeeProps = data.companies.reduce((s, b) => s + (b.actualFeePropertyCount || 0), 0)

  const excludedBits = [
    !pnlInc.fees && 'management fees',
    !pnlInc.expenses ? 'all expenses' : (!pnlInc.mortgage && 'mortgage costs'),
    !pnlInc.ct && 'corporation tax',
  ].filter(Boolean)

  const notes = (
    <>
      {excludedBits.length > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:12}}>
          Excluded from this view: {excludedBits.join(', ')} — untick/tick the Include chips to change.
        </div>
      )}
      {mine && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:12}}>
          Showing your effective shareholding of each company (direct, plus stakes via linked holding companies)
          {hiddenCount > 0 && <> — {hiddenCount} {hiddenCount === 1 ? 'company where you hold no shares is' : 'companies where you hold no shares are'} hidden</>}.
          {pnlInc.divTax
            ? ' Dividend tax is estimated from the tax band on your shareholder entry (flat band rate, £500 allowance ignored); companies without a band show none.'
            : ' Post-tax figures are your profit share before dividend tax — tick "Dividend tax" to estimate it from your shareholder tax band.'}
        </div>
      )}
      {pnlInc.estRents && (
        <div style={{fontFamily:mono,fontSize:11,color:T.amber,marginTop:12}}>
          {Object.keys(rentEstimates || {}).length
            ? `Estimated rents applied to ${Object.keys(rentEstimates).length} ${Object.keys(rentEstimates).length === 1 ? 'property' : 'properties'} (median of sibling units at the same address, badged "est. rent") — display only, nothing is saved to your portfolio. Used in expected-rent, forecast, and full-occupancy figures.`
            : 'Estimate missing rents is on, but no property qualified — an estimate needs a sibling unit at the same address with a rent recorded.'}
        </div>
      )}
      {data.fullOccupancy && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:12}}>
          Full occupancy: income assumes every property earns at least its expected rent in every month — voids,
          vacant periods, and under-collected months are filled to contract level.
        </div>
      )}
      {(pnlForecast || pnlInc.fullOcc) && tooWide && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:12}}>
          Forecast / full-occupancy unavailable — the custom range spans more than {MAX_GRID_MONTHS} months (or both dates aren't set). Showing actuals.
        </div>
      )}
      {fc && (
        <div style={{fontFamily:mono,fontSize:11,color:T.amber,marginTop:12}}>
          Forecast mode: {FULL_PNL_FORECAST_NOTE.trim()}
        </div>
      )}
      {fallbackCos.length > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:12}}>
          No rent payments recorded this period for {fallbackCos.join(', ')} — expected rent from tenancy settings shown instead.
        </div>
      )}
      {actualFees > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>
          {fmt(actualFees)} of logged "Agent / Management Fees" expenses are counted as-invoiced across{' '}
          {actualFeeProps} propert{actualFeeProps === 1 ? 'y' : 'ies'} — the calculated fee percentage is skipped
          for those, so fees aren't counted twice.
        </div>
      )}
      {excludedFees > 0 && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>
          {fmt(excludedFees)} of logged "Agent / Management Fees" expenses could not be matched to a property in
          this portfolio, so they're excluded to avoid double-counting the calculated fee lines.
        </div>
      )}
      {data.companies.some(b => b.mortgageExcludedFromCt > 0) && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>{CT_MORTGAGE_NOTE}</div>
      )}
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.7,marginTop:14,padding:'10px 14px',border:`1px dashed ${T.border}`,borderRadius:6}}>
        {FULL_PNL_NOTE}
      </div>
    </>
  )

  const cards = (
    <StatCards T={T} items={[
      {label:(mine?'Your income':'Income')+(fc?' (forecast)':''), value:fmt(data.grand.income), color:T.green},
      {label:(mine?'Your pre-tax profit':'Pre-tax profit')+(fc?' (forecast)':''), value:fmt(data.grand.pretax), color:data.grand.pretax>=0?T.green:T.red},
      {label:mine?(pnlInc.divTax?'Your tax (CT + dividend, est.)':'Your tax share (est.)'):'Tax (est.)', value:fmt(data.grand.ct + (data.grand.dividendTax||0)), color:T.amber},
      {label:fc?(mine?'Your post-tax at year end':'Post-tax position at year end'):(mine?'Your post-tax profit':'Post-tax profit'), value:fmt(data.grand.posttax), color:data.grand.posttax>=0?T.green:T.red, sub:`${fmt(data.grand.posttax/months)}/mo across ${months} months`},
    ]}/>
  )

  // Shared row styles
  const cell = (extra={}) => ({fontFamily:mono,fontSize:11,...extra})
  const money = (v, {bold=false, zero='—'}={}) => (
    v ? {color: v>0?T.green:T.red, text: fmt(v), bold} : {color: T.muted, text: zero, bold}
  )

  // ── Month-by-month grid ──
  if (pnlMonthly) {
    if (tooWide) return <>{controls}<GridTooWide T={T}/></>
    const monthKeys = bucketKeys
    const isFc = i => !!data.monthFlags?.[i]
    const n = monthKeys.length
    const cols = `220px repeat(${n},minmax(70px,1fr)) 110px 110px`
    const minWidth = 460 + n * 74
    return (
      <>
        {controls}
        {cards}
        <TaxMonthNote T={T} yearType={yearType}/>
        <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
          <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden',minWidth}}>
            <div style={{display:'grid',gridTemplateColumns:cols,background:T.bg,borderBottom:`1px solid ${T.border}`,padding:'10px 16px'}}>
              <div style={cell({fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'})}>Company / Property</div>
              {monthKeys.map(({m,y},i)=><div key={i} style={cell({fontSize:FS.xs,color:isFc(i)?T.amber:T.muted,textAlign:'center'})}>{monthLabel(m,y,yearType)}{isFc(i)?'*':''}</div>)}
              <div style={cell({fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',textAlign:'right'})}>Pre-tax</div>
              <div style={cell({fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',textAlign:'right'})}>Post-tax</div>
            </div>
            {data.companies.map(b => (
              <div key={b.id ?? 'personal'}>
                <div style={{display:'grid',gridTemplateColumns:cols,padding:'9px 16px',background:accent+'11',borderBottom:`1px solid ${T.border}`}}>
                  <div style={cell({fontSize:12,fontWeight:700,color:accent,gridColumn:`1 / span ${n+3}`})}>{b.name}{shareTag(b)}</div>
                </div>
                {b.rows.map(r => (
                  <div key={r.id} style={{display:'grid',gridTemplateColumns:cols,padding:'9px 16px',borderBottom:`1px solid ${T.border}`,alignItems:'center'}}>
                    <div style={cell({color:T.text,paddingLeft:14,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'})}>{r.name}{r.rentEstimated && <span style={{color:T.amber,fontSize:FS.xs,marginLeft:6}}>est. rent</span>}</div>
                    {r.monthly.map((v,i)=>{const c=money(v);return <div key={i} style={cell({color:c.color,textAlign:'center',fontStyle:isFc(i)?'italic':'normal',opacity:isFc(i)?0.85:1})}>{v?fmt(v):'-'}</div>})}
                    <div style={cell({fontWeight:700,color:r.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(r.pretax)}</div>
                    <div style={cell({fontWeight:700,color:r.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(r.posttax)}</div>
                  </div>
                ))}
                <div style={{display:'grid',gridTemplateColumns:cols,padding:'9px 16px',background:T.bg,borderBottom:`1px solid ${T.border}`}}>
                  <div style={cell({fontWeight:700,color:T.text})}>{b.name} — total{b.personal?'':' (after CT)'}</div>
                  {b.totals.monthly.map((v,i)=><div key={i} style={cell({fontWeight:700,color:v>=0?T.green:T.red,textAlign:'center',fontStyle:isFc(i)?'italic':'normal'})}>{fmt(v)}</div>)}
                  <div style={cell({fontWeight:700,color:b.totals.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(b.totals.pretax)}</div>
                  <div style={cell({fontWeight:700,color:b.totals.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(b.totals.posttax)}</div>
                </div>
              </div>
            ))}
            <div style={{display:'grid',gridTemplateColumns:cols,padding:'11px 16px',background:T.bg,borderTop:`2px solid ${accent}`}}>
              <div style={cell({fontSize:12,fontWeight:700,color:T.text})}>Total</div>
              {data.grand.monthly.map((v,i)=><div key={i} style={cell({fontWeight:700,color:v>=0?T.green:T.red,textAlign:'center',fontStyle:isFc(i)?'italic':'normal'})}>{fmt(v)}</div>)}
              <div style={cell({fontSize:12,fontWeight:700,color:data.grand.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(data.grand.pretax)}</div>
              <div style={cell({fontSize:12,fontWeight:700,color:data.grand.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(data.grand.posttax)}</div>
            </div>
          </div>
        </div>
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>
          Monthly cells are pre-tax net (rent collected − expenses − management fee) for that calendar month.
          {fc && <> Columns marked <span style={{color:T.amber}}>*</span> are forecast (expected rent).</>}
        </div>
        {notes}
      </>
    )
  }

  // ── Summary view ──
  const cols = '260px repeat(6,1fr)'
  return (
    <>
      {controls}
      {cards}
      <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
        <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden',minWidth:960}}>
          <div style={{display:'grid',gridTemplateColumns:cols,gap:12,background:T.bg,borderBottom:`1px solid ${T.border}`,padding:'10px 16px'}}>
            {['Company / Property','Income','Costs','Pre-tax profit','Tax (est.)','Post-tax','Per month'].map((h,i)=>(
              <div key={h} style={cell({fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',textAlign:i?'right':'left'})}>{h}</div>
            ))}
          </div>
          {data.companies.map(b => (
            <div key={b.id ?? 'personal'}>
              <div style={{display:'grid',gridTemplateColumns:cols,padding:'9px 16px',background:accent+'11',borderBottom:`1px solid ${T.border}`}}>
                <div style={cell({fontSize:12,fontWeight:700,color:accent,gridColumn:'1 / span 7'})}>
                  {b.name}{shareTag(b)}{b.usedFallback && <span style={{fontSize:FS.xs,fontWeight:400,color:T.amber,marginLeft:8}}>expected rent</span>}
                </div>
              </div>
              {b.rows.map(r => {
                const costs = r.expenses + r.fees
                return (
                  <div key={r.id} style={{display:'grid',gridTemplateColumns:cols,gap:12,padding:'10px 16px',borderBottom:`1px solid ${T.border}`,alignItems:'center'}}>
                    <div style={cell({color:T.text,paddingLeft:14,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'})} title={r.name}>{r.name}{r.rentEstimated && <span style={{color:T.amber,fontSize:FS.xs,marginLeft:6}}>est. rent</span>}</div>
                    <div style={cell({color:r.income?T.green:T.muted,textAlign:'right'})}>{r.income?fmt(r.income):'—'}</div>
                    <div style={cell({color:costs?T.red:T.muted,textAlign:'right'})}>{costs?fmt(-costs):'—'}</div>
                    <div style={cell({fontWeight:700,color:r.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(r.pretax)}</div>
                    <div style={cell({color:(r.ctShare+(r.dividendTax||0))?T.red:T.muted,textAlign:'right'})}>{b.personal?'—':fmt(-(r.ctShare+(r.dividendTax||0)))}</div>
                    <div style={cell({fontWeight:700,color:r.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(r.posttax)}</div>
                    <div style={cell({fontWeight:700,color:accent,textAlign:'right'})}>{fmt(r.posttax/months)}</div>
                  </div>
                )
              })}
              <div style={{display:'grid',gridTemplateColumns:cols,gap:12,padding:'10px 16px',background:T.bg,borderBottom:`1px solid ${T.border}`}}>
                <div style={cell({fontWeight:700,color:T.text})}>{b.name} — total</div>
                <div style={cell({fontWeight:700,color:T.green,textAlign:'right'})}>{fmt(b.totals.income)}</div>
                <div style={cell({fontWeight:700,color:T.red,textAlign:'right'})}>{fmt(-(b.totals.expenses+b.totals.fees))}</div>
                <div style={cell({fontWeight:700,color:b.totals.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(b.totals.pretax)}</div>
                <div style={cell({fontWeight:700,color:T.red,textAlign:'right'})}>{b.personal?'—':fmt(-(b.totals.ct+(b.totals.dividendTax||0)))}</div>
                <div style={cell({fontWeight:700,color:b.totals.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(b.totals.posttax)}</div>
                <div style={cell({fontWeight:700,color:accent,textAlign:'right'})}>{fmt(b.totals.posttax/months)}</div>
              </div>
            </div>
          ))}
          <div style={{display:'grid',gridTemplateColumns:cols,gap:12,padding:'12px 16px',background:T.bg,borderTop:`2px solid ${accent}`}}>
            <div style={cell({fontSize:12,fontWeight:700,color:T.text})}>Total</div>
            <div style={cell({fontSize:12,fontWeight:700,color:T.green,textAlign:'right'})}>{fmt(data.grand.income)}</div>
            <div style={cell({fontSize:12,fontWeight:700,color:T.red,textAlign:'right'})}>{fmt(-(data.grand.expenses+data.grand.fees))}</div>
            <div style={cell({fontSize:12,fontWeight:700,color:data.grand.pretax>=0?T.green:T.red,textAlign:'right'})}>{fmt(data.grand.pretax)}</div>
            <div style={cell({fontSize:12,fontWeight:700,color:T.red,textAlign:'right'})}>{fmt(-(data.grand.ct+(data.grand.dividendTax||0)))}</div>
            <div style={cell({fontSize:12,fontWeight:700,color:data.grand.posttax>=0?T.green:T.red,textAlign:'right'})}>{fmt(data.grand.posttax)}</div>
            <div style={cell({fontSize:12,fontWeight:700,color:accent,textAlign:'right'})}>{fmt(data.grand.posttax/months)}</div>
          </div>
        </div>
      </div>
      {notes}
    </>
  )
}

// Shown by the month-by-month reports when a custom range spans more months
// than the grid can sensibly display (or both custom dates aren't set yet).
function GridTooWide({ T }) {
  return (
    <div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:40,textAlign:'center',border:`1px dashed ${T.border}`,borderRadius:8,lineHeight:1.7}}>
      This month-by-month view supports up to {MAX_GRID_MONTHS} months.<br/>
      Set both custom dates and keep the range within {MAX_GRID_MONTHS/12} years to see it, or switch to a tax/calendar year.
    </div>
  )
}

// Explicit empty state for the rent reports: no received rent in the period.
// Tax-year (6 April) basis: the month columns are tax months.
function TaxMonthNote({ T, yearType }) {
  if (yearType !== 'tax') return null
  return <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted,margin:'0 0 8px'}}>{TAX_MONTH_NOTE} (e.g. “Apr” is 6 April to 5 May).</div>
}
function NoRentNote({ T }) {
  return (
    <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,margin:'-6px 0 14px',padding:'10px 14px',border:`1px dashed ${T.border}`,borderRadius:6,lineHeight:1.6}}>
      No rent received is recorded for this period, so income shows as £0. Record rent in the Rent tracker to populate it.
    </div>
  )
}

function ReportIncomeSchedule({ filtProps, filtRent, range, year, yearType, T, accent, fmt }) {
  const months = periodMonths(year, yearType, range)
  if (months.length > MAX_GRID_MONTHS) return <GridTooWide T={T}/>
  const nMonths = months.length
  const cols = `160px repeat(${nMonths},1fr) 100px`
  // Rent received per month — same builder as the PDF/CSV and the P&L.
  const d = buildIncomeSchedule({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), months, basis: yearType })
  const propRent = d.rows.map(r => ({ p: r.p, monthData: r.monthly, total: r.total }))
  const monthTotals = d.monthTotals
  const grandTotal = d.total
  return (
    <>
      <StatCards T={T} items={[
        {label:'Rent received in period',value:fmt(grandTotal),color:T.green},
        {label:'Monthly average',value:fmt(d.average),color:accent},
        {label:'Properties tracked',value:filtProps.length,color:T.text},
      ]}/>
      {d.noRentRecorded && <NoRentNote T={T}/>}
      <TaxMonthNote T={T} yearType={yearType}/>
      <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
        <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden',minWidth:900}}>
          <div style={{display:'grid',gridTemplateColumns:cols,background:T.bg,borderBottom:`1px solid ${T.border}`,padding:'10px 16px'}}>
            <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Property</div>
            {months.map(({m,y},i)=><div key={i} style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textAlign:'center'}}>{monthLabel(m,y,yearType)}</div>)}
            <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',textAlign:'right'}}>Total</div>
          </div>
          {propRent.map(({p,monthData,total}) => (
            <div key={p.id} style={{display:'grid',gridTemplateColumns:cols,padding:'10px 16px',borderBottom:`1px solid ${T.border}`,alignItems:'center'}}>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.text,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{p.name}</div>
              {monthData.map((v,i)=><div key={i} style={{fontFamily:mono,fontSize:11,color:T.green,textAlign:'center'}}>{v>0?fmt(v):'-'}</div>)}
              <div style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.green,textAlign:'right'}}>{fmt(total)}</div>
            </div>
          ))}
          <div style={{display:'grid',gridTemplateColumns:cols,padding:'10px 16px',background:T.bg}}>
            <div style={{fontFamily:mono,fontSize:11,fontWeight:700,color:T.text}}>Monthly total</div>
            {monthTotals.map((v,i)=><div key={i} style={{fontFamily:mono,fontSize:11,fontWeight:700,color:T.green,textAlign:'center'}}>{fmt(v)}</div>)}
            <div style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.green,textAlign:'right'}}>{fmt(grandTotal)}</div>
          </div>
        </div>
      </div>
    </>
  )
}

function ReportExpenseBreakdown({ filtExp, T, accent, fmt }) {
  const byCat = filtExp.reduce((acc,e)=>{ acc[e.category||'Other']=(acc[e.category||'Other']||0)+(e.amount||0); return acc },{})
  const cats = Object.entries(byCat).sort((a,b)=>b[1]-a[1])
  const total = cats.reduce((s,[,v])=>s+v,0)
  return (
    <>
      <StatCards T={T} items={[
        {label:'Total expenses',value:fmt(total),color:T.red},
        {label:'Largest category',value:cats[0]?expenseCategoryLabel(cats[0][0]):'—',color:accent},
        {label:'Expense items',value:filtExp.length,color:T.text},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Category'},{label:'Amount',right:true,width:'140px'},{label:'% of total',right:true,width:'120px'},{label:'Items',right:true,width:'80px'}]}
        rows={cats.map(([cat,amount])=>[
          expenseCategoryLabel(cat),
          {v:fmt(amount),color:T.red,right:true},
          {v:fmtPct((amount/total)*100),right:true},
          {v:filtExp.filter(e=>(e.category||'Other')===cat).length,right:true},
        ])}
      />
    </>
  )
}

function ReportMortgageInterest({ filtProps, T, accent, fmt, fmtPct }) {
  // Year-one interest = balance × rate. For repayment mortgages this is
  // the high-water mark — true interest declines over the term as
  // principal is paid down. Accountants want this approximation for
  // Section 24 planning; tag the type so they can refine.
  // mortgage_rate is stored as decimal (0.05 for 5%) — see PropertyModal.
  const rows = filtProps.filter(p=>p.mortgage_amount&&p.mortgage_rate).map(p => {
    const annualInterest = (p.mortgage_amount||0) * (p.mortgage_rate||0)
    return {
      p,
      kind: p.mortgage_type === 'interest_only' ? 'Interest-only' : 'Repayment',
      annualInterest,
      taxCredit: annualInterest * 0.2,
    }
  })
  const totalInterest = rows.reduce((s,r)=>s+r.annualInterest,0)
  const totalCredit = rows.reduce((s,r)=>s+r.taxCredit,0)
  return (
    <>
      <div style={{background:T.amber+'18',border:`1px solid ${T.amber}44`,borderRadius:6,padding:'12px 16px',marginBottom:20,fontFamily:SANS,fontSize:FS.base,color:T.text,lineHeight:1.7}}>
        <strong style={{color:T.amber}}>Section 24 note:</strong> Since April 2020, mortgage interest can no longer be deducted as an expense. You receive a 20% tax credit on the finance cost instead. Repayment figures are year-one approximations — re-run annually for accuracy.
      </div>
      <StatCards T={T} items={[
        {label:'Total mortgage interest',value:fmt(totalInterest),color:T.amber},
        {label:'20% tax credit value',value:fmt(totalCredit),color:T.green},
        {label:'Properties with mortgages',value:rows.length,color:T.text},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Loan amount',right:true,width:'130px'},{label:'Rate',right:true,width:'80px'},{label:'Type',width:'120px'},{label:'Annual interest',right:true,width:'140px'},{label:'20% tax credit',right:true,width:'130px'}]}
        rows={rows.map(r=>[
          r.p.name,
          {v:fmt(r.p.mortgage_amount),right:true},
          {v:fmtPct((r.p.mortgage_rate||0)*100),right:true},
          {v:r.kind,color:r.kind==='Interest-only'?T.amber:T.muted},
          {v:fmt(r.annualInterest),color:T.amber,right:true},
          {v:fmt(r.taxCredit),color:T.green,right:true},
        ])}
      />
    </>
  )
}

function ReportCapitalGains({ filtProps, T, accent, fmt }) {
  const rows = filtProps.map(p => ({
    p,
    cost: (p.purchase_price||0)+(p.refurb_cost||0)+(p.stamp_duty||0)+(p.legal_fees||0),
    currentValue: propValue(p),
    gain: propValue(p)-((p.purchase_price||0)+(p.refurb_cost||0)+(p.stamp_duty||0)+(p.legal_fees||0)),
  })).sort((a,b)=>b.gain-a.gain)
  const totalCost = rows.reduce((s,r)=>s+r.cost,0)
  const totalValue = rows.reduce((s,r)=>s+r.currentValue,0)
  const totalGain = totalValue - totalCost
  return (
    <>
      <div style={{background:T.blue+'18',border:`1px solid ${T.blue}44`,borderRadius:6,padding:'12px 16px',marginBottom:20,fontFamily:SANS,fontSize:FS.base,color:T.text}}>
        These are unrealised gains based on estimated values. Actual CGT is calculated at the point of sale. Consult your accountant for CGT planning.
      </div>
      <StatCards T={T} items={[
        {label:'Total cost base',value:fmt(totalCost),color:T.text},
        {label:'Estimated portfolio value',value:fmt(totalValue),color:accent},
        {label:'Unrealised gain',value:fmt(totalGain),color:totalGain>=0?T.green:T.red},
        {label:'Average gain',value:rows.length?fmtPct((totalGain/totalCost)*100):'—',color:T.green},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Cost base',right:true,width:'130px'},{label:'Est. value',right:true,width:'130px'},{label:'Unrealised gain',right:true,width:'140px'},{label:'Gain %',right:true,width:'90px'}]}
        rows={rows.map(r=>[
          r.p.name,
          {v:fmt(r.cost),right:true},
          {v:fmt(r.currentValue),right:true},
          {v:fmt(r.gain),color:r.gain>=0?T.green:T.red,bold:true,right:true},
          {v:r.cost>0?fmtPct((r.gain/r.cost)*100):'—',color:r.gain>=0?T.green:T.red,right:true},
        ])}
      />
    </>
  )
}

// ── PROPERTY OWNERSHIP ────────────────────────────────────────────────────────
const OWNERSHIP_NOTE = 'Ownership is a point-in-time fact, not a period figure — the year selector does not change these numbers. Sold and archived properties stay listed (and flagged) so the register reconciles against your fixed-asset note. "Your share" is your effective shareholding in the company that holds the property, counting stakes held through a holding company.'

// Owner-line for a group header row: the viewer's effective share where one
// can be traced, otherwise the cap table.
function ownershipShareLabel(g, fmtPct) {
  if (g.type === 'personal') return 'Held in your own name'
  if (g.sharePct == null) return ownersLabel(g)
  return `Your share ${fmtPct(g.sharePct, 2)}` + (g.via.length ? ` (via ${g.via.join(' + ')})` : '')
}

// "Rented", "Sold", "Vacant · archived" — the register flags disposals and
// archived rows rather than hiding them.
function ownershipStatusLabel(r) {
  const base = PROPERTY_STATUS_LABELS[r.p.status] || r.p.status || '—'
  return r.archived ? `${base} · archived` : base
}

const OWNERSHIP_TYPE_LABEL = { personal: 'Personal', holding: 'Holding co', operating: 'Company' }

// What a holding company holds, one line: "OpCo 60.00%, OtherCo 25.00%".
function ownershipHoldsLabel(c, fmtPct) {
  if (!c.holds.length) return 'Nothing on the account'
  return c.holds.map(h => `${h.name} ${fmtPct(h.pct, 2)}`).join(', ')
}

function ReportPropertyOwnership({ filtProps, companies, shareholders, selectedCompany, companyIds = NO_COMPANY_IDS, user, T, accent, fmt, fmtPct }) {
  const scopeCompanyId = selectedCompany === 'all' ? null : selectedCompany
  const { groups, otherCompanies, totals } = useMemo(
    () => buildOwnershipRegister({ properties: filtProps, companies, shareholders, user, scopeCompanyId, scopeCompanyIds: companyIds }),
    [filtProps, companies, shareholders, user, scopeCompanyId, companyIds])

  // Property table: a bold company row, then that company's properties
  // indented beneath it — same grouped shape the Full Portfolio P&L uses.
  const propRows = []
  for (const g of groups) {
    propRows.push([
      { v: `${g.name} — ${g.count} ${g.count === 1 ? 'property' : 'properties'}`, bold: true, color: accent },
      { v: ownershipShareLabel(g, fmtPct), color: T.muted },
      '',
      { v: fmt(g.value), bold: true },
    ])
    for (const r of g.properties) {
      const dim = r.sold || r.archived
      propRows.push([
        { v: `    ${r.p.name}`, color: dim ? T.muted : T.text },
        { v: r.p.address || '—', color: T.muted },
        { v: ownershipStatusLabel(r), color: dim ? T.muted : T.text },
        { v: r.value ? fmt(r.value) : '—', color: dim ? T.muted : T.text },
      ])
    }
  }

  return (
    <>
      <div style={{background:T.blue+'18',border:`1px solid ${T.blue}44`,borderRadius:6,padding:'12px 16px',marginBottom:20,fontFamily:SANS,fontSize:FS.sm,color:T.text,lineHeight:1.6}}>
        {OWNERSHIP_NOTE}
      </div>

      <StatCards T={T} items={[
        {label:'Properties',value:String(totals.properties),color:T.text,
         sub: totals.sold || totals.archived
           ? [totals.sold?`${totals.sold} sold`:null, totals.archived?`${totals.archived} archived`:null].filter(Boolean).join(' · ')
           : null},
        {label:'Companies holding property',value:String(totals.companiesWithProperty),color:accent},
        {label:'In your own name',value:String(totals.personallyHeld),color:totals.personallyHeld?T.amber:T.muted,
         sub: totals.personallyHeld ? 'No company on the record' : null},
        {label:'Estimated value',value:fmt(totals.value),color:T.text},
      ]}/>

      {groups.length === 0 && otherCompanies.length === 0 && (
        <EmptyState compact icon="building" title="No properties to show"/>
      )}

      {groups.length > 0 && (
        <>
          <SectionTitle title="Who owns what" T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Owner'},{label:'Type',width:'110px'},{label:'Properties',right:true,width:'100px'},{label:'Owned by'},{label:'Your share',right:true,width:'150px'},{label:'Est. value',right:true,width:'130px'}]}
            rows={groups.map(g=>[
              {v:g.name,bold:true},
              {v:OWNERSHIP_TYPE_LABEL[g.type],color:T.muted},
              {v:String(g.count),right:true},
              {v:ownersLabel(g),color:T.muted},
              {v:g.sharePct==null?'—':fmtPct(g.sharePct,2)+(g.via.length?` via ${g.via.join(' + ')}`:''),color:g.sharePct==null?T.muted:T.text,right:true},
              {v:fmt(g.value),right:true},
            ])}
            totals={['Total','',String(totals.properties),'','',fmt(totals.value)]}
          />

          <SectionTitle title="Every property, by owner" T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Property'},{label:'Address'},{label:'Status',width:'150px'},{label:'Est. value',right:true,width:'130px'}]}
            rows={propRows}
            totals={['Total','','',fmt(totals.value)]}
          />
        </>
      )}

      {otherCompanies.length > 0 && (
        <>
          <SectionTitle title="Companies holding no property directly" T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Company'},{label:'Type',width:'110px'},{label:'Owned by'},{label:'Holds'},{label:'Your share',right:true,width:'150px'}]}
            rows={otherCompanies.map(c=>[
              {v:c.name,bold:true},
              {v:OWNERSHIP_TYPE_LABEL[c.type],color:T.muted},
              {v:ownersLabel(c),color:T.muted},
              {v:ownershipHoldsLabel(c,fmtPct),color:T.muted},
              {v:c.sharePct==null?'—':fmtPct(c.sharePct,2)+(c.via.length?` via ${c.via.join(' + ')}`:''),color:c.sharePct==null?T.muted:T.text,right:true},
            ])}
          />
        </>
      )}
    </>
  )
}

function ReportYieldComparison({ filtProps, filtExp, T, accent, fmt, fmtPct }) {
  const rows = filtProps.map(p => {
    const grossYield = propValue(p)&&p.rent_pcm ? ((p.rent_pcm*12)/propValue(p))*100 : 0
    // Use real expenses for this property over the period — falls back
    // to a 20% rule of thumb when no expense rows exist.
    const realCosts = filtExp.filter(e => e.property_id === p.id).reduce((s,e) => s + (e.amount || 0), 0)
    const annualRent = (p.rent_pcm||0) * 12
    const costsForYield = realCosts > 0 ? realCosts : annualRent * 0.2
    const netYield = propValue(p) ? ((annualRent - costsForYield) / propValue(p)) * 100 : 0
    return { p, grossYield, netYield, costsActual: realCosts > 0 }
  }).sort((a,b)=>b.grossYield-a.grossYield)
  const avg = rows.length ? rows.reduce((s,r)=>s+r.grossYield,0)/rows.length : 0
  return (
    <>
      <StatCards T={T} items={[
        {label:'Average gross yield',value:fmtPct(avg),color:avg>=6?T.green:avg>=4?T.amber:T.red},
        {label:'Best performer',value:rows[0]?.p.name||'—',color:accent},
        {label:'Highest gross yield',value:rows[0]?fmtPct(rows[0].grossYield):'—',color:T.green},
      ]}/>

      {rows.length > 0 && (
        <ChartCard title="Gross yield — ranked" T={T}>
          <RankedBar T={T} accent={accent} fmt={v => `${v.toFixed(1)}%`}
            data={rows.map(r => ({
              label: r.p.name,
              value: r.grossYield,
              color: r.grossYield >= 6 ? T.green : r.grossYield >= 4 ? T.amber : T.red,
            }))}/>
        </ChartCard>
      )}

      <ReportTable T={T} accent={accent}
        headers={[{label:'#',width:'30px'},{label:'Property'},{label:'Monthly rent',right:true,width:'130px'},{label:'Est. value',right:true,width:'130px'},{label:'Gross yield',right:true,width:'110px'},{label:'Est. net yield',right:true,width:'120px'}]}
        rows={rows.map((r,i)=>[
          {v:`${i+1}`,color:T.muted},
          r.p.name,
          {v:fmt(r.p.rent_pcm),right:true},
          {v:fmt(propValue(r.p)),right:true},
          {v:r.grossYield>0?fmtPct(r.grossYield):'—',color:r.grossYield>=6?T.green:r.grossYield>=4?T.amber:T.red,bold:true,right:true},
          {v:r.netYield>0?fmtPct(r.netYield):'—',color:T.muted,right:true},
        ])}
      />
    </>
  )
}

function ReportOccupancy({ filtProps, T, accent, fmt }) {
  const total = filtProps.length
  const o = occupancySummary(filtProps)
  const { occupied, lettable, vacant, rate } = o
  const voidCost = filtProps.filter(p=>p.status==='vacant').reduce((s,p)=>s+(p.rent_pcm||0),0)
  return (
    <>
      <StatCards T={T} items={[
        {label:'Occupancy rate',value:`${rate.toFixed(1)}%`,color:rate>=90?T.green:rate>=70?T.amber:T.red},
        {label:'Occupied',value:`${occupied} of ${lettable}`,color:T.green},
        {label:'Let agreed',value:o.letAgreed,color:T.amber},
        {label:'On rental market',value:o.onMarket,color:T.amber},
        {label:'Vacant',value:vacant,color:T.red},
        {label:'Monthly void cost',value:fmt(voidCost),color:vacant>0?T.red:T.green},
      ]}/>

      {total > 0 && (
        <ChartCard title="Portfolio occupancy" T={T} padding="20px">
          <div style={{display:'flex',gap:24,alignItems:'center',flexWrap:'wrap',justifyContent:'center'}}>
            <DonutChart T={T} accent={accent}
              percent={rate}
              value={`${rate.toFixed(0)}%`}
              sublabel={`${occupied} of ${lettable} lettable`}
              label="OCCUPIED"
              color={rate >= 90 ? T.green : rate >= 70 ? T.amber : T.red}
              size={200}/>
            <div style={{display:'flex',flexDirection:'column',gap:12,fontFamily:mono,fontSize:12,minWidth:160}}>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>Occupied</span>
                <span style={{color:T.green,fontWeight:700}}>{occupied}</span>
              </div>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>Let agreed</span>
                <span style={{color:T.amber,fontWeight:700}}>{o.letAgreed}</span>
              </div>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>On rental market</span>
                <span style={{color:T.amber,fontWeight:700}}>{o.onMarket}</span>
              </div>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>Vacant</span>
                <span style={{color:T.red,fontWeight:700}}>{vacant}</span>
              </div>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>Not lettable</span>
                <span style={{color:T.muted,fontWeight:700}}>{o.notLettable}</span>
              </div>
              <div style={{height:1,background:T.border,margin:'4px 0'}}/>
              <div style={{display:'flex',justifyContent:'space-between',gap:24}}>
                <span style={{color:T.muted}}>Monthly void cost</span>
                <span style={{color:vacant > 0 ? T.red : T.green,fontWeight:700}}>{fmt(voidCost)}</span>
              </div>
            </div>
          </div>
        </ChartCard>
      )}

      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Status',width:'120px'},{label:'Monthly rent',right:true,width:'130px'},{label:'Occupied',width:'100px'}]}
        rows={filtProps.sort((a,b)=>a.status==='vacant'?-1:1).map(p=>[
          p.name,
          {v:PROPERTY_STATUS_LABELS[p.status]||p.status||'unknown',color:!isPropertyLettable(p.status)?T.muted:isPropertyOccupied(p.status)?T.green:T.red},
          {v:fmt(p.rent_pcm),right:true},
          {v:!isPropertyLettable(p.status)?'Not lettable':isPropertyOccupied(p.status)?'Yes':'No',color:!isPropertyLettable(p.status)?T.muted:isPropertyOccupied(p.status)?T.green:T.red},
        ])}
      />
    </>
  )
}

// ── Rent collection data (Stage 4) ────────────────────────────────────────
// One computation shared by the on-screen report, the PDF and the CSV so the
// three can never disagree. Ranges starting before the go-live date use the
// legacy month-count arithmetic and are labelled as such.
function rangeIso(range) {
  const iso = d => d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)
  return { start: iso(range.start), end: iso(range.end) }
}
function rentCollectionData(filtProps, filtRent, range) {
  const { start, end } = rangeIso(range)
  if (start < GO_LIVE) {
    // Expected rent covers the months in the selected range, not a fixed year.
    const nMonths = monthsInRange(range.start, range.end)
    const expected = filtProps.filter(p=>isPropertyEarningRent(p.status)).reduce((s,p)=>s+(p.rent_pcm||0)*nMonths,0)
    const collected = filtRent.filter(r=>r.status==='paid').reduce((s,r)=>s+(r.amount||0),0)
    const lateCollected = filtRent.filter(r=>r.status==='late'||r.status==='partial').reduce((s,r)=>s+(r.amount||0),0)
    const missed = filtRent.filter(r=>r.status==='overdue'||r.status==='missed').length
    const rate = expected>0?((collected+lateCollected)/expected)*100:null
    const rows = filtProps.filter(p=>isPropertyEarningRent(p.status)).map(p => {
      const own = filtRent.filter(r => r.property_id === p.id)
      return { p, name: p.name, expected: (p.rent_pcm||0) * nMonths,
        paid: own.filter(r=>r.status==='paid').reduce((s,r)=>s+(r.amount||0),0),
        late: own.filter(r=>r.status==='late').length,
        missed: own.filter(r=>r.status==='overdue'||r.status==='missed').length }
    }).sort((a,b) => (b.missed+b.late) - (a.missed+a.late))
    return { legacy: true, rate, expected, collected, missed, rows }
  }
  const today = isoToday()   // local (UK) date, not UTC
  const asOf = end < today ? end : today
  const props = filtProps.filter(p => p.status !== 'short_term_let')
  const stlExcluded = filtProps.length - props.length
  const rows = props.map(p => {
    const evals = evaluateProperty(p).filter(e => e.periodStart >= start && e.periodStart <= end)
    const cs = collectionStats(evals, { asOf })
    const ar = arrearsSummary(p)
    return { p, name: p.name, company: p.company?.abbr || p.company?.name || '', due: cs.due, received: cs.received, outstanding: cs.outstanding, excess: cs.excess,
      missed: cs.counts.missed, partPaid: cs.counts.part_paid, dueNow: cs.counts.due, notCollectible: cs.counts.not_collectible,
      needsBackfill: cs.counts.needsBackfill, arrears: ar.balance, rate: cs.rate }
  }).filter(r => r.due > 0 || r.missed || r.needsBackfill || r.notCollectible || r.arrears)
    .sort((a, b) => (b.outstanding - a.outstanding) || (b.missed - a.missed))
  const sum = k => Math.round(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) * 100) / 100
  const due = sum('due'), received = sum('received')
  return {
    legacy: false, start, end, asOf, stlExcluded,
    rate: due > 0 ? Math.round((received / due) * 1000) / 10 : null,
    due, received, outstanding: sum('outstanding'), excess: sum('excess'),
    missed: sum('missed'), notCollectible: sum('notCollectible'), needsBackfill: sum('needsBackfill'), arrears: sum('arrears'), rows,
  }
}

// Every rent period since go-live with its bucket, so the outstanding tile
// can be traced line by line (Rent Tracker investigation, 13 Oct 2026).
const RENT_OUT_KPIS = [['outstanding','Outstanding (live)'],['overdue','Overdue'],['window','In payment window or due today'],['pendingReview','Pending review'],['combined','Outstanding + pending review'],['notYetDue','Not yet due'],['needsInfo','Unverified, needs information']]
// PDF columns: property, period, due, expected, received, unpaid, category, override.
const RENT_OUT_PDF_COLS = [1, 5, 7, 8, 9, 11, 12, 15]
const RENT_OUT_HEADERS = ['Company','Property','Tenant','Tenancy start','Tenancy end','Period start','Period end','Due date','Expected','Received','Receipts','Unpaid','Category','Status','Set by','Override','Override history','Explanation']
function rentOutstandingData(filtProps) {
  const asOf = isoToday()   // local (UK) date, not UTC
  const rows = []
  const totals = { outstanding: 0, overdue: 0, window: 0, pendingReview: 0, combined: 0, notYetDue: 0, needsInfo: 0 }
  const add = (k, v) => { totals[k] = Math.round((totals[k] + (Number(v) || 0)) * 100) / 100 }
  for (const p of filtProps) {
    if (p.status === 'short_term_let') continue
    for (const e of evaluateProperty(p)) {
      if (e.periodStart < GO_LIVE || e.periodStart > asOf) continue
      const b = periodBreakdown(e, asOf)
      // A non-monthly period can owe in more than one bucket (an earlier
      // instalment overdue, a later one still in its window): b.split.
      const parts = b.split || { [b.bucket]: b.owed }
      if (parts.overdue) { add('overdue', parts.overdue); add('outstanding', parts.overdue) }
      for (const k of ['inWindow', 'dueToday']) if (parts[k]) { add('window', parts[k]); add('outstanding', parts[k]) }
      if (b.bucket === 'pendingReview') add('pendingReview', b.owed)
      if (b.bucket === 'notYetDue') add('notYetDue', b.owed)
      // A non-monthly period part way through: instalments still ahead are
      // not yet due, alongside whatever bucket the fallen-due part sits in.
      else if (b.notYetDue > 0) add('notYetDue', b.notYetDue)
      add('needsInfo', b.needsInfo)
      const history = (p.rent_overrides || []).filter(o => o.rent_payment_id === e.id).sort((x, y) => (x.created_at < y.created_at ? -1 : 1))
      rows.push({ company: p.company?.name || '', property: p.name, e, history, ...b })
    }
  }
  totals.combined = Math.round((totals.outstanding + totals.pendingReview) * 100) / 100
  rows.sort((a, b) => a.company.localeCompare(b.company) || a.property.localeCompare(b.property) || a.e.periodStart.localeCompare(b.e.periodStart))
  return { asOf, rows, totals }
}
function rentOutstandingCells(r) {
  const n = v => v == null ? '' : Number(v).toFixed(2)
  const e = r.e
  const t = e.tenancy
  const receipts = (e.allocations || []).map(a => `${n(a.amount)} on ${a.receipt?.received_date || '?'}${a.receipt?.source ? ` (${a.receipt.source})` : ''}`).join('; ')
    || (e.received != null && e.received > 0 ? `${n(e.received)} recorded on the month` : '')
  return [r.company, r.property, t?.tenant_name || (t?.fallback ? 'No tenancy record (property fields)' : t?.needs_confirmation ? 'Tenancy not yet confirmed' : ''), t?.tenancy_start || '', t?.tenancy_end || '',
    e.periodStart, e.periodEnd, e.dueDate || '', n(e.expected), n(e.received), receipts, r.owed ? n(r.owed) : (r.needsInfo ? `${n(r.needsInfo)} unverified` : ''),
    BUCKET_LABEL[r.bucket] || r.bucket, STATE_LABEL[e.state] || e.state, e.override ? 'Manual override' : 'Automatic',
    e.override ? `${STATE_LABEL[e.override.state] || e.override.state}: ${e.override.reason}` : '',
    (r.history || []).map(o => `${String(o.created_at).slice(0, 10)} ${STATE_LABEL[o.state] || (o.state === 'clear' ? 'Removed' : o.state)}: ${o.reason}`).join(' | '),
    [e.infoReason, ...e.reasons].filter(Boolean).join(' · ')]
}
function ReportRentOutstanding({ filtProps, T, accent, fmt }) {
  const d = rentOutstandingData(filtProps)
  const shown = d.rows.filter(r => r.owed > 0 || r.needsInfo > 0 || r.bucket === 'needsBackfill' || r.bucket === 'duplicate')
  return (
    <>
      <StatCards T={T} items={RENT_OUT_KPIS.map(([k, l]) => ({ label: l, value: fmt(d.totals[k]), color: k === 'overdue' && d.totals[k] > 0 ? T.red : k === 'pendingReview' && d.totals[k] > 0 ? T.blue : T.text }))}/>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,margin:'-6px 0 14px',lineHeight:1.6}}>
        Outstanding is overdue rent plus rent still inside its payment window. Pending review is set aside for a decision and is not a write-off; the combined figure keeps it in view. Not yet due, duplicate placeholders and paid periods with a missing or unverified amount are listed so nothing drops out. The export carries every period since 1 January 2026.
      </div>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Period'},{label:'Due'},{label:'Expected',right:true},{label:'Received',right:true},{label:'Unpaid',right:true},{label:'Category'},{label:'Why'}]}
        rows={shown.map(r=>[r.property, `${r.e.periodStart} → ${r.e.periodEnd}`, r.e.dueDate||'—', {v:r.e.expected==null?'—':fmt(r.e.expected),right:true}, {v:r.e.received==null?'—':fmt(r.e.received),right:true},
          {v:r.owed?fmt(r.owed):r.needsInfo?`${fmt(r.needsInfo)}?`:'—',right:true,color:r.bucket==='overdue'?T.red:T.text}, BUCKET_LABEL[r.bucket], (r.e.override?.reason || r.e.infoReason || r.e.reasons[0] || '').slice(0,120)])}
      />
    </>
  )
}

// Paid months with no amount since go-live: the work-through list for the
// backfill (decision 2 of 2 Sep 2026).
function rentBackfillRows(filtProps) {
  const out = []
  for (const p of filtProps) {
    if (p.status === 'short_term_let') continue
    for (const e of evaluateProperty(p)) {
      if (e.needsBackfill) out.push({ company: p.company?.name || '', property: p.name, month: e.monthLabel || `${e.month}/${e.year}`, period: `${e.periodStart} → ${e.periodEnd}`, status: e.legacyStatus, expected: e.expected })
    }
  }
  return out.sort((a, b) => a.company.localeCompare(b.company) || a.property.localeCompare(b.property) || a.period.localeCompare(b.period))
}

function ReportRentCollection({ filtProps, filtRent, range, T, accent, fmt }) {
  const d = rentCollectionData(filtProps, filtRent, range)
  if (d.legacy) {
    return (
      <>
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:10}}>Legacy data: periods before 1 January 2026 use the older month-count method (late and part payments count as collected; contract rent × 12 as the expectation).</div>
        <StatCards T={T} items={[
          {label:'Collection rate (legacy)',value:d.rate==null?'—':`${d.rate.toFixed(1)}%`,color:d.rate==null?T.muted:d.rate>=95?T.green:d.rate>=85?T.amber:T.red},
          {label:'Expected income',value:fmt(d.expected),color:T.text},
          {label:'Collected on time',value:fmt(d.collected),color:T.green},
          {label:'Missed payments',value:d.missed,color:d.missed>0?T.red:T.green},
        ]}/>
        <ReportTable T={T} accent={accent}
          headers={[{label:'Property'},{label:'Expected',right:true,width:'120px'},{label:'Collected',right:true,width:'120px'},{label:'Late',right:true,width:'70px'},{label:'Missed',right:true,width:'70px'}]}
          rows={d.rows.map(r=>[r.name,{v:fmt(r.expected),right:true},{v:fmt(r.paid),color:T.green,right:true},{v:r.late||'—',color:r.late>0?T.amber:T.muted,right:true},{v:r.missed||'—',color:r.missed>0?T.red:T.muted,right:true,bold:r.missed>0}])}
        />
      </>
    )
  }
  return (
    <>
      <StatCards T={T} items={[
        {label:'Collection rate',value:d.rate==null?'—':`${d.rate}%`,color:d.rate==null?T.muted:d.rate>=95?T.green:d.rate>=85?T.amber:T.red},
        {label:'Collectible rent due',value:fmt(d.due),color:T.text},
        {label:'Current rent received',value:fmt(d.received),color:T.green},
        {label:'Current rent outstanding',value:fmt(d.outstanding),color:d.outstanding>0?T.red:T.green},
      ]}/>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,margin:'-6px 0 14px',lineHeight:1.6}}>
        Current rent received ÷ collectible rent due to {d.asOf}. Only tenancy-covered periods whose due date has been reached count; vacant, refurbishment and non-chargeable periods are excluded ({d.notCollectible} this period).
        {d.stlExcluded>0 && ` ${d.stlExcluded} short-term-let ${d.stlExcluded===1?'property is':'properties are'} reported under Short-Term Let Income.`}
        {d.needsBackfill>0 && ` ${d.needsBackfill} paid ${d.needsBackfill===1?'month has':'months have'} no amount and are excluded until backfilled.`}
        {d.excess>0 && ` Overpayments of ${fmt(d.excess)} are shown separately and never lift the rate above 100%.`}
        {` Historic arrears (${fmt(d.arrears)}) are tracked separately and do not affect the rate.`}
      </div>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Due',right:true,width:'100px'},{label:'Received',right:true,width:'100px'},{label:'Outstanding',right:true,width:'110px'},{label:'Missed',right:true,width:'70px'},{label:'Not coll.',right:true,width:'80px'},{label:'Arrears',right:true,width:'100px'}]}
        rows={d.rows.map(r=>[
          r.name,
          {v:fmt(r.due),right:true},
          {v:fmt(r.received),color:T.green,right:true},
          {v:r.outstanding>0?fmt(r.outstanding):'—',color:r.outstanding>0?T.red:T.muted,right:true,bold:r.outstanding>0},
          {v:r.missed||'—',color:r.missed>0?T.red:T.muted,right:true},
          {v:r.notCollectible||'—',color:T.muted,right:true},
          {v:r.arrears>0?fmt(r.arrears):'—',color:r.arrears>0?T.amber:T.muted,right:true},
        ])}
        totals={['Total',fmt(d.due),fmt(d.received),fmt(d.outstanding),String(d.missed),String(d.notCollectible),fmt(d.arrears)]}
      />
      {d.rows.length===0&&<div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'20px 0'}}>No collectible rent in this period. Record tenancies and receipts in the property Rent and Tenancy tabs to populate this report.</div>}
    </>
  )
}

// ── AGENT WEEKLY REPORT ──────────────────────────────────────────────────────
// The report a letting agent gets by email every Monday (agent-weekly-report
// edge function); the PDF button downloads the identical document.
function agentsWithProperties(props, agents) {
  return (agents || []).map(a => ({ ...a, count: props.filter(p => managedByAgent(p, a)).length }))
    .filter(a => a.count > 0).sort((a, b) => b.count - a.count)
}
function agentReportModel(props, agents, agentId, companies = [], companySettings = {}, stl = null, notes = null, prev = null) {
  const list = agentsWithProperties(props || [], agents)
  const agent = list.find(a => a.id === agentId) || list[0]
  const cos = (companies || []).map(c => ({ ...c, logo_url: companySettings?.[c.id]?.logo_url || null }))
  return agent ? buildAgentReport(props, { agent, companies: cos, stl, includeNotes: AGENT_REPORT_INCLUDE_NOTES, notesByProperty: notes, previous: prev?.[agent.id] || null }) : null
}
function agentReportCsv(model) {
  const rows = [['Company', 'Property', 'Status', 'Rent pcm', 'Due', ...model.months.map(m => `${m.label} ${model.year}`), 'Paid', 'Due', 'Missed', 'N/C', `Received ${model.year}`, 'Owed', 'Older arrears',
    ...model.recentMonths.flatMap(m => [`${m.label} ${m.year} due`, `${m.label} ${m.year} collected`, `${m.label} ${m.year} shortfall`]),
    'Tenancy since', `Shortfall ${model.year}`, 'Shortfall this tenancy']]
  for (const l of model.lines) {
    rows.push([l.company, l.name, l.letLabel, l.rent || '', l.dueDay || '',
      ...l.months.map(m => m.future || !m.state ? '' : `${RENT_LABEL[m.state] || '-'}${m.received > 0 ? ` ${m.received}` : ''}`),
      l.counts.paid, l.counts.due, l.counts.missed, l.counts.nc, l.received, l.owed || '', l.arrears || '',
      ...l.recent.flatMap(r => [r.due, r.collected, r.shortfall]),
      l.tenancyStart || '', l.shortfallYear, l.shortfallTenancy ?? ''])
  }
  return rows
}

// The PDF's month tiles, on screen.
function AgentMonthTiles({ months, T }) {
  const pair = st => ({ paid: [T.green, T.green + '1f'], due: [T.amber, T.amber + '1f'], part_paid: [T.amber, T.amber + '1f'], missed: [T.red, T.red + '1f'], stl: [T.purple || T.blue, (T.purple || T.blue) + '1f'], not_collectible: [T.muted, T.muted + '14'], legacy: [T.muted, T.muted + '14'] }[st])
  return (
    <div style={{display:'flex',flexWrap:'wrap',gap:3,marginTop:6}}>
      {months.map(m => {
        const c = !m.future && pair(m.state)
        return (
          <span key={m.month} title={m.future ? 'future' : (RENT_LABEL[m.state] || 'no rent row')}
            style={{width:38,height:24,borderRadius:4,display:'inline-flex',alignItems:'center',justifyContent:'center',position:'relative',
              fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:c ? c[0] : T.faint,
              background:m.future ? `repeating-linear-gradient(135deg, ${T.border} 0 4px, transparent 4px 8px)` : m.state==='not_collectible' ? `repeating-linear-gradient(135deg, ${T.muted}22 0 4px, ${c[1]} 4px 8px)` : c ? c[1] : 'transparent',
              border:m.current ? `2px solid ${T.gold}` : m.future ? `1px dashed ${T.border}` : `1px solid ${c ? c[0] + '55' : T.border}`}}>
            {m.label}
            {m.needsBackfill && <span style={{position:'absolute',top:2,right:2,width:5,height:5,borderRadius:'50%',background:T.amber}}/>}
          </span>
        )
      })}
    </div>
  )
}

function ReportAgentWeekly({ filtProps, agents, companies, companySettings, reportAgentId, setReportAgentId, agentStl, agentNotes, agentPrev, user, T, fmt }) {
  const list = useMemo(() => agentsWithProperties(filtProps, agents), [filtProps, agents])
  const model = useMemo(() => agentReportModel(filtProps, agents, reportAgentId, companies, companySettings, agentStl, agentNotes, agentPrev), [filtProps, agents, reportAgentId, companies, companySettings, agentStl, agentNotes, agentPrev])
  if (!model) return <EmptyState compact icon="users" title="No letting agent linked" body="No letting agent is linked to these properties. Set the managing agent on each property to use this report."/>
  const s = model.summary
  const countColor = { paid: T.green, due: T.amber, missed: T.red, nc: T.faint, backfill: T.amber }
  return (
    <>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:16,flexWrap:'wrap'}}>
        <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>Letting agent</span>
        <select value={model.agent.id} onChange={e=>setReportAgentId(e.target.value)}
          style={{fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'6px 10px'}}>
          {list.map(a=><option key={a.id} value={a.id}>{a.name} ({a.count})</option>)}
        </select>
        <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>Rent tracker for {model.year}, position at {model.asOf}. The PDF is the one the agent gets by email.</span>
      </div>
      <StatCards T={T} items={[
        {label:`Due ${model.year} so far`,value:fmt(s.yearDue),sub:`${fmt(s.yearCollected)} collected`,color:T.text},
        {label:'Collected %',value:s.yearRate==null?'—':`${Math.round(s.yearRate)}%`,color:s.yearRate==null?T.muted:s.yearRate>=95?T.green:s.yearRate>=85?T.amber:T.red},
        {label:'Rent owed',value:fmt(s.shortfallYear+s.arrears),sub:`${s.owingCount} ${s.owingCount===1?'property':'properties'}, ${s.missedMonths} missed months`,color:s.shortfallYear+s.arrears>0?T.red:T.green},
        {label:'Not let',value:`${s.notLetUnits} of ${s.units}`,sub:`${fmt(s.emptyCost)}/mo empty and ready to let`,color:s.notLetUnits>0?T.amber:T.green},
      ]}/>
      <ReportSnapshots model={model} user={user} T={T}/>
      {model.byCompany.map(g => (
        <div key={g.companyId || g.company} style={{marginBottom:20}}>
          <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',background:T.card,border:`1px solid ${T.border}`,borderRadius:'12px 12px 0 0',padding:'12px 16px'}}>
            <div style={{width:3,height:20,background:g.color||T.gold,borderRadius:2}}/>
            {g.logoUrl && <img src={g.logoUrl} alt="" style={{height:26,maxWidth:80,objectFit:'contain'}}/>}
            <span style={{fontSize:15,fontWeight:700,color:T.text}}>{g.company}</span>
            <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>{plural(g.cards.length,'property','properties')}</span>
            <span style={{marginLeft:'auto',display:'flex',gap:14,flexWrap:'wrap',alignItems:'center'}}>
              {[['paid','paid'],['due','due'],['missed','missed'],['nc','not collectible'],['backfill','need amount']].filter(([k])=>g.counts[k]>0).map(([k,l])=>(
                <span key={k} style={{fontFamily:mono,fontSize:11,fontWeight:600,color:countColor[k]}}>{g.counts[k]} {l}</span>
              ))}
              <span style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.goldText}}>{fmt(g.received)}</span>
              {g.owed>0 && <span style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.red}}>{fmt(g.owed)} owed</span>}
            </span>
          </div>
          <div style={{border:`1px solid ${T.border}`,borderTop:'none',borderRadius:'0 0 12px 12px',overflow:'hidden'}}>
            <div style={{display:'grid',gridTemplateColumns:`140px repeat(${g.recent.length},1fr)`,gap:6,padding:'10px 16px',background:T.bg,borderBottom:`1px solid ${T.border}`,fontFamily:mono,fontSize:11,overflowX:'auto'}}>
              <span style={{color:T.muted,fontSize:FS.xs,textTransform:'uppercase',letterSpacing:'0.1em'}}>Last 4 months</span>
              {g.recent.map(r => <span key={r.month} style={{color:T.muted,textAlign:'right'}}>{r.label} {r.year}</span>)}
              {[['Rent due','due',T.text],['Collected','collected',T.green],['Still in window','stillDue',T.amber],['Shortfall','shortfall',T.red]].map(([l,k,col]) => (
                <Fragment key={k}>
                  <span style={{color:col,fontWeight:600}}>{l}</span>
                  {g.recent.map(r => <span key={r.month} style={{textAlign:'right',color:(k==='shortfall'||k==='stillDue')&&!(r[k]>0)?T.muted:col,fontWeight:(k==='shortfall'||k==='stillDue')&&r[k]>0?700:400}}>{(k==='shortfall'||k==='stillDue')&&!(r[k]>0)?'—':fmt(r[k])}</span>)}
                </Fragment>
              ))}
            </div>
            {g.groups.map(gr => (
              <div key={gr.key}>
                {gr.building && (
                  <div style={{padding:'8px 16px',background:T.bg,borderBottom:`1px solid ${T.border}`,fontFamily:mono,fontSize:11,display:'flex',gap:10,flexWrap:'wrap'}}>
                    <b style={{color:T.text}}>{gr.name}</b><span style={{color:T.muted}}>· {plural(gr.cards.length,'unit')} · {fmt(gr.rent)}/mo</span>
                    <span style={{marginLeft:'auto',display:'flex',gap:10}}>
                      {gr.missed>0&&<span style={{color:T.red,fontWeight:700}}>{gr.missed} missed</span>}
                      {gr.due>0&&<span style={{color:T.amber,fontWeight:700}}>{gr.due} due</span>}
                      <span style={{color:T.goldText,fontWeight:700}}>{fmt(gr.received)}</span>
                    </span>
                  </div>
                )}
                {gr.cards.map(c => (
                  <div key={c.id} style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap',padding:`12px 16px 12px ${gr.building?28:16}px`,borderBottom:`1px solid ${T.border}`,background:T.card}}>
                    <div style={{minWidth:200}}>
                      <div style={{fontSize:13,fontWeight:600,color:T.text}}>{gr.building ? (c.name.split(',')[0].trim() || c.name) : c.name}</div>
                      <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>{fmt(c.rent)}/mo · Due {c.dueDay || '-'}</div>
                      <AgentMonthTiles months={c.months} T={T}/>
                      {!c.stl && (
                        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginTop:6,fontFamily:mono,fontSize:FS.xs}}>
                          {c.recent.map(r => (
                            <span key={`${r.year}-${r.month}`} style={{padding:'3px 8px',borderRadius:4,background:(r.shortfall>0?T.red:r.stillDue>0?T.amber:T.green)+'14',color:T.text}}>
                              {r.label} {r.due>0 ? `${fmt(r.collected)} of ${fmt(r.due)}${r.assumed?'*':''}` : 'nothing due'}
                              {r.shortfall>0 && <b style={{color:T.red,marginLeft:6}}>-{fmt(r.shortfall)}</b>}
                              {r.stillDue>0 && <b style={{color:T.amber,marginLeft:6}}>due</b>}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:5}}>
                      <span style={{fontFamily:mono,fontSize:11,fontWeight:600,color:c.let?T.green:T.amber}}>● {c.letLabel}</span>
                      <span style={{display:'flex',gap:8,fontFamily:SANS,fontSize:FS.sm}}>
                        {[['paid','paid'],['due','due'],['missed','missed'],['nc','n/c']].map(([k,l])=><span key={k} style={{color:c.counts[k]>0?countColor[k]:T.faint}}>{c.counts[k]} {l}</span>)}
                      </span>
                      <span style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.goldText}}>{fmt(c.received)}</span>
                      {c.shortfallYear>0 && <span style={{fontFamily:mono,fontSize:FS.xs,fontWeight:700,color:T.red}}>{fmt(c.shortfallYear)} short in {model.year}</span>}
                      {c.shortfallTenancy>0 && <span style={{fontFamily:mono,fontSize:FS.xs,fontWeight:700,color:T.red}}>{fmt(c.shortfallTenancy)} this tenancy</span>}
                      {c.let && !c.stl && <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>{c.tenancyStart ? `Tenancy since ${c.tenancyStart}` : 'Tenancy start not recorded'}</span>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

function ReportRentBackfill({ filtProps, T, accent }) {
  const rows = rentBackfillRows(filtProps)
  return (
    <>
      <StatCards T={T} items={[
        {label:'Months needing an amount',value:rows.length,color:rows.length>0?T.amber:T.green},
        {label:'Properties affected',value:new Set(rows.map(r=>r.property)).size,color:T.text},
      ]}/>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,margin:'-6px 0 14px',lineHeight:1.6}}>
        These months are marked paid but carry no amount, so they stay Green on the tracker and are left out of the value-based collection rate until the amount is entered. Record the money as a receipt on the property Rent tab (or set the amount in the Day Tracker) to clear each one.
      </div>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Company'},{label:'Property'},{label:'Month'},{label:'Period'},{label:'Expected',right:true,width:'100px'}]}
        rows={rows.map(r=>[r.company,r.property,r.month,r.period,{v:r.expected!=null?`£${Number(r.expected).toLocaleString('en-GB',{minimumFractionDigits:2})}`:'—',right:true}])}
      />
      {rows.length===0&&<div style={{fontFamily:SANS,fontSize:FS.base,color:T.green,padding:'20px 0'}}>Nothing to backfill: every paid month since 1 January 2026 has an amount.</div>}
    </>
  )
}

function ReportCashFlow({ filtProps, filtRent, filtExp, range, year, yearType, T, accent, fmt }) {
  const months = periodMonths(year, yearType, range)
  if (months.length > MAX_GRID_MONTHS) return <GridTooWide T={T}/>
  // Rent received and expenses per month column — same builder as the
  // PDF/CSV, so its totals match the P&L and the income schedule.
  const d = buildCashFlow({ properties: filtProps, payments: filtRent, receipts: propertyReceipts(filtProps), expenses: filtExp, months, basis: yearType })
  const mData = d.rows.map(r => ({ ...r, label: monthLabel(r.m, r.y, yearType) }))
  const totalRent = d.totals.rent
  const totalExp = d.totals.exp
  return (
    <>
      <StatCards T={T} items={[
        {label:'Total income',value:fmt(totalRent),color:T.green},
        {label:'Total outgoings',value:fmt(totalExp),color:T.red},
        {label:'Net cash flow',value:fmt(totalRent-totalExp),color:(totalRent-totalExp)>=0?T.green:T.red},
      ]}/>
      {d.noRentRecorded && <NoRentNote T={T}/>}
      <TaxMonthNote T={T} yearType={yearType}/>

      <ChartCard title="Net cash flow by month" T={T}>
        <AreaChart T={T} accent={accent} fmt={fmtCompact}
          data={mData.map(m => ({ label: m.label, value: m.net }))}/>
      </ChartCard>

      <ReportTable T={T} accent={accent}
        headers={[{label:'Month',width:'80px'},{label:'Rent income',right:true,width:'140px'},{label:'Expenses',right:true,width:'140px'},{label:'Net cash flow',right:true,width:'140px'}]}
        rows={mData.map(m=>[
          {v:m.label,color:T.muted},
          {v:fmt(m.rent),color:T.green,right:true},
          {v:fmt(m.exp),color:T.red,right:true},
          {v:fmt(m.net),color:m.net>=0?T.green:T.red,bold:true,right:true},
        ])}
        totals={['Total',{v:fmt(totalRent),color:T.green},{v:fmt(totalExp),color:T.red},{v:fmt(totalRent-totalExp),color:(totalRent-totalExp)>=0?T.green:T.red}]}
      />
    </>
  )
}

function ReportEquity({ filtProps, T, accent, fmt, fmtPct }) {
  const rows = filtProps.map(p => ({
    p,
    value: propValue(p),
    debt: p.mortgage_amount||0,
    equity: propValue(p)-(p.mortgage_amount||0),
    ltv: propValue(p) ? ((p.mortgage_amount||0)/propValue(p))*100 : 0,
  })).sort((a,b)=>b.equity-a.equity)
  const totals = rows.reduce((s,r)=>({value:s.value+r.value,debt:s.debt+r.debt,equity:s.equity+r.equity}),{value:0,debt:0,equity:0})
  return (
    <>
      <StatCards T={T} items={[
        {label:'Portfolio value',value:fmt(totals.value),color:accent},
        {label:'Total debt',value:fmt(totals.debt),color:T.amber},
        {label:'Total equity',value:fmt(totals.equity),color:T.green},
        {label:'Portfolio LTV',value:totals.value>0?fmtPct((totals.debt/totals.value)*100):'—',color:totals.debt/totals.value<0.75?T.green:T.amber},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Est. value',right:true,width:'130px'},{label:'Mortgage',right:true,width:'130px'},{label:'Equity',right:true,width:'130px'},{label:'LTV',right:true,width:'90px'}]}
        rows={rows.map(r=>[
          r.p.name,
          {v:fmt(r.value),right:true},
          {v:fmt(r.debt),color:T.amber,right:true},
          {v:fmt(r.equity),color:r.equity>=0?T.green:T.red,bold:true,right:true},
          {v:r.ltv>0?fmtPct(r.ltv):'—',color:r.ltv<75?T.green:r.ltv<85?T.amber:T.red,right:true},
        ])}
      />
    </>
  )
}

const mortgageOpts = x => ({ products: x?.mortgageProducts || [], indices: x?.mortgageIndices || [] })

function ReportMortgagePortfolio({ filtProps, lending, T, accent, fmt, fmtPct }) {
  // One row per loan from the mortgage tracker, then any property mortgage
  // not yet on a loan. Sorted by when the fixed rate ends; the same model
  // feeds the PDF and CSV.
  const d = buildMortgagePortfolio(filtProps, mortgageOpts(lending))
  const statusColor = s => s === 'green' ? T.green : s === 'amber' ? T.amber : s === 'red' ? T.red : T.muted
  const est = (r, k) => (r.unconfirmed?.includes(k) ? ' (est.)' : '')
  const open = r => { if (r.productId) window.location.hash = `#/mortgages/${r.productId}` }
  return (
    <>
      <StatCards T={T} items={[
        {label:'Total debt',value:fmt(d.totals.loan),color:T.amber},
        {label:'Monthly payments',value:fmt(d.totals.monthly),color:T.text},
        {label:'Yearly payments',value:fmt(d.totals.monthly*12),color:T.text},
        {label:'Loans',value:d.rows.length,color:T.text},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Loan'},{label:'Lender',width:'110px'},{label:'Balance',right:true,width:'120px'},{label:'Rate',right:true,width:'80px'},{label:'Type',width:'130px'},{label:'Fixed until',width:'110px'},{label:'Months',right:true,width:'70px'},{label:'ERC today',right:true,width:'90px'},{label:'Reverts to',width:'130px'},{label:'Est. after fix',right:true,width:'110px'},{label:'Fees added',right:true,width:'100px'},{label:'Monthly',right:true,width:'100px'},{label:'Yearly',right:true,width:'110px'}]}
        rows={d.rows.map(r=>[
          r.productId ? {v:<a href={`#/mortgages/${r.productId}`} onClick={e=>{e.preventDefault();open(r)}} style={{color:accent,textDecoration:'none'}}>{r.name}</a>} : r.name,
          r.lender||'—',
          {v:<>{fmt(r.loan)+est(r,'current_balance')}{r.balanceAsOf&&<div style={{fontSize:FS.xs,color:T.muted}}>as of {r.balanceAsOf}</div>}</>,right:true},
          {v:r.rate?fmtPct(r.rate*100)+est(r,'initial_rate'):'—',right:true},
          [r.rateType,r.type].filter(Boolean).join(', '),
          {v:(r.fixedUntil||'—')+est(r,'fixed_until'),color:statusColor(r.status)},
          {v:r.monthsLeft!=null&&r.monthsLeft>=0?String(r.monthsLeft):'—',color:statusColor(r.status),right:true},
          {v:r.erc?`${r.erc.percent}%`:'—',right:true,color:r.erc?T.amber:T.muted},
          r.revertsTo||'—',
          {v:r.paymentAfter!=null?fmt(r.paymentAfter):'—',right:true},
          {v:r.feesAdded?fmt(r.feesAdded):'—',right:true},
          {v:r.monthlyKnown?fmt(r.monthly):'—',color:T.amber,right:true},
          {v:r.monthlyKnown?fmt(r.monthly*12):'—',right:true},
        ])}
        totals={['Total','',fmt(d.totals.loan),'','','','','','',fmt(d.totals.paymentAfter),fmt(d.totals.feesAdded),fmt(d.totals.monthly),fmt(d.totals.monthly*12)]}
      />
      {d.unlinked > 0 && <PointInTimeNote T={T}>{d.unlinked} mortgaged {d.unlinked===1?'property is':'properties are'} not on a loan in the mortgage tracker yet, so lender, fixed-rate and ERC details are blank for {d.unlinked===1?'it':'them'}. Add them on the Mortgages page.</PointInTimeNote>}
      <PointInTimeNote T={T}>(est.) marks a figure not yet confirmed by an offer or statement. Payments after the fix are estimates from the index rates recorded on the Mortgages page.</PointInTimeNote>
    </>
  )
}

// Insurance premiums / External loans: the same models feed the screen, the
// PDF and the CSV.
function insurancePremiumsModel(x) {
  return buildInsurancePremiums(x?.policies || [], { typeLabel: policyTypeLabel, companies: x?.companies || [] })
}
function externalLoansModel(x) {
  return buildExternalLoansReport(x?.loans || [], { companies: x?.companies || [], properties: x?.properties || [] })
}

function LendingGate({ lending, what, T, children }) {
  if (lending?.lendingStatus === 'error') return (
    <div role="alert" style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',background:T.red+'18',border:`1px solid ${T.red}44`,borderRadius:6,padding:'10px 16px'}}>
      <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.red,flex:1}}>Couldn't load {what}. Nothing is shown rather than an incomplete report.</span>
      <button onClick={lending.retryLending} style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,padding:'5px 14px',borderRadius:6,border:`1px solid ${T.red}`,background:'transparent',color:T.red,cursor:'pointer'}}>Retry</button>
    </div>
  )
  if (lending?.lendingStatus !== 'ready') return <div style={{display:'grid',gap:16}}><SkeletonTiles count={4}/><SkeletonRows rows={6}/></div>
  return children
}

function PointInTimeNote({ T, children }) {
  return <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.6,marginTop:14,maxWidth:920}}>{children}</div>
}

function ReportInsurancePremiums({ lending, companies, T, accent, fmt }) {
  const d = buildInsurancePremiums(lending?.policies || [], { typeLabel: policyTypeLabel, companies })
  const statusColor = r => r.status === 'expired' ? T.red : r.status === 'not_started' ? T.muted : (r.days != null && r.days <= INSURANCE_SOON_DAYS ? T.amber : T.green)
  return (
    <LendingGate lending={lending} what="insurance policies" T={T}>
      <StatCards T={T} items={[
        {label:'Annual premium in force',value:fmt(d.totals.inForce),color:accent},
        {label:'Policies in force',value:d.totals.inForceCount,color:T.text},
        {label:`Expiring within ${INSURANCE_SOON_DAYS} days`,value:d.expiringSoon,color:d.expiringSoon>0?T.amber:T.text},
        {label:'Expired on file',value:d.expired,color:T.text},
      ]}/>
      {d.rows.length === 0
        ? <EmptyState icon="shield-check" title="No insurance policies recorded" body="Policies added on the Insurance page appear here."/>
        : <>
          {d.byCompany.length > 1 && <>
            <SectionTitle title="Annual premium in force by company" T={T}/>
            <ReportTable T={T} accent={accent}
              headers={[{label:'Company'},{label:'Policies in force',right:true,width:'160px'},{label:'Annual premium',right:true,width:'160px'}]}
              rows={d.byCompany.map(g=>[g.company,{v:String(g.count),right:true},{v:fmt(g.total),bold:true,right:true}])}
              totals={['Total',String(d.totals.inForceCount),fmt(d.totals.inForce)]}/>
            <SectionTitle title="Policies" T={T}/>
          </>}
          <ReportTable T={T} accent={accent}
            headers={[{label:'Policy'},{label:'Type',width:'140px'},{label:'Company',width:'150px'},{label:'Provider',width:'130px'},{label:'Covers'},{label:'Expiry',width:'110px'},{label:'Status',width:'110px'},{label:'Annual premium',right:true,width:'130px'}]}
            rows={d.rows.map(r=>[
              r.name||'—', r.type, r.company||'—', r.provider||'—', r.covers, r.expiry||'—',
              {v:r.statusLabel,color:statusColor(r)},
              {v:fmt(r.premium),color:r.inForce?T.text:T.muted,right:true},
            ])}
            totals={['Total in force','','','','','','',fmt(d.totals.inForce)]}/>
        </>}
      <PointInTimeNote T={T}>As at {d.asOf}. {INSURANCE_PREMIUMS_NOTE}</PointInTimeNote>
    </LendingGate>
  )
}

function ReportExternalLoans({ lending, companies, T, accent, fmt, fmtPct }) {
  const d = buildExternalLoansReport(lending?.loans || [], { companies, properties: lending?.properties || [] })
  const t = d.summary
  return (
    <LendingGate lending={lending} what="external loans" T={T}>
      <StatCards T={T} items={[
        {label:'Capital outstanding',value:fmt(t.outstanding),color:T.amber},
        {label:'Monthly payments',value:fmt(t.monthlyOutgoing),color:T.text},
        {label:'Loans running',value:t.active,color:T.text},
        {label:'Overdue',value:t.overdueCount?`${t.overdueCount} · ${fmt(t.overdueAmount)}`:'None',color:t.overdueCount?T.red:T.green},
      ]}/>
      {d.rows.length === 0
        ? <EmptyState icon="landmark" title="No external loans recorded" body="Loans added on the External Loans page appear here."/>
        : <ReportTable T={T} accent={accent}
            headers={[{label:'Lender'},{label:'Company',width:'150px'},{label:'Borrowed',right:true,width:'110px'},{label:'Rate',right:true,width:'70px'},{label:'Repayment',width:'120px'},{label:'Monthly',right:true,width:'100px'},{label:'Paid so far',right:true,width:'110px'},{label:'Outstanding',right:true,width:'120px'},{label:'Next due',width:'110px'},{label:'Status',width:'90px'}]}
            rows={d.rows.map(r=>[
              r.property ? `${r.lender} · ${r.property}` : r.lender,
              r.company||'—',
              {v:fmt(r.borrowed),right:true},
              {v:fmtPct(r.rate,2),right:true},
              r.repayment,
              {v:r.monthly==null?'—':fmt(r.monthly),right:true},
              {v:fmt(r.paidToDate),right:true},
              {v:fmt(r.outstanding),color:T.amber,bold:true,right:true},
              r.nextDue||'—',
              {v:r.statusLabel,color:r.status==='overdue'?T.red:r.status==='repaid'?T.muted:T.green},
            ])}
            totals={['Total (running loans)','',fmt(t.borrowed),'','',fmt(t.monthlyOutgoing),'',fmt(t.outstanding),'','']}/>}
      <PointInTimeNote T={T}>As at {d.asOf}. {EXTERNAL_LOANS_NOTE}</PointInTimeNote>
    </LendingGate>
  )
}

function ReportArrears({ filtProps, T, accent, fmt }) {
  // Arrears from the rent tracker (overdue rent since go-live + historic
  // arrears), not the hand-typed properties.arrears figure.
  const d = buildArrearsReport(filtProps)
  const rows = d.rows
  const total = d.totals.total
  return (
    <>
      <StatCards T={T} items={[
        {label:'Properties with arrears',value:d.inArrears,color:d.inArrears>0?T.red:T.green},
        {label:'Total arrears',value:fmt(total),color:total>0?T.red:T.green},
        {label:'Clear properties',value:d.clear,color:T.green},
      ]}/>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,margin:'-6px 0 14px',lineHeight:1.6}}>
        From the rent tracker at {d.asOf}: overdue rent since 1 January 2026 plus historic arrears balances.
        {d.manualDiffers>0 && ` ${d.manualDiffers} ${d.manualDiffers===1?'property has':'properties have'} a hand-entered arrears figure that differs from the tracker; it is shown as a note only.`}
      </div>
      {rows.length===0
        ? <div style={{background:T.green+'18',border:`1px solid ${T.green}44`,borderRadius:8,padding:'24px 20px',textAlign:'center',fontFamily:SANS,fontSize:FS.base,color:T.green}}>No arrears in the rent tracker — all clear.</div>
        : <ReportTable T={T} accent={accent}
            headers={[{label:'Property'},{label:'Overdue rent',right:true,width:'130px'},{label:'Historic arrears',right:true,width:'130px'},{label:'Total arrears',right:true,width:'130px'},{label:'Monthly rent',right:true,width:'120px'},{label:'Note',width:'200px'}]}
            rows={rows.map(r=>[
              r.name,
              {v:fmt(r.overdue),right:true,color:r.overdue>0?T.red:T.muted},
              {v:fmt(r.historic),right:true,color:r.historic>0?T.amber:T.muted},
              {v:fmt(r.total),color:r.total>0?T.red:T.green,bold:true,right:true},
              {v:fmt(r.rent),right:true},
              {v:r.manualDiffers?`Manual figure ${fmt(r.manual)} (differs)`:(r.total>0?'Overdue':'—'),color:r.manualDiffers?T.amber:T.muted},
            ])}
            totals={['Total',fmt(d.totals.overdue),fmt(d.totals.historic),fmt(total),'','']}
          />
      }
    </>
  )
}

function ReportCompliance({ filtComp, T, accent }) {
  // Latest certificate per property and type, judged like the Compliance
  // page — superseded certificates are not listed.
  const d = buildComplianceReport(filtComp)
  const rows = d.rows
  const expired = rows.filter(r=>r.status==='expired')
  const expiring = rows.filter(r=>r.status==='expiring')
  const statusColor = { expired:T.red, expiring:T.amber, valid:T.green, held:T.green, 'no-date':T.muted }
  return (
    <>
      <StatCards T={T} items={[
        {label:'Expired',value:d.counts.expired,color:d.counts.expired>0?T.red:T.green},
        {label:`Expiring within ${SOON_DAYS} days`,value:d.counts.expiring,color:d.counts.expiring>0?T.amber:T.green},
        {label:'Valid',value:d.counts.valid,color:T.green},
        {label:'Certificates (latest per type)',value:d.counts.total,color:T.text},
      ]}/>

      {/* "Expiring certificates" — previously a standalone report, now a
          highlighted block at the top of this one. Skipped when nothing's
          expired or expiring. */}
      {(expired.length + expiring.length) > 0 && (
        <div style={{background:T.red+'11',border:`1px solid ${T.red}33`,borderRadius:8,padding:'16px 18px',marginBottom:20}}>
          <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10}}>
            <Icon name="clock" size={16} color={T.red}/>
            <h3 style={{fontSize:13,fontWeight:700,color:T.text,margin:0}}>Action needed — {expired.length + expiring.length} certificates need attention</h3>
          </div>
          <div style={{display:'grid',gap:6}}>
            {[...expired, ...expiring].slice(0,8).map((r,i) => (
              <div key={i} style={{display:'flex',justifyContent:'space-between',gap:8,fontFamily:mono,fontSize:11}}>
                <span style={{color:T.text}}>{r.property} · {r.label}</span>
                <span style={{color:r.status==='expired'?T.red:T.amber,fontWeight:700,whiteSpace:'nowrap'}}>
                  {r.status === 'expired' ? (r.days === 0 ? 'Expires today' : `${Math.abs(r.days)} days overdue`) : `${r.days} days left`}
                </span>
              </div>
            ))}
            {(expired.length + expiring.length) > 8 && (
              <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginTop:4}}>+ {expired.length + expiring.length - 8} more below</div>
            )}
          </div>
        </div>
      )}

      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Certificate type'},{label:'Expiry / due date',width:'130px'},{label:'Days',right:true,width:'80px'},{label:'Status',width:'130px'}]}
        rows={rows.map(r=>[
          r.property,
          r.label,
          r.expiry||'—',
          {v:r.days!=null?r.days:'—',right:true,color:r.days==null?T.muted:r.days<=0?T.red:r.days<=SOON_DAYS?T.amber:T.green},
          {v:r.statusLabel,color:statusColor[r.status],bold:r.status==='expired'},
        ])}
      />
    </>
  )
}

function ReportEpcUpgrade({ filtProps, filtEpc, T, accent }) {
  const d = computeEpcUpgrade(filtProps, filtEpc)
  const Band = ({ b }) => (
    <span style={{width:22,height:22,borderRadius:4,background:EPC_BAND_COLOR[b]||T.border,color:EPC_BAND_COLOR[b]?readableOn(EPC_BAND_COLOR[b]):T.text,display:'inline-flex',alignItems:'center',justifyContent:'center',fontFamily:mono,fontSize:12,fontWeight:700}}>{b||'?'}</span>
  )
  return (
    <>
      <StatCards T={T} items={[
        {label:'Below band C',value:d.belowC.length,color:d.belowC.length>0?T.red:T.green},
        {label:'Est. cost to reach C',value:d.belowC.length?fmtCostRange({lo:d.costLo,hi:d.costHi}):'—',color:T.goldText,
          sub:d.anyUnknownCost?'+ items without a published cost':(d.notReachable>0?`${d.notReachable} can't reach C from listed works`:undefined)},
        {label:'At C or better',value:d.atOrAbove.length,color:T.green},
        {label:'No EPC on record',value:d.missing.length,color:d.missing.length>0?T.amber:T.green},
      ]}/>

      {/* One card per below-C property: the register's own works list with
          indicative costs, cut off at the measure that reaches band C. */}
      {d.belowC.map(({ p, cert, expired, plan }) => (
        <div key={p.id} style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,marginBottom:14,overflow:'hidden'}}>
          <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'14px 18px',borderBottom:`1px solid ${T.border}`,background:T.bg}}>
            <Band b={cert.current_rating}/>
            <div style={{flex:1,minWidth:200}}>
              <div style={{fontSize:14,fontWeight:700,color:T.text}}>{p.name}</div>
              <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginTop:2}}>
                {cert.register_address || p.address || ''}
                {cert.sap_score != null ? ` · SAP ${cert.sap_score}` : ''}
                {cert.potential_rating ? ` · potential ${cert.potential_rating}` : ''}
                {expired ? ' · ' : ''}
                {expired && <span style={{color:T.red,fontWeight:700}}>EPC expired</span>}
              </div>
            </div>
            <div style={{textAlign:'right'}}>
              <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>Est. to band C</div>
              <div style={{fontFamily:mono,fontSize:15,fontWeight:700,color:T.goldText}}>
                {plan.measures.length?fmtCostRange({lo:plan.costLo,hi:plan.costHi}):'—'}{plan.hasUnknownCost && plan.measures.length ? ' +' : ''}
              </div>
            </div>
            {cert.certificate_url && (
              <a href={cert.certificate_url} target="_blank" rel="noopener noreferrer"
                style={{fontFamily:SANS,fontSize:FS.sm,color:accent,border:`1px solid ${accent}44`,borderRadius:4,padding:'4px 10px',textDecoration:'none',whiteSpace:'nowrap'}}>
                Certificate ↗
              </a>
            )}
          </div>
          {plan.measures.length > 0 ? (
            <div style={{padding:'6px 18px 10px'}}>
              {plan.measures.map((m, i) => (
                <div key={i} style={{display:'flex',alignItems:'baseline',gap:10,padding:'7px 0',borderBottom:i<plan.measures.length-1?`1px solid ${T.border}`:'none',fontFamily:mono,fontSize:12}}>
                  <span style={{color:T.muted,fontSize:FS.xs,minWidth:14}}>{i+1}.</span>
                  <span style={{color:T.text,flex:1}}>{m.label}</span>
                  {m.saving != null && <span style={{color:T.green,fontSize:FS.xs,whiteSpace:'nowrap'}}>saves ~£{Math.round(m.saving).toLocaleString('en-GB')}/yr</span>}
                  {m.sapAfter != null && <span style={{color:m.sapAfter>=69?T.green:T.muted,fontSize:FS.xs,whiteSpace:'nowrap'}}>→ SAP {m.sapAfter}</span>}
                  <span style={{color:T.text,fontWeight:700,minWidth:100,textAlign:'right',whiteSpace:'nowrap'}}>{fmtCostRange(m.cost)}</span>
                </div>
              ))}
              {plan.status === 'not_reachable' && (
                <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,paddingTop:8}}>
                  ⚠ The certificate's listed measures only reach SAP {plan.sapAfter ?? '?'} — getting to band C (SAP 69) needs a further retrofit assessment.
                </div>
              )}
            </div>
          ) : (
            <div style={{padding:'12px 18px',fontFamily:SANS,fontSize:FS.sm,color:T.amber}}>
              No improvement measures listed on this certificate — a retrofit assessment is needed to price the route to C.
            </div>
          )}
        </div>
      ))}
      {d.belowC.length === 0 && (
        <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'18px 20px',fontFamily:SANS,fontSize:FS.base,color:T.green,marginBottom:18}}>
          ✓ Every property with an EPC is already band C or better.
        </div>
      )}

      {d.atOrAbove.length > 0 && (
        <>
          <SectionTitle title="Already band C or better" T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Property'},{label:'Band',width:'70px'},{label:'Potential',width:'90px'},{label:'EPC expiry',width:'140px'}]}
            rows={d.atOrAbove.map(({p,cert,expired})=>[
              p.name,
              {v:cert.current_rating||'—',color:EPC_BAND_COLOR[cert.current_rating]||T.text,bold:true},
              cert.potential_rating||'—',
              {v:cert.expiry_date?`${cert.expiry_date}${expired?' (expired)':''}`:'—',color:expired?T.red:T.text},
            ])}
          />
        </>
      )}

      {d.missing.length > 0 && (
        <>
          <SectionTitle title="No EPC on record — assessment needed" T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Property'},{label:'Address'}]}
            rows={d.missing.map(({p})=>[p.name,p.address||'—'])}
          />
        </>
      )}

      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.7,marginTop:18}}>
        {EPC_UPGRADE_NOTE} Use the PDF export to hand this straight to your builder.
      </div>
    </>
  )
}

function ReportTenancySchedule({ filtTen, T, accent, fmt }) {
  const d = buildTenancySchedule(filtTen)
  return (
    <>
      <StatCards T={T} items={[
        {label:'Tenancies',value:d.rows.length,color:T.green},
        {label:'Expiring within 90 days',value:d.expiringSoon,color:T.amber},
      ]}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Tenant'},{label:'Start date',width:'110px'},{label:'End date',width:'110px'},{label:'Rent',right:true,width:'110px'},{label:'Days to end',right:true,width:'110px'}]}
        rows={d.rows.map(r=>[
          r.property,
          r.tenant||'—',
          r.start||'—',
          r.end||'Rolling',
          {v:fmt(r.rent),right:true},
          {v:r.days!=null?r.days:'—',color:r.days!=null&&r.days<=90?T.amber:T.green,right:true},
        ])}
      />
    </>
  )
}

function ReportMaintenance({ filtMaint, T, accent, fmt }) {
  // Cost = actual cost, else the quote (maintenance_jobs has no cost column).
  const withCost = filtMaint.filter(m=>maintenanceCost(m)>0)
  const total = withCost.reduce((s,m)=>s+maintenanceCost(m),0)
  const byProp = filtMaint.reduce((acc,m)=>{
    const k = m.property?.name||'Unknown'
    acc[k]=(acc[k]||0)+maintenanceCost(m); return acc
  },{})

  // Open / in-progress jobs — previously a separate report, now folded
  // here. Sorted by priority urgency.
  const open = filtMaint.filter(m => m.status === 'open' || m.status === 'in-progress')
  const openSorted = [...open].sort((a,b) => maintenancePriorityRank(a.priority) - maintenancePriorityRank(b.priority))
  const urgent = open.filter(m => m.priority === 'urgent').length

  return (
    <>
      <StatCards T={T} items={[
        {label:'Total maintenance spend',value:fmt(total),color:T.amber},
        {label:'Jobs with costs',value:withCost.length,color:T.text},
        {label:'Average job cost',value:withCost.length?fmt(Math.round(total/withCost.length)):'—',color:T.text},
        {label:'Open jobs',value:open.length,color:open.length>0?T.amber:T.green},
      ]}/>

      {open.length > 0 && (
        <>
          <SectionTitle title={`Open jobs (${open.length})${urgent>0?` · ${urgent} urgent`:''}`} T={T}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Property'},{label:'Issue'},{label:'Priority',width:'90px'},{label:'Status',width:'110px'},{label:'Reported',width:'110px'}]}
            rows={openSorted.map(m=>[
              m.property?.name || '—',
              m.title || m.description || '—',
              {v: m.priority || 'normal', color: m.priority === 'urgent' ? T.red : m.priority === 'high' ? T.amber : T.muted, bold: m.priority === 'urgent'},
              {v: m.status || 'open', color: m.status === 'in-progress' ? T.blue : T.amber},
              {v: m.created_at ? new Date(m.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short'}) : '—', color: T.muted},
            ])}
          />
        </>
      )}

      <SectionTitle title="Spend by property" T={T}/>
      <ReportTable T={T} accent={accent}
        headers={[{label:'Property'},{label:'Total spend',right:true,width:'150px'},{label:'Jobs',right:true,width:'80px'}]}
        rows={Object.entries(byProp).sort((a,b)=>b[1]-a[1]).map(([name,amt])=>[
          name,
          {v:fmt(amt),color:T.amber,bold:true,right:true},
          {v:filtMaint.filter(m=>m.property?.name===name).length,right:true},
        ])}
      />
    </>
  )
}

function ReportContractorSpend({ filtMaint, T, accent, fmt, reportContractor = ALL_CONTRACTORS, setReportContractor }) {
  const model = buildContractorSpend(filtMaint, reportContractor)
  const { rows, jobs, total, jobCount, contractor } = model
  // Every contractor with costs, plus the one asked for (a link can name a
  // contractor with nothing recorded yet: it stays selected and says so).
  const names = contractorNamesWithSpend(filtMaint)
  const options = contractor && !names.some(n => contractorKey(n) === contractorKey(contractor)) ? [contractor, ...names] : names
  const value = contractor ? (options.find(n => contractorKey(n) === contractorKey(contractor)) || contractor) : ALL_CONTRACTORS
  return (
    <>
      <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:16}}>
        <select value={value} onChange={e=>setReportContractor?.(e.target.value)} aria-label="Contractor"
          style={{fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'7px 12px',maxWidth:'100%'}}>
          <option value={ALL_CONTRACTORS}>All contractors</option>
          {options.map(n=><option key={n} value={n}>{n}</option>)}
        </select>
        <span role="status" style={{fontFamily:SANS,fontSize:FS.sm,color:contractor?accent:T.muted,fontWeight:contractor?700:400}}>Showing: {contractorSpendLabel(model)}</span>
        {contractor&&<button type="button" onClick={()=>setReportContractor?.(ALL_CONTRACTORS)} style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,background:'none',border:`1px solid ${T.border}`,borderRadius:6,padding:'6px 12px',cursor:'pointer'}}>Show all contractors</button>}
      </div>
      {contractor ? (
        <>
          <StatCards T={T} items={[
            {label:`Total paid to ${contractor}`,value:fmt(total),color:T.amber},
            {label:'Jobs with costs',value:jobCount,color:T.text},
            {label:'Average per job',value:jobCount?fmt(Math.round(total/jobCount)):'—',color:accent},
          ]}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Date',width:'110px'},{label:'Property'},{label:'Job'},{label:'Cost',right:true,width:'130px'}]}
            rows={jobs.map(j=>[
              {v:j.date?new Date(j.date).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'—',color:T.muted},
              j.property,
              j.job||'—',
              {v:fmt(j.cost),color:T.amber,bold:true,right:true},
            ])}
          />
          {jobs.length===0&&<div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'20px 0'}}>No costs recorded for {contractor}. Costs appear here once a maintenance job names this contractor and has a quote or actual cost.</div>}
        </>
      ) : (
        <>
          <StatCards T={T} items={[
            {label:'Total contractor spend',value:fmt(total),color:T.amber},
            {label:'Contractors used',value:rows.length,color:T.text},
            {label:'Top contractor',value:rows[0]?.name||'—',color:accent},
          ]}/>
          <ReportTable T={T} accent={accent}
            headers={[{label:'Contractor'},{label:'Total paid',right:true,width:'150px'},{label:'Jobs',right:true,width:'80px'},{label:'Avg per job',right:true,width:'120px'}]}
            rows={rows.map(r=>[
              r.name,
              {v:fmt(r.total),color:T.amber,bold:true,right:true},
              {v:r.jobs,right:true},
              {v:fmt(Math.round(r.total/r.jobs)),right:true},
            ])}
          />
          {rows.length===0&&<div style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,padding:'20px 0'}}>No contractor costs recorded. Add costs and contractor names in the Maintenance tab.</div>}
        </>
      )}
    </>
  )
}
