import { MONO, FS, SANS } from '../../lib/styles'
// Maintenance & Repairs UI — extracted from FeatureComponents.jsx
//
// Exports a single MaintenanceTab component and keeps JobCard private.
// Owns its own copy of the formatDate helper because the original sat at
// module level inside FeatureComponents and isn't re-exported.
//
// NOTE: The notes section at the bottom of MaintenanceTab still depends on
// NotesTimeline, which is defined in FeatureComponents. We import it across.
// If/when NotesTimeline moves to its own module, update this import.

import { useState, useEffect, useCallback } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import { useConfirm } from '../../lib/ConfirmContext'
import * as api from '../../lib/api'
import { useLoadGuard } from '../../lib/useLoadGuard'
import { NotesTimeline } from '../feature/NotesTimeline'
import MoneyInput from '../../lib/MoneyInput'
import TriageButton from './TriageButton'
import { contractorOptions, directoryMatch } from '../../lib/maintenanceJobs'
import { contractorsForCompanies } from '../../lib/companyScope'
import { Button, EmptyState } from '../ui'
import { SkeletonList } from '../../lib/Skeleton'

// Local copy of formatDate (used by JobCard for raised/resolved dates).
// Matches the implementation in FeatureComponents.jsx so behaviour is identical.
function formatDate(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ── MAINTENANCE TAB ───────────────────────────────────────────────────────────
export function MaintenanceTab({propertyId, showToast, fmt, isAdmin, user, canEdit = true, activeFlags = new Set(), companies = []}) {
  const { T } = useTheme()
  const confirm = useConfirm()
  const [jobs, setJobs] = useState([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editJob, setEditJob] = useState(null)
  const blank = {title:'',description:'',category:'plumbing',priority:'medium',status:'open',contractor:'',contractor_phone:'',quoted_cost:'',actual_cost:'',date_raised:'',date_resolved:'',notes:''}
  const [form, setForm] = useState(blank)
  const s = (k,v) => setForm(f=>({...f,[k]:v}))

  const CATEGORIES = ['plumbing','electrical','structural','appliance','decoration','roofing','damp','other']
  const PRIORITIES = [{v:'low',c:T.muted},{v:'medium',c:T.amber},{v:'high',c:T.red},{v:'urgent',c:T.red}]
  const STATUSES   = [{v:'open',c:T.red,l:'Open'},{v:'in-progress',c:T.amber,l:'In Progress'},{v:'complete',c:T.green,l:'Complete'}]

  // The shared contractors directory (Portfolio → Contractors), offered as
  // suggestions on the Contractor field. Free text is still allowed and the
  // job stores the name as typed, exactly as before.
  // Only this view's companies (see lib/companyScope); keyed on the ids.
  const [directory, setDirectory] = useState([])
  const companyKey = companies.map(c => c.id).join(',')
  useEffect(() => {
    let live = true
    api.fetchContractors()
      .then(rows => { if (live) setDirectory(contractorsForCompanies(rows, companyKey.split(',').filter(Boolean), user?.id)) })
      .catch(() => { /* suggestions are optional */ })
    return () => { live = false }
  }, [companyKey, user?.id])
  function setContractor(name) {
    setForm(f => {
      const match = directoryMatch(directory, name)
      // Picking a directory contact fills their phone number, but never
      // overwrites one already typed.
      return { ...f, contractor: name, contractor_phone: f.contractor_phone || match?.phone || '' }
    })
  }

  const beginLoad = useLoadGuard()

  const loadJobs = useCallback(async () => {
    const isCurrent = beginLoad()
    setLoading(true)
    try {
      const rows = await api.fetchMaintenance(propertyId)
      if (!isCurrent()) return
      setJobs(rows)
    } catch(e) {
      if (!isCurrent()) return
      showToast(e.message || 'Failed to load maintenance jobs', 'error')
    }
    setLoading(false)
  }, [beginLoad, propertyId, showToast])
  useEffect(()=>{ loadJobs() },[loadJobs])

  async function handleSave() {
    if (saving) return
    if (!form.title) { showToast('Job title is required','error'); return }
    setSaving(true)
    try {
      // Postgres date columns reject '' — empty date inputs must be null.
      const data = {...form, quoted_cost:parseFloat(form.quoted_cost)||null, actual_cost:parseFloat(form.actual_cost)||null, date_raised:form.date_raised||null, date_resolved:form.date_resolved||null}
      if (editJob) {
        const updated = await api.updateMaintenance(editJob.id, data)
        setJobs(prev=>prev.map(j=>j.id===editJob.id?updated:j))
        showToast('Job updated')
      } else {
        const created = await api.createMaintenance(propertyId, data)
        setJobs(prev=>[created,...prev])
        showToast('Job added')
      }
      setShowForm(false); setEditJob(null); setForm(blank)
    } catch(e) { showToast(e.message,'error') }
    finally { setSaving(false) }
  }

  async function handleDelete(id) {
    if (!await confirm({ title:'Remove this job?', body:'It will be removed from this property\'s maintenance log.', confirmLabel:'Remove', destructive:true })) return
    try { await api.deleteMaintenance(id); setJobs(prev=>prev.filter(j=>j.id!==id)); showToast('Job removed') }
    catch(e) { showToast(e.message,'error') }
  }

  function handleTriaged(jobId, triage, at) {
    setJobs(prev=>prev.map(j=>j.id===jobId?{...j, ai_triage:triage, ai_severity:triage?.severity ?? j.ai_severity, ai_triaged_at:at}:j))
  }

  const openJobs     = jobs.filter(j=>j.status!=='complete')
  const completedJobs= jobs.filter(j=>j.status==='complete')
  const totalCost    = jobs.reduce((s,j)=>s+(j.actual_cost||j.quoted_cost||0),0)

  return (
    <div>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:14}}>
        <div>
          <div style={{fontFamily:MONO,fontSize:11,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>Maintenance & Repairs</div>
          <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.faint,marginTop:2}}>{openJobs.length} open · Total cost {fmt(totalCost)}</div>
        </div>
        {canEdit && <Button variant="primary" size="sm" onClick={()=>{setEditJob(null);setForm(blank);setShowForm(v=>!v)}}>+ Log job</Button>}
      </div>

      {showForm&&<div className="card" style={{padding:'16px 18px',marginBottom:14}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
          <div><label>Job title *</label><input aria-label="Job Title" value={form.title} onChange={e=>s('title',e.target.value)} placeholder="e.g. Fix leaking tap"/></div>
          <div><label>Category</label><select aria-label="Category" value={form.category} onChange={e=>s('category',e.target.value)}>{CATEGORIES.map(c=><option key={c} style={{textTransform:'capitalize'}}>{c}</option>)}</select></div>
        </div>
        <div style={{marginBottom:12}}><label>Description</label><textarea aria-label="Description" value={form.description} onChange={e=>s('description',e.target.value)} rows={2} style={{resize:'vertical'}}/></div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(160px, 1fr))',gap:12,marginBottom:12}}>
          <div><label>Priority</label><select aria-label="Priority" value={form.priority} onChange={e=>s('priority',e.target.value)}>{PRIORITIES.map(p=><option key={p.v} value={p.v} style={{textTransform:'capitalize'}}>{p.v}</option>)}</select></div>
          <div><label>Status</label><select aria-label="Status" value={form.status} onChange={e=>s('status',e.target.value)}>{STATUSES.map(p=><option key={p.v} value={p.v}>{p.l}</option>)}</select></div>
          <div><label>Date raised</label><input aria-label="Date Raised" type="date" value={form.date_raised} onChange={e=>s('date_raised',e.target.value)}/></div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
          <div><label>Contractor</label><input aria-label="Contractor" list="maintenance-contractors" autoComplete="off" value={form.contractor||''} onChange={e=>setContractor(e.target.value)} placeholder={directory.length?'Pick from your contractors or type a name':"e.g. Bob's Plumbing"}/>
            <datalist id="maintenance-contractors">{contractorOptions(directory).map(c=><option key={c.name} value={c.name}>{c.trade||''}</option>)}</datalist></div>
          <div><label>Contractor phone</label><input aria-label="Contractor Phone" value={form.contractor_phone} onChange={e=>s('contractor_phone',e.target.value)}/></div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(160px, 1fr))',gap:12,marginBottom:12}}>
          <div><label>Quoted cost</label><MoneyInput aria-label="Quoted Cost" prefix="£" value={form.quoted_cost} onChange={v=>s('quoted_cost',v)}/></div>
          <div><label>Actual cost</label><MoneyInput aria-label="Actual Cost" prefix="£" value={form.actual_cost} onChange={v=>s('actual_cost',v)}/></div>
          <div><label>Date resolved</label><input aria-label="Date Resolved" type="date" value={form.date_resolved} onChange={e=>s('date_resolved',e.target.value)}/></div>
        </div>
        <div style={{display:'flex',gap:8}}>
          <Button variant="primary" size="sm" onClick={handleSave} loading={saving}>{editJob?'Update Job':'Add Job'}</Button>
          <Button variant="secondary" size="sm" onClick={()=>{setShowForm(false);setEditJob(null);setForm(blank)}}>Cancel</Button>
        </div>
      </div>}

      {loading ? <SkeletonList count={3}/>
       : jobs.length===0 ? <EmptyState compact icon="wrench" title="No maintenance jobs logged yet."/>
       : <div>
          {openJobs.length>0&&<div style={{marginBottom:16}}>
            <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:8}}>Open Jobs</div>
            {openJobs.map(job=><JobCard key={job.id} job={job} fmt={fmt} onEdit={j=>{setEditJob(j);setForm({...j,quoted_cost:j.quoted_cost||'',actual_cost:j.actual_cost||''});setShowForm(true)}} onDelete={handleDelete} PRIORITIES={PRIORITIES} STATUSES={STATUSES} canEdit={canEdit} activeFlags={activeFlags} showToast={showToast} onTriaged={handleTriaged}/>)}
          </div>}
          {completedJobs.length>0&&<div>
            <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:8}}>Completed</div>
            {completedJobs.map(job=><JobCard key={job.id} job={job} fmt={fmt} onEdit={j=>{setEditJob(j);setForm({...j,quoted_cost:j.quoted_cost||'',actual_cost:j.actual_cost||''});setShowForm(true)}} onDelete={handleDelete} PRIORITIES={PRIORITIES} STATUSES={STATUSES} canEdit={canEdit} activeFlags={activeFlags} showToast={showToast} onTriaged={handleTriaged}/>)}
          </div>}
        </div>
      }
      <div style={{marginTop:20}}>
        <NotesTimeline propertyId={propertyId} isAdmin={isAdmin} user={user} showToast={showToast} category="maintenance"/>
      </div>
    </div>
  )
}

