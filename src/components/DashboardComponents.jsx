import CompanyFilter from './app/CompanyFilter'
import { useState, useEffect, useRef } from 'react'
import { MONO, FS, SANS } from '../lib/styles'
import { useTheme } from '../lib/ThemeContext'
import { useConfirm } from '../lib/ConfirmContext'
import { Icon, ICON_NAMES } from '../lib/icons'
import { supabase } from '../lib/supabase'
import { updateContractor } from '../lib/api/refurbWorkspace'
import { isPropertyEarningRent, isPropertyOccupied } from '../lib/propertyStatus'
import { propValue } from '../lib/propertyValue'
import { propertyArrears } from '../lib/rentEngine'
import { certTypeStatus } from '../lib/complianceStatus'
import { canonicalCertType } from '../lib/complianceCatalogue'
import { loadJsPDF } from '../lib/pdfLibs'
import { createPdfWriter, loadPdfImage, hexToRgb, PALETTE } from '../lib/reportPdfKit'
import { pressable } from '../lib/pressable'
import { plural } from '../lib/format'
import { contractorSpendHash } from '../lib/reportBuilders'
import { contractorCompanyIds, contractorsForCompanies } from '../lib/companyScope'
import { Button, EmptyState, Modal } from './ui'
import { SkeletonRows } from '../lib/Skeleton'
import { usePersistedState } from '../lib/usePersistedState'
import { useIsMobile } from '../lib/useWindowSize'
import { HIDDEN_ALERTS_KEY, SNOOZE_DAYS, alertId, isValidHidden, dismissAlert, snoozeAlert, pruneHidden, unhideAlerts, splitAlerts } from '../lib/alertHides'



const fmt = n => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:0}).format(n||0)

function daysUntil(dateStr) {
  if (!dateStr) return null
  return Math.ceil((new Date(dateStr) - new Date()) / (1000*60*60*24))
}

function daysSince(dateStr) {
  if (!dateStr) return null
  return Math.ceil((new Date() - new Date(dateStr)) / (1000*60*60*24))
}

