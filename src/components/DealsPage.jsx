import CompanyFilter from './app/CompanyFilter'
import { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense, Fragment } from 'react'
import { MONO, FS, SANS } from '../lib/styles'
import { SkeletonTiles, SkeletonList } from '../lib/Skeleton'
import Modal from '../lib/Modal'
import { useTheme } from '../lib/ThemeContext'
import { Icon } from '../lib/icons'
import { useConfirm } from '../lib/ConfirmContext'
import { AIListingWriter, ListingYieldCalculator } from './AITools'
import LettingsPipeline from './LettingsPipeline'
const LettingsAssistantPanel = lazy(() => import('./LettingsAssistantPanel'))
import * as api from '../lib/api'
import MoneyInput from '../lib/MoneyInput'
import { useLoadGuard } from '../lib/useLoadGuard'
import { isoToday } from '../lib/rentEngine'
import { aggregateDeals, STATUS_GROUP_LABEL, STATUS_GROUP_DESC, TIME_BUCKETS, TIME_BUCKET_LABEL } from '../lib/dealCashflow'
import { computeDealMetrics, projectDeal, refinanceScenarios, growthAssumptions } from '../lib/dealMetrics'
import { sdltBasisLabel, dealSdltDate } from '../lib/sdlt'
import { useIsMobile } from '../lib/useWindowSize'
import { SignedPhoto, THUMB_CARD, THUMB_GRID } from '../lib/SignedPhoto'
import { resizeImage } from '../lib/imageResize'
import { exportDealPdf } from '../lib/dealPdf'
import CopyDealModal from './modals/CopyDealModal'
import { summariseCopy } from '../lib/dealCopy'
import { dealMatchesSearch, runBulk, bulkResultText } from '../lib/dealBulk'
import { DEAL_STATUS_CFG, DEAL_STATUS_LABEL, LEGAL_STEPS, LEGAL_STEP_LABEL, legalStepText, showsLegalStep, LIFECYCLE, lifecycleIndex, isPostCompletion, ATTENTION_STATUSES, ATTENTION_CFG } from '../lib/dealStages'
import { pressable } from '../lib/pressable'
import { Button, EmptyState } from './ui'
import ActionMenu from './ActionMenu'
import { CostsFundingTab, CompanyFundingDashboard, DealExportMenu } from './DealFinance'
import DealDocumentExtract, { isExtractableDoc } from './DealDocumentExtract'
import StageDatesModal from './StageDatesModal'
import { stageDatesToAsk, reachesExchange, initialStageDates, trackerDate } from '../lib/dealStageDates'
import { runDealExport } from '../lib/dealExportRun'
import { validCompanySelection, inCompanySelection, migrateCompanySelection } from '../lib/companyFilter'
import { DEFAULT_FILTERS, DUE_OPTIONS, SORT_OPTIONS, matchesFilters, sortDeals, ownerOptions, cleanViews, upsertView, isFiltered } from '../lib/dealViews'
import { resolveDealGroups, groupParentOptions, wouldCreateLoop, groupBadge } from '../lib/dealGroups'
import { projectsFromProperties, projectTotals, STAGE_CFG as REFURB_STAGE_CFG } from '../lib/refurbs'
import { refurbProjectCandidates, propertiesForRefurb, findDuplicateRefurbProject, refurbProjectFieldsFromDeal, dealRefurbBudget } from '../lib/dealRefurbLink'

const fmt = n => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:0}).format(n||0)
// The company filter's extra member: '' selects deals with no company.
const UNASSIGNED_IDS = ['']
const NO_COMPANIES = []
const fmtPct = n => (n||0).toFixed(1) + '%'
// Shown in place of a return figure that cannot be worked out yet.
function NotAssessed({ reason, T }) {
  return <div title={reason || undefined} style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.muted}}>Not assessed</div>
}
const mono = MONO

// Stage list lives in src/lib/dealStages.js (shared with the PDF pack).
const STATUS_CFG = DEAL_STATUS_CFG

const DEAL_TYPES = ['btl','hmo','sa','brrr','flip']
const DEAL_TYPE_LABELS = { btl:'Buy-to-Let', hmo:'HMO', sa:'Serviced Apartment', brrr:'BRRR', flip:'Flip' }
const PURCHASE_TYPES = { cash:'Cash', mortgage:'Mortgage', bridge:'Bridging Finance' }
const CONTACT_ROLES = { solicitor:'Solicitor', estate_agent:'Estate Agent', mortgage_broker:'Mortgage Broker', surveyor:'Surveyor', other:'Other' }

const STAGE_LABELS = {
  offer:'Offer Stage', professionals:'Instructing Professionals',
  legal:'Legal Due Diligence', exchange:'Exchange',
  completion:'Completion & Post-Completion',
  pre_auction:'Pre-Auction', auction_day:'Auction Day (Exchange)',
  brrr:'BRRR — Refinance Stage',
}

// ── MODULE-LEVEL COMPONENTS (outside DealsPage to prevent focus loss) ─────────
function InputRow({ label, field, type='number', prefix='£', suffix='', min=0, step=1, placeholder='', form, set, onBlur, T }) {
  // For numeric fields use MoneyInput so values display with thousand
  // separators while typing. Non-numeric fields fall back to a plain input.
  // (We pass step through as `allowDecimals` heuristic — step=1 means
  // whole pounds, anything else allows decimals.)
  // onBlur: called after the field loses focus. Used by DealDetail to
  // trigger auto-save on every field exit.
  return (
    <div style={{display:'grid',gridTemplateColumns:'1fr auto',gap:12,alignItems:'center',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
      <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.text}}>{label}</span>
      <div style={{display:'flex',alignItems:'center',gap:4}}>
        {prefix && <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>{prefix}</span>}
        {type === 'number' ? (
          <MoneyInput
            value={form[field]}
            onChange={v => set(field, v == null ? '' : v)}
            onBlur={onBlur}
            allowDecimals={step !== 1}
            min={min}
            placeholder={placeholder}
            style={{fontFamily:mono,fontSize:13,width:110,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'5px 8px',textAlign:'right'}}
          />
        ) : (
          <input
            type={type}
            value={form[field] ?? ''}
            placeholder={placeholder}
            onChange={e => set(field, e.target.value)}
            onBlur={onBlur}
            style={{fontFamily:SANS,fontSize:FS.base,width:110,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'5px 8px',textAlign:'right'}}
          />
        )}
        {suffix && <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>{suffix}</span>}
      </div>
    </div>
  )
}

function ResultRow({ label, value, color, big, T }) {
  return (
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
      <span style={{fontFamily:SANS,fontSize:big?13:11,color:T.muted}}>{label}</span>
      <span style={{fontFamily:mono,fontSize:big?18:13,fontWeight:big?700:600,color:color||T.text}}>{value}</span>
    </div>
  )
}

// Small "3 photos · 2 docs" chip for list and pipeline cards. Renders
// nothing when the deal has no attachments.
function DocCountBadge({ counts, T }) {
  const parts = []
  if (counts?.photos > 0) parts.push(`${counts.photos} photo${counts.photos===1?'':'s'}`)
  if (counts?.documents > 0) parts.push(`${counts.documents} doc${counts.documents===1?'':'s'}`)
  if (!parts.length) return null
  return (
    <span title="Photos and documents attached to this deal"
      style={{fontFamily:mono,fontSize:FS.xs,padding:'2px 7px',borderRadius:6,background:T.surface,border:`1px solid ${T.border}`,color:T.muted,display:'inline-flex',alignItems:'center',gap:4,whiteSpace:'nowrap'}}>
      <Icon name="folder" size={10} color={T.muted}/>{parts.join(' · ')}
    </span>
  )
}

// "Group · 4 units" on a group purchase parent, "Unit of <parent>" on one of
// its units. Renders nothing for a standalone deal.
function GroupBadge({ deal, groups, T }) {
  const b = groupBadge(deal, groups)
  if (!b) return null
  const c = T.blue
  return (
    <span title={b.kind === 'parent' ? 'Group purchase: this deal carries the cash commitment for its units' : 'Unit of a group purchase: its costs are counted on the parent deal'}
      style={{fontFamily:SANS,fontSize:FS.xs,fontWeight:700,padding:'2px 7px',borderRadius:6,background:c+'1a',border:`1px solid ${c}44`,color:c,whiteSpace:'nowrap',maxWidth:220,overflow:'hidden',textOverflow:'ellipsis',display:'inline-block'}}>
      {b.label}
    </span>
  )
}

// ── REFINANCE SCENARIOS (results column) ─────────────────────────────────────
// "Buy, refurb, remortgage": at each standard LTV of the post-refurb value,
// how much cash comes back, what is left in, and what the deal earns after.
function RefinanceCard({ deal, T }) {
  const r = refinanceScenarios(deal)
  const cardStyle = {background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginBottom:12}
  const sectStyle = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8, display:'block' }
  if (!r) return (
    <div style={cardStyle}>
      <span style={sectStyle}>Remortgage after refurb</span>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,lineHeight:1.6}}>
        Enter an estimated value after refurb (left, under Refurb &amp; remortgage) to see how much of your cash a remortgage at 55–75% LTV would return.
      </div>
    </div>
  )
  const best = r.scenarios.find(sc => sc.allMoneyOut)
  return (
    <div style={cardStyle}>
      <span style={sectStyle}>Remortgage after refurb</span>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:10,lineHeight:1.5}}>
        On {fmt(r.value)} value · {r.rate}% {r.isInterestOnly ? 'interest only' : `repayment over ${r.term} yrs`} · {fmt(r.cashIn)} cash in today
      </div>
      <div style={{display:'grid',gridTemplateColumns:'auto 1fr 1fr 1fr',gap:'6px 10px',alignItems:'center'}}>
        {['LTV','Cash back','Left in','Profit / mo'].map(h => (
          <div key={h} style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em',textAlign:h==='LTV'?'left':'right'}}>{h}</div>
        ))}
        {r.scenarios.map(sc => (
          <Fragment key={sc.ltv}>
            <div style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.text}}>{sc.ltv}%</div>
            <div style={{fontFamily:mono,fontSize:12,fontWeight:700,textAlign:'right',color:sc.released>=0?T.green:T.red}}>{sc.released>=0?'':'−'}{fmt(Math.abs(sc.released))}</div>
            <div style={{fontFamily:mono,fontSize:12,textAlign:'right',color:sc.allMoneyOut?T.green:T.text}}>{sc.allMoneyOut ? 'All out' : fmt(sc.moneyLeft)}</div>
            <div style={{fontFamily:mono,fontSize:12,textAlign:'right',color:sc.monthlyProfit>=0?T.text:T.red}}>{fmt(sc.monthlyProfit)}</div>
          </Fragment>
        ))}
      </div>
      <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginTop:10,lineHeight:1.5}}>
        {best
          ? `At ${best.ltv}% LTV the remortgage returns all your cash${best.moneyLeft < 0 ? ` plus ${fmt(-best.moneyLeft)}` : ''}. Profit shown is after the new mortgage payment.`
          : 'No LTV returns all your cash on this value. Profit shown is after the new mortgage payment.'}
      </div>
    </div>
  )
}

// ── 10-YEAR PROJECTION (full width under the calculator) ─────────────────────
function ProjectionCard({ deal, T }) {
  const isMobile = useIsMobile()
  const p = projectDeal(deal)
  const { rentGrowth, capitalGrowth } = growthAssumptions(deal)
  const last = p.rows[p.rows.length - 1]
  const maxReturn = Math.max(1, ...p.rows.map(r => Math.max(0, r.totalReturn)))
  const sectStyle = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4, display:'block' }
  const th = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.08em', textAlign:'right', padding:'6px 8px', borderBottom:`1px solid ${T.border}`, whiteSpace:'nowrap' }
  const td = { fontFamily:mono, fontSize:11, color:T.text, textAlign:'right', padding:'6px 8px', borderBottom:`1px solid ${T.border}`, whiteSpace:'nowrap' }
  return (
    <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginTop:8}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,flexWrap:'wrap',marginBottom:12}}>
        <div>
          <span style={sectStyle}>10-year projection</span>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
            Rent +{rentGrowth}% a year · value +{capitalGrowth}% a year from {fmt(p.startValue)} · {fmt(p.cashIn)} cash in. Edit the rates under Growth assumptions.
          </div>
        </div>
        <div style={{display:'flex',gap:14,flexWrap:'wrap'}}>
          {[
            ['Profit over 10 yrs', fmt(last.cumulativeProfit), last.cumulativeProfit>=0?T.green:T.red],
            ['Value growth', fmt(last.equityGain), T.gold],
            last.principalRepaid > 0 ? ['Mortgage paid down', fmt(last.principalRepaid), T.blue] : null,
            ['Total return', fmt(last.totalReturn), last.totalReturn>=0?T.green:T.red],
            ['Return on cash', p.cashIn > 0 ? fmtPct(last.roiOnCash) : '—', T.text],
          ].filter(Boolean).map(([l,v,c]) => (
            <div key={l} style={{textAlign:'right'}}>
              <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>{l}</div>
              <div style={{fontFamily:mono,fontSize:14,fontWeight:700,color:c}}>{v}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={{overflowX:'auto'}}>
        <table className="table-stack" style={{width:'100%',borderCollapse:'collapse',minWidth:isMobile?0:640}}>
          <thead>
            <tr>
              <th style={{...th,textAlign:'left'}}>Year</th>
              <th style={th}>Rent / mo</th>
              <th style={th}>Profit / yr</th>
              <th style={th}>Cumulative profit</th>
              <th style={th}>Value</th>
              <th style={th}>Equity</th>
              <th style={{...th,textAlign:'left',width:'28%'}}>Total return</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.map(r => (
              <tr key={r.year}>
                <td style={{...td,textAlign:'left',color:T.muted}}>Year {r.year}</td>
                <td data-label="Rent / mo" style={td}>{fmt(r.grossMonthlyRent)}</td>
                <td data-label="Profit / yr" style={{...td,color:r.annualProfit>=0?T.text:T.red}}>{fmt(r.annualProfit)}</td>
                <td data-label="Cumulative profit" style={{...td,color:r.cumulativeProfit>=0?T.green:T.red}}>{fmt(r.cumulativeProfit)}</td>
                <td data-label="Value" style={td}>{fmt(r.value)}</td>
                <td data-label="Equity" style={td}>{fmt(r.equity)}</td>
                <td data-label="Total return" style={{...td,textAlign:'left'}}>
                  <div style={{display:'flex',alignItems:'center',gap:8}}>
                    <div style={{flex:1,height:8,background:T.bg,borderRadius:4,overflow:'hidden'}}>
                      <div style={{width:`${Math.max(0,Math.min(100,(r.totalReturn/maxReturn)*100))}%`,height:'100%',background:r.totalReturn>=0?T.gold:T.red,transition:'width 0.3s'}}/>
                    </div>
                    <span style={{fontWeight:700,color:r.totalReturn>=0?T.text:T.red,minWidth:70,textAlign:'right'}}>{fmt(r.totalReturn)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:10,lineHeight:1.5}}>
        Total return = cumulative profit + value growth{last.principalRepaid > 0 ? ' + mortgage principal repaid' : ''}. Before tax, selling costs and any remortgage. Estimates only.
      </div>
    </div>
  )
}

// ── PORTFOLIO MODELLER (DEALS PAGE) ──────────────────────────────────────────
function PortfolioModellerInDeals({ properties = [], T }) {
  const [extra, setExtra]   = useState(5)
  const [price, setPrice]   = useState(175000)
  const [yld, setYld]       = useState(6.5)
  const [yrs, setYrs]       = useState(10)
  const [growth, setGrowth] = useState(3)

  // Only properties still in the portfolio: archived, sold and trashed ones
  // no longer earn rent or carry value.
  const held = properties.filter(p => p && !p.deleted_at && !p.archived_at && p.status !== 'sold')
  const currentIncome = held.reduce((s,p) => s + (p.rent_pcm||0)*12, 0)
  const currentValue  = held.reduce((s,p) => s + (p.current_value||p.est_value||0), 0)
  const newIncome     = extra * price * (yld/100)
  const totalIncome   = currentIncome + newIncome
  const totalValue    = currentValue + (extra * price)
  const futureValue   = totalValue * Math.pow(1 + growth/100, yrs)
  const futureIncome  = totalIncome * Math.pow(1.02, yrs)
  const f = n => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:0}).format(n||0)

  const sliders = [
    {label:'Additional properties to buy', min:0, max:50, step:1, val:extra, set:setExtra, suffix:' properties'},
    {label:'Average purchase price', min:50000, max:1000000, step:5000, val:price, set:setPrice, prefix:'£', fmt:true},
    {label:'Target gross yield', min:2, max:15, step:0.5, val:yld, set:setYld, suffix:'%'},
    {label:'Annual capital growth', min:0, max:10, step:0.5, val:growth, set:setGrowth, suffix:'%'},
    {label:'Time horizon', min:1, max:30, step:1, val:yrs, set:setYrs, suffix:' years'},
  ]

  return (
    <div style={{background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'20px 22px'}}>
      <div style={{display:'flex', alignItems:'center', gap:10, marginBottom:16}}>
        <span aria-hidden="true" style={{display:'flex',color:T.goldText}}><Icon name="trending-up" size={20}/></span>
        <div>
          <div style={{fontSize:14, fontWeight:700, color:T.text}}>Portfolio what-if modeller</div>
          <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted}}>Drag the sliders to model different acquisition strategies</div>
        </div>
      </div>
      <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(260px,1fr))', gap:14, marginBottom:16}}>
        {sliders.map(s => (
          <div key={s.label}>
            <div style={{display:'flex', justifyContent:'space-between', marginBottom:5}}>
              <span style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted}}>{s.label}</span>
              <span style={{fontFamily:mono, fontSize:13, fontWeight:700, color:T.goldText}}>
                {s.prefix||''}{s.fmt ? parseInt(s.val).toLocaleString('en-GB') : s.val}{s.suffix||''}
              </span>
            </div>
            <input type="range" min={s.min} max={s.max} step={s.step} value={s.val}
              onChange={e => s.set(parseFloat(e.target.value))}
              style={{width:'100%', accentColor:T.gold}}/>
          </div>
        ))}
      </div>
      <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))', gap:10}}>
        {[
          {label:'Current portfolio', value:f(currentIncome)+'/yr', sub:f(currentValue)+' value · '+held.length+' properties', color:T.muted},
          {label:'After buying '+extra+' more', value:f(totalIncome)+'/yr', sub:f(totalValue)+' combined value', color:T.green},
          {label:'Monthly take-home now', value:f(currentIncome/12)+'/mo', sub:'gross, before costs', color:T.text},
          {label:'Monthly take-home after', value:f(totalIncome/12)+'/mo', sub:'gross, before costs', color:T.green},
          {label:'In '+yrs+' years ('+growth+'% growth)', value:f(futureIncome/12)+'/mo', sub:f(futureValue)+' portfolio', color:T.goldText},
        ].map(k => (
          <div key={k.label} style={{background:T.bg, borderRadius:6, padding:'12px 14px', borderLeft:`3px solid ${k.color}`}}>
            <div style={{fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4}}>{k.label}</div>
            <div style={{fontSize:16, fontWeight:800, color:k.color, marginBottom:2}}>{k.value}</div>
            <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted}}>{k.sub}</div>
          </div>
        ))}
      </div>
      <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted, marginTop:12}}>
        Gross rental income only. Does not deduct void periods, management fees, maintenance or tax. Capital growth is compound annual. Rent growth assumed 2%/yr.
      </div>
    </div>
  )
}

