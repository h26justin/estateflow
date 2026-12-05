import { useState, useRef, useId, useMemo } from 'react'
import useSlashFocus from '../../lib/useSlashFocus'
import { canDo } from '../../lib/permissions'
import ActionMenu from '../ActionMenu'
import { ContractorsPage } from '../DashboardComponents'
import { PROPERTY_STATUSES, PROPERTY_STATUS_LABELS } from '../../lib/propertyStatus'
import { MONO, CV, FS, SANS } from '../../lib/styles'
import { Icon } from '../../lib/icons'
import { calcGrossYield } from '../../lib/propertyCalcs'
import { plural } from '../../lib/format'
import { PropertyMap } from './lazyViews'
import { fmt } from '../../lib/appFmt'
import { statusCfg } from './Badges'
import { PropertyGrid } from './PropertyGrid'
import { DraggablePropertyList } from './DraggablePropertyList'
import { Button } from '../ui'
import * as api from '../../lib/api'
import { useConfirm } from '../../lib/ConfirmContext'
import { downloadCsv } from '../../lib/csv'
import {
  PORTFOLIO_SORT_OPTIONS as SORT_OPTIONS, portfolioCsvRows, toggleSelected, setManySelected,
  pruneSelected, BULK_STATUS_TARGETS, planBulkStatus, bulkResultMessage,
} from '../../lib/portfolioList'

