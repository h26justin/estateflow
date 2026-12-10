import CompanyFilter from './CompanyFilter'
import { useState, useRef, useId, useMemo, useLayoutEffect, useEffect } from 'react'
import useSlashFocus from '../../lib/useSlashFocus'
import { canDo, canAdminCompany } from '../../lib/permissions'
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
import { DraggablePropertyList, TickBox } from './DraggablePropertyList'
import { useIsMobile } from '../../lib/useWindowSize'
import { Button } from '../ui'
import * as api from '../../lib/api'
import { useConfirm } from '../../lib/ConfirmContext'
import { downloadCsv } from '../../lib/csv'
import { readPhotosPref, writePhotosPref } from '../../lib/propertyPhotos'
import {
  PORTFOLIO_SORT_OPTIONS as SORT_OPTIONS, portfolioCsvRows, toggleSelected, setManySelected,
  pruneSelected, BULK_STATUS_TARGETS, planBulkStatus, bulkResultMessage, selectionState,
} from '../../lib/portfolioList'
import {
  planBulkMove, moveSkipReason, moveConfirmBody, moveResultMessage, moveRefusalReason,
  moveTargetCompanies, MOVE_NOT_AVAILABLE_MESSAGE,
} from '../../lib/propertyMove'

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

  // ── Optional property photos ────────────────────────────────────────────
  // Off by default (the list stays dense); the choice is remembered on this
  // device. Cover photos load once when switched on, and again when a
  // property is added or removed.
  const [showPhotos, setShowPhotos] = useState(readPhotosPref)
  const [coverPhotos, setCoverPhotos] = useState(null)
  const propCount = properties?.length || 0
  useEffect(() => {
    if (!showPhotos) return
    let cancelled = false
    api.fetchPropertyCoverPhotos()
      .then(m => { if (!cancelled) setCoverPhotos(m) })
      .catch(() => { if (!cancelled) setCoverPhotos({}) })
    return () => { cancelled = true }
  }, [showPhotos, propCount])
  function togglePhotos() {
    setShowPhotos(on => { writePhotosPref(!on); return !on })
  }
  const photos = showPhotos ? (coverPhotos || {}) : null

  // ── Bulk selection ──────────────────────────────────────────────────────
  // Only properties the user may edit can be ticked, and only ones still in
  // the filtered list count: changing a filter drops what is no longer shown.
  // The desktop table always has its tick column. Cards (the stacked list
  // under 1100px, and the grid) show ticks only in select mode, switched on
  // from the toolbar, so a phone list is not a column of boxes all the time.
  const canEditProp = p => canDo(permissionsMap, p.company_id, 'edit_properties') || devModeActive
  const [selectedRaw, setSelectedRaw] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const selectedIds = useMemo(
    () => pruneSelected(selectedRaw, filtered.filter(p => canDo(permissionsMap, p.company_id, 'edit_properties') || devModeActive).map(p => p.id)),
    [selectedRaw, filtered, permissionsMap, devModeActive])
  const selectedProps = filtered.filter(p => selectedIds.includes(p.id))
  const isStacked = useIsMobile(1100)
  const isNarrow = useIsMobile(600)
  const isTiny = useIsMobile(430)   // two 16px pickers side by side need the shorter label
  const cardMode = isStacked || propLayout === 'grid'
  const [selectMode, setSelectMode] = useState(false)
  const selecting = cardMode && (selectMode || selectedIds.length > 0)
  const selectableIds = filtered.filter(canEditProp).map(p => p.id)
  const allState = selectionState(selectedIds, selectableIds)
  function toggleSelectMode() {
    if (selecting) { setSelectMode(false); setSelectedRaw([]) } else setSelectMode(true)
  }
  // On a phone the bar is fixed above the tab bar: pad the list by the bar's
  // height so the last card can still scroll clear of it.
  const barFixed = isMobile && selectedIds.length > 0
  const barRef = useRef(null)
  const [barHeight, setBarHeight] = useState(0)
  const barShape = `${isNarrow}:${bulkBusy}`
  useLayoutEffect(() => {
    setBarHeight(barFixed ? (barRef.current?.offsetHeight || 0) : 0)
  }, [barFixed, barShape])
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

  // ── Move to company ─────────────────────────────────────────────────────
  // The database function does the move (property + every dependent row, or
  // a refusal with the reason). The server wants an owner or admin of BOTH
  // companies, so the picker lists only companies the user administers and
  // properties in a company they merely edit are skipped up front.
  const canAdminCo = id => canAdminCompany(permissionsMap, id, devModeActive)
  const moveTargets = moveTargetCompanies(companies, canAdminCo)
  async function bulkMove(targetId) {
    const target = moveTargets.find(c => c.id === targetId)
    if (!target) return
    const { apply, skip } = planBulkMove(selectedProps, targetId, canAdminCo)
    if (!apply.length) { showToast(`Nothing to move. ${moveSkipReason(skip)}`, 'error'); return }
    const ok = await confirmDialog({
      title: `Move ${plural(apply.length, 'property', 'properties')} to ${target.name}?`,
      body: moveConfirmBody(skip),
      confirmLabel: 'Move',
    })
    if (!ok) return
    setBulkBusy(true)
    const moved = [], refused = []
    let unavailable = false
    for (const p of apply) {
      try {
        await api.movePropertyToCompany(p.id, targetId)
        const company = { id: target.id, name: target.name, abbr: target.abbr, color: target.color }
        setProperties(prev => prev.map(x => x.id === p.id ? { ...x, company_id: target.id, company } : x))
        moved.push(p.id)
      } catch (e) {
        // Function not in the database yet: no point trying the rest.
        if (e?.unavailable) { unavailable = true; break }
        refused.push({ p, reason: moveRefusalReason(e) })
      }
    }
    setBulkBusy(false)
    if (unavailable && !moved.length && !refused.length) { showToast(MOVE_NOT_AVAILABLE_MESSAGE, 'error'); return }
    // Whatever was refused stays ticked so it can be fixed and retried.
    setSelectedRaw(refused.map(r => r.p.id))
    showToast(moveResultMessage({
      moved: moved.length, skipped: skip.length, targetName: target.name, stoppedUnavailable: unavailable,
      refused: refused.map(r => ({ name: r.p.name || r.p.address || 'Unnamed', reason: r.reason })),
    }), refused.length || unavailable ? 'error' : 'success')
  }

  function exportCsv() {
    downloadCsv(`portfolio-${new Date().toISOString().slice(0, 10)}.csv`, portfolioCsvRows(filtered, p => calcGrossYield(p, yieldBasis)))
  }

  // "/" focuses the page search (the header search steps aside on this page).
  useSlashFocus(searchRef, portfolioTab === 'properties')

  const statusLabel = f => PROPERTY_STATUS_LABELS[f] || statusCfg(T)[f]?.label || f
  // One removable chip per selected company.
  const activeChips = [
    ...companies.filter(c => coFilter.includes(c.id)).map(c => ({ k: `co-${c.id}`, l: c.abbr || c.name, clear: () => setCoFilter(coFilter.filter(id => id !== c.id)) })),
    statusFilter !== 'all' && { k: 'st', l: statusLabel(statusFilter), clear: () => setStatusFilter('all') },
    showArchived && { k: 'ar', l: 'Archived shown', clear: () => setShowArchived(false) },
  ].filter(Boolean)
  const activeCount = activeChips.length
  function clearFilters() { setCoFilter([]); setStatusFilter('all'); setShowArchived(false) }

  const chip = {fontFamily:MONO,fontSize:11,padding:'5px 12px',minHeight:30,borderRadius:4,cursor:'pointer',transition:'all 0.18s',whiteSpace:'nowrap'}
  const groupLbl = {fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em',minWidth:isMobile?'100%':72}

  // Select-mode toggle for the card layouts: beside the search on a phone,
  // in the toolbar otherwise.
  const selectBtn = cardMode && (
    <Button variant="secondary" size="sm" onClick={toggleSelectMode} aria-pressed={selecting} disabled={!selecting&&selectableIds.length===0}
      title={selecting ? 'Leave select mode' : 'Tick several properties to change them together'}
      style={selecting ? {borderColor:T.gold,color:T.goldText} : undefined}>{selecting ? 'Done' : 'Select'}</Button>
  )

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
        <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T} style={{marginBottom:18}}/>
        <PropertyMap
          properties={filtered}
          setProperties={setProperties}
          showToast={showToast}
          onOpenProperty={(id)=>{ setSelectedId(id); setView('detail'); setDetailTab('overview') }}/>
      </>}
      {portfolioTab==='properties'&&<div>
      {/* Toolbar: search · Filters · Sort · layout */}
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:filtersOpen||activeCount?10:14,alignItems:'center'}}>
        <div style={{flex:isMobile?(cardMode?'1 1 calc(100% - 90px)':'1 1 100%'):'1 1 260px',minWidth:0,position:'relative',display:'flex',alignItems:'center'}}>
          <span aria-hidden="true" style={{position:'absolute',left:10,display:'flex',color:T.muted,pointerEvents:'none'}}><Icon name="search" size={14}/></span>
          <input ref={searchRef} value={searchQ} onChange={e=>setSearchQ(e.target.value)} aria-label="Search properties" placeholder={isMobile?"Search properties or tenants…":"Search name, address, unit or tenant…"} style={{flex:1,minWidth:0,width:'auto',padding:'7px 30px',fontSize:12,minHeight:'max(34px, var(--tap-min, 0px))'}}/>
          {searchQ&&<button type="button" onClick={()=>{setSearchQ('');searchRef.current?.focus()}} aria-label="Clear search" title="Clear search"
            style={{position:'absolute',right:6,background:'transparent',border:'none',cursor:'pointer',color:T.muted,fontSize:16,lineHeight:1,padding:'4px 6px'}}>×</button>}
        </div>
        {isMobile&&selectBtn}
        <Button variant="secondary" size="sm" onClick={()=>setFiltersOpen(o=>!o)} aria-expanded={filtersOpen} aria-controls={filtersId}
          aria-label={activeCount ? `Filters, ${activeCount} active` : 'Filters'}
          style={activeCount ? {borderColor:T.gold,color:T.goldText} : undefined}>
          <span style={{display:'inline-flex',alignItems:'center',gap:6,whiteSpace:'nowrap'}}><Icon name="list" size={14}/>Filters
          {activeCount>0&&<span aria-hidden="true" style={{minWidth:18,height:18,padding:'0 5px',borderRadius:9,background:T.gold,color:CV.onGold,fontSize:FS.xs,fontWeight:700,display:'inline-flex',alignItems:'center',justifyContent:'center'}}>{activeCount}</span>}
          <Icon name={filtersOpen?'chevron-down':'chevron-right'} size={12}/></span>
        </Button>
        <label style={{display:'inline-flex',alignItems:'center',gap:6,flex:isMobile?'1 1 0':'0 0 auto',minWidth:isMobile?96:0,fontFamily:MONO,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>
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
        {!isMobile&&selectBtn}
        <Button variant="secondary" size="sm" onClick={togglePhotos} aria-pressed={showPhotos}
          aria-label={showPhotos ? 'Hide property photos' : 'Show property photos'} title={showPhotos ? 'Hide property photos' : 'Show property photos'}
          style={showPhotos ? {borderColor:T.gold,color:T.goldText,background:T.gold+'1A'} : undefined}>
          <span style={{display:'inline-flex',alignItems:'center',gap:6,whiteSpace:'nowrap'}}><Icon name="image" size={14}/>{!isMobile&&'Photos'}</span>
        </Button>
        {/* List / Grid layout toggle (grid is the redesign card view) */}
        <div role="group" aria-label="Layout" style={{display:'flex',gap:2,background:T.card,border:`1px solid ${T.border}`,borderRadius:6,padding:2,marginLeft:'auto'}}>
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
          <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T}/>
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
      {/* Select mode (cards): one tick for everything shown */}
      {selecting&&(
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,marginBottom:8}}>
          <label style={{display:'inline-flex',alignItems:'center',gap:10,minHeight:44,margin:0,cursor:'pointer',fontFamily:SANS,fontSize:FS.base,fontWeight:600,color:T.text}}>
            <span style={{display:'inline-flex',color:T.goldText}}><TickBox state={allState} disabled={selectableIds.length===0||bulkBusy}
              onChange={()=>selection.onToggleMany(selectableIds, allState!=='all')}/></span>
            Select all shown
          </label>
          {selectedIds.length===0&&<span style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,textAlign:'right'}}>Tap a property to tick it</span>}
        </div>
      )}
      {/* Bulk action bar: only while something is ticked. Inline above the
          list on desktop; on a phone it is fixed above the bottom tab bar
          (.bulk-bar--fixed in app.css) with the two pickers on their own row. */}
      {selectedIds.length>0&&(!cardMode||selecting)&&(()=>{
        const stack = barFixed && isNarrow
        const pick = {width:'auto',padding:'5px 8px',fontFamily:SANS,fontSize:FS.sm,minHeight:30,...(stack ? {flex:'1 1 0',minWidth:0} : null)}
        const count = <span aria-live="polite" style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text,marginRight:4,whiteSpace:'nowrap'}}>{selectedIds.length} selected</span>
        const pickers = <>
          <select value="" disabled={bulkBusy} onChange={e=>{ if (e.target.value) bulkStatus(e.target.value) }} aria-label="Change status of the selected properties" style={pick}>
            <option value="">Change status…</option>
            {BULK_STATUS_TARGETS.map(st=><option key={st} value={st}>{statusLabel(st)}</option>)}
          </select>
          {moveTargets.length>0&&(
            <select value="" disabled={bulkBusy} onChange={e=>{ if (e.target.value) bulkMove(e.target.value) }} aria-label="Move the selected properties to another company" style={pick}>
              <option value="">{barFixed&&isTiny ? 'Move to…' : 'Move to company…'}</option>
              {moveTargets.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </>
        const buttons = <>
          <Button variant="secondary" size="sm" onClick={bulkArchive} disabled={bulkBusy}>Archive</Button>
          <Button variant="ghost" size="sm" onClick={()=>setSelectedRaw([])} disabled={bulkBusy}>Clear</Button>
        </>
        const busy = bulkBusy&&<span role="status" style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>Working…</span>
        return (
          <div ref={barRef} role="region" aria-label="Bulk actions" className={barFixed ? 'bulk-bar--fixed' : undefined}
            style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',padding:barFixed?'8px 12px':'6px 12px',marginBottom:barFixed?0:10,border:`1px solid ${T.border}`,borderRadius:6,background:barFixed?T.surface:T.card,
              // Desktop: stays under the sticky header (53px) while you
              // scroll down ticking rows. Phones use the fixed bottom bar.
              ...(barFixed ? null : {position:'sticky',top:61,zIndex:20,boxShadow:'0 4px 14px rgba(0,0,0,0.08)'})}}>
            {stack ? <>
              <div style={{display:'flex',alignItems:'center',gap:8,flex:'1 1 100%',minWidth:0}}>
                {count}{busy}<span style={{flex:1}}/>{buttons}
              </div>
              <div style={{display:'flex',alignItems:'center',gap:8,flex:'1 1 100%',minWidth:0}}>{pickers}</div>
            </> : <>{count}{pickers}{buttons}{busy}</>}
          </div>
        )
      })()}
      <div style={barHeight ? {paddingBottom:barHeight+12} : undefined}>
      {propLayout==='grid'
        ? <PropertyGrid filtered={filtered} fmt={fmt} openDetail={openDetail} calcGrossYield={calcGrossYield} yieldBasis={yieldBasis} selection={selection} selecting={selecting} photos={photos}/>
        : <DraggablePropertyList filtered={filtered} fmt={fmt} openDetail={openDetail} calcGrossYield={calcGrossYield} setProperties={setProperties} properties={properties} sortBy={sortBy} yieldBasis={yieldBasis} selection={selection} selecting={selecting} photos={photos}/>}
      </div>
      </div>}
    </div>
  )
}