export default function DealsPage({ user, companies, properties = [], onConvertToProperty, onDealsChange, showToast, activeFlags = new Set(), canUseInvestor = false, convertRefreshKey = 0, onRefurbProjectCreated }) {
  // The header stacks (title, then New deal, then full-width tabs) only on a
  // phone; an opened folding phone (~717px) has room for the one-row layout.
  const isPhone = useIsMobile(601)
  const hasTabBar = useIsMobile()   // ≤768px: the bottom tab bar is showing
  const { T } = useTheme()
  const confirmDialog = useConfirm()
  // ── URL SYNC ───────────────────────────────────────────────────────────────
  // DealsPage owns the #/deals/… URL segments (same pattern as SettingsPage
  // with #/settings/<tab>): #/deals/pipeline|lettings|tools for sub-views,
  // #/deals/deal/<id> for a deal. Previously all of this was un-addressable
  // local state — refresh lost your place and Back exited Deals entirely.
  const parseDealsHash = () => {
    const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
    if (parts[0] !== 'deals') return null
    if (parts[1] === 'deal' && parts[2]) return { dealId: parts[2] }
    return { sub: ['pipeline','lettings','tools'].includes(parts[1]) ? parts[1] : 'list' }
  }
  const initialHash = parseDealsHash()
  const [view, setView]       = useState('list')
  const [dealView, setDealView] = useState(initialHash?.sub || 'list') // list | pipeline | lettings | tools
  const [deals, setDeals]     = useState([])
  const [selectedDeal, setSelectedDeal] = useState(null)
  // Deal id from a deep link — resolved once deals have loaded.
  const pendingDealId = useRef(initialHash?.dealId || null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving]   = useState(false)
  // The selected deals. One selection drives Compare (2 or 3 of them) and the
  // bulk actions (any number).
  const [compareIds, setCompareIds] = useState([])
  const [search, setSearch] = useState('')
  const [bulkStage, setBulkStage] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [showCompare, setShowCompare] = useState(false)
  // Deal awaiting a Copy — holds the source deal while the picker asks
  // which parts (tracker, contacts, photos, documents) come across.
  const [copyTarget, setCopyTarget] = useState(null)
  const [copyBusy, setCopyBusy] = useState(false)
  const [statusFilter, setStatusFilter] = useState('all')
  // Selected companies; '' is the "Unassigned" chip. [] = all.
  const [coFilterRaw, setCoFilter] = useState([])
  const coFilter = useMemo(() => validCompanySelection(coFilterRaw, companies, UNASSIGNED_IDS), [coFilterRaw, companies])
  // More list filters and saved views (lib/dealViews.js). Company and stage
  // keep their own state: the funding cards and cashflow panel use coFilter.
  const [attentionFilter, setAttentionFilter] = useState('all')
  const [ownerFilter, setOwnerFilter] = useState('all')
  const [dueFilter, setDueFilter] = useState('all')
  const [sortBy, setSortBy] = useState('default')
  const [savedViews, setSavedViews] = useState([])
  const [activeViewId, setActiveViewId] = useState('')
  useEffect(() => {
    let live = true
    api.fetchDealSavedViews().then(v => { if (live) setSavedViews(cleanViews(v)) }).catch(() => {})
    return () => { live = false }
  }, [])
  const [triggerNewLetting, setTriggerNewLetting] = useState(false)
  // Photo / document counts per deal for the badges on list + pipeline
  // cards. Loaded with the deals and refreshed when the user comes back
  // from a deal, since they may have just added photos.
  const [docCounts, setDocCounts] = useState({})
  // Refurb projects created from a deal this session: App's properties list
  // only refreshes on its own load, so keep them here until it does.
  const [createdProjects, setCreatedProjects] = useState([])
  const loadDocCounts = useCallback(() => api.fetchDealDocumentCounts().then(setDocCounts).catch(()=>{}), [])

  const loadDeals = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await api.fetchDeals(user.id)
      setDeals(data)
      loadDocCounts()
    } catch(e) {
      setLoadError(e.message || 'Failed to load deals')
    }
    setLoading(false)
  }, [user.id, loadDocCounts])

  useEffect(() => { loadDeals() }, [loadDeals])

  // Keep the URL in step with where the user is. Entering/leaving a deal is
  // a place change (pushState, so Back works); switching sub-view tabs
  // replaces the current entry.
  const dealsRef = useRef(deals)
  useEffect(() => { dealsRef.current = deals }, [deals])
  useEffect(() => {
    const target = view === 'deal' && selectedDeal
      ? `#/deals/deal/${selectedDeal.id}`
      : (dealView !== 'list' ? `#/deals/${dealView}` : '#/deals')
    if (window.location.hash === target) return
    const enteringOrLeavingDeal = target.startsWith('#/deals/deal/') || window.location.hash.startsWith('#/deals/deal/')
    if (enteringOrLeavingDeal) window.history.pushState({ dealsTarget: target }, '', target)
    else window.history.replaceState({ dealsTarget: target }, '', target)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, dealView, selectedDeal?.id])

  // React to browser Back/Forward (and programmatic hash sets) while on
  // Deals. App.jsx handles leaving the page; this handles movement within it.
  useEffect(() => {
    const onPop = () => {
      const parsed = parseDealsHash()
      if (!parsed) return
      if (parsed.dealId) {
        const d = dealsRef.current.find(x => String(x.id) === String(parsed.dealId))
        if (d) { setSelectedDeal({ ...d }); setView('deal'); return }
        pendingDealId.current = parsed.dealId
        return
      }
      setSelectedDeal(null)
      setView('list')
      setDealView(parsed.sub)
    }
    window.addEventListener('popstate', onPop)
    window.addEventListener('hashchange', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('hashchange', onPop)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Resolve a deep-linked deal once the list has loaded.
  useEffect(() => {
    if (!pendingDealId.current || !deals.length) return
    const d = deals.find(x => String(x.id) === String(pendingDealId.current))
    pendingDealId.current = null
    if (d) { setSelectedDeal({ ...d }); setView('deal') }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deals])
  // App bumps convertRefreshKey after a completed deal has been converted to
  // a property and soft-deleted. Reload the list (the deal is now gone) and
  // drop back to the list view so the user isn't left staring at a deal that
  // no longer exists. Skip the initial 0 so this doesn't double-load on mount.
  useEffect(() => {
    if (!convertRefreshKey) return
    loadDeals()
    setSelectedDeal(null)
    setView('list')
  }, [convertRefreshKey, loadDeals])
  // Push deals up to parent (App.jsx) whenever they change so the
  // dashboard cashflow widget can read fresh data without re-fetching.
  // Optional callback — DealsPage works fine without it.
  useEffect(() => { onDealsChange && onDealsChange(deals) }, [deals, onDealsChange])

  // In-flight guard: a double-click on "New deal" used to create two deals.
  // The ref blocks synchronously; the state disables the button.
  const creatingDealRef = useRef(false)
  const [creatingDeal, setCreatingDeal] = useState(false)

  // prefill — optional starting figures (e.g. price and rent from the
  // listing yield calculator).
  async function createNewDeal(prefill = {}) {
    if (creatingDealRef.current) return
    creatingDealRef.current = true
    setCreatingDeal(true)
    try {
      const deal = await api.createDeal(user.id, {
        name: 'New Deal',
        company_id: companies?.length === 1 ? companies[0]?.id : null,
        ...prefill,
      })
      // Load user's master milestone defaults then initialise
      const milestoneConfig = await api.fetchMilestoneDefaults(user.id).catch(()=>({}))
      api.initialiseMilestones(deal.id, false, false, milestoneConfig).catch(()=>{})
      setDeals(prev => [deal, ...prev])
      setSelectedDeal({ ...deal })
      setView('deal')
      return deal
    } catch(e) { showToast(e.message, 'error'); return null }
    finally { creatingDealRef.current = false; setCreatingDeal(false) }
  }

  async function saveDealField(field, value) {
    if (!selectedDeal) return
    try {
      const updated = await api.updateDeal(selectedDeal.id, { [field]: value })
      setSelectedDeal(updated)
      setDeals(prev => prev.map(d => d.id === updated.id ? updated : d))
    } catch(e) { showToast(e.message || 'Failed to save', 'error') }
  }

  async function saveDeal(fields, opts = {}) {
    // opts.silent — don't show a toast on success. Used by auto-save
    // so the user isn't spammed with "Deal saved" every time they tab
    // out of a field. The 💾 Save button still passes silent:false to
    // give explicit feedback when the user clicks it on purpose.
    // Resolves true on success, false on failure, so callers only show
    // "Saved ✓" when the write actually landed.
    if (!selectedDeal) return false
    setSaving(true)
    let ok = false
    try {
      // target_completion_date is owned by the Purchase Tracker's own input
      // (saved on blur there). Strip it from full-form saves so a Save click
      // racing that write can't clobber the date with a stale value.
      const { target_completion_date, ...rest } = fields
      const updated = await api.updateDeal(selectedDeal.id, rest)
      setSelectedDeal(updated)
      setDeals(prev => prev.map(d => d.id === updated.id ? updated : d))
      if (!opts.silent) showToast('Deal saved')
      ok = true
    } catch(e) { showToast(e.message, 'error') }
    setSaving(false)
    return ok
  }

  async function deleteDeal(id) {
    // Soft-delete now goes to Trash and auto-purges after 30 days, so the
    // confirm copy reflects that — users can restore if they change their
    // mind. The actionable bit (it disappears from this list) is the same.
    if (!await confirmDialog({ title: 'Delete this deal?', body: 'It will be moved to Trash. You can restore it within 30 days.', confirmLabel: 'Delete', destructive: true })) return
    try {
      await api.deleteDeal(id, user?.id)
      setDeals(prev => prev.filter(d => d.id !== id))
      if (selectedDeal?.id === id) { setSelectedDeal(null); setView('list') }
      showToast('Deal moved to Trash')
    } catch(e) { showToast(e.message, 'error') }
  }

  // Runs after the picker: only the ticked groups are carried over, and
  // per-item failures (one unreadable photo) come back as warnings on an
  // otherwise-created copy rather than as a thrown error.
  async function runCopy(options) {
    if (!copyTarget) return
    setCopyBusy(true)
    try {
      const { deal: copy, counts, warnings } = await api.copyDeal(copyTarget, user?.id, options)
      setDeals(prev => [copy, ...prev])
      loadDocCounts()
      setCopyTarget(null)
      if (warnings.length) showToast(`${summariseCopy(counts)} — ${warnings.length} item(s) could not be copied`, 'error')
      else showToast(summariseCopy(counts))
    } catch(e) { showToast(e.message, 'error') }
    setCopyBusy(false)
  }

  function openDeal(deal) {
    setSelectedDeal(deal)
    setView('deal')
  }

  // '' is the "Unassigned" chip: unassigned deals have company_id null.
  const companyMatch = useCallback(d => inCompanySelection(coFilter, d.company_id || ''), [coFilter])
  // width:auto overrides the app-wide `select { width: 100% }` so the filters
  // sit side by side and wrap, instead of stacking one per row.
  const filterSelect = {fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'7px 12px',width:'auto',maxWidth:'100%',flex:'0 1 auto'}
  const listFilters = useMemo(() => ({ company: coFilter, status: statusFilter, attention: attentionFilter, owner: ownerFilter, due: dueFilter, sort: sortBy }),
    [coFilter, statusFilter, attentionFilter, ownerFilter, dueFilter, sortBy])
  const filtered = useMemo(() => {
    const today = isoToday()
    return sortDeals(deals.filter(d => matchesFilters(d, listFilters, today) && dealMatchesSearch(d, search)), listFilters.sort)
  }, [deals, listFilters, search])
  // Selected deals that still exist (a deal trashed elsewhere drops out).
  const selectedDeals = useMemo(() => deals.filter(d => compareIds.includes(d.id)), [deals, compareIds])
  const namesOf = list => list.slice(0, 5).map(d => d.name || 'Untitled deal').join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '')

  // Bulk stage change: the same api.updateDeal call the stage picker on a
  // single deal makes, once per selected deal. Deals already at that stage
  // are left alone.
  // A move to (or past) Exchanged or Completed asks for the real dates
  // once (lib/dealStageDates); each deal gets the dates for the stages its
  // own move reaches.
  const [bulkStagePrompt, setBulkStagePrompt] = useState(null) // { stage, targets, asks }
  async function bulkChangeStage() {
    const stage = bulkStage
    const targets = selectedDeals.filter(d => (d.status || 'analysing') !== stage)
    if (!stage || bulkBusy) return
    const label = STATUS_CFG[stage]?.label || stage
    if (!targets.length) { showToast(`Every selected deal is already at ${label}`); return }
    const fields = new Set(targets.flatMap(d => stageDatesToAsk(d.status, stage).map(a => a.field)))
    const asks = stageDatesToAsk('analysing', stage).filter(a => fields.has(a.field))
    if (asks.length) { setBulkStagePrompt({ stage, targets, asks }); return }
    if (!await confirmDialog({ title: `Move ${targets.length} deal${targets.length === 1 ? '' : 's'} to ${label}?`,
      body: `${namesOf(targets)}. Each deal's stage history records the change. Nothing else on the deals changes.`, confirmLabel: `Move to ${label}` })) return
    await runBulkStage(stage, targets, {})
  }
  async function runBulkStage(stage, targets, dates) {
    const label = STATUS_CFG[stage]?.label || stage
    setBulkBusy(true)
    const updated = []
    const result = await runBulk(targets, async d => {
      const own = Object.fromEntries(stageDatesToAsk(d.status, stage).filter(a => dates[a.field]).map(a => [a.field, dates[a.field]]))
      updated.push(await api.updateDeal(d.id, { status: stage, ...own }))
    })
    if (updated.length) setDeals(prev => prev.map(d => updated.find(u => u.id === d.id) || d))
    setBulkBusy(false); setBulkStage('')
    if (!result.failed.length) setCompareIds([])
    else setCompareIds(result.failed.map(f => f.item.id))
    showToast(bulkResultText(result, `moved to ${label}`), result.failed.length ? 'error' : undefined)
  }

  // Bulk "move to Trash": the same soft delete as Delete on one deal
  // (restorable from Trash for 30 days). Deals has no separate archive.
  async function bulkTrash() {
    const targets = selectedDeals
    if (!targets.length || bulkBusy) return
    if (!await confirmDialog({ title: `Move ${targets.length} deal${targets.length === 1 ? '' : 's'} to Trash?`,
      body: `${namesOf(targets)}. You can restore them from Trash within 30 days.`, confirmLabel: 'Move to Trash', destructive: true })) return
    setBulkBusy(true)
    const result = await runBulk(targets, d => api.deleteDeal(d.id, user?.id))
    const gone = new Set(result.done.map(d => d.id))
    if (gone.size) setDeals(prev => prev.filter(d => !gone.has(d.id)))
    setBulkBusy(false)
    setCompareIds(result.failed.map(f => f.item.id))
    showToast(bulkResultText(result, 'moved to Trash'), result.failed.length ? 'error' : undefined)
  }
  const owners = useMemo(() => ownerOptions(deals), [deals])
  const activeView = savedViews.find(v => v.id === activeViewId) || null
  // Leave the view's name showing only while its filters are unchanged.
  const viewChanged = activeView && JSON.stringify(activeView.filters) !== JSON.stringify({ ...DEFAULT_FILTERS, ...listFilters })
  function applyFilters(f) {
    const x = { ...DEFAULT_FILTERS, ...f }
    setCoFilter(migrateCompanySelection(x.company)); setStatusFilter(x.status); setAttentionFilter(x.attention)
    setOwnerFilter(x.owner); setDueFilter(x.due); setSortBy(x.sort)
  }
  function chooseView(id) {
    if (id === '') { setActiveViewId(''); applyFilters(DEFAULT_FILTERS); return }
    const v = savedViews.find(x => x.id === id)
    if (v) { setActiveViewId(v.id); applyFilters(v.filters) }
  }
  async function saveView() {
    const name = await confirmDialog({ title: 'Save this view', body: 'Saves the current filters and sort under a name, for you only.',
      prompt: true, defaultValue: activeView?.name || '', placeholder: 'e.g. My overdue actions', confirmLabel: 'Save view' })
    if (name == null) return
    try {
      const next = upsertView(savedViews, name, listFilters)
      await api.saveDealSavedViews(next)
      setSavedViews(next)
      setActiveViewId(next.find(v => v.name.toLowerCase() === String(name).trim().toLowerCase())?.id || '')
      showToast('View saved')
    } catch (e) { showToast(e.message || 'Could not save the view', 'error') }
  }
  async function deleteView() {
    if (!activeView) return
    if (!await confirmDialog({ title: `Delete the view "${activeView.name}"?`, body: 'Only the saved view is removed; no deals change.', confirmLabel: 'Delete view', destructive: true })) return
    try {
      const next = savedViews.filter(v => v.id !== activeView.id)
      await api.saveDealSavedViews(next)
      setSavedViews(next); setActiveViewId('')
      showToast('View deleted')
    } catch (e) { showToast(e.message || 'Could not delete the view', 'error') }
  }
  // The Pipeline board shows every stage as a column, so the List tab's
  // status filter doesn't apply there (it silently emptied columns and
  // skewed the tiles). The company filter does, and is shown on both tabs.
  const pipelineDeals = useMemo(() => deals.filter(companyMatch), [deals, companyMatch])
  // Group purchases across every loaded deal, so a badge describes the
  // link even when the parent is filtered out of the list.
  const groups = useMemo(() => resolveDealGroups(deals), [deals])
  const refurbProjects = useMemo(() => {
    const fromProps = projectsFromProperties(properties)
    const known = new Set(fromProps.map(p => p.id))
    return [...fromProps, ...createdProjects.filter(p => !known.has(p.id))]
  }, [properties, createdProjects])


  // ── DEAL DETAIL VIEW ────────────────────────────────────────────────────────
  if (view === 'deal' && selectedDeal) return (
    <DealDetail
      key={selectedDeal.id}
      deal={selectedDeal}
      companies={companies}
      user={user}
      showToast={showToast}
      onBack={()=>{ setView('list'); loadDocCounts() }}
      onSave={saveDeal}
      onDelete={()=>deleteDeal(selectedDeal.id)}
      onConvert={onConvertToProperty}
      allDeals={deals}
      groups={groups}
      properties={properties}
      refurbProjects={refurbProjects}
      onOpenDeal={openDeal}
      onRefurbProjectCreated={p => { setCreatedProjects(prev => [...prev, p]); onRefurbProjectCreated && onRefurbProjectCreated(p) }}
    />
  )

  // ── UNIFIED SHELL (sub-nav always visible) ───────────────────────────────────
  const newBtnLabel = dealView==='lettings' ? 'New letting' : 'New deal'
  function handleNewBtn() {
    if (dealView==='lettings') setTriggerNewLetting(true)
    else createNewDeal()
  }

  // Company filter pills — shared by the List and Pipeline tabs.
  const companyFilterPills = (
    <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T}
      extraOptions={[{ id: '', label: 'Unassigned' }]} style={{ marginBottom: 14 }} />
  )

  return (
    <div className="fade">
      {/* Header — identical layout on every tab, nothing moves */}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:isPhone?10:12,marginBottom:isPhone?14:24}}>
        <div style={{minWidth:0,flex:isPhone?'1 1 100%':'0 1 auto'}}>
          <h1 style={{fontSize:28,fontWeight:700,letterSpacing:'-0.03em',marginBottom:4}}>Deals</h1>
          <p style={{fontFamily:mono,color:T.muted,fontSize:12}}>
            {dealView==='list'
              ? `${deals.length} deal${deals.length!==1?'s':''} · ${deals.filter(d=>d.status==='under_offer').length} under offer`
              : dealView==='pipeline' ? 'Deal pipeline board'
              : dealView==='lettings' ? 'Track lettings from vacant to moved in'
              : 'AI tools & calculators'}
          </p>
        </div>
        {/* Right side: tab switcher + action button — always same elements, never changes width */}
        <div style={isPhone
          ? {display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',width:'100%',minWidth:0}
          : {display:'flex',gap:10,alignItems:'center',flexShrink:0}}>
          {selectedDeals.length >= 2 && dealView==='list' && (
            <Button variant="secondary" size="sm" onClick={()=>setShowCompare(true)} disabled={selectedDeals.length > 3}
              title={selectedDeals.length > 3 ? 'Compare works with 2 or 3 selected deals' : undefined}>
              Compare ({selectedDeals.length})
            </Button>
          )}
          <div style={{display:'flex',background:T.surface,borderRadius:6,border:`1px solid ${T.border}`,overflow:'hidden',...(isPhone?{flex:'1 1 100%',order:2}:null)}}>
            {[['list','List'],['pipeline','Pipeline'],['lettings','Lettings'],['tools','Tools']].map(([k,l])=>(
              <button key={k} onClick={()=>setDealView(k)} aria-pressed={dealView===k}
                style={{fontFamily:SANS,fontSize:FS.sm,padding:isPhone?'7px 6px':'7px 14px',flex:isPhone?'1 1 0':undefined,border:'none',cursor:'pointer',
                  background:dealView===k?T.gold:'transparent',
                  color:dealView===k?'white':T.muted,
                  fontWeight:dealView===k?700:400,
                  transition:'all 0.15s'}}>
                {l}
              </button>
            ))}
          </div>
          {/* Action button — fixed width so tab bar never shifts */}
          <Button variant="primary" icon="plus" onClick={handleNewBtn} disabled={dealView!=='lettings' && creatingDeal}>
            {newBtnLabel}
          </Button>
        </div>
      </div>

      {/* ── PIPELINE VIEW ── */}
      {dealView==='pipeline' && companyFilterPills}
      {dealView==='pipeline' && <DealPipeline deals={pipelineDeals} groups={groups} companies={companies} docCounts={docCounts} onOpen={openDeal} onNew={()=>createNewDeal()} T={T}/>}

      {/* ── LETTINGS VIEW ── */}
      {dealView==='lettings' && <>
        <LettingsPipeline user={user} companies={companies} properties={properties} showToast={showToast} triggerNew={triggerNewLetting} onNewHandled={()=>setTriggerNewLetting(false)}/>
        {activeFlags.has('ai_lettings') && canUseInvestor && (
          <Suspense fallback={null}>
            <LettingsAssistantPanel properties={properties} companies={companies}/>
          </Suspense>
        )}
      </>}

      {/* ── TOOLS VIEW ── */}
      {dealView==='tools' && (
        <div style={{display:'grid',gap:16}}>
          <ListingYieldCalculator T={T} onAutoFill={async (l)=>{
            // Carry the scraped price and the rent typed into the calculator
            // across, so the user doesn't have to re-enter them.
            const prefill = {}
            if (Number(l?.purchase_price) > 0) prefill.purchase_price = Number(l.purchase_price)
            if (Number(l?.estimated_monthly_rent) > 0) prefill.monthly_rent = Number(l.estimated_monthly_rent)
            const d = await createNewDeal(prefill)
            if (d) showToast('New deal created from the listing — check the figures')
          }}/>
          <PortfolioModellerInDeals properties={properties} T={T}/>
          {activeFlags.has('ai_listing_writer') && <AIListingWriter T={T}/>}
        </div>
      )}

      {/* ── LIST VIEW ── */}
      {dealView==='list' && <div>

      {/* Top-level company filter — pills, matches the Portfolio look.
          Drives the cashflow panel AND the deals list below so they stay
          in sync. The 'Unassigned' chip catches deals with company_id=null
          (drafts that haven't been assigned to a company yet). */}
      {companyFilterPills}

      {/* Company funding cards (Deals brief §6): click to filter by company;
          the selected company opens its weekly funding schedule. */}
      {!loading && !loadError && (
        <CompanyFundingDashboard deals={deals} companies={companies} coFilter={coFilter} setCoFilter={setCoFilter}
          onOpenDeal={openDeal} user={user} showToast={showToast} refurbProjects={refurbProjects}/>
      )}

      {/* Cashflow panel — aggregate cash commitments across all live deals.
          Hidden when there are no deals; collapsible by the user.
          Filtered by company (coFilter) so the totals match what's below. */}
      <CashflowPanel deals={deals} properties={properties} coFilter={coFilter} T={T}/>

      {/* Filters - only show on list view */}
      {dealView === 'list' && <div style={{display:'flex',gap:10,marginBottom:4,flexWrap:'wrap',fontSize:11}}><span style={{fontFamily:SANS,color:T.muted,fontSize:FS.sm,alignSelf:'center'}}>List view · {filtered.length} deals</span></div>}
      <div style={{display:'flex',gap:10,marginBottom:20,flexWrap:'wrap'}}>
        <input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search name or address…" aria-label="Search deals"
          style={{...filterSelect,width:220}}/>
        <select aria-label="Saved view" value={activeView && !viewChanged ? activeView.id : ''} onChange={e=>chooseView(e.target.value)}
          style={{...filterSelect,fontWeight:700}}>
          <option value="">{activeView && viewChanged ? `${activeView.name} (changed)` : 'All deals (no saved view)'}</option>
          {savedViews.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <select aria-label="Stage" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} style={filterSelect}>
          <option value="all">All statuses</option>
          {Object.entries(STATUS_CFG).map(([k,v])=>(<option key={k} value={k}>{v.label}</option>))}
        </select>
        <select aria-label="Attention" value={attentionFilter} onChange={e=>setAttentionFilter(e.target.value)} style={filterSelect}>
          <option value="all">Any attention</option>
          <option value="needs">Needs attention</option>
          {ATTENTION_STATUSES.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
        <select aria-label="Action owner" value={ownerFilter} onChange={e=>setOwnerFilter(e.target.value)} style={filterSelect}>
          <option value="all">Any owner</option>
          <option value="">No owner</option>
          {owners.map(o => <option key={o} value={o}>{o}</option>)}
          {ownerFilter !== 'all' && ownerFilter !== '' && !owners.some(o => o.toLowerCase() === ownerFilter.toLowerCase()) && <option value={ownerFilter}>{ownerFilter}</option>}
        </select>
        <select aria-label="Action due" value={dueFilter} onChange={e=>setDueFilter(e.target.value)} style={filterSelect}>
          {DUE_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
        <select aria-label="Sort" value={sortBy} onChange={e=>setSortBy(e.target.value)} style={filterSelect}>
          {SORT_OPTIONS.map(o => <option key={o.key} value={o.key}>Sort: {o.label}</option>)}
        </select>
        <Button variant="secondary" size="sm" onClick={saveView} disabled={!isFiltered(listFilters) && !activeView}>Save view</Button>
        {activeView && <Button variant="ghost" size="sm" destructive onClick={deleteView}>Delete view</Button>}
        {(isFiltered(listFilters) || search) && <Button variant="ghost" size="sm" onClick={()=>{ chooseView(''); setSearch('') }}>Clear</Button>}
        {/* All Deals export (Deals brief §10): the deals listed below, with
            the company and stage filters printed on the output. */}
        {!loading && !loadError && deals.length > 0 && (
          <DealExportMenu deals={filtered} companies={companies} align="left" showToast={showToast} refurbProjects={refurbProjects}
            title={coFilter.length === 0 ? 'All deals' : coFilter.length > 1 ? 'Deals for selected companies' : coFilter[0] === '' ? 'Unassigned deals' : (companies.find(c => c.id === coFilter[0])?.name || 'Deals')}
            scopeLabel={coFilter.length === 0 && !search.trim() ? 'all deals' : 'filtered deals'}
            filters={{ companyIds: coFilter, status: statusFilter, attention: attentionFilter, owner: ownerFilter, due: dueFilter, view: activeView && !viewChanged ? activeView.name : null }}/>
        )}
      </div>

      {/* Bulk actions for the selected deals. Selection is the "Select"
          toggle on each card, shared with Compare. On a phone the bar is
          fixed above the tab bar (app.css .bulk-bar--fixed), or it would sit
          above the list, out of sight of the card just ticked. */}
      {selectedDeals.length > 0 && !loading && !loadError && (
        <div role="region" aria-label="Bulk actions" className={hasTabBar ? 'bulk-bar--fixed bulk-bar--pad' : undefined} style={{display:'flex',gap:hasTabBar?8:10,alignItems:'center',flexWrap:'wrap',background:T.surface,border:`1px solid ${T.border}`,borderRadius:6,padding:'8px 12px',marginBottom:12}}>
          <span role="status" style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text}}>{selectedDeals.length} selected</span>
          <select aria-label="Move selected deals to stage" value={bulkStage} onChange={e=>setBulkStage(e.target.value)} disabled={bulkBusy} style={filterSelect}>
            <option value="">Move to stage…</option>
            {Object.entries(STATUS_CFG).map(([k,v])=>(<option key={k} value={k}>{v.label}</option>))}
          </select>
          <Button variant="secondary" size="sm" onClick={bulkChangeStage} disabled={!bulkStage || bulkBusy}>{bulkBusy ? 'Working…' : 'Change stage'}</Button>
          {bulkStagePrompt && (
            <StageDatesModal
              title={`Move ${bulkStagePrompt.targets.length} deal${bulkStagePrompt.targets.length === 1 ? '' : 's'} to ${STATUS_CFG[bulkStagePrompt.stage]?.label || bulkStagePrompt.stage}`}
              description={`${namesOf(bulkStagePrompt.targets)}. The dates are saved on each deal; the stage history records the change.`}
              asks={bulkStagePrompt.asks} today={isoToday()}
              initial={initialStageDates(bulkStagePrompt.asks, {}, isoToday())}
              insuranceReminder={bulkStagePrompt.targets.some(d => reachesExchange(d.status, bulkStagePrompt.stage))}
              onCancel={() => setBulkStagePrompt(null)}
              onSave={dates => { const p = bulkStagePrompt; setBulkStagePrompt(null); runBulkStage(p.stage, p.targets, dates) }}/>
          )}
          <Button variant="ghost" size="sm" destructive onClick={bulkTrash} disabled={bulkBusy}>Move to Trash</Button>
          <span style={{flex:1}}/>
          {filtered.some(d => !compareIds.includes(d.id)) && (
            <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={()=>setCompareIds(prev => [...new Set([...prev, ...filtered.map(d => d.id)])])}>Select all {filtered.length} shown</Button>
          )}
          <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={()=>setCompareIds([])}>Clear selection</Button>
        </div>
      )}

      {loading
        ? <SkeletonList count={5}/>
        : loadError
          ? <div className="card" style={{padding:48,textAlign:'center'}}>
              <div style={{display:'flex',justifyContent:'center',marginBottom:12}}><Icon name="alert-triangle" size={34} color={T.red}/></div>
              <div style={{fontFamily:mono,fontSize:12,color:T.red,marginBottom:16}}>Couldn't load deals — {loadError}</div>
              <Button variant="secondary" onClick={loadDeals}>Retry</Button>
            </div>
        : filtered.length === 0
          ? <div className="card">
              {deals.length > 0
                ? <EmptyState icon="target" title="No deals match these filters" body="Change or clear the filters to see more deals."
                    action={<Button variant="secondary" onClick={()=>{ chooseView(''); setSearch('') }}>Clear filters</Button>}/>
                : <EmptyState icon="target" title="No deals yet" body="Add your first deal to analyse."
                    action={<Button icon="plus" onClick={()=>createNewDeal()} disabled={creatingDeal}>Add deal</Button>}/>}
            </div>
          : <div style={{display:'grid',gap:12}}>
              {filtered.map(deal => {
                const co = companies.find(c=>c.id===deal.company_id)
                const sc = STATUS_CFG[deal.status]||STATUS_CFG.analysing
                // Same maths as the deal editor — see src/lib/dealMetrics.js.
                const { cashIn, grossMonthlyRent: grossRent, grossYield, monthlyProfit, notAssessed } = computeDealMetrics(deal)
                const counts = docCounts[deal.id]
                const inCompare = compareIds.includes(deal.id)

                return (
                  <div key={deal.id} className="card" style={{padding:'18px 20px',borderLeft:`3px solid ${sc.color}`,cursor:'pointer',transition:'transform 0.18s'}}
                    onMouseEnter={e=>e.currentTarget.style.transform='translateY(-1px)'}
                    onMouseLeave={e=>e.currentTarget.style.transform='none'}
                    {...pressable(()=>openDeal(deal))}>
                    <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:10}}>
                      {counts?.cover && (
                        <SignedPhoto path={counts.cover} alt="" wrapAnchor={false} thumb={THUMB_CARD}
                          style={{width:64,height:64,objectFit:'cover',borderRadius:6,border:`1px solid ${T.border}`,flexShrink:0}}/>
                      )}
                      {/* flex-basis lets the action buttons drop to their own
                          row on a phone instead of squeezing the figures. */}
                      <div style={{flex:'1 1 260px',minWidth:0}}>
                        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4,flexWrap:'wrap'}}>
                          <span style={{fontSize:15,fontWeight:700,color:T.text}}>{deal.name}</span>
                          <span style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,padding:'2px 8px',borderRadius:6,background:sc.color+'22',color:sc.color}}>{sc.label}</span>
                          {co && <span style={{fontFamily:mono,fontSize:FS.xs,fontWeight:700,padding:'2px 8px',borderRadius:4,background:(co.color||T.gold)+'22',color:co.color||T.goldText}}>{co.abbr}</span>}
                          <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>{DEAL_TYPE_LABELS[deal.deal_type]||'BTL'}{deal.is_auction?' · Auction':''}</span>
                          <DocCountBadge counts={counts} T={T}/>
                          <GroupBadge deal={deal} groups={groups} T={T}/>
                        </div>
                        {deal.address && <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:8}}>{deal.address}</div>}
                        <DealProgressLine deal={deal} T={T}/>
                        <div style={{display:'flex',gap:20,flexWrap:'wrap'}}>
                          <div><div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Purchase</div><div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.text}}>{fmt(deal.purchase_price)}</div></div>
                          <div><div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Gross yield</div>{notAssessed ? <NotAssessed reason={notAssessed} T={T}/> : <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:grossYield>=6?T.green:grossYield>=4?T.amber:T.red}}>{fmtPct(grossYield)}</div>}</div>
                          <div><div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Mo. profit</div>{notAssessed ? <NotAssessed reason={notAssessed} T={T}/> : <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:monthlyProfit>0?T.green:T.red}}>{fmt(monthlyProfit)}</div>}</div>
                          <div><div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Cash in</div><div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.text}}>{fmt(cashIn)}</div></div>
                          {(() => {
                            const scoreData = api.calcDealScore({ ...deal, expected_rent: grossRent })
                            const scoreColor = scoreData.score >= 70 ? T.green : scoreData.score >= 55 ? T.amber : T.red
                            return (
                              <div>
                                <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Deal score</div>
                                {scoreData.score == null ? <NotAssessed reason={scoreData.reason} T={T}/> :
                                <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:scoreColor,display:'flex',alignItems:'center',gap:6}}>
                                  {scoreData.score}/100
                                  <span style={{fontSize:FS.xs,padding:'2px 6px',borderRadius:4,background:scoreColor+'22',color:scoreColor,textTransform:'uppercase'}}>{scoreData.rating}</span>
                                </div>}
                              </div>
                            )
                          })()}
                        </div>
                      </div>
                      <div style={{display:'flex',gap:8,alignItems:'center'}} onClick={e=>e.stopPropagation()}>
                        <button onClick={()=>openDeal(deal)}
                          style={{fontFamily:SANS,fontSize:FS.sm,padding:'4px 12px',borderRadius:4,cursor:'pointer',border:`1px solid ${T.gold}`,background:T.gold+'22',color:T.goldText}}>
                          Edit →
                        </button>
                        {/* Select stays visible: it's a multi-select toggle
                            whose state needs to show on the card. Two or three
                            selected deals can be compared; any number can be
                            moved to a stage or to Trash from the bulk bar. Copy
                            and Delete live in the ⋯ menu; Delete still confirms. */}
                        <button onClick={()=>setCompareIds(prev=>inCompare?prev.filter(id=>id!==deal.id):[...prev,deal.id])}
                          aria-pressed={inCompare} aria-label={`Select ${deal.name || 'deal'}`}
                          title="Select to compare (2 or 3 deals) or to change several deals at once"
                          style={{fontFamily:SANS,fontSize:FS.sm,padding:'4px 10px',borderRadius:4,cursor:'pointer',
                            border:`1px solid ${inCompare?T.gold:T.border}`,background:inCompare?T.gold+'22':'transparent',color:inCompare?T.goldText:T.muted}}>
                          {inCompare?'✓ Selected':'Select'}
                        </button>
                        <ActionMenu buttonLabel={`More actions for ${deal.name}`} items={[
                          { label: 'Copy deal', icon: 'file-text', onSelect: () => setCopyTarget(deal) },
                          { divider: true },
                          { label: 'Delete', icon: 'trash', destructive: true, onSelect: () => deleteDeal(deal.id) },
                        ]}/>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
      }

      {/* Copy picker — asks what to carry over before duplicating */}
      {copyTarget && (
        <CopyDealModal deal={copyTarget} busy={copyBusy}
          onClose={()=>setCopyTarget(null)} onConfirm={runCopy}/>
      )}

      {/* Compare modal */}
      {showCompare && selectedDeals.length >= 2 && selectedDeals.length <= 3 && (
        <CompareModal deals={selectedDeals} companies={companies} onClose={()=>setShowCompare(false)}/>
      )}
      </div>}
    </div>
  )


}