function JobCard({job, fmt, onEdit, onDelete, PRIORITIES, STATUSES, canEdit = true, activeFlags = new Set(), showToast, onTriaged}) {
  const { T } = useTheme()
  const pCol = PRIORITIES.find(p=>p.v===job.priority)?.c || T.muted
  const st   = STATUSES.find(s=>s.v===job.status)
  return (
    <div className="card" style={{padding:'12px 16px',marginBottom:8}}>
      <div style={{display:'flex',alignItems:'flex-start',gap:12,flexWrap:'wrap'}}>
        <div style={{flex:1,minWidth:150}}>
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4,flexWrap:'wrap'}}>
            <span style={{fontSize:13,fontWeight:600}}>{job.title}</span>
            <span style={{fontFamily:MONO,fontSize:FS.xs,fontWeight:700,color:pCol,textTransform:'uppercase'}}>{job.priority}</span>
            <span style={{fontFamily:MONO,fontSize:FS.xs,color:st?.c||T.muted,background:st?.c+'22',padding:'1px 8px',borderRadius:4}}>{st?.l}</span>
            {job.reported_by_tenant && (
              <span title="Submitted by tenant via portal"
                style={{fontFamily:MONO,fontSize:FS.xs,fontWeight:700,color:T.blue,background:T.blue+'22',padding:'1px 8px',borderRadius:4,letterSpacing:'0.05em'}}>
                TENANT
              </span>
            )}
          </div>
          {Array.isArray(job.photos) && job.photos.length > 0 && (
            <div style={{display:'flex',gap:4,marginTop:6,flexWrap:'wrap'}}>
              {job.photos.slice(0,4).map((p,i) => (
                <span key={i} title={p.name || ''}
                  style={{fontFamily:SANS,fontSize:FS.sm,padding:'2px 6px',borderRadius:4,background:T.bg,border:`1px solid ${T.border}`,color:T.muted}}>
                  {p.name?.slice(0,18) || `photo ${i+1}`}
                </span>
              ))}
              {job.photos.length > 4 && (
                <span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>+ {job.photos.length - 4} more</span>
              )}
            </div>
          )}
          {activeFlags.has('ai_maintenance_triage') && (
            <TriageButton
              job={job}
              canTriage={canEdit}
              showToast={showToast}
              onTriaged={(triage, at) => onTriaged?.(job.id, triage, at)}
              onApplyPriority={(p) => onEdit({ ...job, priority: p })}
            />
          )}
          {job.description&&<div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginBottom:3}}>{job.description}</div>}
          <div style={{fontFamily:MONO,fontSize:FS.xs,color:T.faint}}>
            {job.contractor&&`Contractor: ${job.contractor}`}
            {job.contractor_phone&&` · ${job.contractor_phone}`}
            {job.date_raised&&` · Raised: ${formatDate(job.date_raised)}`}
            {job.date_resolved&&` · Resolved: ${formatDate(job.date_resolved)}`}
          </div>
        </div>
        <div style={{textAlign:'right',flexShrink:0}}>
          {(job.actual_cost||job.quoted_cost)&&<div style={{fontFamily:MONO,fontSize:14,fontWeight:700,color:T.goldText}}>{fmt(job.actual_cost||job.quoted_cost)}</div>}
          {job.quoted_cost&&job.actual_cost&&<div style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>Quoted {fmt(job.quoted_cost)}</div>}
          <div style={{display:'flex',gap:6,marginTop:6,justifyContent:'flex-end'}}>
            {canEdit && <Button variant="secondary" size="sm" onClick={()=>onEdit(job)}>Edit</Button>}
            {canEdit && <Button variant="danger" size="sm" onClick={()=>onDelete(job.id)}>Remove</Button>}
          </div>
        </div>
      </div>
    </div>
  )
}