// Properties view: filters, sort, layout toggle and the list / grid /
// map of properties. Every value it reads is passed in explicitly.
//
// Layout: title + one primary action (Add Property) with the bulk actions
// behind ⋯; a single row of section tabs; then ONE compact toolbar —
// search · Filters (active count) · Sort · layout. Company / status /
// archived chips live in the Filters disclosure, and active filters show
// as removable chips while it's shut. This keeps the first property on
// the first screen of a 390px phone (it used to sit ~800px down).
export function PropertiesView({
  isMobile, T, filtered, properties, setPortfolioTab, portfolioTab, CompaniesPanel, companies,
  setCompanies, user, showToast, companySettings, setCompanySettings, setCoFilter, coFilter,
  setProperties, setSelectedId, setView, setDetailTab, setShowBuildingMortgage, permissionsMap,
  activeCoTab, devModeActive, openWorkflow, setEditProp, setShowAddProp, searchQ, setSearchQ,
  setStatusFilter, statusFilter, archivedCount, setShowArchived, showArchived, setSortBy, sortBy,
  resetCustomOrder, setPropLayout, propLayout, openDetail, yieldBasis,
}) {
  const canEdit = canDo(permissionsMap, activeCoTab, 'edit_properties') || devModeActive
  const filtersId = useId()
  const searchRef = useRef(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const confirmDialog = useConfirm()

  // ── Bulk selection (desktop table) ──────────────────────────────────────
  // Only properties the user may edit can be ticked, and only ones still in
  // the filtered list count: changing a filter drops what is no longer shown.
  const canEditProp = p => canDo(permissionsMap, p.company_id, 'edit_properties') || devModeActive
  const [selectedRaw, setSelectedRaw] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const selectedIds = useMemo(
    () => pruneSelected(selectedRaw, filtered.filter(p => canDo(permissionsMap, p.company_id, 'edit_properties') || devModeActive).map(p => p.id)),
    [selectedRaw, filtered, permissionsMap, devModeActive])
  const selectedProps = filtered.filter(p => selectedIds.includes(p.id))
  const selection = {
    selected: selectedIds,
    canSelect: canEditProp,
    onToggle: id => setSelectedRaw(toggleSelected(selectedIds, id)),
    onToggleMany: (ids, on) => setSelectedRaw(setManySelected(selectedIds, ids, on)),
  }

  // Run `change(p)` — the same single-property call the property page makes —
  // for each property in turn. A failure is recorded and the run carries on.
  async function runBulk(props, change, verb, skipped = 0) {
    setBulkBusy(true)
    const done = [], failed = []
    for (const p of props) {
      try {
        const updated = await change(p)
        setProperties(prev => prev.map(x => x.id === p.id ? { ...x, ...updated } : x))
        done.push(p.id)
      } catch { failed.push(p) }
    }
    setBulkBusy(false)
    // Whatever failed stays ticked so it can be retried.
    setSelectedRaw(failed.map(p => p.id))
    showToast(bulkResultMessage(verb, done.length, failed.map(p => p.name || p.address || 'Unnamed'), skipped), failed.length ? 'error' : 'success')
  }

  async function bulkArchive() {
    const props = selectedProps.filter(p => !p.archived_at)
    const skipped = selectedProps.length - props.length
    if (!props.length) { showToast('Those properties are already archived', 'error'); return }
    const ok = await confirmDialog({
      title: `Archive ${plural(props.length, 'property', 'properties')}?`,
      body: 'They will be hidden from the active list and dashboard. You can restore them later.',
      confirmLabel: 'Archive',
    })
    if (ok) runBulk(props, p => api.archiveProperty(p.id), 'archived', skipped)
  }

  async function bulkStatus(status) {
    const { apply, skip } = planBulkStatus(selectedProps, status)
    const label = statusLabel(status)
    if (!apply.length) { showToast(`Nothing to change. ${skipReason(skip)}`, 'error'); return }
    const ok = await confirmDialog({
      title: `Set ${plural(apply.length, 'property', 'properties')} to ${label}?`,
      body: skip.length ? `${skipReason(skip)}` : 'Each property is updated in turn.',
      confirmLabel: 'Change status',
    })
    if (ok) runBulk(apply, p => api.updateProperty(p.id, { status }), `set to ${label}`, skip.length)
  }
  function skipReason(skip) {
    const dated = skip.filter(s => s.why !== 'already').length
    const same = skip.length - dated
    return [
      same ? `${plural(same, 'property is', 'properties are')} already at that status.` : '',
      dated ? `${plural(dated, 'property', 'properties')} on the rental market or sold will be left as they are: change those one at a time, because the dates matter.` : '',
    ].filter(Boolean).join(' ')
  }

  function exportCsv() {
    downloadCsv(`portfolio-${new Date().toISOString().slice(0, 10)}.csv`, portfolioCsvRows(filtered, p => calcGrossYield(p, yieldBasis)))
  }

  // "/" focuses the page search (the header search steps aside on this page).
  useSlashFocus(searchRef, portfolioTab === 'properties')

  const statusLabel = f => PROPERTY_STATUS_LABELS[f] || statusCfg(T)[f]?.label || f
  const activeCo = companies.find(c => c.id === coFilter)
  const activeChips = [
    coFilter !== 'all' && activeCo && { k: 'co', l: activeCo.abbr || activeCo.name, clear: () => setCoFilter('all') },
    statusFilter !== 'all' && { k: 'st', l: statusLabel(statusFilter), clear: () => setStatusFilter('all') },
    showArchived && { k: 'ar', l: 'Archived shown', clear: () => setShowArchived(false) },
  ].filter(Boolean)
  const activeCount = activeChips.length
  function clearFilters() { setCoFilter('all'); setStatusFilter('all'); setShowArchived(false) }

  const chip = {fontFamily:MONO,fontSize:11,padding:'5px 12px',minHeight:30,borderRadius:4,cursor:'pointer',transition:'all 0.18s',whiteSpace:'nowrap'}
  const groupLbl = {fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',minWidth:isMobile?'100%':72}

  return (
    <div className="fade">
      <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:12,marginBottom:12}}>
        <div style={{flex:'1 1 auto',minWidth:0}}>
          <h1 style={{fontSize:isMobile?20:26,fontWeight:700,letterSpacing:'-0.03em',marginBottom:4}}>Portfolio</h1>
          <div style={{fontFamily:MONO,fontSize:11,color:T.muted}}>{filtered.length} of {plural(properties.length,'property','properties')} shown</div>
        </div>
        {portfolioTab==='properties'&&(
          <div style={{display:'flex',gap:8,alignItems:'center',flexShrink:0}}>
            <Button variant="primary" size="sm" onClick={()=>{setEditProp(null);setShowAddProp(true)}} disabled={!canEdit} title={!canEdit ? 'You don\'t have permission to add properties to this company' : ''}>+ Add property</Button>
            {/* Less-used bulk actions sit behind ⋯ */}
            <ActionMenu buttonLabel="More portfolio actions" items={[
              { label: 'Add a block of flats', icon: 'building', disabled: !canEdit, onSelect: () => openWorkflow('bulk-add') },
              { label: 'Building mortgage', icon: 'landmark', disabled: !canEdit, onSelect: () => setShowBuildingMortgage(true) },
            ]}/>
          </div>
        )}
      </div>

      {/* Section tabs — one row; scrolls sideways rather than wrapping on a
          narrow phone. Icons drop on mobile to keep all four visible. */}
      <div role="group" aria-label="Portfolio section" style={{display:'flex',gap:6,marginBottom:14,overflowX:'auto',scrollbarWidth:'none'}}>
        {[['properties','building','Properties'],['companies','grid','Companies'],['map','map','Map'],['contractors','wrench','Contractors']].map(([k,ic,l])=>(
          <button key={k} type="button" onClick={()=>setPortfolioTab(k)} aria-pressed={portfolioTab===k}
            style={{display:'inline-flex',alignItems:'center',gap:6,flexShrink:0,fontFamily:SANS,fontSize:FS.sm,padding:isMobile?'6px 11px':'6px 14px',borderRadius:6,cursor:'pointer',
              border:`1px solid ${portfolioTab===k?T.gold:T.border}`,
              background:portfolioTab===k?T.gold:'transparent',
              color:portfolioTab===k?CV.onGold:T.muted,fontWeight:portfolioTab===k?700:400}}>
            {!isMobile&&<Icon name={ic} size={14}/>}{l}
          </button>
        ))}
      </div>

      {portfolioTab==='companies'&&<CompaniesPanel companies={companies} setCompanies={setCompanies} user={user} showToast={showToast} companySettings={companySettings} setCompanySettings={setCompanySettings} T={T}/>}
      {/* The Compliance matrix moved to the top-level Compliance page
          (#/compliance/matrix); legacy #/properties/compliance links
          are mapped across in parseHash. */}
      {portfolioTab==='contractors'&&<ContractorsPage user={user} companies={companies} showToast={showToast}/>}
      {portfolioTab==='map'&&<>
        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:18,alignItems:'center'}}>
          <span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',marginRight:4}}>Filter:</span>
          {[{id:'all',abbr:'All',color:T.goldText},...companies].map(c=>(
            <button key={c.id} onClick={()=>setCoFilter(c.id)} aria-pressed={coFilter===c.id} style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 12px',borderRadius:4,cursor:'pointer',border:`1px solid ${coFilter===c.id?(c.color||T.gold):T.border}`,background:coFilter===c.id?(c.color||T.gold)+'22':'transparent',color:coFilter===c.id?(c.color||T.goldText):T.muted,transition:'all 0.18s'}}>{c.abbr||c.name}</button>
          ))}
        </div>
        <PropertyMap
          properties={filtered}
          setProperties={setProperties}
          showToast={showToast}
          onOpenProperty={(id)=>{ setSelectedId(id); setView('detail'); setDetailTab('overview') }}/>
      </>}
      {portfolioTab==='properties'&&<div>
      {/* Toolbar: search · Filters · Sort · layout */}
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:filtersOpen||activeCount?10:14,alignItems:'center'}}>
        <div style={{flex:isMobile?'1 1 100%':'1 1 260px',minWidth:0,position:'relative',display:'flex',alignItems:'center'}}>
          <span aria-hidden="true" style={{position:'absolute',left:10,display:'flex',color:T.muted,pointerEvents:'none'}}><Icon name="search" size={14}/></span>
          <input ref={searchRef} value={searchQ} onChange={e=>setSearchQ(e.target.value)} aria-label="Search properties" placeholder={isMobile?"Search properties or tenants…":"Search name, address, unit or tenant…"} style={{flex:1,minWidth:0,width:'auto',padding:'7px 30px',fontSize:12,minHeight:34}}/>
          {searchQ&&<button type="button" onClick={()=>{setSearchQ('');searchRef.current?.focus()}} aria-label="Clear search" title="Clear search"
            style={{position:'absolute',right:6,background:'transparent',border:'none',cursor:'pointer',color:T.muted,fontSize:16,lineHeight:1,padding:'4px 6px'}}>×</button>}
        </div>
        <Button variant="secondary" size="sm" onClick={()=>setFiltersOpen(o=>!o)} aria-expanded={filtersOpen} aria-controls={filtersId}
          aria-label={activeCount ? `Filters, ${activeCount} active` : 'Filters'}
          style={activeCount ? {borderColor:T.gold,color:T.goldText} : undefined}>
          <span style={{display:'inline-flex',alignItems:'center',gap:6,whiteSpace:'nowrap'}}><Icon name="list" size={14}/>Filters
          {activeCount>0&&<span aria-hidden="true" style={{minWidth:18,height:18,padding:'0 5px',borderRadius:9,background:T.gold,color:CV.onGold,fontSize:FS.xs,fontWeight:700,display:'inline-flex',alignItems:'center',justifyContent:'center'}}>{activeCount}</span>}
          <Icon name={filtersOpen?'chevron-down':'chevron-right'} size={12}/></span>
        </Button>
        <label style={{display:'inline-flex',alignItems:'center',gap:6,flex:isMobile?'1 1 0':'0 0 auto',minWidth:0,fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>
          {!isMobile&&'Sort'}
          <select value={sortBy} onChange={e=>setSortBy(e.target.value)} aria-label="Sort properties by"
            style={{flex:1,minWidth:0,width:isMobile?'100%':'auto',padding:'6px 8px',fontFamily:SANS,fontSize:FS.sm,textTransform:'none',minHeight:34}}>
            {SORT_OPTIONS.map(o=><option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        </label>
        {sortBy==='custom'&&(
          <Button variant="ghost" size="sm" onClick={resetCustomOrder} title="Reset to the default order (company → building → unit)" aria-label="Reset custom order">↺{!isMobile&&' Reset order'}</Button>
        )}
        <Button variant="secondary" size="sm" onClick={exportCsv} disabled={filtered.length===0} aria-label="Export CSV of the properties shown" title="Download the properties shown as a CSV file">
          <span style={{display:'inline-flex',alignItems:'center',gap:6,whiteSpace:'nowrap'}}><Icon name="download" size={14}/>{!isMobile&&'Export CSV'}</span>
        </Button>
        {/* List / Grid layout toggle (grid is the redesign card view) */}
        <div role="group" aria-label="Layout" style={{display:'flex',gap:2,background:T.card,border:`1px solid ${T.border}`,borderRadius:6,padding:2,marginLeft:isMobile?0:'auto'}}>
          {[['list','list','List'],['grid','grid-2','Grid']].map(([k,ic,lbl])=>(
            <button key={k} type="button" onClick={()=>setPropLayout(k)} title={`${lbl} view`} aria-label={`${lbl} view`} aria-pressed={propLayout===k}
              style={{display:'inline-flex',alignItems:'center',gap:5,padding:'4px 10px',minHeight:28,minWidth:36,justifyContent:'center',borderRadius:6,cursor:'pointer',border:'none',
                background:propLayout===k?T.gold:'transparent',color:propLayout===k?CV.onGold:T.muted,
                fontFamily:SANS,fontSize:FS.sm,fontWeight:propLayout===k?700:400}}>
              <Icon name={ic} size={14}/>{!isMobile&&lbl}
            </button>
          ))}
        </div>
      </div>
      {filtersOpen&&(
        <div id={filtersId} className="card" style={{padding:'12px 14px',marginBottom:12,display:'grid',gap:10}}>
          <div role="group" aria-label="Company" style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
            <span aria-hidden="true" style={groupLbl}>Company</span>
            {[{id:'all',abbr:'All',color:T.goldText},...companies].map(c=>(
              <button key={c.id} type="button" onClick={()=>setCoFilter(c.id)} aria-pressed={coFilter===c.id} style={{...chip,border:`1px solid ${coFilter===c.id?(c.color||T.gold):T.border}`,background:coFilter===c.id?(c.color||T.gold)+'22':'transparent',color:coFilter===c.id?(c.color||T.goldText):T.muted}}>{c.abbr||c.name}</button>
            ))}
          </div>
          <div role="group" aria-label="Status" style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
            <span aria-hidden="true" style={groupLbl}>Status</span>
            {['all', ...PROPERTY_STATUSES].map(f=>(
              <button key={f} type="button" onClick={()=>setStatusFilter(f)} aria-pressed={statusFilter===f} style={{...chip,border:`1px solid ${statusFilter===f?T.gold:T.border}`,background:statusFilter===f?T.gold:'transparent',color:statusFilter===f?CV.onGold:T.muted}}>{f==='all'?'All':statusLabel(f)}</button>
            ))}
          </div>
          {(archivedCount>0||activeCount>0)&&(
            <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
              {archivedCount>0&&<button type="button" onClick={()=>setShowArchived(v=>!v)} aria-pressed={showArchived}
                style={{...chip,border:`1px solid ${showArchived?T.muted:T.border}`,background:showArchived?T.muted+'22':'transparent',color:showArchived?T.text:T.muted,display:'inline-flex',alignItems:'center',gap:5}}>
                <Icon name="trash" size={12}/>{showArchived ? 'Hide' : 'Show'} archived ({archivedCount})
              </button>}
              {activeCount>0&&<button type="button" onClick={clearFilters} style={{...chip,border:'none',background:'transparent',textDecoration:'underline',color:T.muted,marginLeft:'auto'}}>Clear filters</button>}
            </div>
          )}
        </div>
      )}
      {/* Active filters stay visible (and removable) while the panel is shut */}
      {!filtersOpen&&activeCount>0&&(
        <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center',marginBottom:14}}>
          {activeChips.map(c=>(
            <button key={c.k} type="button" onClick={c.clear} aria-label={`Remove filter: ${c.l}`}
              style={{...chip,display:'inline-flex',alignItems:'center',gap:6,border:`1px solid ${T.gold}`,background:T.gold+'1A',color:T.goldText}}>
              {c.l}<span aria-hidden="true" style={{fontSize:13,lineHeight:1}}>×</span>
            </button>
          ))}
        </div>
      )}
      {/* Bulk action bar: only while something is ticked in the table */}
      {propLayout!=='grid'&&selectedIds.length>0&&(
        <div role="region" aria-label="Bulk actions" style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',padding:'6px 12px',marginBottom:10,border:`1px solid ${T.border}`,borderRadius:6,background:T.card}}>
          <span aria-live="polite" style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text,marginRight:4}}>{selectedIds.length} selected</span>
          <select value="" disabled={bulkBusy} onChange={e=>{ if (e.target.value) bulkStatus(e.target.value) }} aria-label="Change status of the selected properties"
            style={{width:'auto',padding:'5px 8px',fontFamily:SANS,fontSize:FS.sm,minHeight:30}}>
            <option value="">Change status…</option>
            {BULK_STATUS_TARGETS.map(st=><option key={st} value={st}>{statusLabel(st)}</option>)}
          </select>
          <Button variant="secondary" size="sm" onClick={bulkArchive} disabled={bulkBusy}>Archive</Button>
          <Button variant="ghost" size="sm" onClick={()=>setSelectedRaw([])} disabled={bulkBusy}>Clear</Button>
          {bulkBusy&&<span role="status" style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>Working…</span>}
        </div>
      )}
      {propLayout==='grid'
        ? <PropertyGrid filtered={filtered} fmt={fmt} openDetail={openDetail} calcGrossYield={calcGrossYield} yieldBasis={yieldBasis}/>
        : <DraggablePropertyList filtered={filtered} fmt={fmt} openDetail={openDetail} calcGrossYield={calcGrossYield} setProperties={setProperties} properties={properties} sortBy={sortBy} yieldBasis={yieldBasis} selection={selection}/>}
      </div>}
    </div>
  )
}