// ── CASHFLOW PANEL ────────────────────────────────────────────────────────────
// Shows aggregate cash commitments across all live deals, split by status
// group (pipeline / committed / refurb pending) and by time horizon
// (next 30 / 31-60 / 61-90 / 91+ / undated). Collapsible — for users with
// hundreds of deals or who don't want the dashboard front and centre.

// Breakdown sublist — shown when a group/bucket row is expanded. Lists each
// contributing deal and property with name, key info, and the unpaid amount.
// Pure presentational; no state of its own.
function CashflowBreakdown({ deals = [], properties = [], T }) {
  if (deals.length === 0 && properties.length === 0) {
    return (
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,padding:'8px 28px',fontStyle:'italic'}}>
        No items yet.
      </div>
    )
  }
  // Indent the breakdown so the user can see it belongs to the parent row.
  const itemRow = {
    display:'grid',gridTemplateColumns:'auto 1fr auto auto',gap:10,alignItems:'center',
    padding:'7px 12px 7px 32px',
    fontFamily:mono,fontSize:11,
    borderBottom:`1px solid ${T.border}`,
  }
  return (
    <div style={{marginTop:4,marginBottom:4,paddingTop:2,paddingBottom:2}}>
      {/* Deals section */}
      {deals.length > 0 && (
        <>
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',padding:'8px 12px 4px 32px'}}>
            From deals
          </div>
          {deals.map(d => {
            const cf = d._cashflow || {}
            return (
              <div key={`d-${d.id}`} style={itemRow}>
                <span aria-hidden="true" style={{display:'flex',color:T.muted}}><Icon name="target" size={14}/></span>
                <div style={{minWidth:0}}>
                  <div style={{color:T.text,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{d.name || d.address || 'Untitled deal'}</div>
                  {cf.unitOf && (
                    <div style={{fontSize:FS.xs,color:T.blue,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>Unit of {cf.unitOf}: counted on the parent</div>
                  )}
                  {d.address && d.address !== d.name && (
                    <div style={{fontSize:FS.xs,color:T.muted,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{d.address}</div>
                  )}
                </div>
                <div style={{textAlign:'right',color:T.muted,fontSize:11}}>{fmt(cf.headline || 0)}</div>
                <div style={{textAlign:'right',color:T.goldText,fontWeight:700,fontSize:11}}>{fmt(cf.cashOut || 0)}</div>
              </div>
            )
          })}
        </>
      )}

      {/* Properties section */}
      {properties.length > 0 && (
        <>
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',padding:'8px 12px 4px 32px'}}>
            From properties
          </div>
          {properties.map(p => {
            const rcf = p._refurbCashflow || {}
            // Figures come from the property's refurb projects (Refurbs page):
            // headline = agreed price, cash out = remaining to pay.
            const sourceTag = rcf.count > 1
              ? { label: `${rcf.count} refurbs`, color: T.blue }
              : rcf.trigger ? null : { label: 'No target date', color: T.amber }
            return (
              <div key={`p-${p.id}`} style={itemRow}>
                <span aria-hidden="true" style={{display:'flex',color:T.muted}}><Icon name="home" size={14}/></span>
                <div style={{minWidth:0}}>
                  <div style={{color:T.text,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',display:'flex',alignItems:'center',gap:6}}>
                    <span style={{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{p.name || p.address || 'Untitled property'}</span>
                    {sourceTag && (
                      <span style={{fontSize:FS.xs,fontWeight:700,padding:'1px 6px',borderRadius:4,background:sourceTag.color+'22',color:sourceTag.color,flexShrink:0}}>
                        {sourceTag.label}
                      </span>
                    )}
                  </div>
                  <div style={{fontSize:FS.xs,color:T.muted}}>{p.status || '—'}{p.address && p.address !== p.name ? ` · ${p.address}` : ''}</div>
                </div>
                <div style={{textAlign:'right',color:T.muted,fontSize:11}}>{fmt(rcf.headline || 0)}</div>
                <div style={{textAlign:'right',color:T.goldText,fontWeight:700,fontSize:11}}>{fmt(rcf.unpaid || 0)}</div>
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}

function CashflowPanel({ deals, properties, coFilter = NO_COMPANIES, T }) {
  const [collapsed, setCollapsed] = useState(false)
  const [view, setView] = useState('group') // 'group' or 'timeline'
  // Which group/bucket row is expanded to show its contributing items.
  // Only one open at a time to keep the panel from getting overwhelming.
  // Cleared when switching between 'group' and 'timeline' views.
  const [expanded, setExpanded] = useState(null)
  const toggleExpanded = (key) => setExpanded(prev => prev === key ? null : key)

  // Filter deals + properties by company. coFilter is the selected set of
  // company ids; [] = everything and '' stands for unassigned (no
  // company_id). Matches the filter semantics used elsewhere in the app.
  const filteredDeals = useMemo(() => (deals || []).filter(d => inCompanySelection(coFilter, d.company_id || '')), [deals, coFilter])

  const filteredProperties = useMemo(() => (properties || []).filter(p => inCompanySelection(coFilter, p.company_id || '')), [properties, coFilter])

  // Aggregate once per filtered list change. Pure function so re-runs are cheap.
  const agg = useMemo(() => aggregateDeals(filteredDeals, filteredProperties), [filteredDeals, filteredProperties])

  // Hide entirely if there are no live (non-dead, non-deleted) deals.
  // 'pipeline' deals with no money entered yet still count — even £0 totals
  // are useful because they tell the user "you have N drafts, set numbers".
  if (agg.totalCount === 0) return null

  const card = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, padding: '20px 22px', marginBottom: 20 }

  if (collapsed) {
    return (
      <div style={card}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',cursor:'pointer'}}
          {...pressable(() => setCollapsed(false))}>
          <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
            <span style={{fontFamily:mono,fontSize:11,color:T.goldText,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.1em'}}>Cashflow</span>
            <span style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.text}}>{fmt(agg.totalHeadline)}</span>
            <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>headline · {fmt(agg.totalCashOut)} cash out · {agg.totalCount} {agg.totalCount===1?'item':'items'}</span>
          </div>
          <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>▼ Expand</span>
        </div>
      </div>
    )
  }

  return (
    <div style={card}>
      {/* Header row: title + view toggle + collapse */}
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10,marginBottom:14}}>
        <div>
          <div style={{fontFamily:mono,fontSize:11,color:T.goldText,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:2}}>Cashflow Across Active Deals</div>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>Aggregate cash commitments. Updates as you change deal stages and dates.</div>
        </div>
        <div style={{display:'flex',gap:6,alignItems:'center'}}>
          {[['group','By stage'],['timeline','By date']].map(([v,l])=>(
            <button key={v} onClick={()=>{setView(v); setExpanded(null)}}
              style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 10px',borderRadius:4,cursor:'pointer',
                border:`1px solid ${view===v?T.gold:T.border}`,
                background:view===v?T.gold+'22':'transparent',
                color:view===v?T.goldText:T.muted}}>
              {l}
            </button>
          ))}
          <button onClick={()=>setCollapsed(true)}
            style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 10px',borderRadius:4,cursor:'pointer',border:`1px solid ${T.border}`,background:'transparent',color:T.muted}}>
            ▲ Collapse
          </button>
        </div>
      </div>

      {/* Headline figures — always visible at the top */}
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14,marginBottom:18,paddingBottom:16,borderBottom:`1px solid ${T.border}`}}>
        <div>
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:4}}>Total headline value</div>
          <div style={{fontFamily:mono,fontSize:22,fontWeight:700,color:T.text,letterSpacing:'-0.02em'}}>{fmt(agg.totalHeadline)}</div>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:2}}>Full deal cost · {agg.totalCount} {agg.totalCount===1?'item':'items'}</div>
        </div>
        <div>
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:4}}>Cash out of pocket</div>
          <div style={{fontFamily:mono,fontSize:22,fontWeight:700,color:T.goldText,letterSpacing:'-0.02em'}}>{fmt(agg.totalCashOut)}</div>
          <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:2}}>After mortgage / bridge financing</div>
        </div>
      </div>

      {/* Detail rows — by stage or by time bucket */}
      {view === 'group' && (
        <div style={{display:'grid',gap:8}}>
          {['pipeline','committed','refurb'].map(g => {
            const row = agg.byGroup[g]
            const dealCount = row.deals.length
            const propCount = row.properties.length
            // Build a count phrase that mentions both sources when relevant
            const countParts = []
            if (dealCount > 0) countParts.push(`${dealCount} ${dealCount===1?'deal':'deals'}`)
            if (propCount > 0) countParts.push(`${propCount} ${propCount===1?'property':'properties'}`)
            const countLabel = countParts.join(' + ') || 'No items'

            if (row.count === 0) return (
              <div key={g} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 12px',background:T.bg,borderRadius:6,opacity:0.5}}>
                <div>
                  <div style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.muted}}>{STATUS_GROUP_LABEL[g]}</div>
                  <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.faint,marginTop:1}}>{STATUS_GROUP_DESC[g]}</div>
                </div>
                <div style={{fontFamily:mono,fontSize:11,color:T.faint}}>No items</div>
              </div>
            )
            const isOpen = expanded === `g:${g}`
            return (
              <div key={g}>
                {/* Clickable header row — entire row is the click target,
                    chevron on the left signposts the action. */}
                <div {...pressable(()=>toggleExpanded(`g:${g}`))} style={{display:'grid',gridTemplateColumns:'auto 1fr auto auto',gap:14,alignItems:'center',padding:'10px 12px',background:T.bg,borderRadius:6,cursor:'pointer',userSelect:'none'}}>
                  <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,width:12,display:'inline-block',transition:'transform 0.15s',transform:isOpen?'rotate(90deg)':'none'}}>▶</span>
                  <div>
                    <div style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text}}>{STATUS_GROUP_LABEL[g]}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:1}}>{STATUS_GROUP_DESC[g]} · {countLabel}</div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.text}}>{fmt(row.headline)}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted}}>headline</div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.goldText}}>{fmt(row.cashOut)}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted}}>cash out</div>
                  </div>
                </div>
                {/* Breakdown — items contributing to this group's totals */}
                {isOpen && <CashflowBreakdown deals={row.deals} properties={row.properties} T={T}/>}
              </div>
            )
          })}
          {/* Property refurbs are managed on the Refurbs page; point there. */}
          {agg.propertyRefurbCount > 0 && (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,padding:'8px 12px',fontStyle:'italic',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
              <span>Refurb figures are the agreed price less payments logged on each refurb.{agg.propertyRefurbUndated > 0 ? ` ${agg.propertyRefurbUndated} ${agg.propertyRefurbUndated===1?'has':'have'} no target finish date.` : ''}</span>
              <a href="#/refurbs" style={{display:'inline-flex',alignItems:'center',minHeight:'var(--tap-min, 0px)',color:T.goldText,fontStyle:'normal',fontWeight:700,textDecoration:'none'}}>Open refurbs →</a>
            </div>
          )}
        </div>
      )}

      {view === 'timeline' && (
        <div style={{display:'grid',gap:8}}>
          {TIME_BUCKETS.map(b => {
            const row = agg.byBucket[b]
            if (row.count === 0) return null  // hide empty buckets in timeline view, less noise
            const dealCount = row.deals.length
            const propCount = row.properties.length
            const countParts = []
            if (dealCount > 0) countParts.push(`${dealCount} ${dealCount===1?'deal':'deals'}`)
            if (propCount > 0) countParts.push(`${propCount} ${propCount===1?'property':'properties'}`)
            const countLabel = countParts.join(' + ')
            const urgent = b === 'overdue' || b === '0-30'
            const labelColor = b === 'overdue' ? T.red : b === '0-30' ? T.amber : T.text
            const isOpen = expanded === `b:${b}`
            return (
              <div key={b}>
                <div {...pressable(()=>toggleExpanded(`b:${b}`))} style={{display:'grid',gridTemplateColumns:'auto 1fr auto auto',gap:14,alignItems:'center',padding:'10px 12px',background:urgent?(b==='overdue'?T.red+'11':T.amber+'11'):T.bg,borderRadius:6,borderLeft:urgent?`3px solid ${b==='overdue'?T.red:T.amber}`:'none',cursor:'pointer',userSelect:'none'}}>
                  <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,width:12,display:'inline-block',transition:'transform 0.15s',transform:isOpen?'rotate(90deg)':'none'}}>▶</span>
                  <div>
                    <div style={{fontFamily:mono,fontSize:11,fontWeight:700,color:labelColor}}>{TIME_BUCKET_LABEL[b]}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:1}}>{countLabel}</div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.text}}>{fmt(row.headline)}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted}}>headline</div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.goldText}}>{fmt(row.cashOut)}</div>
                    <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted}}>cash out</div>
                  </div>
                </div>
                {isOpen && <CashflowBreakdown deals={row.deals} properties={row.properties} T={T}/>}
              </div>
            )
          })}
          {/* Helpful nudge if too many items are 'undated' — hint them to fill in dates */}
          {agg.byBucket.undated.count > agg.totalCount / 2 && (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,padding:'8px 12px',fontStyle:'italic'}}>
              Most items don't have dates set. Add completion and refurb dates in each deal's Timeline section, and a target finish on each refurb in Refurbs, to see them in 30/60/90 day buckets.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── DEAL DETAIL ────────────────────────────────────────────────────────────────