// Compliance rows that need attention, one per property + canonical cert type
// (+ name, for free-text "other" certs), judged on the LATEST row via the shared
// certTypeStatus classifier. "Renew" adds a new row and keeps the old one as
// history, so judging each row on its own kept a renewed certificate showing
// as EXPIRED. Deleted rows are ignored.
// Returns [{ item, state: 'expired'|'expiring', days }].
export function complianceAttentionRows(rows) {
  const groups = new Map()
  for (const c of rows || []) {
    if (!c || c.deleted_at) continue
    const pid = c.property?.id ?? c.property_id
    const type = canonicalCertType(c.cert_type)
    const key = type === 'other'
      ? `${pid}|other|${String(c.cert_name || '').trim().toLowerCase()}`
      : `${pid}|${type}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(c)
  }
  const out = []
  for (const items of groups.values()) {
    const status = certTypeStatus({ compliance_items: items }, items[0].cert_type)
    if (status.state !== 'expired' && status.state !== 'expiring') continue
    // Name the alert after the most recent certificate in the group.
    const item = items.reduce((a, b) => String(b.expiry_date || b.issue_date || '') > String(a.expiry_date || a.issue_date || '') ? b : a)
    out.push({ item, state: status.state, days: status.days })
  }
  return out
}

// ── SMART ALERTS DASHBOARD PANEL ─────────────────────────────────────────────
export function SmartAlerts({properties, companies, fmt, openDetail}) {
  const { T } = useTheme()
  const phone = useIsMobile(641)
  const [compliance, setCompliance] = useState([])
  const [tenancies, setTenancies] = useState([])
  const [maintenance, setMaintenance] = useState([])
  // Alerts dismissed or snoozed on this device: { [alert id]: until }.
  const [hiddenMap, setHiddenMap] = usePersistedState(HIDDEN_ALERTS_KEY, {}, isValidHidden)
  const [now] = useState(() => Date.now())
  // Forget snoozes that have run out.
  useEffect(() => { setHiddenMap(h => pruneHidden(h, Date.now())) }, [setHiddenMap])

  useEffect(()=>{
    // Load compliance items expiring soon
    supabase.from('compliance_items').select('*, property:properties(id,name,company_id)')
      .is('deleted_at', null)
      .order('expiry_date').then(({data})=>setCompliance(data||[]))
      .catch(()=>{})

    // Load tenancies ending soon
    supabase.from('tenancy_details').select('*, property:properties(id,name,company_id)')
      .not('tenancy_end','is',null).order('tenancy_end').then(({data})=>setTenancies(data||[]))
      .catch(()=>{})

    // Load open maintenance jobs
    supabase.from('maintenance_jobs').select('*, property:properties(id,name,company_id)')
      .is('deleted_at', null)
      .neq('status','complete').order('created_at').then(({data})=>setMaintenance(data||[]))
      .catch(()=>{})
  },[])

  const alerts = []

  // Arrears alerts — from the rent engine (overdue periods + unpaid historic
  // balance), not the hand-typed properties.arrears figure.
  properties.forEach(p=>{
    if (p.status==='short_term_let') return
    const owed = propertyArrears(p)
    if (!(owed > 0)) return
    alerts.push({
      id:alertId('arrears', p.id),
      type:'arrears', priority:1, icon:'pound', color:T.red,
      title:`${p.name}`, detail:`Arrears: ${fmt(owed)}`,
      property:p, badge:'ARREARS'
    })
  })

  // Vacant properties
  properties.filter(p=>p.status==='vacant').forEach(p=>{
    const days = daysSince(p.updated_at)
    const lost = Math.floor((days||0)/30) * (p.rent_pcm||0)
    alerts.push({
      id:alertId('vacant', p.id),
      type:'vacant', priority:2, icon:'home', color:T.amber,
      title:`${p.name}`, detail:`Vacant${days?` · ${days}d`:''}${lost>0?` · ${fmt(lost)} lost`:''}`,
      property:p, badge:'VACANT'
    })
  })

  // Compliance expired / expiring within SOON_DAYS — latest row per cert type
  complianceAttentionRows(compliance).forEach(({item:c, state, days})=>{
    const prop = properties.find(p=>p.id===c.property?.id)
    if (!prop) return   // scope to the active company filter (properties == dashProps)
    const expired = state === 'expired'
    alerts.push({
      // Carries the state, so one snoozed while "expiring" returns once expired.
      id:alertId('compliance', prop.id, c.cert_type || c.cert_name, expired ? 'expired' : 'expiring'),
      type:'compliance', priority: expired ? 0 : days <= 30 ? 1 : 2,
      icon:'shield-check', color: expired || days <= 30 ? T.red : T.amber,
      title:`${c.cert_name}`, detail:`${c.property?.name} · ${expired?(days<0?`Expired ${Math.abs(days)}d ago`:'Expired today'):`Expires in ${days}d`}`,
      property:prop, badge: expired?'EXPIRED':'EXPIRING'
    })
  })

  // Fixed terms ending within 60 days. Since 1 May 2026 tenancies in England
  // are periodic — a passed fixed-term end date is not an expiry and needs no
  // action, so only the upcoming end is noted (neutral, not an alarm).
  tenancies.filter(t=>{
    const d = daysUntil(t.tenancy_end)
    return d !== null && d >= 0 && d <= 60
  }).forEach(t=>{
    const days = daysUntil(t.tenancy_end)
    const prop = properties.find(p=>p.id===t.property?.id)
    if (!prop) return   // scope to the active company filter
    alerts.push({
      id:alertId('tenancy', t.id || prop.id, t.tenancy_end),
      type:'tenancy', priority: 2,
      icon:'calendar', color: T.blue,
      title:`${t.property?.name}`, detail:`Fixed term ends in ${days}d · continues as periodic`,
      property:prop, badge:'TENANCY'
    })
  })

  // Mortgage rate alerts removed — rates are agreed

  // Open maintenance > 30 days
  maintenance.filter(m=>{
    const days = daysSince(m.date_raised || m.created_at)
    return (days||0) > 30 && m.priority === 'urgent'
  }).forEach(m=>{
    const prop = properties.find(p=>p.id===m.property?.id)
    if (!prop) return   // scope to the active company filter
    const days = daysSince(m.date_raised || m.created_at)
    alerts.push({
      id:alertId('maintenance', m.id),
      type:'maintenance', priority:2, icon:'wrench', color:T.amber,
      title:`${m.title}`, detail:`${m.property?.name} · Urgent job open ${days}d`,
      property:prop, badge:'URGENT'
    })
  })

  // Sort by priority
  alerts.sort((a,b)=>a.priority-b.priority)

  const { visible, hidden } = splitAlerts(alerts, hiddenMap, now)
  const hideBtn = {display:'inline-flex',alignItems:'center',justifyContent:'center',width:28,height:28,flexShrink:0,borderRadius:4,border:`1px solid ${T.border}`,background:'transparent',color:T.muted,cursor:'pointer',padding:0}
  // The row itself opens the property, so these must not bubble.
  const hide = (e, fn) => { e.stopPropagation(); setHiddenMap(h => fn(h)) }

  const badgeColor = (badge) => {
    if (badge==='ARREARS'||badge==='EXPIRED') return T.red
    if (badge==='TENANCY') return T.blue
    if (badge==='VACANT'||badge==='EXPIRING'||badge==='URGENT') return T.amber
    if (badge==='MORTGAGE') return T.purple
    return T.muted
  }

  return (
    <div style={{marginBottom:28}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:14}}>
        <h2 style={{fontSize:18,fontWeight:600,letterSpacing:'-0.02em'}}>
          Needs attention
          {visible.length>0&&<span style={{marginLeft:8,background:T.red,color:T.bg,borderRadius:4,fontSize:11,fontFamily:MONO,padding:'2px 8px',fontWeight:700}}>{visible.length}</span>}
        </h2>
        {hidden.length>0&&(
          <button type="button" onClick={()=>setHiddenMap(h=>unhideAlerts(h, hidden.map(a=>a.id)))}
            title="Bring back the alerts you dismissed or snoozed on this device"
            style={{fontFamily:SANS,fontSize:FS.sm,background:'transparent',border:'none',cursor:'pointer',color:T.muted,padding:'4px 0',textDecoration:'underline'}}>
            Show {hidden.length} hidden
          </button>
        )}
      </div>
      <div style={{display:'grid',gap:8,maxHeight:520,overflowY:'auto',paddingRight:4}}>
        {visible.map(alert=>(
          <div key={alert.id} className="card pcard" style={{padding:'12px 18px',display:'flex',alignItems:'center',gap:phone?'6px 12px':12,flexWrap:'wrap',borderLeft:`3px solid ${alert.color}`}}
            {...pressable(()=>alert.property&&openDetail(alert.property))}>
            <span style={{flexShrink:0,display:'flex',color:alert.color}}>{ICON_NAMES.includes(alert.icon)?<Icon name={alert.icon} size={17}/>:<span style={{fontSize:16}}>{alert.icon}</span>}</span>
            {/* Phones: the text takes the first line in full (no ellipsis) and
                the badge and Snooze / Dismiss wrap onto a second line. */}
            <div style={phone?{flex:'1 1 calc(100% - 40px)',minWidth:0}:{flex:1,minWidth:0}}>
              <div style={phone?{fontSize:14,fontWeight:600,marginBottom:1,overflowWrap:'anywhere'}:{fontSize:13,fontWeight:600,marginBottom:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{alert.title}</div>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>{alert.detail}</div>
            </div>
            <span style={{fontFamily:MONO,fontSize:FS.xs,fontWeight:700,color:badgeColor(alert.badge),background:badgeColor(alert.badge)+'22',padding:'2px 6px',borderRadius:4,flexShrink:0,marginLeft:phone?29:0,marginRight:phone?'auto':0}}>{alert.badge}</span>
            <button type="button" style={hideBtn} onClick={e=>hide(e, h=>snoozeAlert(h, alert.id, Date.now()))}
              aria-label={`Snooze ${SNOOZE_DAYS} days: ${alert.title}, ${alert.detail}`} title={`Snooze ${SNOOZE_DAYS} days`}>
              <Icon name="clock" size={14}/>
            </button>
            <button type="button" style={hideBtn} onClick={e=>hide(e, h=>dismissAlert(h, alert.id))}
              aria-label={`Dismiss: ${alert.title}, ${alert.detail}`} title="Dismiss">
              <Icon name="x" size={14}/>
            </button>
          </div>
        ))}
        {visible.length===0&&(
          <div style={{fontFamily:SANS,color:hidden.length?T.muted:T.green,fontSize:FS.base,textAlign:'center',padding:32,background:T.card,borderRadius:8}}>
            {hidden.length ? `Nothing else needs attention · ${hidden.length} hidden on this device` : 'All properties healthy — no alerts'}
          </div>
        )}
      </div>
    </div>
  )
}

// ── CONTRACTORS PAGE ──────────────────────────────────────────────────────────
// contractorCompanyIds lives in lib/companyScope (shared with the scoping
// rule); re-exported here for existing imports.
export { contractorCompanyIds }

// Search (every word must match name, trade, phone, email or notes) plus an
// optional company filter: `companyIds` is the selected set ([] = all), and a
// contractor passes when it works for any of them. `companyId` ('all' or one
// id) is the single-company form of the same thing.
export function filterContractors(contractors, { q = '', companyId = 'all', companyIds = [] } = {}) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean)
  const wanted = companyId !== 'all' ? [companyId] : (companyIds || [])
  return (contractors || []).filter(c => {
    if (wanted.length && !contractorCompanyIds(c).some(id => wanted.includes(id))) return false
    if (!words.length) return true
    const hay = [c.name, c.trade, c.phone, c.email, c.notes].filter(Boolean).join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

export function ContractorsPage({companies, user, showToast}) {
  const { T } = useTheme()
  const confirm = useConfirm()
  const [contractors, setContractors] = useState([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [q, setQ] = useState('')
  const [coFilter, setCoFilter] = useState([])
  const blank = {name:'',trade:'',phone:'',email:'',company_ids:[],notes:'',preferred:false}
  const [form, setForm] = useState(blank)
  const s = (k,v) => setForm(f=>({...f,[k]:v}))
  function toggleCompany(id) {
    setForm(f=>({...f, company_ids: f.company_ids.includes(id)
      ? f.company_ids.filter(x=>x!==id)
      : [...f.company_ids, id]
    }))
  }

  const TRADES = ['Plumber','Electrician','Handyman','Carpenter','Plasterer','Painter & Decorator',
    'Roofer','Locksmith','Gas Engineer','Landscaper','Cleaner','Letting Agent','Solicitor','Other']
  // A contractor saved with a trade that is not in the list (added from
  // Refurbs, say) keeps it when edited.
  const tradeOptions = form.trade && !TRADES.includes(form.trade) ? [...TRADES, form.trade] : TRADES

  const companyKey = (companies||[]).map(c=>c.id).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the visible companies change
  useEffect(()=>{ loadContractors() },[companyKey, user?.id])

  // Only the latest load may set the list: a load started before the
  // companies arrived must not overwrite a newer one that finished first.
  const loadSeq = useRef(0)
  async function loadContractors() {
    const seq = ++loadSeq.current
    setLoading(true)
    try {
      const {data} = await supabase.from('contractors').select('*').order('name')
      // Only this view's companies: RLS lets a platform admin read every
      // account's contractors (see lib/companyScope).
      if (seq === loadSeq.current) setContractors(contractorsForCompanies(data||[], companies, user?.id))
    } catch(e) { }
    if (seq === loadSeq.current) setLoading(false)
  }

  function closeForm() { setShowForm(false); setEditId(null); setForm(blank) }
  function startAdd() {
    if (showForm && !editId) { closeForm(); return }
    setEditId(null); setForm(blank); setShowForm(true)
  }
  function startEdit(c) {
    setEditId(c.id)
    setForm({ name:c.name||'', trade:c.trade||'', phone:c.phone||'', email:c.email||'',
      company_ids:contractorCompanyIds(c), notes:c.notes||'', preferred:!!c.preferred })
    setShowForm(true)
    if (typeof window !== 'undefined') window.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  async function handleSave() {
    if (saving) return
    if (!form.name||!form.trade) { showToast('Name and trade are required','error'); return }
    setSaving(true)
    try {
      // Build the payload explicitly — the form state's `company_ids` array is
      // UI-only (no such column), spreading it in fails the whole insert with
      // a schema-cache error.
      const { company_ids, ...fields } = form
      const saveData = {...fields, company_id: company_ids[0]||null, company_ids_json: JSON.stringify(company_ids)}
      const byName = (a,b)=>(a.name||'').localeCompare(b.name||'')
      if (editId) {
        const updated = await updateContractor(editId, saveData)
        setContractors(prev=>prev.map(c=>c.id===editId?updated:c).sort(byName))
        showToast('Contractor updated')
      } else {
        const {data:{user}} = await supabase.auth.getUser()
        const {data,error} = await supabase.from('contractors')
          .insert({...saveData, user_id:user.id}).select().single()
        if (error) throw error
        setContractors(prev=>[...prev,data].sort(byName))
        showToast('Contractor added')
      }
      closeForm()
    } catch(e) { showToast(e.message,'error') }
    finally { setSaving(false) }
  }

  async function handleDelete(c) {
    if (!await confirm({
      title: `Remove ${c.name || 'this contractor'}?`,
      body: 'This permanently deletes the contact from your contractor directory.',
      confirmLabel: 'Remove', destructive: true,
    })) return
    const id = c.id
    try {
      const { error } = await supabase.from('contractors').delete().eq('id',id)
      if (error) throw error
      setContractors(prev=>prev.filter(c=>c.id!==id))
      if (editId === id) closeForm()
      showToast('Removed')
    } catch(e) { showToast(e.message,'error') }
  }

  const shown = filterContractors(contractors, { q, companyIds: coFilter })
  const byTrade = shown.reduce((acc,c)=>{
    const t = c.trade||'Other'
    if (!acc[t]) acc[t]=[]
    acc[t].push(c)
    return acc
  },{})
  const tradeCount = new Set(contractors.map(c=>c.trade||'Other')).size
  const filtering = q.trim() !== '' || coFilter.length > 0
  const control = {fontFamily:SANS,fontSize:FS.sm,padding:'7px 10px',borderRadius:4,border:`1px solid ${T.border}`,background:T.card,color:T.text,width:'auto'}

  return (
    <div className="fade">
      <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',flexWrap:'wrap',gap:12,marginBottom:24}}>
        <div>
          <h1 style={{fontSize:26,fontWeight:700,letterSpacing:'-0.03em',marginBottom:4}}>Contractor directory</h1>
          <p style={{fontFamily:MONO,color:T.muted,fontSize:12}}>{contractors.length} contacts across {tradeCount} trades</p>
        </div>
        <Button variant="primary" size="sm" onClick={startAdd}>+ Add contractor</Button>
      </div>

      {showForm&&<div className="card" style={{padding:'18px 20px',marginBottom:20}}>
        <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:12}}>{editId?'Edit contractor':'New contractor'}</div>
        <div className="g2" style={{marginBottom:12}}>
          <div><label>Name *</label><input aria-label="Name" value={form.name} onChange={e=>s('name',e.target.value)} placeholder="e.g. Bob Smith"/></div>
          <div><label>Trade *</label><select aria-label="Trade" value={form.trade} onChange={e=>s('trade',e.target.value)}><option value="">Select trade…</option>{tradeOptions.map(t=><option key={t}>{t}</option>)}</select></div>
        </div>
        <div className="g2" style={{marginBottom:12}}>
          <div><label>Phone</label><input aria-label="Phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={e=>s('phone',e.target.value)} placeholder="07xxx xxxxxx"/></div>
          <div><label>Email</label><input aria-label="Email" inputMode="email" autoComplete="email" autoCapitalize="none" value={form.email} onChange={e=>s('email',e.target.value)} placeholder="contractor@email.com"/></div>
        </div>
        <div style={{marginBottom:12}}>
          <label>Linked companies</label>
          <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:6}}>
            {companies.map(co=>{
              const selected = form.company_ids.includes(co.id)
              return (
                <button key={co.id} type="button" onClick={()=>toggleCompany(co.id)} aria-pressed={selected}
                  style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 12px',borderRadius:4,cursor:'pointer',
                    border:`1px solid ${selected?co.color:T.border}`,
                    background:selected?co.color+'22':'transparent',
                    color:selected?T.text:T.muted,transition:'all 0.18s'}}>
                  {selected?'✓ ':''}{co.abbr} {co.name}
                </button>
              )
            })}
          </div>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12}}>
          <input id="contractor-preferred" type="checkbox" checked={form.preferred} onChange={e=>s('preferred',e.target.checked)} style={{width:'auto'}}/>
          <label htmlFor="contractor-preferred" style={{margin:0,cursor:'pointer',textTransform:'none',fontSize:12,letterSpacing:0}}>Preferred contractor</label>
        </div>
        <div style={{marginBottom:12}}><label>Notes</label><input aria-label="Notes" value={form.notes} onChange={e=>s('notes',e.target.value)} placeholder="e.g. Available weekends, good rate for block work"/></div>
        <div style={{display:'flex',gap:8}}>
          <Button variant="primary" size="sm" onClick={handleSave} loading={saving}>{editId?'Save changes':'Save contractor'}</Button>
          <Button variant="secondary" size="sm" onClick={closeForm}>Cancel</Button>
        </div>
      </div>}

      {contractors.length>0&&<div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:18}}>
        <input type="search" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search name, trade, phone…" aria-label="Search contractors" style={{...control,flex:'1 1 200px',maxWidth:320}}/>
        <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T}/>
        {filtering&&<span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>{shown.length} of {contractors.length}</span>}
        <a href="#/reports/contractor_spend" style={{display:'inline-flex',alignItems:'center',minHeight:'var(--tap-min, 0px)',fontFamily:SANS,fontSize:FS.sm,color:T.goldText,marginLeft:'auto'}}>Contractor spend report →</a>
      </div>}

      {loading
        ? <SkeletonRows rows={3} height={72}/>
        : contractors.length===0
          ? <EmptyState compact icon="wrench" title="No contractors added yet" body="Add your plumber, electrician and other regular trades here."/>
        : shown.length===0
          ? <EmptyState compact icon="wrench" title="No contractors match" action={<Button variant="secondary" size="sm" onClick={()=>{setQ('');setCoFilter([])}}>Clear filters</Button>}/>
          : Object.entries(byTrade).sort().map(([trade,list])=>(
            <div key={trade} style={{marginBottom:20}}>
              <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:10}}>{trade}</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(280px,1fr))',gap:10}}>
                {list.map(c=>(
                  <div key={c.id} className="card" style={{padding:'14px 16px',borderLeft:c.preferred?`3px solid ${T.gold}`:`3px solid ${T.border}`}}>
                    <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:8,marginBottom:6}}>
                      <div style={{minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:700,marginBottom:1}}>
                          {c.preferred&&<span style={{display:'inline-flex',verticalAlign:'-2px',marginRight:4,color:T.goldText}} title="Preferred"><Icon name="star" size={13}/></span>}{c.name}
                        </div>
                        <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>{c.trade}</div>
                      </div>
                      <div style={{display:'flex',gap:6,flexShrink:0}}>
                        <Button variant="secondary" size="sm" onClick={()=>startEdit(c)} aria-label={`Edit ${c.name||'contractor'}`}>Edit</Button>
                        <Button variant="secondary" size="sm" destructive onClick={()=>handleDelete(c)} aria-label={`Remove ${c.name||'contractor'}`}>Remove</Button>
                      </div>
                    </div>
                    {c.phone&&<a href={`tel:${c.phone}`} style={{display:'flex',alignItems:'center',gap:6,minHeight:'var(--tap-min, 0px)',fontFamily:MONO,fontSize:12,color:T.text,marginBottom:2,textDecoration:'none'}}><Icon name="phone" size={12}/>{c.phone}</a>}
                    {c.email&&<a href={`mailto:${c.email}`} style={{display:'flex',alignItems:'center',gap:6,minHeight:'var(--tap-min, 0px)',fontFamily:MONO,fontSize:11,color:T.muted,marginBottom:4,textDecoration:'none',overflowWrap:'anywhere'}}><Icon name="mail" size={12}/>{c.email}</a>}
                    {c.notes&&<div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:4,lineHeight:1.6}}>{c.notes}</div>}
                    {(()=>{
                      const ids = contractorCompanyIds(c)
                      return ids.length>0&&(
                        <div style={{display:'flex',gap:4,flexWrap:'wrap',marginTop:6}}>
                          {ids.map(id=>{
                            const co = companies.find(x=>x.id===id)
                            return co ? <span key={id} title={co.name} style={{fontFamily:MONO,fontSize:FS.xs,color:T.text,background:co.color+'22',padding:'2px 6px',borderRadius:4,border:`1px solid ${co.color}44`}}>{co.abbr}</span> : null
                          })}
                        </div>
                      )
                    })()}
                    <a href={contractorSpendHash(c.name)} aria-label={`Spend report for ${c.name||'contractor'}`} style={{display:'inline-flex',alignItems:'center',minHeight:'var(--tap-min, 0px)',fontFamily:SANS,fontSize:FS.sm,color:T.goldText,marginTop:8}}>Spend report →</a>
                  </div>
                ))}
              </div>
            </div>
          ))
      }
    </div>
  )
}

// ── PORTFOLIO GROWTH CHART ────────────────────────────────────────────────────
export function PortfolioChart({properties, companies}) {
  const { T } = useTheme()
  const years = [2020,2021,2022,2023,2024,2025,2026]

  // Cumulative properties and value by year (using purchase_date if available, else estimate)
  const yearData = years.map(yr=>{
    const propsToDate = properties // All properties (we don't have exact purchase dates)
    const rent = properties.filter(p=>isPropertyEarningRent(p.status)).reduce((s,p)=>s+(p.rent_pcm||0),0)
    return {year:yr, properties:properties.length, monthlyRent:rent, value:properties.reduce((s,p)=>s+propValue(p),0)}
  })

  const maxRent = Math.max(...yearData.map(d=>d.monthlyRent),1)
  const maxVal = Math.max(...yearData.map(d=>d.value),1)

  return (
    <div className="card" style={{padding:'18px 20px',marginBottom:20}}>
      <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:16}}>Portfolio at a Glance</div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:12}}>
        {[
          {l:'Total Properties', v:properties.length, c:T.gold},
          {l:'Monthly Rent Roll', v:fmt(properties.filter(p=>isPropertyEarningRent(p.status)).reduce((s,p)=>s+(p.rent_pcm||0),0)), c:T.green},
          {l:'Est. Portfolio Value', v:`£${(properties.reduce((s,p)=>s+propValue(p),0)/1000000).toFixed(1)}m`, c:T.gold},
        ].map((item,i)=>(
          <div key={i} style={{background:T.bg,borderRadius:6,padding:'14px 16px',textAlign:'center'}}>
            <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:6}}>{item.l}</div>
            <div style={{fontFamily:MONO,fontSize:24,fontWeight:700,color:item.c}}>{item.v}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── RENT REVIEW MODAL ────────────────────────────────────────────────────────
export function RentReviewModal({ properties, companies, fmt, yieldBasis, onClose }) {
  const { T } = useTheme()
  const mono = MONO

  // Only include rented properties with a rent figure
  const eligible = properties.filter(p => (p.rent_pcm || 0) > 0)

  const [globalPct, setGlobalPct]       = useState(0)
  const [scope, setScope]               = useState('all') // 'all' | 'rented' | companyId
  const [overrides, setOverrides]       = useState({})    // { [propId]: pct }
  const [showOverrides, setShowOverrides] = useState(false)
  const [exporting, setExporting]       = useState(false)

  const presets = [
    { label: '−5%',        value: -5   },
    { label: '0%',         value: 0    },
    { label: 'CPIH 2.8%',  value: 2.8  },
    { label: 'CPI 3.1%',   value: 3.1  },
    { label: '5%',         value: 5    },
    { label: '10%',        value: 10   },
  ]

  // Filter by scope
  const inScope = eligible.filter(p => {
    if (scope === 'all')    return true
    if (scope === 'rented') return isPropertyEarningRent(p.status)
    return p.company_id === scope
  })

  // Tenancy status classifier
  function tenancyBadge(p) {
    // notice_given is still rented (tenant paying) but with an imminent
    // end date — so it gets the same date-based classification as a
    // regular rented property. let_agreed / vacant / etc are "vacant"
    // from a tenancy-expiry perspective.
    if (!isPropertyOccupied(p.status)) return { label: 'Vacant',        color: T.green }
    if (!p.tenancy_end)                return { label: 'No end date',   color: T.muted }
    const today = new Date()
    const end = new Date(p.tenancy_end)
    // The property modal accepts free-text dates ("31st March 2026") which
    // Date() can't parse → Invalid Date → previously rendered as
    // "Fixed to Invalid Date". Fall back to showing the raw input so the
    // user at least sees what they typed.
    if (isNaN(end.getTime())) return { label: `Fixed to ${p.tenancy_end}`, color: T.muted }
    const diffDays = Math.round((end - today) / (1000 * 60 * 60 * 24))
    if (diffDays < 0)   return { label: 'Expired',                              color: T.green }
    if (diffDays <= 90) return { label: `Ends in ${diffDays}d`,                 color: T.amber }
    return { label: `Fixed to ${end.toLocaleDateString('en-GB',{month:'short',year:'numeric'})}`, color: T.red }
  }

  // Per-property computed row
  const rows = inScope.map(p => {
    const pct     = overrides[p.id] !== undefined ? overrides[p.id] : globalPct
    const current = p.rent_pcm || 0
    const next    = current * (1 + pct / 100)
    const delta   = next - current
    const co      = companies.find(c => c.id === p.company_id)
    const basis   = yieldBasis === 'value'
      ? (propValue(p) || p.purchase_price || 0)
      : (p.purchase_price || 0) + (p.refurb_cost || 0)
    const currentYield = basis > 0 ? (current * 12 / basis) * 100 : 0
    const newYield     = basis > 0 ? (next    * 12 / basis) * 100 : 0
    return { p, co, pct, current, next, delta, badge: tenancyBadge(p), currentYield, newYield }
  })

  const totals = rows.reduce((a, r) => ({
    current: a.current + r.current,
    next:    a.next    + r.next,
  }), { current: 0, next: 0 })
  const monthlyDelta = totals.next - totals.current
  const annualDelta  = monthlyDelta * 12

  // Portfolio yield (weighted by basis)
  const totalBasis = inScope.reduce((s, p) => {
    if (yieldBasis === 'value') return s + (propValue(p) || p.purchase_price || 0)
    return s + (p.purchase_price || 0) + (p.refurb_cost || 0)
  }, 0)
  const currentYield = totalBasis > 0 ? (totals.current * 12 / totalBasis) * 100 : 0
  const newYield     = totalBasis > 0 ? (totals.next    * 12 / totalBasis) * 100 : 0

  function setOverride(id, pct) {
    setOverrides(prev => ({ ...prev, [id]: pct }))
  }
  function clearOverride(id) {
    setOverrides(prev => { const n = { ...prev }; delete n[id]; return n })
  }

  async function exportPDF() {
    setExporting(true)
    try {
      const jsPDF = await loadJsPDF()
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const scopeCo = companies.find(c => c.id === scope)
      const scopeLabel = scope === 'all' ? 'All properties' : scope === 'rented' ? 'Rented only' : (scopeCo?.name || 'Selected')
      const mark = await loadPdfImage('/icon-512.png', 256)
      const k = createPdfWriter(doc, { accent: hexToRgb(scopeCo?.color), mark, footerLabel: `Rent review scenario - ${scopeLabel}` })
      const signed = v => (v >= 0 ? '+' : '') + fmt(v)
      const pctTxt = p => `${p > 0 ? '+' : ''}${Number(p).toFixed(1)}%`
      k.letterhead({ title: scopeLabel, subtitle: 'Rent review scenario', meta: [`Global increase ${pctTxt(globalPct)}`, 'Generated ' + k.generatedOn()] })
      k.kpis([
        { label: 'Current monthly', value: fmt(totals.current) },
        { label: 'New monthly', value: fmt(totals.next) },
        { label: 'Monthly change', value: signed(monthlyDelta), color: monthlyDelta >= 0 ? PALETTE.green : PALETTE.red },
        { label: 'Annual change', value: signed(annualDelta), color: annualDelta >= 0 ? PALETTE.green : PALETTE.red },
        { label: 'Current yield', value: currentYield.toFixed(2) + '%' },
        { label: 'New yield', value: newYield.toFixed(2) + '%' },
      ])
      k.heading('Per-property breakdown')
      k.table({
        headers: ['Property', 'Increase', 'Current', 'New', 'Change / mo', 'Tenancy'],
        rows: rows.map(r => ({
          cells: [r.p.name, pctTxt(r.pct), fmt(r.current), fmt(r.next), signed(r.delta), r.badge.label],
          colors: [null, null, null, null, r.delta >= 0 ? PALETTE.green : PALETTE.red, PALETTE.muted],
        })),
        totals: ['Total', '', fmt(totals.current), fmt(totals.next), signed(monthlyDelta), ''],
      })
      k.finish()
      doc.save(`rent-review-${new Date().toISOString().slice(0,10)}.pdf`)
    } catch (e) {
      console.error('Rent review PDF failed', e)
    } finally {
      setExporting(false)
    }
  }

  // ── RENDER ──────────────────────────────────────────────────────────────────
  return (
    <Modal onClose={onClose} size={1100} zIndex={500} title="Rent review planner"
      description={<>Model the impact of rent increases across your portfolio. {plural(rows.length,'property','properties')} in scope.</>}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button onClick={exportPDF} disabled={exporting || rows.length === 0} loading={exporting}>
          {exporting ? 'Generating…' : 'Export PDF'}
        </Button>
      </>}>

        {/* Summary bar */}
        <div style={{ background:T.bg, border:`1px solid ${T.border}`, borderRadius:8, padding:'18px 22px', marginBottom:20 }}>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(150px, 1fr))', gap:16 }}>
            <div>
              <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>Current monthly</div>
              <div style={{ fontSize:20, fontWeight:700, color:T.text }}>{fmt(totals.current)}</div>
            </div>
            <div>
              <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>New monthly</div>
              <div style={{ fontSize:20, fontWeight:700, color:T.goldText }}>{fmt(totals.next)}</div>
            </div>
            <div>
              <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>Monthly Δ</div>
              <div style={{ fontSize:20, fontWeight:700, color: monthlyDelta >= 0 ? T.green : T.red }}>
                {monthlyDelta >= 0 ? '+' : ''}{fmt(monthlyDelta)}
              </div>
            </div>
            <div>
              <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>Annual Δ</div>
              <div style={{ fontSize:20, fontWeight:700, color: annualDelta >= 0 ? T.green : T.red }}>
                {annualDelta >= 0 ? '+' : ''}{fmt(annualDelta)}
              </div>
            </div>
            <div>
              <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:4 }}>Yield {yieldBasis === 'value' ? '(on value)' : '(on cost)'}</div>
              <div style={{ fontSize:14, fontWeight:700, color:T.text }}>
                {currentYield.toFixed(2)}% <span style={{ color:T.muted }}>→</span> <span style={{ color:T.goldText }}>{newYield.toFixed(2)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Slider + presets */}
        <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:'18px 22px', marginBottom:16 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14, flexWrap:'wrap', gap:8 }}>
            <div style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.1em' }}>Global rent change</div>
            <div style={{ fontFamily:mono, fontSize:22, fontWeight:700, color: globalPct === 0 ? T.muted : globalPct > 0 ? T.green : T.red }}>
              {globalPct > 0 ? '+' : ''}{globalPct.toFixed(1)}%
            </div>
          </div>
          <input type="range" min={-10} max={10} step={0.1} value={globalPct}
            onChange={e => setGlobalPct(parseFloat(e.target.value))}
            style={{ width:'100%', accentColor:T.gold, marginBottom:12 }}/>
          <div style={{ display:'flex', justifyContent:'space-between', fontFamily:mono, fontSize:FS.xs, color:T.muted, marginBottom:14 }}>
            <span>−10%</span><span>0%</span><span>+10%</span>
          </div>
          <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
            {presets.map(p => (
              <button key={p.value} onClick={() => setGlobalPct(p.value)}
                style={{ fontFamily:SANS, fontSize:FS.sm, padding:'6px 14px', borderRadius:4, cursor:'pointer',
                  border:`1px solid ${Math.abs(globalPct - p.value) < 0.05 ? T.gold : T.border}`,
                  background: Math.abs(globalPct - p.value) < 0.05 ? T.gold+'22' : 'transparent',
                  color: Math.abs(globalPct - p.value) < 0.05 ? T.goldText : T.muted,
                  fontWeight: Math.abs(globalPct - p.value) < 0.05 ? 700 : 400 }}>
                {p.label}
              </button>
            ))}
            {Object.keys(overrides).length > 0 && (
              <button onClick={() => setOverrides({})}
                style={{ fontFamily:SANS, fontSize:FS.sm, padding:'6px 14px', borderRadius:4, cursor:'pointer',
                  border:`1px solid ${T.red}44`, background:T.red+'11', color:T.red, marginLeft:'auto' }}>
                Clear {Object.keys(overrides).length} override{Object.keys(overrides).length > 1 ? 's' : ''}
              </button>
            )}
          </div>
        </div>

        {/* Scope filter */}
        <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom:16, alignItems:'center' }}>
          <span style={{ fontFamily:mono, fontSize:FS.xs, color:T.muted, marginRight:4 }}>SCOPE:</span>
          {[{ k:'all', l:'All' }, { k:'rented', l:'Rented only' }, ...companies.map(c => ({ k:c.id, l:c.abbr || c.name }))].map(opt => (
            <button key={opt.k} onClick={() => setScope(opt.k)}
              style={{ fontFamily:SANS, fontSize:FS.sm, padding:'5px 12px', borderRadius:4, cursor:'pointer',
                border:`1px solid ${scope === opt.k ? T.gold : T.border}`,
                background: scope === opt.k ? T.gold+'22' : 'transparent',
                color: scope === opt.k ? T.goldText : T.muted, fontWeight: scope === opt.k ? 700 : 400 }}>
              {opt.l}
            </button>
          ))}
          <button onClick={() => setShowOverrides(s => !s)}
            style={{ fontFamily:SANS, fontSize:FS.sm, padding:'5px 12px', borderRadius:4, cursor:'pointer', marginLeft:'auto',
              border:`1px solid ${showOverrides ? T.gold : T.border}`,
              background: showOverrides ? T.gold+'22' : 'transparent',
              color: showOverrides ? T.goldText : T.muted }}>
            {showOverrides ? '− Hide overrides' : '+ Show overrides'}
          </button>
        </div>

        {/* Per-property table */}
        {rows.length === 0 ? (
          <div style={{ fontFamily:SANS, fontSize:FS.base, color:T.muted, textAlign:'center', padding:40 }}>
            No properties with rent in this scope.
          </div>
        ) : (
          <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:8, overflowX:'auto' }}>
            <div style={{ display:'grid', minWidth: showOverrides ? 860 : 680, gridTemplateColumns: showOverrides ? 'minmax(140px,1fr) 70px 90px 90px 90px 110px 180px' : 'minmax(140px,1fr) 70px 90px 90px 90px 140px',
              gap:10, padding:'12px 18px', background:T.bg, fontFamily:mono, fontSize:FS.xs, color:T.muted, textTransform:'uppercase', letterSpacing:'0.08em', fontWeight:700 }}>
              <div>Property</div>
              <div>Co.</div>
              <div style={{ textAlign:'right' }}>Current</div>
              <div style={{ textAlign:'right' }}>New</div>
              <div style={{ textAlign:'right' }}>Δ/mo</div>
              <div style={{ textAlign:'right' }}>Tenancy</div>
              {showOverrides && <div style={{ textAlign:'right' }}>Override</div>}
            </div>
            {rows.map(r => (
              <div key={r.p.id} style={{ display:'grid', minWidth: showOverrides ? 860 : 680, gridTemplateColumns: showOverrides ? 'minmax(140px,1fr) 70px 90px 90px 90px 110px 180px' : 'minmax(140px,1fr) 70px 90px 90px 90px 140px',
                gap:10, padding:'12px 18px', borderTop:`1px solid ${T.border}`, alignItems:'center' }}>
                <div style={{ fontFamily:SANS, fontSize:FS.sm, color:T.text, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {r.p.name}
                  {overrides[r.p.id] !== undefined && (
                    <span style={{ marginLeft:8, fontSize:FS.xs, color:T.goldText, fontWeight:700 }}>·OVERRIDE</span>
                  )}
                </div>
                <div>
                  <span style={{ fontFamily:mono, fontSize:FS.xs, fontWeight:700, color:r.co?.color || T.muted, background:(r.co?.color || T.border) + '22', padding:'2px 7px', borderRadius:4 }}>
                    {r.co?.abbr || '—'}
                  </span>
                </div>
                <div style={{ fontFamily:mono, fontSize:12, color:T.text, textAlign:'right' }}>{fmt(r.current)}</div>
                <div style={{ fontFamily:mono, fontSize:12, fontWeight:700, color:T.goldText, textAlign:'right' }}>{fmt(r.next)}</div>
                <div style={{ fontFamily:mono, fontSize:12, fontWeight:700, color: r.delta >= 0 ? T.green : T.red, textAlign:'right' }}>
                  {r.delta >= 0 ? '+' : ''}{fmt(r.delta)}
                </div>
                <div style={{ textAlign:'right' }}>
                  <span style={{ fontFamily:SANS, fontSize:FS.sm, color:r.badge.color, background:r.badge.color + '22', padding:'2px 8px', borderRadius:4, whiteSpace:'nowrap' }}>
                    {r.badge.label}
                  </span>
                </div>
                {showOverrides && (
                  <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                    <input type="range" min={-10} max={10} step={0.1}
                      value={overrides[r.p.id] !== undefined ? overrides[r.p.id] : globalPct}
                      onChange={e => setOverride(r.p.id, parseFloat(e.target.value))}
                      style={{ flex:1, accentColor:T.gold }}/>
                    <span style={{ fontFamily:mono, fontSize:FS.xs, color: r.pct === 0 ? T.muted : r.pct > 0 ? T.green : T.red, width:46, textAlign:'right', fontWeight:700 }}>
                      {r.pct > 0 ? '+' : ''}{r.pct.toFixed(1)}%
                    </span>
                    {overrides[r.p.id] !== undefined && (
                      <Button variant="ghost" size="sm" icon="x" onClick={() => clearOverride(r.p.id)}
                        title="Reset to global" aria-label="Reset to global" />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div style={{ fontFamily:SANS, fontSize:FS.sm, color:T.faint, marginTop:16, lineHeight:1.6 }}>
          Yield calculated {yieldBasis === 'value' ? 'on current property value' : 'on purchase + refurb cost'}.
          Tenancy badges based on tenancy end dates: green, expired or vacant · amber, ends within 90 days · red, fixed term &gt; 90 days remaining.
          This tool is for scenario modelling — actual rent increases must follow legal notice requirements (Section 13 etc.).
        </div>
    </Modal>
  )
}