function DealDetail({ deal, companies, user, showToast, onBack, onSave, onDelete, onConvert, allDeals = [], groups = null, properties = [], refurbProjects = [], onOpenDeal, onRefurbProjectCreated }) {
  const { T } = useTheme()
  const confirmDialog = useConfirm()
  // The calculator is a two-column layout (inputs | sticky results). On a
  // phone the fixed 320px results column left ~30px for the inputs.
  const isMobile = useIsMobile()
  const [tab, setTab]     = useState('calculator')
  const [form, setForm]   = useState(deal ? { ...deal } : {})
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  // Deal PDF contacts: off by default, only for an internal copy.
  const [pdfContacts, setPdfContacts] = useState(false)
  // Ref for the title input so the Edit button can focus + select-all,
  // making it visually obvious the title is editable. Without this affordance
  // the title looks like static text (Georgia serif, no border) and people
  // don't realise they can click it.
  const nameInputRef = useRef(null)
  // Ref mirror of `form` so async handlers (auto-save on blur) read the
  // latest value, not a stale closure. React batches state updates between
  // events, but for change+blur in rapid succession the blur handler can
  // capture an out-of-date `form`. Reading from a ref avoids that.
  const formRef = useRef(form)
  useEffect(() => { formRef.current = form }, [form])
  // Stage history (deal_stage_events, written by a DB trigger). Re-read
  // whenever the saved deal changes, so a stage change shows straight away.
  const [stageEvents, setStageEvents] = useState(null)
  const [stagePrompt, setStagePrompt] = useState(null) // { to, asks }: stage move awaiting its real date(s)
  useEffect(() => {
    if (!deal?.id) return
    let live = true
    api.fetchDealStageEvents(deal.id).then(r => { if (live) setStageEvents(r) }).catch(() => { if (live) setStageEvents([]) })
    return () => { live = false }
  }, [deal?.id, deal?.status, deal?.updated_at])
  // Track when we last successfully saved, for the "Saved ✓" indicator.
  const [savedAt, setSavedAt] = useState(0)
  // showJustSaved is true for ~2s after each save, then auto-clears.
  // We use a separate boolean state (rather than checking savedAt against
  // a clock) so the UI doesn't need to re-render on a timer.
  const [showJustSaved, setShowJustSaved] = useState(false)
  useEffect(() => {
    if (!savedAt) return
    setShowJustSaved(true)
    const t = setTimeout(() => setShowJustSaved(false), 2000)
    return () => clearTimeout(t)
  }, [savedAt])

  if (!deal) return null

  const sect = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8, display:'block' }
  const sectionCard = { background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'20px 22px' }

  const set = (field, value) => setForm(prev => ({ ...prev, [field]: value }))
  // Change a field and save it straight away. The ref is updated first: the
  // effect that mirrors form into formRef only runs after the re-render, so
  // set() followed by handleSave() used to save the PREVIOUS stage.
  const setAndSave = (field, value) => {
    formRef.current = { ...formRef.current, [field]: value }
    set(field, value)
    handleSave()
  }
  const setManyAndSave = (patch) => {
    formRef.current = { ...formRef.current, ...patch }
    setForm(prev => ({ ...prev, ...patch }))
    handleSave()
  }
  // Moving to (or past) Exchanged or Completed asks for the real date first
  // (lib/dealStageDates); the stage and the dates are saved together, and
  // Cancel leaves the stage as it was.
  const changeStage = to => {
    const asks = stageDatesToAsk(form.status, to)
    if (asks.length) setStagePrompt({ to, asks })
    else setAndSave('status', to)
  }
  const num = (field) => parseFloat(form[field]) || 0

  // ── CALCULATIONS ────────────────────────────────────────────────────────────
  // Shared with the list card, compare modal and pipeline so every screen
  // agrees on the numbers. See src/lib/dealMetrics.js.
  const {
    sd, loanAmount, mortgageFee, totalAcquisition, cashIn, isInterestOnly, monthlyRepayment,
    grossMonthlyRent, effectiveRent, agentFee, maintenanceFee, hmoExtras, totalMonthlyCosts,
    monthlyProfit, annualProfit, grossYield, netYield, cashOnCash, roce, payback,
    brrrNewLoan, brrrNewRepayment, brrrMoneyLeft, brrrCashOnCash, notAssessed,
  } = computeDealMetrics(form)
  // Unassessed returns read "Not assessed", never 0% or a loss.
  const NA = 'Not assessed'

  async function handleSave() {
    setSaving(true)
    // Read from the ref, not closure — guarantees we save the latest form
    // even if the blur fired before React re-rendered after the change.
    const ok = await onSave(formRef.current)
    if (ok) setSavedAt(Date.now())
    setSaving(false)
  }

  // Silent variant used by auto-save on blur. No toast, just a brief
  // visual indicator. Identical save logic otherwise.
  async function autoSave() {
    setSaving(true)
    const ok = await onSave(formRef.current, { silent: true })
    if (ok) setSavedAt(Date.now())
    setSaving(false)
  }

  // New deals are seeded with the standard purchase tracker. When the deal
  // becomes an auction purchase or a BRRR, offer to swap in the matching
  // checklist — but only while nothing on the tracker has been ticked,
  // dated or switched, so no progress is ever discarded.
  async function offerTrackerRebuild(next) {
    const isAuction = !!next.is_auction
    const isBRRR = next.deal_type === 'brrr'
    try {
      const [ms, config] = await Promise.all([
        api.fetchDealMilestones(deal.id),
        api.fetchMilestoneDefaults(user?.id).catch(() => ({})),
      ])
      if (!ms.length || api.trackerMatchesType(ms, isAuction, isBRRR)) return
      if (!api.milestonesUntouched(ms, config)) {
        showToast('Purchase tracker kept as it is — it already has progress on it')
        return
      }
      const kind = `${isAuction ? 'auction' : 'standard'} purchase${isBRRR ? ' with BRRR refinance steps' : ''}`
      if (!await confirmDialog({
        title: 'Update the purchase tracker?',
        body: `Nothing on this deal's tracker has been ticked or dated yet. Replace its steps with the checklist for a ${kind}?`,
        confirmLabel: 'Update tracker',
        cancelLabel: 'Keep current steps',
      })) return
      await api.rebuildMilestones(deal.id, isAuction, isBRRR, config)
      showToast('Purchase tracker updated')
    } catch (e) { showToast(e.message || 'Could not update the purchase tracker', 'error') }
  }

  // Shareable PDF pack: the whole analysis plus costs & funding, contacts,
  // tracker, notes, documents and photos. Reads the ref so unsaved edits are included.
  async function exportPdf() {
    setExporting(true)
    try {
      const current = formRef.current
      const res = await exportDealPdf({ deal: current, company: companies.find(c => c.id === current.company_id), includeContacts: pdfContacts, refurbProject: linkedRefurb })
      showToast(`Deal pack downloaded (${res.pages} page${res.pages === 1 ? '' : 's'}${res.photos ? `, ${res.photos} photo${res.photos === 1 ? '' : 's'}` : ''})`)
    } catch (e) { showToast('Could not build the PDF: ' + (e.message || 'unknown error'), 'error') }
    setExporting(false)
  }

  // One-row CSV of this deal's costs and funding position, from the same
  // export model as the company / All Deals CSVs (contacts never included).
  async function exportCsv() {
    setExporting(true)
    try {
      const current = formRef.current
      await runDealExport('csv', { deals: [current], companies, refurbProjects, filters: { companyId: current.company_id || '', status: 'all', dealId: current.id } })
      showToast('Deal CSV downloaded')
    } catch (e) { showToast('Could not build the CSV: ' + (e.message || 'unknown error'), 'error') }
    setExporting(false)
  }

  // InputRow and ResultRow are defined at module level to avoid focus loss

  const sc = STATUS_CFG[form.status]||STATUS_CFG.analysing
  const co = companies.find(c=>c.id===form.company_id)
  // Group purchase and refurb link, from the saved deal list.
  const groupParent = groups ? groups.parentFor(deal) : null
  const groupUnits = groups ? groups.unitsOf(deal) : []
  const linkedRefurb = form.refurb_project_id ? (refurbProjects.find(p => p.id === form.refurb_project_id && !p.deleted_at) || null) : null

  const tabStyle = (k) => ({
    fontFamily:mono, fontSize:11, padding:'7px 14px', borderRadius:6, border:'none',
    cursor:'pointer', background: tab===k ? T.gold+'22' : 'transparent',
    color: tab===k ? T.goldText : T.muted, fontWeight: tab===k ? 700 : 400,
  })

  return (
    <div className="fade">
      {/* Header */}
      <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:20,flexWrap:'wrap'}}>
        <Button variant="secondary" size="sm" onClick={onBack}>← All deals</Button>
        <div style={{flex:1,display:'flex',alignItems:'center',gap:6}}>
          <input ref={nameInputRef} value={form.name} onChange={e=>set('name',e.target.value)} onBlur={handleSave}
            style={{fontSize:20,fontWeight:700,background:'none',border:'none',color:T.text,flex:1,minWidth:0,fontFamily:'Georgia,serif'}}
            placeholder="Deal name…"/>
          {/* Edit button signposts that the title is editable. Clicking
              focuses the input and selects the whole text so the user can
              start typing immediately. */}
          <Button variant="secondary" size="sm" type="button" onClick={() => {
              if (nameInputRef.current) {
                nameInputRef.current.focus()
                nameInputRef.current.select()
              }
            }} title="Rename deal" style={{flexShrink:0}}>
            Edit
          </Button>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
          {/* Save status indicator. Shows "Saving…" while a save is in
              flight, "Saved ✓" briefly after success (auto-hides via the
              showJustSaved memo). Sits to the left of the controls so users
              can see at a glance their auto-save is working. */}
          {saving ? (
            <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>Saving…</span>
          ) : showJustSaved ? (
            <span style={{fontFamily:mono,fontSize:FS.xs,color:T.green}}>Saved ✓</span>
          ) : null}
          <select value={form.status} onChange={e=>changeStage(e.target.value)} aria-label="Deal stage"
            style={{fontFamily:SANS,fontSize:FS.sm,background:sc.color+'22',border:`1px solid ${sc.color}44`,color:sc.color,borderRadius:6,padding:'6px 10px',fontWeight:700}}>
            {Object.entries(STATUS_CFG).map(([k,v])=>(<option key={k} value={k}>{v.label}</option>))}
          </select>
          <Button variant="primary" size="sm" onClick={handleSave} disabled={saving}>
            {saving?'Saving…':'Save'}
          </Button>
          <Button variant="secondary" size="sm" onClick={exportPdf} disabled={exporting} title="Download a PDF pack of this deal to share">
            {exporting ? 'Building PDF…' : 'Download PDF'}
          </Button>
          <label title="Contact names, phone numbers and emails are left out unless ticked (internal copies only)"
            style={{display:'flex',alignItems:'center',gap:4,fontFamily:SANS,fontSize:FS.xs,color:T.muted,cursor:'pointer'}}>
            <input type="checkbox" checked={pdfContacts} onChange={e=>setPdfContacts(e.target.checked)}/> incl. contacts
          </label>
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={exporting} title="Download this deal's costs, funding and cash need as CSV">
            CSV
          </Button>
          {isPostCompletion(form.status) && (
            <Button variant="primary" size="sm" onClick={()=>onConvert&&onConvert(form)}>Convert to property →</Button>
          )}
          <Button variant="secondary" size="sm" onClick={onDelete} destructive>Delete</Button>
        </div>
      </div>

      <DealLifecycleTracker status={form.status} deal={form} events={stageEvents} T={T}/>
      {stagePrompt && (
        <StageDatesModal
          title={`Move to ${STATUS_CFG[stagePrompt.to]?.label || stagePrompt.to}`}
          description={form.name || form.address || undefined}
          asks={stagePrompt.asks} today={isoToday()} deal={form}
          initial={initialStageDates(stagePrompt.asks, form, isoToday())}
          insuranceReminder={reachesExchange(form.status, stagePrompt.to)}
          onCancel={() => setStagePrompt(null)}
          onSave={dates => { setStagePrompt(null); setManyAndSave({ status: stagePrompt.to, ...dates }) }}/>
      )}

      {/* Meta row */}
      <div style={{display:'flex',gap:12,marginBottom:20,flexWrap:'wrap'}}>
        <input value={form.address||''} onChange={e=>set('address',e.target.value)}
          onBlur={async e => {
            const addr = e.target.value.trim()
            // Decide whether to auto-rename the deal title.
            // We auto-rename when the title is one of:
            //   - empty
            //   - a default placeholder ('New Deal' / 'New Deal (copy)')
            //   - the previous saved address (i.e. it was last auto-named
            //     and the user is just fixing a typo or refining the address)
            // We do NOT auto-rename when the title differs from the old
            // address, since that means the user has manually titled the
            // deal something custom (e.g. "Watts Moses House — try 2") and
            // we don't want to clobber that.
            const wasAutoNamed = !form.name
              || form.name === 'New Deal'
              || form.name === 'New Deal (copy)'
              || (deal.address && form.name === deal.address)
              || (deal.address && form.name.trim() === deal.address.trim())
            if (addr && wasAutoNamed) {
              set('name', addr)
              await onSave({ ...form, address: addr, name: addr })
            } else {
              await handleSave()
            }
          }}
          placeholder="Property address (auto-names deal)"
          style={{flex:2,minWidth:200,fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}/>
        <select value={form.company_id||''} onChange={e=>setAndSave('company_id',e.target.value||null)}
          style={{flex:1,minWidth:160,fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}>
          <option value="">Unassigned company</option>
          {companies.map(c=>(<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
      </div>

      {/* Where the purchase is up to: legal step (conveyancing only, optional)
          and what is holding it up. Above the tabs so it shows on the
          Purchase Tracker and everywhere else in the deal. */}
      <div style={{display:'flex',gap:12,marginBottom:20,flexWrap:'wrap',alignItems:'flex-end'}}>
        {showsLegalStep(form.status) && (
          <label style={{flex:1,minWidth:220}}>
            <span style={sect}>Current legal step (optional)</span>
            <select value={form.legal_step||''} onChange={e=>setAndSave('legal_step',e.target.value||null)} aria-label="Current legal step"
              style={{width:'100%',fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}>
              <option value="">Not set</option>
              {LEGAL_STEPS.map((st,i)=>(<option key={st.key} value={st.key}>{i+1}. {st.label}</option>))}
            </select>
          </label>
        )}
        {!showsLegalStep(form.status) && form.legal_step && (
          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,alignSelf:'center'}}>Last legal step: {LEGAL_STEP_LABEL[form.legal_step]||form.legal_step}</div>
        )}
        <label style={{flex:2,minWidth:260}}>
          <span style={sect}>Next action / blocker</span>
          <input value={form.next_action||''} onChange={e=>set('next_action',e.target.value)} onBlur={autoSave}
            aria-label="Next action or blocker" maxLength={500}
            placeholder="e.g. Waiting on seller's replies to enquiries"
            style={{width:'100%',boxSizing:'border-box',fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${form.next_action?T.amber+'88':T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}/>
        </label>
        {/* Attention is separate from the stage: a delay never moves the
            deal backwards through the lifecycle. */}
        <label style={{flex:1,minWidth:170}}>
          <span style={sect}>Attention</span>
          <select value={form.attention_status||''} onChange={e=>setAndSave('attention_status',e.target.value||null)} aria-label="Attention status"
            style={{width:'100%',fontFamily:SANS,fontSize:FS.sm,background:form.attention_status?(ATTENTION_CFG[form.attention_status]?.color||T.muted)+'18':T.surface,border:`1px solid ${form.attention_status?(ATTENTION_CFG[form.attention_status]?.color||T.border)+'66':T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}>
            <option value="">Not set</option>
            {ATTENTION_STATUSES.map(a=>(<option key={a.key} value={a.key}>{a.label}</option>))}
          </select>
        </label>
        <label style={{flex:1,minWidth:150}}>
          <span style={sect}>Action owner</span>
          <input value={form.next_action_owner||''} onChange={e=>set('next_action_owner',e.target.value)} onBlur={autoSave}
            aria-label="Next action owner" maxLength={120} placeholder="e.g. Tiffany"
            style={{width:'100%',boxSizing:'border-box',fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}/>
        </label>
        <label style={{flex:1,minWidth:150}}>
          <span style={sect}>Due</span>
          <input type="date" value={form.next_action_due||''} onChange={e=>setAndSave('next_action_due',e.target.value||null)}
            aria-label="Next action due date"
            style={{width:'100%',boxSizing:'border-box',fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${form.next_action_due && form.next_action_due < new Date().toISOString().slice(0,10) ? T.red+'88' : T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}/>
        </label>
      </div>

      {/* Group purchase (one acquisition, several units) and, once the
          purchase has completed, the link to its Refurbs project. */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,320px),1fr))',gap:12,marginBottom:20}}>
        <GroupPurchaseCard deal={form} allDeals={allDeals} parent={groupParent} units={groupUnits}
          onChangeParent={id => {
            if (id && wouldCreateLoop(form, id, allDeals)) { showToast('That deal is one of this deal\'s units, so it cannot be its parent', 'error'); return }
            setAndSave('parent_deal_id', id || null)
          }}
          onOpenDeal={onOpenDeal} T={T}/>
        {isPostCompletion(form.status) && (
          <RefurbLinkCard deal={form} allDeals={allDeals} properties={properties} refurbProjects={refurbProjects}
            linked={linkedRefurb} showToast={showToast} confirmDialog={confirmDialog}
            onLink={id => setAndSave('refurb_project_id', id || null)}
            onCreated={onRefurbProjectCreated} T={T}/>
        )}
      </div>

      {/* Tabs */}
      <div style={{display:'flex',gap:4,marginBottom:24,borderBottom:`1px solid ${T.border}`,flexWrap:'wrap'}}>
        {[['calculator','Calculator'],['costs','Costs & funding'],['tracker','Purchase Tracker'],['contacts','Contacts'],['documents','Photos & Documents']].map(([k,l])=>(
          <button key={k} style={tabStyle(k)} onClick={()=>setTab(k)}>{l}</button>
        ))}
      </div>

      {/* ── CALCULATOR TAB ── */}
      {tab === 'calculator' && (
        <div style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 320px',gap:24,alignItems:'start'}}>
          <div style={{display:'grid',gap:16}}>

            {/* Deal type & purchase type */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Deal type</span>
              <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:14}}>
                {DEAL_TYPES.map(t=>(
                  <button key={t} onClick={()=>{
                    const changed = (form.deal_type || 'btl') !== t
                    set('deal_type',t); setTimeout(autoSave,0)
                    if (changed) offerTrackerRebuild({ ...formRef.current, deal_type: t })
                  }}
                    style={{fontFamily:SANS,fontSize:FS.sm,padding:'6px 14px',borderRadius:4,cursor:'pointer',
                      border:`1px solid ${form.deal_type===t?T.gold:T.border}`,
                      background:form.deal_type===t?T.gold+'22':'transparent',
                      color:form.deal_type===t?T.goldText:T.muted}}>
                    {DEAL_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
              <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:10}}>
                {Object.entries(PURCHASE_TYPES).map(([k,l])=>(
                  <button key={k} onClick={()=>{set('purchase_type',k); setTimeout(autoSave,0)}}
                    style={{fontFamily:SANS,fontSize:FS.sm,padding:'6px 14px',borderRadius:4,cursor:'pointer',
                      border:`1px solid ${form.purchase_type===k?T.blue:T.border}`,
                      background:form.purchase_type===k?T.blue+'22':'transparent',
                      color:form.purchase_type===k?T.blue:T.muted}}>
                    {l}
                  </button>
                ))}
              </div>
              <div style={{display:'flex',gap:16,flexWrap:'wrap'}}>
                <label style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,display:'flex',alignItems:'center',gap:6,cursor:'pointer'}}>
                  <input type="checkbox" checked={!!form.is_auction} onChange={e=>{
                    const v = e.target.checked
                    set('is_auction',v); setTimeout(autoSave,0)
                    offerTrackerRebuild({ ...formRef.current, is_auction: v })
                  }} style={{width:'auto',margin:0}}/>
                  Auction purchase
                </label>
                <label style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,display:'flex',alignItems:'center',gap:6,cursor:'pointer'}}>
                  <input type="checkbox" checked={!!form.is_additional_property}
                    onChange={e=>{
                      // Mutually exclusive: ticking "additional property" means
                      // they're not a first-time buyer. Untick the other to
                      // avoid an impossible combination of SDLT bands.
                      const v = e.target.checked
                      set('is_additional_property', v)
                      if (v) set('is_first_time_buyer', false)
                      setTimeout(autoSave,0)
                    }}
                    style={{width:'auto',margin:0}}/>
                  Additional property (+5% SDLT surcharge)
                </label>
                <label style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,display:'flex',alignItems:'center',gap:6,cursor:'pointer'}}>
                  <input type="checkbox" checked={!!form.is_first_time_buyer}
                    onChange={e=>{
                      const v = e.target.checked
                      set('is_first_time_buyer', v)
                      if (v) set('is_additional_property', false)
                      setTimeout(autoSave,0)
                    }}
                    style={{width:'auto',margin:0}}/>
                  First-time buyer
                </label>
              </div>
            </div>

            {/* Acquisition costs */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Acquisition costs</span>
              <InputRow label="Purchase price" field="purchase_price"form={form} set={set} onBlur={autoSave} T={T}/>
              <div style={{display:'grid',gridTemplateColumns:'1fr auto',gap:12,alignItems:'center',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                <div>
                  <span style={{fontFamily:SANS,fontSize:FS.base,color:T.text}}>Stamp duty (SDLT)</span>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginTop:2}}>
                    {sdltBasisLabel(form.purchase_price, { additional: !!form.is_additional_property, firstTimeBuyer: !!form.is_first_time_buyer, date: dealSdltDate(form) })}
                  </div>
                </div>
                <div style={{display:'flex',alignItems:'center',gap:8}}>
                  <span style={{fontFamily:mono,fontSize:12,color:T.goldText}}>
                    {form.stamp_duty_override != null ? '' : '≈ '}{fmt(sd)}
                  </span>
                  {form.stamp_duty_override == null
                    ? <Button variant="secondary" size="sm" onClick={()=>{set('stamp_duty_override', sd); setTimeout(autoSave,0)}}>Override</Button>
                    : <Button variant="secondary" size="sm" onClick={()=>{set('stamp_duty_override', null); setTimeout(autoSave,0)}} style={{color:T.amber}}>Auto</Button>
                  }
                  {form.stamp_duty_override != null && (
                    <MoneyInput value={form.stamp_duty_override} min={0}
                      onChange={v=>set('stamp_duty_override',v||0)}
                      onBlur={autoSave}
                      style={{fontFamily:mono,fontSize:13,width:110,background:T.bg,border:`1px solid ${T.gold}`,color:T.text,borderRadius:4,padding:'4px 8px',textAlign:'right'}}/>
                  )}
                </div>
              </div>
              <InputRow label="Legal fees" field="legal_fees" form={form} set={set} onBlur={autoSave} T={T}/>
              {!form.show_conv_breakdown ? (
                <div style={{padding:'3px 0',borderBottom:`1px solid ${T.border}`}}>
                  <Button variant="ghost" size="sm" onClick={()=>set('show_conv_breakdown',true)}>
                    + Break into solicitor / searches / disbursements
                  </Button>
                </div>
              ) : (<>
                <InputRow label="→ Solicitor fee" field="solicitor_fee" form={form} set={set} onBlur={autoSave} T={T}/>
                <InputRow label="→ Search fees" field="search_fees" form={form} set={set} onBlur={autoSave} T={T}/>
                <InputRow label="→ Disbursements" field="disbursements" form={form} set={set} onBlur={autoSave} T={T}/>
              </>)}
              <InputRow label="Survey / valuation" field="survey_cost" form={form} set={set} onBlur={autoSave} T={T}/>
              {form.is_auction && <InputRow label="Auction fees" field="auction_fees"form={form} set={set} onBlur={autoSave} T={T}/>}
              <InputRow label="Broker / finder fee" field="broker_fee" form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label="Refurbishment cost" field="refurb_cost"form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label={form.other_costs_label||'Other costs'} field="other_costs"form={form} set={set} onBlur={autoSave} T={T}/>
            </div>

            {/* Finance */}
            {form.purchase_type !== 'cash' && (
              <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
                <span style={sect}>Finance</span>
                <InputRow label="Deposit" field="deposit_percent" prefix="" suffix="%" min={0} step={1} form={form} set={set} onBlur={autoSave} T={T}/>
                {/* Mortgage type toggle */}
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                  <span style={{fontFamily:mono,fontSize:12,color:T.text}}>Mortgage type</span>
                  <div style={{display:'flex',gap:6}}>
                    {[['interest_only','Interest only'],['repayment','Repayment']].map(([k,l])=>(
                      <button key={k} onClick={()=>{set('mortgage_type',k); setTimeout(autoSave,0)}}
                        style={{fontFamily:SANS,fontSize:FS.sm,padding:'4px 12px',borderRadius:4,cursor:'pointer',
                          border:`1px solid ${(form.mortgage_type||'interest_only')===k?T.gold:T.border}`,
                          background:(form.mortgage_type||'interest_only')===k?T.gold+'22':'transparent',
                          color:(form.mortgage_type||'interest_only')===k?T.goldText:T.muted}}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                <InputRow label="Mortgage rate" field="mortgage_rate" prefix="" suffix="% p.a." min={0} step={0.1} form={form} set={set} onBlur={autoSave} T={T}/>
                {(form.mortgage_type||'interest_only') === 'repayment' && (
                  <InputRow label="Mortgage term" field="mortgage_term" prefix="" suffix="years" min={1} step={1} form={form} set={set} onBlur={autoSave} T={T}/>
                )}
                {(form.mortgage_type||'interest_only') === 'interest_only' && (
                  <div style={{display:'flex',justifyContent:'space-between',padding:'8px 0',borderBottom:`1px solid ${T.border}`,fontFamily:mono,fontSize:11}}>
                    <span style={{color:T.muted}}>Term</span>
                    <span style={{color:T.muted}}>Not required for interest-only</span>
                  </div>
                )}
                <InputRow label="Arrangement fee" field="mortgage_fee_percent" prefix="" suffix="% of loan" min={0} step={0.1} form={form} set={set} onBlur={autoSave} T={T}/>
                {num('mortgage_fee_percent') > 0 && (
                  <div style={{display:'flex',justifyContent:'space-between',padding:'4px 0',fontFamily:mono,fontSize:11}}>
                    <span style={{color:T.muted}}>= {fmt(loanAmount * num('mortgage_fee_percent') / 100)} added to costs</span>
                  </div>
                )}
              </div>
            )}

            {/* Income */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Rental income</span>
              {(form.deal_type==='btl'||form.deal_type==='brrr') && (
                <InputRow label="Monthly rent" field="monthly_rent"form={form} set={set} onBlur={autoSave} T={T}/>
              )}
              {form.deal_type==='hmo' && (<>
                <InputRow label="Number of rooms" field="hmo_rooms" prefix="" suffix="rooms" min={1} step={1} form={form} set={set} onBlur={autoSave} T={T}/>
                {/* Rent mode toggle */}
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                  <span style={{fontFamily:mono,fontSize:12,color:T.text}}>Rent entry</span>
                  <div style={{display:'flex',gap:6}}>
                    {[['same','Same rate'],['individual','Per room']].map(([k,l])=>(
                      <button key={k} onClick={()=>{set('hmo_rent_mode',k); setTimeout(autoSave,0)}}
                        style={{fontFamily:SANS,fontSize:FS.sm,padding:'3px 10px',borderRadius:4,cursor:'pointer',
                          border:`1px solid ${(form.hmo_rent_mode||'same')===k?T.gold:T.border}`,
                          background:(form.hmo_rent_mode||'same')===k?T.gold+'22':'transparent',
                          color:(form.hmo_rent_mode||'same')===k?T.goldText:T.muted}}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {(form.hmo_rent_mode||'same')==='same' ? (
                  <InputRow label="Rent per room" field="hmo_rent_per_room" form={form} set={set} onBlur={autoSave} T={T}/>
                ) : (
                  <div style={{padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                    {Array.from({length:Math.max(1,parseInt(form.hmo_rooms)||1)},(_,i)=>{
                      const rents = Array.isArray(form.hmo_room_rents)?form.hmo_room_rents:[]
                      const val = rents[i]??form.hmo_rent_per_room??0
                      return (
                        <div key={i} style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8,gap:12}}>
                          <span style={{fontFamily:mono,fontSize:12,color:T.text,flexShrink:0}}>Room {i+1}</span>
                          <div style={{display:'flex',alignItems:'center',gap:4}}>
                            <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>£</span>
                            <MoneyInput value={val} min={0}
                              onChange={v=>{
                                const n=Math.max(1,parseInt(form.hmo_rooms)||1)
                                const r=Array.isArray(form.hmo_room_rents)?[...form.hmo_room_rents]:Array(n).fill(form.hmo_rent_per_room||0)
                                while(r.length<n) r.push(form.hmo_rent_per_room||0)
                                r[i]=v||0
                                set('hmo_room_rents',r)
                              }}
                              onBlur={autoSave}
                              style={{fontFamily:mono,fontSize:13,width:100,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'4px 8px',textAlign:'right'}}/>
                            <span style={{fontFamily:mono,fontSize:11,color:T.muted}}>/mo</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                <div style={{display:'flex',justifyContent:'space-between',padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                  <span style={{fontFamily:SANS,fontSize:FS.base,color:T.muted}}>Total HMO income</span>
                  <span style={{fontFamily:mono,fontSize:13,fontWeight:700,color:T.green}}>{fmt(grossMonthlyRent)}/mo</span>
                </div>
              </>)}
              {form.deal_type==='sa' && (<>
                <InputRow label="Nightly rate" field="sa_nightly_rate"form={form} set={set} onBlur={autoSave} T={T}/>
                <InputRow label="Occupancy" field="sa_occupancy_percent" prefix="" suffix="%" min={0} max={100} step={1}form={form} set={set} onBlur={autoSave} T={T}/>
              </>)}
              <InputRow label="Void allowance" field="void_percent" prefix="" suffix="%" min={0} max={100} step={1}form={form} set={set} onBlur={autoSave} T={T}/>
            </div>

            {/* Running costs */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Monthly running costs</span>
              {/* Agent fee with VAT toggle */}
              <div style={{padding:'8px 0',borderBottom:`1px solid ${T.border}`}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6}}>
                  <span style={{fontFamily:SANS,fontSize:FS.base,color:T.text}}>Letting agent fee</span>
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <input type="number" min={0} max={30} step={0.5}
                      value={form.agent_fee_percent??10}
                      onChange={e=>set('agent_fee_percent',parseFloat(e.target.value)||0)}
                      onBlur={autoSave}
                      style={{fontFamily:mono,fontSize:13,width:52,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'4px 6px',textAlign:'right'}}/>
                    <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>% of rent</span>
                  </div>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                  <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>VAT treatment</span>
                  <div style={{display:'flex',gap:5}}>
                    {[['ex_vat','+ VAT (20%)'],['inc_vat','Inc. VAT']].map(([k,l])=>(
                      <button key={k} onClick={()=>{set('agent_fee_vat',k); setTimeout(autoSave,0)}}
                        style={{fontFamily:SANS,fontSize:FS.sm,padding:'3px 9px',borderRadius:4,cursor:'pointer',
                          border:`1px solid ${(form.agent_fee_vat||'ex_vat')===k?T.amber:T.border}`,
                          background:(form.agent_fee_vat||'ex_vat')===k?T.amber+'22':'transparent',
                          color:(form.agent_fee_vat||'ex_vat')===k?T.amber:T.muted}}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {(form.agent_fee_vat||'ex_vat')==='ex_vat' && (
                  <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:4}}>
                    Fee = {form.agent_fee_percent||10}% × 1.20 (VAT) = {((form.agent_fee_percent||10)*1.2).toFixed(1)}% effective rate
                  </div>
                )}
              </div>
              <InputRow label="Maintenance reserve" field="maintenance_percent" prefix="" suffix="% of rent" min={0} step={1}form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label="Buildings insurance" field="insurance_monthly"form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label="Service charge" field="service_charge_monthly"form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label="Ground rent" field="ground_rent_monthly"form={form} set={set} onBlur={autoSave} T={T}/>
              {form.deal_type==='hmo' && (<>
                <InputRow label="Utilities (monthly)" field="hmo_utilities_monthly"form={form} set={set} onBlur={autoSave} T={T}/>
                <InputRow label="Council tax (monthly)" field="hmo_council_tax_monthly"form={form} set={set} onBlur={autoSave} T={T}/>
                <InputRow label="HMO licence (annual)" field="hmo_licence_annual"form={form} set={set} onBlur={autoSave} T={T}/>
              </>)}
            </div>

            {/* Refinance / remortgage — every deal type. Drives the LTV
                scenarios card in the results column (and the BRRR analysis
                when the deal is a BRRR). */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>{form.deal_type==='brrr' ? 'BRRR — Refinance' : 'Refurb & remortgage'}</span>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:10,lineHeight:1.5}}>
                Enter what the property should be worth after the refurb to see how much cash a remortgage at 55–75% LTV would return.
              </div>
              <InputRow label="Estimated value after refurb" field="brrr_end_value"form={form} set={set} onBlur={autoSave} T={T}/>
              {form.deal_type==='brrr' && (
                <InputRow label="Refinance LTV" field="brrr_refinance_ltv" prefix="" suffix="%" min={0} max={90} step={1}form={form} set={set} onBlur={autoSave} T={T}/>
              )}
              <InputRow label="Remortgage rate" field="brrr_new_rate" prefix="" suffix="% p.a." min={0} step={0.1}form={form} set={set} onBlur={autoSave} T={T}/>
              {(form.mortgage_type||'interest_only') === 'repayment' && (
                <InputRow label="Remortgage term" field="brrr_new_term" prefix="" suffix="years" min={1} step={1}form={form} set={set} onBlur={autoSave} T={T}/>
              )}
            </div>

            {/* Growth assumptions — feed the 10-year projection below. */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Growth assumptions (10-year projection)</span>
              <InputRow label="Rent growth per year" field="rent_growth_percent" prefix="" suffix="%" min={0} step={0.5} placeholder="5" form={form} set={set} onBlur={autoSave} T={T}/>
              <InputRow label="Capital growth per year" field="capital_growth_percent" prefix="" suffix="%" min={0} step={0.5} placeholder="3" form={form} set={set} onBlur={autoSave} T={T}/>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8,lineHeight:1.5}}>
                Blank uses the defaults (5% rent, 3% capital). Percentage costs grow with rent; insurance, service charge and the mortgage payment stay flat.
              </div>
            </div>

            {/* Timeline — drives the cashflow panel on the Deals list page.
                These dates are optional but if set they let us bucket
                upcoming cash needs by 30/60/90 day urgency. */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Timeline</span>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:12,lineHeight:1.5}}>
                Optional dates. Help with cashflow forecasting on the main Deals page.
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
                <div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginBottom:4}}>Exchanged on</div>
                  <input type="date" aria-label="Exchanged on" value={form.exchanged_date||''} max={isoToday()} onChange={e=>set('exchanged_date',e.target.value||null)} onBlur={autoSave}
                    style={{fontFamily:mono,fontSize:12,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'6px 10px',width:'100%'}}/>
                </div>
                <div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginBottom:4}}>Completed on</div>
                  <input type="date" aria-label="Completed on" value={form.actual_completion_date||''} max={isoToday()} onChange={e=>set('actual_completion_date',e.target.value||null)} onBlur={autoSave}
                    style={{fontFamily:mono,fontSize:12,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'6px 10px',width:'100%'}}/>
                </div>
                <div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginBottom:4}}>Expected completion</div>
                  <input type="date" value={form.expected_completion_date||''} onChange={e=>set('expected_completion_date',e.target.value||null)} onBlur={autoSave}
                    style={{fontFamily:mono,fontSize:12,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'6px 10px',width:'100%'}}/>
                </div>
                <div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginBottom:4}}>Refurb start</div>
                  <input type="date" value={form.refurb_start_date||''} onChange={e=>set('refurb_start_date',e.target.value||null)} onBlur={autoSave}
                    style={{fontFamily:mono,fontSize:12,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'6px 10px',width:'100%'}}/>
                </div>
                <div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginBottom:4}}>Refurb end</div>
                  <input type="date" value={form.refurb_end_date||''} onChange={e=>set('refurb_end_date',e.target.value||null)} onBlur={autoSave}
                    style={{fontFamily:mono,fontSize:12,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'6px 10px',width:'100%'}}/>
                </div>
              </div>
            </div>

            {/* Notes */}
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
              <span style={sect}>Notes</span>
              <textarea value={form.notes||''} onChange={e=>set('notes',e.target.value)} onBlur={autoSave} rows={4}
                placeholder="Vendor motivation, planning notes, estate agent contact, viewing notes…"
                style={{width:'100%',fontFamily:SANS,fontSize:FS.sm,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'10px 12px',resize:'vertical'}}/>
            </div>

            <div style={{display:'flex',gap:10,justifyContent:'flex-end'}}>
              <Button variant="primary" onClick={handleSave} disabled={saving}>{saving?'Saving…':'Save deal'}</Button>
            </div>
          </div>

          {/* ── RESULTS PANEL ── */}
          <div style={isMobile?undefined:{position:'sticky',top:80}}>
            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginBottom:12}}>
              <span style={sect}>Acquisition summary</span>
              <ResultRow label="Purchase price" value={fmt(num('purchase_price'))} T={T}/>
              <ResultRow label="Stamp duty" value={fmt(sd)} color={T.amber} T={T}/>
              {mortgageFee > 0 && <ResultRow label={`Arrangement fee (${num('mortgage_fee_percent')}%)`} value={fmt(mortgageFee)} color={T.amber} T={T}/>}
              <ResultRow label="All other costs" value={fmt(totalAcquisition-num('purchase_price')-sd-mortgageFee)} T={T}/>
              <ResultRow label="Total capital required" value={fmt(totalAcquisition)} big T={T}/>
              {form.purchase_type !== 'cash' && (<>
                <ResultRow label="Mortgage loan" value={fmt(loanAmount)} color={T.blue} T={T}/>
                <ResultRow label="Cash in deal" value={fmt(cashIn)} color={T.gold} big T={T}/>
                <ResultRow label={isInterestOnly?'Monthly payment (interest only)':'Monthly repayment (capital + interest)'} value={fmt(monthlyRepayment)} color={T.amber} T={T}/>
              </>)}
            </div>

            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginBottom:12}}>
              <span style={sect}>Returns</span>
              <ResultRow label="Gross monthly rent" value={fmt(grossMonthlyRent)} T={T}/>
              <ResultRow label="Effective rent (after void)" value={fmt(effectiveRent)} T={T}/>
              <ResultRow label={`Agent fee (${form.agent_fee_percent||10}%${(form.agent_fee_vat||'ex_vat')==='ex_vat'?' + VAT':' inc VAT'})`} value={fmt(agentFee)} color={T.muted} T={T}/>
              <ResultRow label="Total monthly costs" value={fmt(totalMonthlyCosts)} color={T.red} T={T}/>
              <ResultRow label="Monthly profit / loss" value={notAssessed ? NA : fmt(monthlyProfit)} color={notAssessed ? T.muted : monthlyProfit>0?T.green:T.red} big T={T}/>
              <ResultRow label="Annual profit" value={notAssessed ? NA : fmt(annualProfit)} color={notAssessed ? T.muted : monthlyProfit>0?T.green:T.red} T={T}/>
              {notAssessed && <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:6}}>{notAssessed}.</div>}
            </div>

            <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginBottom:12}}>
              <span style={sect}>Yield &amp; return metrics</span>
              <ResultRow label="Gross yield" value={notAssessed ? NA : fmtPct(grossYield)} color={notAssessed ? T.muted : grossYield>=6?T.green:grossYield>=4?T.amber:T.red} big T={T}/>
              <ResultRow label="Net yield (after all costs)" value={notAssessed ? NA : fmtPct(netYield)} color={notAssessed ? T.muted : netYield>=4?T.green:netYield>=2?T.amber:T.red} T={T}/>
              <ResultRow label="Cash-on-cash return" value={notAssessed ? NA : fmtPct(cashOnCash)} color={notAssessed ? T.muted : cashOnCash>=8?T.green:cashOnCash>=5?T.amber:T.red} big T={T}/>
              <ResultRow label="ROCE" value={notAssessed ? NA : fmtPct(roce)} color={notAssessed ? T.muted : roce>=8?T.green:roce>=5?T.amber:T.red} T={T}/>
              <ResultRow label="Payback period" value={notAssessed ? NA : payback>0?payback.toFixed(1)+' years':'—'} T={T}/>
            </div>

            {/* ── DSCR, STRESS TEST & OVERALL DEAL SCORE ── */}
            {(() => {
              const scoreData = api.calcDealScore({ ...form, expected_rent: grossMonthlyRent })
              if (scoreData.score == null) return (
                <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px',marginBottom:12}}>
                  <span style={sect}>Deal score &amp; stress test</span>
                  <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>Unassessed. {scoreData.reason}. Enter the expected rent to see the score, its breakdown and the stress test.</div>
                </div>
              )
              const scoreColor = scoreData.score >= 70 ? T.green : scoreData.score >= 55 ? T.amber : T.red
              const stressData = form.purchase_type === 'cash' ? null : api.calcStressTest(loanAmount, num('mortgage_term') || 25, grossMonthlyRent * 12, num('mortgage_rate') || 5)
              return (
                <div style={{background:T.card,border:`2px solid ${scoreColor}44`,borderRadius:8,padding:'20px 22px',marginBottom:12}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16,flexWrap:'wrap',gap:10}}>
                    <span style={sect}>Deal score &amp; stress test</span>
                    <div style={{display:'flex',alignItems:'center',gap:12}}>
                      <div style={{fontSize:32,fontWeight:700,color:scoreColor,fontFamily:mono}}>{scoreData.score}</div>
                      <div>
                        <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>out of 100</div>
                        <div style={{fontFamily:mono,fontSize:11,fontWeight:700,color:scoreColor,textTransform:'uppercase',background:scoreColor+'22',padding:'2px 10px',borderRadius:4,marginTop:2}}>{scoreData.rating}</div>
                      </div>
                    </div>
                  </div>

                  {/* Score breakdown */}
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(140px, 1fr))',gap:10,marginBottom:16}}>
                    {Object.entries(scoreData.breakdown).map(([key, b]) => {
                      const pct = (b.points / b.max) * 100
                      const labels = { yield:'Yield', dscr:'DSCR', stress:'Stress test', cash_on_cash:'Cash-on-cash', ltv:'LTV' }
                      const c = pct >= 80 ? T.green : pct >= 60 ? T.amber : T.red
                      return (
                        <div key={key} style={{background:T.bg,borderRadius:6,padding:'10px 12px'}}>
                          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:2}}>{labels[key] || key}</div>
                          <div style={{fontFamily:mono,fontSize:12,fontWeight:700,color:T.text,marginBottom:4}}>{b.value}</div>
                          <div style={{height:4,background:T.border,borderRadius:2,overflow:'hidden'}}>
                            <div style={{width:pct+'%',height:'100%',background:c,transition:'width 0.3s'}}/>
                          </div>
                          <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,marginTop:3}}>{b.points}/{b.max} pts</div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Stress test table */}
                  {Array.isArray(stressData) && stressData.length > 0 && (
                    <div style={{paddingTop:14,borderTop:`1px solid ${T.border}`}}>
                      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:10}}>Interest rate stress test (DSCR at higher rates)</div>
                      <div style={{display:'grid',gridTemplateColumns:'repeat(4, 1fr)',gap:8}}>
                        {stressData.map((row, i) => (
                          <div key={i} style={{background:T.bg,borderRadius:6,padding:'10px 12px',borderLeft:`3px solid ${row.passes?T.green:T.red}`}}>
                            <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>@{row.rate}%</div>
                            <div style={{fontFamily:mono,fontSize:15,fontWeight:700,color:row.passes?T.green:T.red,margin:'2px 0'}}>{row.dscr?.toFixed(2) || '—'}</div>
                            <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>{fmt(row.monthlyPayment)}/mo</div>
                            <div style={{fontFamily:SANS,fontSize:FS.sm,color:row.passes?T.green:T.red,fontWeight:700,marginTop:2}}>{row.passes?'PASS':'FAIL'}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:10,lineHeight:1.5}}>
                        Lenders typically require DSCR ≥ 1.25 when stressed at +2% above current rates. A deal that fails the stress test may struggle to get mortgage approval or refinance in the future.
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {form.deal_type === 'brrr' && (
              <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 22px'}}>
                <span style={sect}>BRRR analysis</span>
                <ResultRow label="New loan at refinance" value={fmt(brrrNewLoan)} color={T.blue} T={T}/>
                <ResultRow label="New monthly repayment" value={fmt(brrrNewRepayment)} color={T.amber} T={T}/>
                <ResultRow label="Capital released" value={fmt(brrrNewLoan - loanAmount)} color={T.green} T={T}/>
                <ResultRow label="Money left in deal" value={fmt(brrrMoneyLeft)} color={brrrMoneyLeft<cashIn?T.green:T.muted} big T={T}/>
                <ResultRow label="Cash-on-cash (post refi)" value={fmtPct(brrrCashOnCash)} color={T.green} T={T}/>
              </div>
            )}

            <RefinanceCard deal={form} T={T}/>
          </div>
        </div>
      )}

      {/* ── 10-YEAR PROJECTION ── */}
      {tab === 'calculator' && <ProjectionCard deal={form} T={T}/>}

      {/* ── SECTION 24 TAX IMPACT ── */}
      {tab === 'calculator' && form.purchase_type !== 'cash' && monthlyRepayment > 0 && (
        <div style={{...sectionCard, marginTop:8}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
            <span style={sect}>Section 24 tax impact</span>
            <div style={{display:'flex',gap:6}}>
              {[['personal','Personal'],['ltd','Ltd Co']].map(([k,l])=>(
                <button key={k} onClick={()=>{set('ownership_type',k); setTimeout(autoSave,0)}}
                  style={{fontFamily:SANS,fontSize:FS.sm,padding:'3px 10px',borderRadius:4,cursor:'pointer',
                    border:`1px solid ${(form.ownership_type||'personal')===k?T.gold:T.border}`,
                    background:(form.ownership_type||'personal')===k?T.gold+'22':'transparent',
                    color:(form.ownership_type||'personal')===k?T.goldText:T.muted}}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          {(form.ownership_type||'personal')==='personal' ? (() => {
            const taxRate = num('section24_rate') || 40
            // Section 24 relief applies to INTEREST only, not principal.
            // For interest-only mortgages the monthly payment IS the interest.
            // For repayment mortgages we approximate year-one interest as
            // loanAmount × rate (true value declines as principal pays down,
            // but year-one is what accountants want for tax planning — matches
            // ReportMortgageInterest's approach).
            const annualInterest = isInterestOnly
              ? monthlyRepayment * 12
              : loanAmount * (num('mortgage_rate') / 100)
            const s24Credit = annualInterest * 0.20
            const taxableIncome = effectiveRent * 12 - (agentFee + maintenanceFee + num('insurance_monthly') + num('service_charge_monthly') + num('ground_rent_monthly') + hmoExtras) * 12
            const taxOwed = Math.max(0, taxableIncome * (taxRate/100) - s24Credit)
            const profitAfterTax = annualProfit - taxOwed
            return (<>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:8,lineHeight:1.7}}>
                Section 24 restricts mortgage interest relief to 20% for personal ownership. Select your tax band:
              </div>
              <div style={{display:'flex',gap:6,marginBottom:10,flexWrap:'wrap'}}>
                {[[20,'20% Basic'],[40,'40% Higher'],[45,'45% Additional']].map(([r,l])=>(
                  <button key={r} onClick={()=>{set('section24_rate',r); setTimeout(autoSave,0)}}
                    style={{fontFamily:SANS,fontSize:FS.sm,padding:'3px 10px',borderRadius:4,cursor:'pointer',
                      border:`1px solid ${(form.section24_rate||40)===r?T.amber:T.border}`,
                      background:(form.section24_rate||40)===r?T.amber+'22':'transparent',
                      color:(form.section24_rate||40)===r?T.amber:T.muted}}>
                    {l}
                  </button>
                ))}
              </div>
              <ResultRow label="Annual profit (before tax)" value={fmt(annualProfit)} T={T}/>
              <ResultRow label={`Income tax (${taxRate}% — S.24 restricted)`} value={fmt(taxOwed)} color={T.red} T={T}/>
              <ResultRow label="Annual profit (after tax)" value={fmt(profitAfterTax)} color={profitAfterTax>0?T.green:T.red} big T={T}/>
              <ResultRow label="Monthly take-home (after tax)" value={fmt(profitAfterTax/12)} color={profitAfterTax>0?T.green:T.red} T={T}/>
            </>)
          })() : (() => {
            // CT is on profit before capital repayment: only the interest
            // part of a repayment mortgage is deductible. Year-one interest
            // approximated as loan × rate (as for Section 24 above).
            const annualInterest = isInterestOnly
              ? monthlyRepayment * 12
              : loanAmount * (num('mortgage_rate') / 100)
            const taxableProfit = annualProfit + monthlyRepayment * 12 - annualInterest
            const corpTax = Math.max(0, taxableProfit * 0.25)
            const retained = annualProfit - corpTax
            return (<>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:8,lineHeight:1.7}}>
                Ltd company: full mortgage interest deductible. Corporation tax 25%.
              </div>
              <ResultRow label="Annual profit (before CT)" value={fmt(annualProfit)} T={T}/>
              {!isInterestOnly && <ResultRow label="Taxable profit (capital repayments added back)" value={fmt(taxableProfit)} T={T}/>}
              <ResultRow label="Corporation tax (25%)" value={fmt(corpTax)} color={T.amber} T={T}/>
              <ResultRow label="Retained profit (after CT)" value={fmt(retained)} color={T.green} big T={T}/>
            </>)
          })()}
        </div>
      )}

      {/* ── COSTS & FUNDING TAB ──
          Its own rows only; never writes the deal, so the form's auto-save
          is unaffected. Gets the live form so the estimate follows edits. */}
      {tab === 'costs' && (
        <CostsFundingTab deal={form} showToast={showToast} refurbProject={linkedRefurb}
          group={{ parent: groupParent, units: groupUnits }} onOpenDeal={onOpenDeal}/>
      )}

      {/* ── PURCHASE TRACKER TAB ── */}
      {tab === 'tracker' && (
        <PurchaseTracker deal={form} onUpdate={updated=>setForm(prev=>({...prev,...updated}))} showToast={showToast}/>
      )}

      {/* ── CONTACTS TAB ── */}
      {tab === 'contacts' && (
        <ContactsTab dealId={form.id} userId={user?.id} showToast={showToast}/>
      )}

      {/* ── DOCUMENTS TAB ── */}
      {tab === 'documents' && (
        <DocumentsTab dealId={form.id} deal={form} userId={user?.id} showToast={showToast}
          onDealUpdate={updated=>setForm(prev=>({...prev,...updated}))}/>
      )}
    </div>
  )
}

// ── GROUP PURCHASE ────────────────────────────────────────────────────────────
// One acquisition covering several units (lib/dealGroups). A unit points at
// its parent through deals.parent_deal_id, saved on the deal row like any
// other field. The select only offers deals of the same company that are not
// this deal, not one of its units and not one whose chain leads back here.
function GroupPurchaseCard({ deal, allDeals, parent, units, onChangeParent, onOpenDeal, T }) {
  const options = groupParentOptions(deal, allDeals)
  const current = deal.parent_deal_id ? allDeals.find(d => d.id === deal.parent_deal_id) : null
  const currentMissing = deal.parent_deal_id && !options.some(o => o.id === deal.parent_deal_id)
  const card = { background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'16px 18px', minWidth:0 }
  const eyebrow = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8, display:'block' }
  const link = { fontFamily:SANS, fontSize:FS.sm, color:T.goldText, background:'none', border:'none', padding:0, cursor:'pointer', textAlign:'left', fontWeight:700 }
  const nm = d => d.name || d.address || 'Untitled deal'
  return (
    <div style={card}>
      <label style={{display:'block'}}>
        <span style={eyebrow}>Part of group purchase</span>
        <select value={deal.parent_deal_id || ''} onChange={e=>onChangeParent(e.target.value || null)} aria-label="Part of group purchase"
          style={{width:'100%',fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}>
          <option value="">Not part of a group purchase</option>
          {currentMissing && (
            <option value={deal.parent_deal_id}>{current ? `${nm(current)} (not available)` : 'Deal not found'}</option>
          )}
          {options.map(o => (<option key={o.id} value={o.id}>{nm(o)}</option>))}
        </select>
      </label>
      {parent && (
        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:8}}>
          Unit of{' '}
          <button type="button" style={link} onClick={()=>onOpenDeal && onOpenDeal(parent)}>{nm(parent)} →</button>
          . The parent carries the purchase cost and funding; this unit's costs are not added again to totals.
        </div>
      )}
      {deal.parent_deal_id && !parent && (
        <div role="note" style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber,marginTop:8}}>
          {current?.status === 'dead'
            ? 'The parent deal has fallen through, so this deal is counted on its own.'
            : 'The parent deal is not available (deleted or not shared with you), so this deal is counted on its own.'}
        </div>
      )}
      {units.length > 0 && (
        <div style={{marginTop:10}}>
          <span style={eyebrow}>Units ({units.length})</span>
          <div style={{display:'grid',gap:4}}>
            {units.map(u => (
              <div key={u.id} style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                <button type="button" style={link} onClick={()=>onOpenDeal && onOpenDeal(u)}>{nm(u)} →</button>
                <span style={{fontFamily:SANS,fontSize:FS.xs,color:(STATUS_CFG[u.status]||STATUS_CFG.analysing).color}}>{(STATUS_CFG[u.status]||STATUS_CFG.analysing).label}</span>
              </div>
            ))}
          </div>
          <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted,marginTop:6}}>
            This deal carries the cash commitment for the whole acquisition. Units are tracked for progress and letting.
          </div>
        </div>
      )}
    </div>
  )
}

// ── REFURBISHMENT LINK ────────────────────────────────────────────────────────
// Shown from Completed onwards. Links the deal to an existing Refurbs project
// (deals.refurb_project_id) or creates one through the existing
// createRefurbProject, never a duplicate: before creating it looks for a
// project already made from this deal, on the chosen property, or with the
// same name or address, and offers to link that instead.
function RefurbLinkCard({ deal, allDeals, properties, refurbProjects, linked, showToast, confirmDialog, onLink, onCreated, T }) {
  const [mode, setMode] = useState(null) // null | 'link' | 'create'
  const [pickProject, setPickProject] = useState('')
  const [pickProperty, setPickProperty] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const candidates = useMemo(() => refurbProjectCandidates(deal, properties, allDeals), [deal, properties, allDeals])
  const propertyOptions = useMemo(() => propertiesForRefurb(deal, properties), [deal, properties])
  const extraProjects = useMemo(() => refurbProjects.filter(p => !(properties || []).some(pr => pr.id === p.property_id && (pr.refurb_projects || []).some(x => x.id === p.id))), [refurbProjects, properties])

  const card = { background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'16px 18px', minWidth:0 }
  const eyebrow = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8, display:'block' }
  const field = { width:'100%', fontFamily:SANS, fontSize:FS.sm, background:T.surface, border:`1px solid ${T.border}`, color:T.text, borderRadius:6, padding:'8px 12px' }
  const propName = p => p ? (p.name || p.address || 'Property') : ''

  async function create() {
    if (busyRef.current) return
    const property = propertyOptions.find(p => p.id === pickProperty)
    if (!property) { showToast('Choose the property the refurb is on', 'error'); return }
    busyRef.current = true
    setBusy(true)
    try {
      const dup = findDuplicateRefurbProject(deal, properties, property.id, extraProjects)
      if (dup) {
        const ok = await confirmDialog({
          title: 'A refurb project already exists',
          body: `${dup.reason} "${dup.project.title || 'Refurbishment'}"${dup.project.property ? ` on ${propName(dup.project.property)}` : ''}. Link this deal to it instead? A second project is not created.`,
          confirmLabel: 'Link existing project',
          cancelLabel: 'Cancel',
        })
        if (ok) { await onLink(dup.project.id); setMode(null) }
        return
      }
      const lines = await api.fetchDealCostLines(deal.id).catch(() => [])
      const project = await api.createRefurbProject(refurbProjectFieldsFromDeal(deal, property, lines))
      onCreated && onCreated({ ...project, property })
      await onLink(project.id)
      setMode(null)
      showToast('Refurb project created and linked')
    } catch (e) {
      showToast(e.message || 'Could not create the refurb project', 'error')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  if (deal.refurb_project_id) {
    const t = linked ? projectTotals(linked) : null
    const st = linked ? (REFURB_STAGE_CFG[linked.stage] || REFURB_STAGE_CFG.planned) : null
    return (
      <div style={card}>
        <span style={eyebrow}>Refurbishment</span>
        {linked ? (<>
          <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:6}}>
            <span style={{fontFamily:SANS,fontSize:FS.body,fontWeight:700,color:T.text}}>{linked.title || 'Refurbishment'}</span>
            <span style={{fontFamily:SANS,fontSize:FS.xs,fontWeight:700,padding:'2px 8px',borderRadius:6,background:st.color+'22',color:st.color}}>{st.label}</span>
          </div>
          {linked.property && <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:8}}>{propName(linked.property)}</div>}
          <div style={{display:'flex',gap:16,flexWrap:'wrap',fontFamily:mono,fontSize:12}}>
            <span>Budget <b>{fmt(t.agreed)}</b></span>
            <span>Paid <b>{fmt(t.paid)}</b></span>
            <span>Outstanding <b style={{color:t.remaining>0?T.goldText:T.green}}>{fmt(t.remaining)}</b></span>
          </div>
          <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted,marginTop:6}}>The deal's refurb figures now come from this project, not its own estimate.</div>
        </>) : (
          <div role="note" style={{fontFamily:SANS,fontSize:FS.sm,color:T.amber}}>The linked refurb project could not be found (deleted, or not shared with you). The deal's own refurb estimate is used.</div>
        )}
        <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>
          {linked && <a href={`#/refurbs/project/${linked.id}/overview`} style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.goldText,textDecoration:'none',alignSelf:'center'}}>Open in Refurbs →</a>}
          <Button variant="ghost" size="sm" onClick={async ()=>{
            if (!await confirmDialog({ title: 'Unlink the refurb project?', body: 'The project itself is kept in Refurbs; only the link from this deal is removed.', confirmLabel: 'Unlink' })) return
            onLink(null)
          }}>Unlink</Button>
        </div>
      </div>
    )
  }

  const flatBudget = dealRefurbBudget(deal, [])
  return (
    <div style={card}>
      <span style={eyebrow}>Refurbishment</span>
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:10}}>
        Not linked to a refurb project. Link the existing one, or create it here, so the deal shows its budget and payments.
      </div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <Button variant={mode==='link'?'primary':'secondary'} size="sm" onClick={()=>setMode(mode==='link'?null:'link')}>Link existing project</Button>
        <Button variant={mode==='create'?'primary':'secondary'} size="sm" onClick={()=>{
          setMode(mode==='create'?null:'create')
          if (!pickProperty && propertyOptions[0]) setPickProperty(propertyOptions[0].id)
        }}>Create refurb project</Button>
      </div>
      {mode === 'link' && (
        <div style={{marginTop:10,display:'grid',gap:8}}>
          {candidates.length === 0 ? (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,fontStyle:'italic'}}>No refurb projects for this company or address yet.</div>
          ) : (<>
            <select value={pickProject} onChange={e=>setPickProject(e.target.value)} aria-label="Refurb project to link" style={field}>
              <option value="">Choose a project…</option>
              {candidates.map(p => (
                <option key={p.id} value={p.id}>
                  {(p.title || 'Refurbishment')} · {propName(p.property)} · {fmt(projectTotals(p).agreed)}{p.linkedDeals.length ? ` · linked to ${p.linkedDeals[0].name || 'another deal'}` : ''}
                </option>
              ))}
            </select>
            <div><Button size="sm" disabled={!pickProject} onClick={async ()=>{ await onLink(pickProject); setMode(null) }}>Link</Button></div>
          </>)}
        </div>
      )}
      {mode === 'create' && (
        <div style={{marginTop:10,display:'grid',gap:8}}>
          {propertyOptions.length === 0 ? (
            <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
              A refurb project belongs to a property, and this company has none yet. Use “Convert to property”: it creates the refurb project from this deal's refurb budget.
            </div>
          ) : (<>
            <label>
              <span style={{...eyebrow,marginBottom:4}}>Property</span>
              <select value={pickProperty} onChange={e=>setPickProperty(e.target.value)} aria-label="Property for the refurb project" style={field}>
                {propertyOptions.map(p => (<option key={p.id} value={p.id}>{propName(p)}{p.address && p.address !== p.name ? ` · ${p.address}` : ''}</option>))}
              </select>
            </label>
            <div style={{fontFamily:SANS,fontSize:FS.xs,color:T.muted}}>
              Title “{deal.name || deal.address || 'Refurbishment'}”. Budget: the deal's refurb cost lines if entered, else its refurb cost{flatBudget.source ? ` (${fmt(flatBudget.amount)})` : ' (not entered, so £0)'}.
            </div>
            <div><Button size="sm" loading={busy} disabled={busy || !pickProperty} onClick={create}>Create and link</Button></div>
          </>)}
        </div>
      )}
    </div>
  )
}

// ── PURCHASE TRACKER ──────────────────────────────────────────────────────────
function PurchaseTracker({ deal, onUpdate, showToast }) {
  const { T } = useTheme()
  const [milestones, setMilestones] = useState([])
  const [loading, setLoading] = useState(true)
  // Stages whose steps are all switched off render collapsed; these are the
  // ones the user has expanded to reach the switches.
  const [openOffStages, setOpenOffStages] = useState([])

  // Target-completion date is drafted locally and persisted on blur. Saving
  // on every change event wrote each half-typed keystroke to the DB (native
  // date inputs fire change per segment, so years like "0002" — and finally
  // null — were being saved while the user was still typing).
  const [targetDraft, setTargetDraft] = useState(deal.target_completion_date || '')
  // Re-seed the draft only on a deal switch: while editing, the draft is the
  // source of truth and saveTargetDate echoes it back through onUpdate.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setTargetDraft(deal.target_completion_date || '') }, [deal.id])

  async function saveTargetDate() {
    const v = targetDraft || null
    // A blur mid-edit can still carry a partial year ("0002-11-07"). Reject
    // obviously-wrong years instead of persisting garbage.
    if (v && v < '1970-01-01') {
      showToast('Target completion year looks wrong — please re-enter the date', 'error')
      return
    }
    if (v === (deal.target_completion_date || null)) return
    try {
      await api.updateDeal(deal.id, { target_completion_date: v })
      onUpdate({ target_completion_date: v })
    } catch(e) { showToast(e.message || 'Failed to save target completion date', 'error') }
  }

  const beginLoad = useLoadGuard()

  const load = useCallback(async () => {
    const isCurrent = beginLoad()
    setLoading(true)
    try {
      const data = await api.fetchDealMilestones(deal.id)
      if (!isCurrent()) return
      setMilestones(data)
    } catch(e) {
      if (!isCurrent()) return
      showToast(e.message || 'Failed to load tracker', 'error')
    }
    setLoading(false)
  }, [beginLoad, deal.id, showToast])
  useEffect(() => { load() }, [load])

  async function toggleMilestone(m) {
    // Local date, not toISOString (UTC): ticking just after midnight BST
    // otherwise stamps yesterday.
    const updated = { completed: !m.completed, completed_date: !m.completed ? isoToday() : null }
    try {
      await api.updateMilestone(m.id, updated)
      setMilestones(prev => prev.map(x => x.id === m.id ? { ...x, ...updated } : x))
    } catch(e) { showToast(e.message || 'Failed to update milestone', 'error') }
  }

  async function toggleEnabled(m) {
    try {
      await api.updateMilestone(m.id, { is_enabled: !m.is_enabled })
      setMilestones(prev => prev.map(x => x.id === m.id ? { ...x, is_enabled: !m.is_enabled } : x))
    } catch(e) { showToast(e.message || 'Failed to update milestone', 'error') }
  }

  async function setDate(m, value) {
    // completed_date is a Postgres date: clearing the input gives '', which
    // the column rejects — send null instead.
    const date = value || null
    try {
      await api.updateMilestone(m.id, { completed_date: date })
      setMilestones(prev => prev.map(x => x.id === m.id ? { ...x, completed_date: date } : x))
    } catch(e) { showToast(e.message || 'Failed to update milestone', 'error') }
  }

  // Every stage gets a card, including ones whose steps are all switched
  // off — the switches live inside the card, so hiding it made those steps
  // impossible to turn back on.
  const stages = [...new Set(milestones.map(m=>m.stage))]
  const enabled = milestones.filter(m=>m.is_enabled)
  const completed = enabled.filter(m=>m.completed).length
  const progress = enabled.length > 0 ? (completed/enabled.length)*100 : 0

  const isSdlt = (m) => m.milestone_key === 'sdlt_filed'
  const isInsurance = (m) => m.milestone_key === 'insurance_active'

  if (loading) return <div style={{display:'grid',gap:16}}><SkeletonTiles count={4}/><SkeletonList count={3}/></div>

  return (
    <div>
      {/* Progress header */}
      <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'20px 24px',marginBottom:20}}>
        <div style={{display:'flex',justifyContent:'space-between',marginBottom:10}}>
          <span style={{fontFamily:mono,fontSize:12,color:T.text,fontWeight:700}}>Purchase progress</span>
          <span style={{fontFamily:mono,fontSize:12,color:T.goldText}}>{completed} / {enabled.length} complete</span>
        </div>
        <div style={{background:T.border,borderRadius:4,height:8,marginBottom:14}}>
          <div style={{height:'100%',borderRadius:4,background:T.gold,width:`${progress}%`,transition:'width 0.4s'}}/>
        </div>
        <div style={{display:'flex',gap:16,flexWrap:'wrap'}}>
          <div>
            <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>Target completion</span>
            <input type="date" value={targetDraft} min="1970-01-01" max="2100-12-31"
              onChange={e=>setTargetDraft(e.target.value)}
              onBlur={saveTargetDate}
              style={{display:'block',fontFamily:mono,fontSize:12,marginTop:4,background:T.bg,border:`1px solid ${T.border}`,color:T.text,borderRadius:4,padding:'4px 8px'}}/>
          </div>
          {deal.target_completion_date && (
            <div>
              <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>Days remaining</span>
              <div style={{fontFamily:mono,fontSize:16,fontWeight:700,color:T.goldText,marginTop:4}}>
                {Math.max(0, Math.ceil((new Date(deal.target_completion_date)-new Date())/(1000*60*60*24)))} days
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Milestone settings note */}
      <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:16}}>
        Toggle the blue switches to show or hide any step — customise this to match your buying process. Steps marked ★ are recommended but can be turned off too.
      </div>

      {stages.map(stage => {
        const stageMilestones = milestones.filter(m=>m.stage===stage)
        const stageOff = !stageMilestones.some(m=>m.is_enabled)
        const stageOpen = !stageOff || openOffStages.includes(stage)
        return (
          <div key={stage} style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden',marginBottom:12,opacity:stageOff&&!stageOpen?0.7:1}}>
            <div style={{padding:'12px 20px',background:T.bg,borderBottom:stageOpen?`1px solid ${T.border}`:'none',display:'flex',justifyContent:'space-between',alignItems:'center',gap:10}}>
              <span style={{fontFamily:mono,fontSize:FS.xs,fontWeight:700,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>{STAGE_LABELS[stage]||stage}</span>
              {stageOff ? (
                <button type="button" aria-expanded={stageOpen}
                  onClick={()=>setOpenOffStages(prev => prev.includes(stage) ? prev.filter(s=>s!==stage) : [...prev, stage])}
                  style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,background:'none',border:'none',cursor:'pointer',padding:0}}>
                  All steps off · {stageOpen ? 'Hide' : 'Show switches'}
                </button>
              ) : (
                <span style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>
                  {stageMilestones.filter(m=>m.is_enabled&&m.completed).length}/{stageMilestones.filter(m=>m.is_enabled).length}
                </span>
              )}
            </div>
            {stageOpen && stageMilestones.map(m => (
              <div key={m.id} style={{padding:'12px 20px',borderBottom:`1px solid ${T.border}`,display:'flex',alignItems:'center',gap:12,opacity:m.is_enabled?1:0.4}}>
                {/* Toggle enabled — all milestones */}
                <div {...pressable(()=>toggleEnabled(m), { role: 'switch', 'aria-checked': !!m.is_enabled, 'aria-label': `Track ${m.label || 'milestone'}` })}
                  style={{width:32,height:18,borderRadius:9,background:m.is_enabled?T.blue:T.border,cursor:'pointer',position:'relative',transition:'background 0.2s',flexShrink:0}}>
                  <div style={{position:'absolute',top:2,left:m.is_enabled?16:2,width:14,height:14,borderRadius:7,background:'white',transition:'left 0.2s'}}/>
                </div>
                {/* Tick */}
                <div {...pressable(()=>m.is_enabled&&toggleMilestone(m), { role: 'checkbox', 'aria-checked': !!m.completed, 'aria-disabled': !m.is_enabled, 'aria-label': `${m.label || 'Milestone'} done` })}
                  style={{width:20,height:20,borderRadius:4,flexShrink:0,cursor:m.is_enabled?'pointer':'default',
                    background:m.completed?T.green:T.surface,
                    border:`2px solid ${m.completed?T.green:T.border}`,
                    display:'flex',alignItems:'center',justifyContent:'center',transition:'all 0.15s'}}>
                  {m.completed && <span style={{color:'white',fontSize:11,fontWeight:700}}>✓</span>}
                </div>
                {/* Label */}
                <div style={{flex:1}}>
                  <span style={{fontFamily:SANS,fontSize:FS.sm,color:m.completed?T.muted:T.text,textDecoration:m.completed?'line-through':'none'}}>
                    {m.label}
                  </span>
                  {m.is_required && <span style={{fontFamily:mono,fontSize:FS.xs,color:T.goldText,marginLeft:6,opacity:0.7}}>★</span>}
                  {isSdlt(m) && <span style={{fontFamily:mono,fontSize:FS.xs,background:T.red+'22',color:T.red,padding:'2px 6px',borderRadius:4,marginLeft:8}}>14 day deadline</span>}
                  {isInsurance(m) && <span style={{fontFamily:SANS,fontSize:FS.sm,background:T.amber+'22',color:T.amber,padding:'2px 6px',borderRadius:4,marginLeft:8}}>Required at exchange</span>}
                </div>
                {/* Date */}
                {m.is_enabled && (
                  <input type="date" value={m.completed_date||''} onChange={e=>setDate(m,e.target.value)}
                    style={{fontFamily:mono,fontSize:11,background:T.bg,border:`1px solid ${T.border}`,color:T.muted,borderRadius:4,padding:'3px 6px'}}/>
                )}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

// ── CONTACTS TAB ──────────────────────────────────────────────────────────────
function ContactsTab({ dealId, userId, showToast }) {
  const { T } = useTheme()
  const confirmDialog = useConfirm()
  const [contacts, setContacts]       = useState([])
  const [addressBook, setAddressBook] = useState([])
  const [editing, setEditing]         = useState(null)
  const [form, setForm]               = useState({})
  const [showBook, setShowBook]       = useState(false)
  const [bookFilter, setBookFilter]   = useState('')
  const [abView, setAbView]           = useState('deal') // 'deal' | 'book'

  useEffect(() => {
    api.fetchDealContacts(dealId).then(setContacts)
      .catch(e => showToast && showToast('Could not load contacts: ' + (e.message || 'unknown error'), 'error'))
    if (userId) api.fetchAddressBook(userId).then(setAddressBook).catch(()=>{})
  }, [dealId, userId, showToast])

  // The editor renders under "This deal", so switch there — pressing New
  // contact on the Address book tab used to do nothing visible.
  function startNew() { setForm({ role:'solicitor', name:'', company_name:'', phone:'', email:'', notes:'' }); setEditing('new'); setAbView('deal') }
  function startEdit(c) { setForm({...c}); setEditing(c.id) }

  async function save() {
    try {
      const saved = await api.upsertDealContact(dealId, form)
      if (editing === 'new') setContacts(prev=>[...prev, saved])
      else setContacts(prev=>prev.map(c=>c.id===saved.id?saved:c))
      setEditing(null); showToast('Contact saved')
    } catch(e) { showToast(e.message,'error') }
  }

  async function saveToBook() {
    try {
      const entry = await api.saveToAddressBook(userId, form)
      setAddressBook(prev=>[...prev, entry])
      showToast('Saved to address book')
    } catch(e) { showToast(e.message,'error') }
  }

  async function addFromBook(entry) {
    const { id, user_id, created_at, updated_at, ...fields } = entry
    try {
      const saved = await api.upsertDealContact(dealId, fields)
      setContacts(prev=>[...prev, saved])
      showToast(`${entry.name} added`)
    } catch(e) { showToast(e.message,'error') }
  }

  async function remove(id) {
    if (!await confirmDialog({ title: 'Remove this contact from the deal?', body: 'Your address book is not affected.', confirmLabel: 'Remove', destructive: true })) return
    try {
      await api.deleteDealContact(id)
      setContacts(prev=>prev.filter(c=>c.id!==id))
      showToast('Contact removed')
    } catch(e) { showToast(e.message,'error') }
  }

  async function deleteFromBook(id) {
    if (!await confirmDialog({ title: 'Remove from address book?', confirmLabel: 'Remove' })) return
    try {
      await api.deleteAddressBookEntry(id)
      setAddressBook(prev=>prev.filter(e=>e.id!==id))
      showToast('Removed from address book')
    } catch(e) { showToast(e.message || 'Failed to remove', 'error') }
  }

  const filteredBook = addressBook.filter(e =>
    !bookFilter || e.name?.toLowerCase().includes(bookFilter.toLowerCase()) ||
    e.company_name?.toLowerCase().includes(bookFilter.toLowerCase()) ||
    e.role?.toLowerCase().includes(bookFilter.toLowerCase())
  )

  const label = { fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color:T.muted, display:'block', marginBottom:4 }
  const inp = { fontFamily:mono, fontSize:12, background:T.surface, border:`1px solid ${T.border}`, color:T.text, borderRadius:6, padding:'8px 10px', outline:'none', width:'100%' }

  return (
    <div>
      {/* Tab switcher */}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16,flexWrap:'wrap',gap:10}}>
        <div style={{display:'flex',background:T.surface,border:`1px solid ${T.border}`,borderRadius:6,overflow:'hidden'}}>
          {[['deal','This deal'],['book','Address book']].map(([k,l])=>(
            <button key={k} onClick={()=>setAbView(k)} style={{fontFamily:SANS,fontSize:FS.sm,padding:'7px 16px',border:'none',cursor:'pointer',background:abView===k?T.gold+'22':'transparent',color:abView===k?T.goldText:T.muted,fontWeight:abView===k?700:400}}>{l}</button>
          ))}
        </div>
        <div style={{display:'flex',gap:8}}>
          {abView==='deal' && <Button variant="secondary" size="sm" onClick={()=>{setAbView('book')}}>Pick from address book</Button>}
          <Button variant="primary" size="sm" onClick={startNew} icon="plus">New contact</Button>
        </div>
      </div>

      {/* ── DEAL CONTACTS ── */}
      {abView==='deal' && (
        <div style={{display:'grid',gap:12}}>
          {contacts.length===0&&!editing&&(
            <div className="card" style={{padding:32,textAlign:'center',fontFamily:SANS,fontSize:FS.base,color:T.muted}}>
              No contacts yet. Add your solicitor, estate agent and mortgage broker, or pick from your address book.
            </div>
          )}
          {contacts.map(c=>(
            <div key={c.id} style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'16px 20px'}}>
              <div style={{display:'flex',justifyContent:'space-between',marginBottom:8,flexWrap:'wrap',gap:8}}>
                <div style={{display:'flex',alignItems:'center',gap:10}}>
                  <div style={{width:36,height:36,borderRadius:18,background:T.gold+'33',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:mono,fontSize:14,fontWeight:700,color:T.goldText}}>
                    {(c.name?.[0]||'?').toUpperCase()}
                  </div>
                  <div>
                    <div style={{fontSize:14,fontWeight:600,color:T.text}}>{c.name||'—'}</div>
                    <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>{CONTACT_ROLES[c.role]||c.role}{c.company_name?` · ${c.company_name}`:''}</div>
                  </div>
                </div>
                <div style={{display:'flex',gap:8}}>
                  <Button variant="secondary" size="sm" onClick={()=>startEdit(c)}>Edit</Button>
                  <Button variant="secondary" size="sm" onClick={()=>remove(c.id)} destructive>Remove</Button>
                </div>
              </div>
              <div style={{display:'flex',gap:16,flexWrap:'wrap',fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
                {c.phone&&<a href={`tel:${c.phone}`} style={{color:T.muted,textDecoration:'none',display:'inline-flex',alignItems:'center',gap:4}}><Icon name="phone" size={12}/> {c.phone}</a>}
                {c.email&&<a href={`mailto:${c.email}`} style={{color:T.goldText,textDecoration:'none',display:'inline-flex',alignItems:'center',gap:4}}><Icon name="mail" size={12}/> {c.email}</a>}
                {c.notes&&<span style={{display:'inline-flex',alignItems:'center',gap:4}}><Icon name="file-text" size={12}/> {c.notes}</span>}
              </div>
            </div>
          ))}

          {editing&&(
            <div style={{background:T.card,border:`1px solid ${T.gold}44`,borderRadius:8,padding:'20px 22px'}}>
              <div style={{fontFamily:mono,fontSize:FS.xs,color:T.goldText,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:14}}>{editing==='new'?'New contact':'Edit contact'}</div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
                <div><label style={label}>Role</label>
                  <select aria-label="Role" value={form.role} onChange={e=>setForm(p=>({...p,role:e.target.value}))} style={inp}>
                    {Object.entries(CONTACT_ROLES).map(([k,l])=>(<option key={k} value={k}>{l}</option>))}
                  </select>
                </div>
                <div><label style={label}>Name</label><input aria-label="Name" value={form.name||''} onChange={e=>setForm(p=>({...p,name:e.target.value}))} placeholder="Full name" style={inp}/></div>
                <div><label style={label}>Company</label><input aria-label="Company" value={form.company_name||''} onChange={e=>setForm(p=>({...p,company_name:e.target.value}))} placeholder="Firm name" style={inp}/></div>
                <div><label style={label}>Phone</label><input aria-label="Phone" value={form.phone||''} onChange={e=>setForm(p=>({...p,phone:e.target.value}))} placeholder="07700 900000" style={inp}/></div>
                <div><label style={label}>Email</label><input aria-label="Email" value={form.email||''} onChange={e=>setForm(p=>({...p,email:e.target.value}))} placeholder="contact@firm.com" style={inp}/></div>
                <div><label style={label}>Notes</label><input aria-label="Notes" value={form.notes||''} onChange={e=>setForm(p=>({...p,notes:e.target.value}))} placeholder="Optional notes" style={inp}/></div>
              </div>
              <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
                <Button variant="primary" size="sm" onClick={save}>Save to deal</Button>
                {editing==='new'&&form.name&&(
                  <Button variant="secondary" size="sm" onClick={async()=>{await save();await saveToBook()}}>Save to deal + address book</Button>
                )}
                <Button variant="secondary" size="sm" onClick={()=>setEditing(null)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── ADDRESS BOOK ── */}
      {abView==='book' && (
        <div>
          <div style={{display:'flex',gap:10,marginBottom:16}}>
            <input value={bookFilter} onChange={e=>setBookFilter(e.target.value)}
              placeholder="Search by name, company or role…"
              style={{flex:1,fontFamily:SANS,fontSize:FS.sm,background:T.surface,border:`1px solid ${T.border}`,color:T.text,borderRadius:6,padding:'8px 12px'}}/>
          </div>
          {filteredBook.length===0&&(
            <div className="card" style={{padding:32,textAlign:'center',fontFamily:mono,fontSize:12,color:T.muted}}>
              {addressBook.length===0?'Your address book is empty. When adding contacts to deals, click "Save to deal + address book" to build it up.':'No contacts match your search.'}
            </div>
          )}
          <div style={{display:'grid',gap:10}}>
            {filteredBook.map(entry=>(
              <div key={entry.id} style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,padding:'14px 18px',display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
                <div style={{width:36,height:36,borderRadius:18,background:T.gold+'33',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:mono,fontSize:14,fontWeight:700,color:T.goldText,flexShrink:0}}>
                  {(entry.name?.[0]||'?').toUpperCase()}
                </div>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:600,color:T.text}}>{entry.name}</div>
                  <div style={{fontFamily:mono,fontSize:FS.xs,color:T.muted}}>{CONTACT_ROLES[entry.role]||entry.role}{entry.company_name?` · ${entry.company_name}`:''}</div>
                  <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:2}}>
                    {entry.phone&&<span style={{marginRight:12,display:'inline-flex',alignItems:'center',gap:4}}><Icon name="phone" size={12}/> {entry.phone}</span>}
                    {entry.email&&<span style={{display:'inline-flex',alignItems:'center',gap:4}}><Icon name="mail" size={12}/> {entry.email}</span>}
                  </div>
                </div>
                <div style={{display:'flex',gap:8}}>
                  <Button variant="primary" size="sm" onClick={()=>addFromBook(entry)}>
                    + Add to deal
                  </Button>
                  <Button variant="secondary" size="sm" onClick={()=>deleteFromBook(entry.id)}>
                    ✕
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── PHOTOS & DOCUMENTS TAB ────────────────────────────────────────────────────
// Photos (viewing shots, floorplans, listing images) render as a gallery
// with captions and a lightbox; everything else is a document list. Both
// live in deal_documents — a row is a "photo" when its MIME type (or, for
// browsers that leave it blank, its extension) is an image. Files are in
// the private property-documents bucket and rendered through short-lived
// signed URLs, so anyone with access to the deal (creator, company
// collaborators) sees the same gallery.
const IMAGE_ACCEPT = 'image/*,.heic,.heif'
const DOC_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.eml,.msg,image/*'

function docIcon(doc) {
  const ext = ((doc.name || '').split('.').pop() || '').toLowerCase()
  if (ext === 'pdf') return 'file-text'
  if (['xls','xlsx','csv'].includes(ext)) return 'grid'
  if (['eml','msg'].includes(ext)) return 'mail'
  return 'file-text'
}

function fmtBytes(n) {
  if (!n) return ''
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB'
  return (n / 1024 / 1024).toFixed(1) + ' MB'
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) : ''
}

function DocumentsTab({ dealId, deal = null, userId, showToast, onDealUpdate }) {
  const { T } = useTheme()
  const confirmDialog = useConfirm()
  const [docs, setDocs]           = useState([])
  const [loading, setLoading]     = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [uploading, setUploading] = useState(null)   // null | { done, total }
  const [dragging, setDragging]   = useState(false)
  const [lightbox, setLightbox]   = useState(null)   // index into `photos`
  const [captionEdit, setCaptionEdit] = useState(null) // { id, value }
  const [extractDoc, setExtractDoc] = useState(null)   // deal document under assisted import
  const photoInputRef = useRef(null)
  const docInputRef   = useRef(null)

  const beginLoad = useLoadGuard()
  const load = useCallback(async () => {
    const isCurrent = beginLoad()
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await api.fetchDealDocuments(dealId)
      if (!isCurrent()) return
      setDocs(rows)
    } catch (e) {
      if (!isCurrent()) return
      setLoadError(e.message || 'Failed to load')
    }
    setLoading(false)
  }, [beginLoad, dealId])
  useEffect(() => { load() }, [load])

  const photos = docs.filter(api.isDealPhoto)
  const files  = docs.filter(d => !api.isDealPhoto(d))

  async function handleFiles(fileList, kind) {
    const list = Array.from(fileList || [])
    if (!list.length) return
    setUploading({ done: 0, total: list.length })
    try {
      // Phone photos are 3-8 MB; nothing here shows them wider than the
      // lightbox, so shrink them first (as refurb covers do). Documents and
      // anything the browser can't decode go up unchanged. One at a time:
      // decoding a dozen 12-megapixel photos at once can exhaust a phone.
      const files = []
      for (const f of list) {
        try { files.push((await resizeImage(f)).file) } catch (_) { files.push(f) }
      }
      const { done, failed } = await api.uploadDealDocuments(dealId, files, userId,
        (n, total) => setUploading({ done: n, total }))
      if (done.length) {
        // fetchDealDocuments is newest-first; keep that order.
        setDocs(prev => [...done.slice().reverse(), ...prev])
        const noun = kind === 'photo' ? 'photo' : 'file'
        showToast(`${done.length} ${noun}${done.length === 1 ? '' : 's'} added`)
      }
      if (failed.length) {
        showToast(`${failed.length} failed — ${failed.map(f => `${f.name}: ${f.error}`).join('; ')}`, 'error')
      }
    } catch (e) { showToast(e.message || 'Upload failed', 'error') }
    setUploading(null)
  }

  async function remove(doc) {
    const isPhoto = api.isDealPhoto(doc)
    const ok = await confirmDialog({
      title: isPhoto ? 'Remove this photo?' : 'Remove this document?',
      body: 'It is deleted for everyone on this deal. This cannot be undone.',
      confirmLabel: 'Remove', destructive: true,
    })
    if (!ok) return
    try {
      await api.deleteDealDocument(doc)
      setDocs(prev => prev.filter(d => d.id !== doc.id))
      setLightbox(null)
      showToast(isPhoto ? 'Photo removed' : 'Document removed')
    } catch (e) { showToast(e.message, 'error') }
  }

  async function saveCaption() {
    if (!captionEdit) return
    const { id, value } = captionEdit
    const current = docs.find(d => d.id === id)
    setCaptionEdit(null)
    const caption = value.trim() || null
    if (!current || (current.caption || null) === caption) return
    try {
      const updated = await api.updateDealDocument(id, { caption })
      setDocs(prev => prev.map(d => d.id === id ? { ...d, ...updated } : d))
    } catch (e) { showToast(e.message || 'Could not save caption', 'error') }
  }

  async function openOriginal(doc) {
    try {
      const url = await api.getDocumentSignedUrl(doc.file_path)
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      else showToast('Could not generate view link', 'error')
    } catch (e) { showToast('Could not view: ' + (e.message || 'unknown'), 'error') }
  }

  // Drag-and-drop anywhere on the tab. Images go to the gallery, the rest
  // to the document list — the split happens on MIME type after upload.
  const onDragOver  = e => { e.preventDefault(); if (!dragging) setDragging(true) }
  const onDragLeave = e => { if (e.currentTarget.contains(e.relatedTarget)) return; setDragging(false) }
  const onDrop      = e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer?.files, 'file') }

  // Arrow keys / Escape in the lightbox.
  useEffect(() => {
    if (lightbox == null) return
    const onKey = e => {
      if (e.key === 'ArrowRight') setLightbox(i => Math.min(photos.length - 1, i + 1))
      if (e.key === 'ArrowLeft')  setLightbox(i => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox, photos.length])

  const sectStyle = { fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', display:'block' }
  const meta = (d) => [d.uploaded_by, fmtDate(d.created_at), fmtBytes(d.size)].filter(Boolean).join(' · ')
  const current = lightbox != null ? photos[lightbox] : null

  return (
    <div onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
      style={{border:`2px dashed ${dragging ? T.gold : 'transparent'}`, borderRadius:8, padding:dragging ? 10 : 0, transition:'all 0.15s', position:'relative'}}>
      {dragging && (
        <div style={{position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', background:T.gold+'11', borderRadius:8, pointerEvents:'none', zIndex:2}}>
          <span style={{fontFamily:SANS, fontSize:FS.base, fontWeight:700, color:T.goldText}}>Drop to add to this deal</span>
        </div>
      )}

      {/* Toolbar */}
      <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:10, flexWrap:'wrap', marginBottom:16}}>
        <span style={{fontFamily:SANS, fontSize:FS.base, color:T.muted}}>
          Photos and documents for this deal. Everyone with access to the deal sees them. Drag and drop works too.
        </span>
        <div style={{display:'flex', gap:8, alignItems:'center', flexShrink:0}}>
          {uploading && (
            <span style={{fontFamily:mono, fontSize:FS.xs, color:T.muted}}>Uploading {Math.min(uploading.done + 1, uploading.total)}/{uploading.total}…</span>
          )}
          <Button variant="primary" size="sm" disabled={!!uploading} onClick={() => photoInputRef.current?.click()}>
            + Add photos
          </Button>
          <Button variant="secondary" size="sm" disabled={!!uploading} onClick={() => docInputRef.current?.click()}>
            + Upload document
          </Button>
          <input ref={photoInputRef} type="file" accept={IMAGE_ACCEPT} multiple style={{display:'none'}}
            onChange={e => { handleFiles(e.target.files, 'photo'); e.target.value = '' }}/>
          <input ref={docInputRef} type="file" accept={DOC_ACCEPT} multiple style={{display:'none'}}
            onChange={e => { handleFiles(e.target.files, 'file'); e.target.value = '' }}/>
        </div>
      </div>

      {loading ? <SkeletonTiles count={4}/> : loadError ? (
        <div className="card" style={{padding:32, textAlign:'center'}}>
          <div style={{fontFamily:mono, fontSize:12, color:T.red, marginBottom:12}}>Couldn't load attachments — {loadError}</div>
          <Button variant="secondary" size="sm" onClick={load}>Retry</Button>
        </div>
      ) : (<>
        {/* ── PHOTOS ── */}
        <div style={{background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'18px 20px', marginBottom:16}}>
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12}}>
            <span style={sectStyle}>Photos ({photos.length})</span>
            {photos.length > 0 && <span style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted}}>Click a photo to view · click a caption to edit</span>}
          </div>
          {photos.length === 0 ? (
            <button onClick={() => photoInputRef.current?.click()} disabled={!!uploading}
              style={{width:'100%', padding:'28px 16px', borderRadius:6, border:`1px dashed ${T.border}`, background:T.bg, cursor:'pointer', textAlign:'center'}}>
              <div style={{display:'flex', justifyContent:'center', marginBottom:8}}><Icon name="upload" size={22} color={T.gold}/></div>
              <div style={{fontFamily:SANS, fontSize:FS.base, color:T.text, marginBottom:4}}>No photos yet</div>
              <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted, lineHeight:1.6}}>
                Add viewing shots, the listing photos or a floorplan so everyone on this deal can see what you saw.
                <br/>JPG, PNG, WebP or HEIC, up to 10 MB each.
              </div>
            </button>
          ) : (
            <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(150px, 1fr))', gap:12}}>
              {photos.map((p, i) => (
                <div key={p.id} style={{position:'relative', minWidth:0}}>
                  <button onClick={() => setLightbox(i)} aria-label={`View photo ${i + 1}${p.caption ? ': ' + p.caption : ''}`}
                    style={{display:'block', width:'100%', padding:0, border:'none', background:'none', cursor:'zoom-in'}}>
                    <SignedPhoto path={p.file_path} url={p.url} alt={p.caption || p.name} wrapAnchor={false} thumb={THUMB_GRID}
                      style={{width:'100%', aspectRatio:'4 / 3', objectFit:'cover', borderRadius:6, border:`1px solid ${T.border}`, display:'block'}}/>
                  </button>
                  <button onClick={() => remove(p)} aria-label="Remove photo" title="Remove photo"
                    style={{position:'absolute', top:6, right:6, width:22, height:22, borderRadius:11, border:'none', background:'rgba(0,0,0,0.6)', color:'white', cursor:'pointer', fontSize:12, lineHeight:1, padding:0}}>×</button>
                  {captionEdit?.id === p.id ? (
                    <input autoFocus value={captionEdit.value}
                      onChange={e => setCaptionEdit({ id: p.id, value: e.target.value })}
                      onBlur={saveCaption}
                      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setCaptionEdit(null) }}
                      placeholder="Caption"
                      style={{width:'100%', marginTop:6, fontFamily:SANS, fontSize:FS.sm, background:T.bg, border:`1px solid ${T.gold}`, color:T.text, borderRadius:4, padding:'4px 8px'}}/>
                  ) : (
                    <button onClick={() => setCaptionEdit({ id: p.id, value: p.caption || '' })} title="Edit caption"
                      style={{display:'block', width:'100%', marginTop:6, padding:0, border:'none', background:'none', cursor:'text', textAlign:'left', fontFamily:SANS, fontSize:FS.sm, color:p.caption ? T.text : T.muted, fontStyle:p.caption ? 'normal' : 'italic', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>
                      {p.caption || 'Add caption…'}
                    </button>
                  )}
                  <div style={{fontFamily:mono, fontSize:FS.xs, color:T.muted, marginTop:2, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{meta(p)}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── DOCUMENTS ── */}
        <div style={{background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'18px 20px'}}>
          <span style={{...sectStyle, marginBottom:12}}>Documents ({files.length})</span>
          {files.length === 0 ? (
            <div style={{padding:'20px 16px', textAlign:'center', fontFamily:SANS, fontSize:FS.sm, color:T.muted, background:T.bg, borderRadius:6, border:`1px dashed ${T.border}`}}>
              No documents yet. Upload the survey report, mortgage offer, legal pack or contracts.
            </div>
          ) : (
            <div style={{display:'grid', gap:8}}>
              {files.map(doc => (
                <div key={doc.id} style={{background:T.bg, border:`1px solid ${T.border}`, borderRadius:6, padding:'10px 14px', display:'flex', alignItems:'center', gap:12}}>
                  <Icon name={docIcon(doc)} size={18} color={T.gold}/>
                  <div style={{flex:1, minWidth:0}}>
                    <button onClick={() => openOriginal(doc)}
                      style={{background:'none', border:'none', padding:0, fontSize:13, fontWeight:600, color:T.goldText, cursor:'pointer', textAlign:'left', maxWidth:'100%', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', display:'block'}}>
                      {doc.name}
                    </button>
                    <div style={{fontFamily:mono, fontSize:FS.xs, color:T.muted, marginTop:2}}>{meta(doc)}</div>
                  </div>
                  {isExtractableDoc(doc) && (
                    <Button variant="secondary" size="sm" onClick={() => setExtractDoc(doc)}
                      title="Suggest figures from a completion statement or offer letter for you to approve">
                      Extract figures
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => remove(doc)} destructive>Remove</Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </>)}

      {/* ── ASSISTED IMPORT (Deals brief §9) ── */}
      {extractDoc && (
        <DealDocumentExtract dealId={dealId} doc={extractDoc} deal={deal} showToast={showToast} onDealUpdate={onDealUpdate} onClose={() => setExtractDoc(null)}/>
      )}

      {/* ── LIGHTBOX ── */}
      {current && (
        <Modal onClose={() => setLightbox(null)} size="xl" ariaLabel="Photo viewer">
          <div style={{padding:'16px 20px', borderBottom:`1px solid ${T.border}`, display:'flex', justifyContent:'space-between', alignItems:'center', gap:10}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14, fontWeight:700, color:T.text, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{current.caption || current.name}</div>
              <div style={{fontFamily:mono, fontSize:FS.xs, color:T.muted}}>{lightbox + 1} of {photos.length}{meta(current) ? ' · ' + meta(current) : ''}</div>
            </div>
            <div style={{display:'flex', gap:8, alignItems:'center', flexShrink:0}}>
              <Button variant="secondary" size="sm" onClick={() => openOriginal(current)}>Open full size</Button>
              <Button variant="secondary" size="sm" onClick={() => remove(current)} destructive>Remove</Button>
              <Button variant="ghost" size="sm" icon="x" onClick={() => setLightbox(null)} aria-label="Close photo viewer" />
            </div>
          </div>
          <div style={{position:'relative', background:'#111', display:'flex', alignItems:'center', justifyContent:'center', minHeight:240}}>
            <SignedPhoto key={current.id} path={current.file_path} url={current.url} alt={current.caption || current.name} wrapAnchor={false}
              style={{maxWidth:'100%', maxHeight:'72vh', objectFit:'contain', display:'block'}}/>
            {lightbox > 0 && (
              <button onClick={() => setLightbox(lightbox - 1)} aria-label="Previous photo"
                style={{position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', width:36, height:36, borderRadius:18, border:'none', background:'rgba(0,0,0,0.55)', color:'white', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center'}}>
                <Icon name="chevron-left" size={18} color="white"/>
              </button>
            )}
            {lightbox < photos.length - 1 && (
              <button onClick={() => setLightbox(lightbox + 1)} aria-label="Next photo"
                style={{position:'absolute', right:10, top:'50%', transform:'translateY(-50%)', width:36, height:36, borderRadius:18, border:'none', background:'rgba(0,0,0,0.55)', color:'white', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center'}}>
                <Icon name="chevron-right" size={18} color="white"/>
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

// ── COMPARISON MODAL ──────────────────────────────────────────────────────────
function CompareModal({ deals, companies, onClose }) {
  const { T } = useTheme()
  // One metrics object per deal, same maths as the editor and list card.
  const M = Object.fromEntries(deals.map(d => [d.id, computeDealMetrics(d)]))
  const rows = [
    { label:'Purchase price', fn: d => fmt(M[d.id].price) },
    { label:'Total capital required', fn: d => fmt(M[d.id].totalAcquisition) },
    { label:'Total cash in', fn: d => fmt(M[d.id].cashIn) },
    { label:'Gross monthly rent', fn: d => fmt(M[d.id].grossMonthlyRent) },
    { label:'Monthly mortgage', fn: d => fmt(M[d.id].monthlyRepayment) },
    { label:'Monthly profit', fn: d => M[d.id].notAssessed ? 'Not assessed' : fmt(M[d.id].monthlyProfit), color: d => M[d.id].notAssessed ? T.muted : M[d.id].monthlyProfit > 0 ? T.green : T.red },
    { label:'Gross yield', fn: d => M[d.id].notAssessed ? 'Not assessed' : fmtPct(M[d.id].grossYield), highlight: true },
    { label:'Net yield', fn: d => M[d.id].notAssessed ? 'Not assessed' : fmtPct(M[d.id].netYield) },
    { label:'Cash-on-cash', fn: d => M[d.id].notAssessed ? 'Not assessed' : M[d.id].cashIn > 0 ? fmtPct(M[d.id].cashOnCash) : '—' },
    { label:'Deal score', fn: d => { const sc = api.calcDealScore({ ...d, expected_rent: M[d.id].grossMonthlyRent }); return sc.score == null ? 'Not assessed' : `${sc.score}/100 · ${sc.rating}` } },
    { label:'Deal type', fn: d => DEAL_TYPE_LABELS[d.deal_type]||'BTL' },
    { label:'Purchase type', fn: d => PURCHASE_TYPES[d.purchase_type]||'Mortgage' },
    { label:'Status', fn: d => STATUS_CFG[d.status]?.label||d.status },
  ]

  return (
    // Canonical Modal shell: previously a hand-rolled fixed overlay with no
    // focus trap, no dialog role, an unlabelled ✕, and no mobile overrides.
    <Modal onClose={onClose} size="xl" labelledBy="deal-compare-title">
      <div style={{padding:'20px 28px',borderBottom:`1px solid ${T.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <h2 id="deal-compare-title" style={{fontSize:18,fontWeight:700,color:T.text}}>Deal comparison</h2>
        <Button variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close comparison" />
      </div>
      <div style={{padding:'20px 28px'}}>
        {/* Horizontal scroll container: the comparison grid has a fixed
            160px label column + one column per deal and clipped on mobile. */}
        <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
          <div style={{display:'grid',gridTemplateColumns:`160px repeat(${deals.length},minmax(140px,1fr))`,gap:0,minWidth:160+deals.length*148}}>
            <div/>
            {deals.map(d=>{
              const co = companies.find(c=>c.id===d.company_id)
              return (
                <div key={d.id} style={{padding:'12px 16px',background:T.card,borderRadius:'8px 8px 0 0',margin:'0 4px',textAlign:'center'}}>
                  <div style={{fontSize:13,fontWeight:700,color:T.text,marginBottom:4}}>{d.name}</div>
                  {co&&<div style={{fontFamily:mono,fontSize:FS.xs,color:co.color||T.goldText}}>{co.abbr} {co.name}</div>}
                </div>
              )
            })}
            {rows.map(row=>(
              <Fragment key={row.label}>
                <div style={{padding:'10px 0',fontFamily:SANS,fontSize:FS.sm,color:T.muted,display:'flex',alignItems:'center'}}>
                  {row.label}
                </div>
                {deals.map(d=>(
                  <div key={d.id+row.label} style={{padding:'10px 16px',margin:'0 4px',background:T.card,borderBottom:`1px solid ${T.border}`,textAlign:'center',fontFamily:mono,fontSize:row.highlight?14:12,fontWeight:row.highlight?700:400,color:row.color?row.color(d):row.highlight?T.goldText:T.text}}>
                    {row.fn(d)}
                  </div>
                ))}
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ── DEAL PIPELINE KANBAN ──────────────────────────────────────────────────────
// Legal step (while conveyancing) and next action / blocker, for list and
// board cards. Renders nothing when neither is set.
function DealProgressLine({ deal, T, compact = false }) {
  const step = showsLegalStep(deal.status) ? legalStepText(deal.legal_step) : null
  const next = (deal.next_action || '').trim()
  const att = ATTENTION_CFG[deal.attention_status]
  const owner = (deal.next_action_owner || '').trim()
  const due = deal.next_action_due || null
  const overdue = !!(due && due < new Date().toISOString().slice(0, 10))
  if (!step && !next && !att && !owner && !due) return null
  const dueLabel = due ? new Date(due + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  return (
    <div style={{display:'flex',flexDirection:compact?'column':'row',gap:compact?3:12,flexWrap:'wrap',alignItems:compact?'flex-start':'center',marginBottom:compact?6:8,fontFamily:SANS,fontSize:FS.sm}}>
      {att && <AttentionChip k={deal.attention_status} />}
      {step && <span style={{color:DEAL_STATUS_CFG.conveyancing.color}}>Legal: {step}</span>}
      {next && <span style={{color:T.amber}} title={next}>Next: {compact && next.length > 60 ? next.slice(0, 57) + '…' : next}</span>}
      {(owner || dueLabel) && <span style={{color:overdue?T.red:T.muted}}>{owner}{owner && dueLabel ? ' · ' : ''}{dueLabel ? `due ${dueLabel}${overdue ? ' (overdue)' : ''}` : ''}</span>}
    </div>
  )
}

// Attention badge: colour plus words, so it never relies on colour alone.
function AttentionChip({ k }) {
  const a = ATTENTION_CFG[k]
  if (!a) return null
  return <span style={{fontFamily:SANS,fontSize:FS.xs,fontWeight:700,padding:'2px 8px',borderRadius:6,background:a.color+'22',color:a.color,border:`1px solid ${a.color}44`}}>{a.label}</span>
}

// Horizontal lifecycle tracker at the top of a deal: done / current / to come,
// with the date each stage was reached (from the stage history) and the
// change log underneath. "Fallen through" is shown as a banner, not a step.
function DealLifecycleTracker({ status, deal = {}, events, T }) {
  const [open, setOpen] = useState(false)
  const cur = lifecycleIndex(status)
  const reached = {}
  for (const e of [...(events || [])].reverse()) if (!reached[e.new_status]) reached[e.new_status] = e.changed_at
  const fmtD = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div style={{marginBottom:20}}>
      {status === 'dead' && (
        <div role="status" style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:DEAL_STATUS_CFG.dead.color,background:DEAL_STATUS_CFG.dead.color+'14',border:`1px solid ${DEAL_STATUS_CFG.dead.color}44`,borderRadius:6,padding:'8px 12px',marginBottom:10}}>
          Fallen through. The history below is kept.
        </div>
      )}
      <ol aria-label="Deal progress" style={{display:'flex',listStyle:'none',margin:0,padding:0,overflowX:'auto',gap:0}}>
        {LIFECYCLE.map((s, i) => {
          const done = cur >= 0 && i < cur, here = i === cur
          const col = here ? s.color : done ? T.green : T.border
          return (
            <li key={s.key} aria-current={here ? 'step' : undefined} style={{flex:'1 0 92px',minWidth:92,display:'flex',flexDirection:'column',alignItems:'center',position:'relative'}}>
              <div style={{position:'absolute',top:9,left:i===0?'50%':0,right:i===LIFECYCLE.length-1?'50%':0,height:2,background:done||here?T.green+'88':T.border}}/>
              <div style={{width:20,height:20,borderRadius:'50%',zIndex:1,display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:700,
                background:here?col:done?T.green:T.card,border:`2px solid ${col}`,color:here||done?'#fff':T.muted}}>{done ? '✓' : i + 1}</div>
              <div style={{fontFamily:SANS,fontSize:FS.xs,fontWeight:here?700:400,color:here?T.text:T.muted,marginTop:4,textAlign:'center',lineHeight:1.2}}>{s.label}</div>
              {(() => {
                // Exchanged / Completed show the real date when one is set;
                // other stages show when they were reached here.
                const td = (done || here) ? trackerDate(s.key, deal, reached[s.key]) : null
                return td && <div title={td.real ? 'Date it happened' : 'Date the stage was changed here'} style={{fontFamily:MONO,fontSize:10,color:T.muted,marginTop:2}}>{fmtD(td.date)}</div>
              })()}
            </li>
          )
        })}
      </ol>
      <button type="button" onClick={()=>setOpen(o=>!o)} aria-expanded={open}
        style={{background:'none',border:'none',padding:'6px 0 0',cursor:'pointer',fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
        {open ? '▾' : '▸'} Stage history{events ? ` (${events.length})` : ''}
      </button>
      {open && (
        <div style={{marginTop:6,border:`1px solid ${T.border}`,borderRadius:6,padding:'8px 12px',background:T.card}}>
          {events == null ? <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>Loading…</div>
            : !events.length ? <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>No stage changes recorded yet. Changes are logged from 19 Nov 2026.</div>
            : events.map(e => (
              <div key={e.id} style={{display:'flex',gap:10,flexWrap:'wrap',fontFamily:SANS,fontSize:FS.sm,padding:'4px 0',borderBottom:`1px solid ${T.border}`}}>
                <span style={{fontFamily:MONO,color:T.muted,minWidth:96}}>{fmtD(e.changed_at)}</span>
                <span style={{color:T.text}}>{e.old_status ? `${DEAL_STATUS_LABEL[e.old_status] || e.old_status} → ` : ''}<b>{DEAL_STATUS_LABEL[e.new_status] || e.new_status}</b></span>
                {e.comment && <span style={{color:T.muted}}>{e.comment}</span>}
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

function DealPipeline({ deals, groups = null, companies, docCounts = {}, onOpen, onNew, T }) {
  // Columns come straight from STATUS_CFG so the board can never drift from
  // the status list again. It previously hard-coded 'offer' and 'complete'
  // where the statuses are 'offer_made' and 'completed', so every deal in
  // those two states silently vanished from the board and the summary
  // counts were wrong.
  const STAGES = Object.entries(STATUS_CFG).map(([key, v]) => ({ key, label: v.label, color: v.color }))

  const byStage = Object.fromEntries(STAGES.map(s => [s.key, deals.filter(d => (d.status||'analysing') === s.key)]))
  // Units of a group purchase are counted on their parent, never again.
  // Resolved within the deals on the board, so a unit whose parent is
  // filtered out counts on its own.
  const boardGroups = resolveDealGroups(deals)
  const totalValue = deals.filter(d=>d.status!=='dead' && !boardGroups.isUnit(d)).reduce((s,d)=>s+(d.purchase_price||0),0)
  const fmt = n => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:0}).format(n||0)

  return (
    <div>
      {/* Summary bar */}
      <div style={{ display:'flex', gap:16, marginBottom:20, flexWrap:'wrap' }}>
        {[
          { label:'Total deals', value: deals.length, color: T.text },
          { label:'Pipeline value', value: fmt(totalValue), color: T.goldText },
          { label:'Active', value: deals.filter(d=>(d.status||'analysing')!=='dead' && !isPostCompletion(d.status)).length, color: T.blue },
          { label:'Completed', value: deals.filter(d=>isPostCompletion(d.status)).length, color: STATUS_CFG.completed.color },
        ].map(k => (
          <div key={k.label} style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:6, padding:'10px 16px' }}>
            <div style={{ fontFamily:MONO, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>{k.label}</div>
            <div style={{ fontSize:18, fontWeight:700, color:k.color }}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Kanban board */}
      <div style={{ display:'grid', gridTemplateColumns:`repeat(${STAGES.length},minmax(180px,1fr))`, gap:10, overflowX:'auto', minHeight:400 }}>
        {STAGES.map(stage => {
          const stagDeals = byStage[stage.key] || []
          return (
            <div key={stage.key} style={{ minWidth:180 }}>
              {/* Column header */}
              <div style={{ padding:'8px 12px', borderRadius:'8px 8px 0 0', background:stage.color+'22', border:`1px solid ${stage.color}44`, borderBottom:'none', marginBottom:0 }}>
                <div style={{ fontFamily:SANS, fontSize:FS.sm, fontWeight:700, color:stage.color }}>{stage.label}</div>
                <div style={{ fontFamily:MONO, fontSize:FS.xs, color:T.muted }}>{stagDeals.length} deal{stagDeals.length!==1?'s':''}</div>
              </div>

              {/* Cards */}
              <div style={{ background:T.bg, border:`1px solid ${stage.color}44`, borderRadius:'0 0 8px 8px', padding:8, minHeight:200 }}>
                {stagDeals.map(deal => {
                  const co = companies.find(c=>c.id===deal.company_id)
                  const m = computeDealMetrics(deal)
                  const counts = docCounts[deal.id]
                  return (
                    <div key={deal.id} {...pressable(()=>onOpen(deal))}
                      style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:6, padding:'10px 12px', marginBottom:8, cursor:'pointer', transition:'border-color 0.15s' }}
                      onMouseEnter={e=>e.currentTarget.style.borderColor=stage.color}
                      onMouseLeave={e=>e.currentTarget.style.borderColor=T.border}>
                      {/* Deal name */}
                      <div style={{ fontSize:12, fontWeight:700, color:T.text, marginBottom:4, lineHeight:1.4 }}>
                        {deal.name || 'Untitled deal'}
                      </div>
                      {/* Company badge */}
                      {co && (
                        <div style={{ fontFamily:MONO, fontSize:FS.xs, fontWeight:700, padding:'1px 6px', borderRadius:4, background:(co.color||T.gold)+'22', color:co.color||T.goldText, display:'inline-block', marginBottom:6 }}>{co.abbr}</div>
                      )}
                      <DealProgressLine deal={deal} T={T} compact/>
                      {/* Price */}
                      {deal.purchase_price > 0 && (
                        <div style={{ fontFamily:MONO, fontSize:11, color:T.text, fontWeight:600, marginBottom:2 }}>{fmt(deal.purchase_price)}</div>
                      )}
                      {/* Type badge */}
                      <div style={{ display:'flex', gap:4, flexWrap:'wrap', marginTop:4 }}>
                        {deal.deal_type && (
                          <span style={{ fontFamily:MONO, fontSize:FS.xs, padding:'2px 6px', borderRadius:4, background:T.blue+'22', color:T.blue }}>{deal.deal_type.toUpperCase()}</span>
                        )}
                        {deal.purchase_price > 0 && (
                          <span style={{ fontFamily:MONO, fontSize:FS.xs, padding:'2px 6px', borderRadius:4, background:T.bg, color:T.muted }}>
                            {m.notAssessed ? 'Yield not assessed' : `${m.grossYield.toFixed(1)}% yield`}
                          </span>
                        )}
                        <DocCountBadge counts={counts} T={T}/>
                        <GroupBadge deal={deal} groups={groups} T={T}/>
                      </div>
                    </div>
                  )
                })}
                {stagDeals.length === 0 && (
                  <div style={{ fontFamily:MONO, fontSize:FS.xs, color:T.muted, textAlign:'center', padding:'20px 8px', opacity:0.5 }}>
                    No deals
                  </div>
                )}
                {stage.key === 'analysing' && (
                  <button onClick={onNew} style={{ width:'100%', fontFamily:SANS, fontSize:FS.sm, padding:'7px', borderRadius:4, border:`1px dashed ${T.border}`, background:'transparent', color:T.muted, cursor:'pointer', marginTop:4 }}>
                    + Add deal
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div style={{ fontFamily:SANS, fontSize:FS.sm, color:T.muted, marginTop:12 }}>
        Click any deal to open it. Change a deal's stage in the deal editor to move it between columns.
      </div>
    </div>
  )
}
