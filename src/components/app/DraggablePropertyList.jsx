import { useState } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import * as api from '../../lib/api'
import { buildingTailFromName, buildingKeyFromName, naturalCompare } from '../../lib/addressUtils'
import { complianceStatusFor, complianceBadge } from '../../lib/complianceStatus'
import { MONO, FS, R, SANS } from '../../lib/styles'
import { Icon } from '../../lib/icons'
import { pressable } from '../../lib/pressable'
import { plural, fmtYield, hasYield } from '../../lib/format'
import { propValue } from '../../lib/propertyValue'
import { useIsMobile } from '../../lib/useWindowSize'
import { Badge, CompanyPill } from './Badges'
import { PropertyPhoto } from './PropertyPhoto'
import { useClosedGroups } from '../../lib/navGroups'
import { portfolioTotals, companyTotals, selectionState } from '../../lib/portfolioList'

// The list total adds the rent on every unit shown, vacant and refurb units
// included, so it is higher than the Dashboard's monthly rent (let units only).
const GRAND_RENT_NOTE = <span style={{fontFamily:'inherit',fontSize:'0.75em',fontWeight:400,opacity:0.7,marginLeft:4}} title="Rent on every unit shown, including vacant and refurb units. The Dashboard counts let units only.">all units</span>

const SR_ONLY = {position:'absolute',width:1,height:1,overflow:'hidden',clip:'rect(0 0 0 0)',whiteSpace:'nowrap'}

// Building sub-heading ("1 Park Place West · 4 units"): a button that folds
// that building's units away, remembered on this device like the companies.
function BuildingToggle({ label, units, closed, onToggle, T }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={!closed}
      style={{display:'flex',alignItems:'center',gap:8,flex:1,minWidth:0,background:'none',border:'none',padding:'2px 0',cursor:'pointer',textAlign:'left'}}>
      <span aria-hidden="true" style={{display:'flex',color:T.muted,transform:closed?'rotate(-90deg)':'none',transition:'transform 160ms ease'}}><Icon name="chevron-down" size={13}/></span>
      <Icon name="building" size={14} color={T.muted}/>
      <span style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text}}>{label}</span>
      <span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>· {plural(units,'unit')}</span>
    </button>
  )
}

// Tick-box that can show the "some selected" dash.
export function TickBox({ state, ...rest }) {
  return <input type="checkbox" checked={state==='all'} ref={el=>{ if (el) el.indeterminate = state==='some' }}
    style={{width:16,height:16,margin:0,cursor:rest.disabled?'default':'pointer',accentColor:'currentColor'}} {...rest}/>
}

// Company heading when sorted by company: a button that folds that company's
// properties away. The choice is remembered on this device.
function CompanyHeader({ co, count, closed, onToggle, T, allIds, setAllClosed, anyOpen, showAll, style, totals, fmt, narrow }) {
  const foldAll = showAll && allIds.length > 1 && (
    <button type="button" onClick={()=>setAllClosed(anyOpen ? allIds : [])}
      style={{background:'none',border:'none',cursor:'pointer',fontFamily:SANS,fontSize:FS.sm,fontWeight:600,color:T.goldText,padding:'4px 0',flexShrink:0,whiteSpace:'nowrap'}}>
      {anyOpen ? 'Collapse all' : 'Expand all'}
    </button>
  )
  const chevron = <span aria-hidden="true" style={{display:'flex',flexShrink:0,color:T.muted,transform:closed?'rotate(-90deg)':'none',transition:'transform 160ms ease'}}><Icon name="chevron-down" size={15}/></span>
  // Phone: the name gets the first line (beside Collapse all); the count and
  // subtotal sit on a second line under it instead of squeezing in beside.
  if (narrow) return (
    <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:closed?0:8,...style}}>
      <button type="button" onClick={onToggle} aria-expanded={!closed}
        style={{display:'flex',alignItems:'center',gap:10,flex:1,minWidth:0,background:'none',border:'none',padding:'4px 0',cursor:'pointer',textAlign:'left'}}>
        {chevron}
        <span style={{width:3,alignSelf:'stretch',minHeight:18,background:co.color||T.gold,borderRadius:2,flexShrink:0}}/>
        <span style={{minWidth:0}}>
          <span style={{display:'block',lineHeight:1.3}}>
            <span style={{fontFamily:MONO,fontSize:11,fontWeight:700,color:co.color||T.goldText,marginRight:8}}>{co.abbr}</span>
            <span style={{fontSize:13,fontWeight:600,color:T.text}}>{co.name}</span>
          </span>
          <span style={{display:'block',marginTop:2,fontFamily:MONO,fontSize:FS.xs,color:T.muted,fontVariantNumeric:'tabular-nums',lineHeight:1.4}}>
            {plural(count,'property','properties')}
            {totals&&fmt&&<><span aria-hidden="true"> · </span><span style={SR_ONLY}>, total rent </span><span style={{whiteSpace:'nowrap'}}>{fmt(totals.rent)}/mo</span><span aria-hidden="true"> · </span><span style={SR_ONLY}>, </span><span style={{whiteSpace:'nowrap'}}>{fmt(totals.value)} value</span></>}
          </span>
        </span>
      </button>
      {foldAll}
    </div>
  )
  return (
    <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',columnGap:10,marginBottom:closed?0:8,...style}}>
      <button type="button" onClick={onToggle} aria-expanded={!closed}
        style={{display:'flex',alignItems:'center',gap:10,flex:'1 1 220px',minWidth:0,background:'none',border:'none',padding:'4px 0',cursor:'pointer',textAlign:'left'}}>
        {chevron}
        <span style={{width:3,height:18,background:co.color||T.gold,borderRadius:2,flexShrink:0}}/>
        <span style={{fontFamily:MONO,fontSize:11,fontWeight:700,color:co.color||T.goldText}}>{co.abbr}</span>
        <span style={{fontSize:13,fontWeight:600,color:T.text}}>{co.name}</span>
        <span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>{plural(count,'property','properties')}</span>
      </button>
      {/* Company subtotal — the same rent / value figures the rows show.
          Stays visible when the company is folded. */}
      {totals&&fmt&&(
        <span style={{marginLeft:'auto',flexShrink:0,fontFamily:MONO,fontSize:FS.xs,color:T.muted,fontVariantNumeric:'tabular-nums',whiteSpace:'nowrap',textAlign:'right'}}>
          <span style={SR_ONLY}>{co.name} total: </span>{fmt(totals.rent)}/mo<span aria-hidden="true"> · </span><span style={SR_ONLY}> rent, </span>{fmt(totals.value)} value
        </span>
      )}
      {foldAll}
    </div>
  )
}

// The tick on a stacked card: a 44px label around the box, so the whole
// square is the touch target. Clicks stop here and never open the property.
export function CardTick({ p, selection, T }) {
  const allowed = selection.canSelect(p)
  return (
    <label data-tick="" onClick={e=>e.stopPropagation()}
      title={allowed ? undefined : 'You don\'t have permission to edit this property'}
      style={{display:'flex',alignItems:'center',justifyContent:'center',width:44,minHeight:44,margin:'-6px 0 -6px -10px',flexShrink:0,alignSelf:'stretch',cursor:allowed?'pointer':'default',color:T.goldText}}>
      <TickBox state={selection.selected.includes(p.id)?'all':'none'} disabled={!allowed}
        aria-label={`Select ${p.name}`} onChange={()=>selection.onToggle(p.id)}/>
    </label>
  )
}

// ─── DRAGGABLE PROPERTY LIST ─────────────────────────────────────────────────
// `selection` (optional): { selected: id[], onToggle(id), onToggleMany(ids, on),
// canSelect(p) } adds a tick-box column to the desktop table for bulk actions.
// The stacked cards only show their tick while `selecting` is on (the
// toolbar's Select toggle), so a phone list stays clean the rest of the time.
// `photos` (optional): { [property_id]: file_path } adds a cover thumbnail
// beside each property's name; null keeps the dense list.
export function DraggablePropertyList({filtered, fmt, openDetail, calcGrossYield, setProperties, properties, sortBy, yieldBasis, selection, selecting, photos}) {
  const [closedCos, toggleCo, setClosedCos] = useClosedGroups('properly.portfolio.closedCompanies')
  const [closedBuildings, toggleBuilding] = useClosedGroups('properly.portfolio.closedBuildings')
  const { T } = useTheme()
  // Desktop gets the aligned table; below 1100px the stacked rows stay as
  // they were. Between 1100 and 1360 the fixed columns tighten so the
  // Property column keeps a readable width beside the sidebar.
  const isStacked = useIsMobile(1100)
  const isTight = useIsMobile(1360)
  // Phone-width cards: figures and status go under the name, not beside it.
  const isNarrow = useIsMobile(600)
  // We deliberately do NOT keep a local `items` copy. Holding a duplicated
  // list created subtle bugs where the local copy lagged behind the parent's
  // `filtered` after deletes/edits — for example after soft-deleting a
  // property, the parent state filtered the row out but this component
  // still showed it until the next mount. Reading directly from `filtered`
  // every render keeps the source of truth in one place.
  const [dragging, setDragging] = useState(null)
  const [dragOver, setDragOver] = useState(null)
  const items = filtered

  function handleDragStart(e, idx) {
    setDragging(idx)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', idx)
  }

  function handleDragOver(e, idx) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOver(idx)
  }

  function handleDrop(e, targetIdx) {
    e.preventDefault()
    if (dragging === null || dragging === targetIdx) return
    reorder(dragging, targetIdx)
    setDragging(null)
    setDragOver(null)
  }

  // Move the visible item at `fromIdx` to `targetIdx`. Shared by drag-and-
  // drop and the keyboard / touch move-up / move-down buttons (WCAG 2.5.7).
  function reorder(fromIdx, targetIdx) {
    if (fromIdx === targetIdx || targetIdx < 0 || targetIdx >= items.length) return
    // Compute the new ordering of the visible items.
    const newOrder = [...items]
    const [moved] = newOrder.splice(fromIdx, 1)
    newOrder.splice(targetIdx, 0, moved)
    // Build a quick lookup of the new sort_order per id.
    const sortMap = new Map(newOrder.map((p, i) => [p.id, i]))
    // Update parent state so `filtered` will re-derive on the next render
    // with the new sort_order values applied. This replaces the previous
    // local-items approach which drifted from parent state.
    setProperties(prev => prev.map(p =>
      sortMap.has(p.id) ? { ...p, sort_order: sortMap.get(p.id) } : p
    ))
    // Persist new order to DB in background
    newOrder.forEach((p, i) => {
      if (p.sort_order !== i) {
        api.updatePropertySortOrder(p.id, i).catch(()=>{})
      }
    })
  }

  function handleDragEnd() {
    setDragging(null)
    setDragOver(null)
  }

  if (items.length === 0) return (
    <div style={{fontFamily:SANS,color:T.muted,fontSize:FS.base,textAlign:'center',padding:40}}>No properties match this filter.</div>
  )

  const isCustomSort = sortBy === 'custom' || !sortBy
  const isByCompany  = sortBy === 'company-name'

  // Precompute building counts so we only show a building header when a
  // building actually has 2+ adjacent items in the current sort. We skip
  // grouping in custom-sort mode to keep drag-and-drop semantics simple.
  const buildingCounts = new Map()
  if (!isCustomSort) {
    for (const p of items) {
      const tail = buildingKeyFromName(p.name)
      if (tail) buildingCounts.set(tail, (buildingCounts.get(tail) || 0) + 1)
    }
  }

  // When not in custom-sort mode, re-order items so units in the same
  // building are adjacent AND naturally sorted within the building
  // ("Flat 1, 2, 3, 10" instead of the lexical "Flat 1, 10, 2, 3").
  // Companies stay in their original relative order; standalone properties
  // keep their position relative to other standalones.
  let renderItems = items
  if (!isCustomSort) {
    // Tag items with a stable group key + original index so we can
    // group-sort without losing the parent's company ordering.
    const tagged = items.map((p, i) => ({
      p, i,
      tail: buildingKeyFromName(p.name) || null,
    }))
    // Determine which company each building first appears in so groups
    // stay anchored to their owning company in the company-sorted view.
    const firstSeen = new Map()
    tagged.forEach(({ p, i, tail }) => {
      const key = tail && buildingCounts.get(tail) > 1 ? `b:${tail}` : `s:${i}`
      if (!firstSeen.has(key)) firstSeen.set(key, { firstIdx: i, companyId: p.company_id })
    })
    // Sort: primary by group's first-seen index (preserves company order),
    // secondary by natural-compare of name (Flat 1 < Flat 10).
    renderItems = [...tagged].sort((a, b) => {
      const ak = a.tail && buildingCounts.get(a.tail) > 1 ? `b:${a.tail}` : `s:${a.i}`
      const bk = b.tail && buildingCounts.get(b.tail) > 1 ? `b:${b.tail}` : `s:${b.i}`
      if (ak !== bk) return firstSeen.get(ak).firstIdx - firstSeen.get(bk).firstIdx
      return naturalCompare(a.p.name, b.p.name)
    }).map(t => t.p)
  }

  // Folding only applies when grouped by company.
  const companyIds = isByCompany ? [...new Set(renderItems.map(p => p.company_id).filter(Boolean))] : []
  const coClosed = (id) => isByCompany && closedCos.includes(id)
  const anyCoOpen = companyIds.some(id => !closedCos.includes(id))

  // Totals use the same figures the rows show (rent_pcm, propValue).
  const grand = portfolioTotals(renderItems)
  const coTotals = isByCompany ? companyTotals(renderItems) : null
  // Building fold key. Under company headings a building belongs to its
  // company; in the other sorts the building group is keyed by itself.
  const buildingId = (p, tail) => `${isByCompany ? (p.company_id || '') : ''}:${tail}`

  if (!isStacked) {
    // ── Desktop: one bordered table per company group ──────────────────
    // Every row is its own CSS grid on the same fixed template, so columns
    // line up across rows and across company groups without a shared
    // parent grid (which drag wrappers and group headers would break).
    const NONE = '–'
    const gap = isTight ? 12 : 16
    const lead = (selection ? '20px ' : '') + (isCustomSort ? '60px ' : '')
    const cols = lead + (isTight
      ? 'minmax(0,1fr) 132px 88px 64px 100px 150px'
      : 'minmax(0,1fr) 160px 96px 72px 112px 250px')
    const colCount = (isCustomSort ? 7 : 6) + (selection ? 1 : 0)
    const rowGrid = {display:'grid',gridTemplateColumns:cols,columnGap:gap,alignItems:'center',padding:'0 16px'}
    const num = {textAlign:'right',fontVariantNumeric:'tabular-nums',fontFamily:MONO,fontSize:FS.body,whiteSpace:'nowrap'}
    const th = {fontFamily:SANS,fontSize:FS.xs,fontWeight:700,color:T.muted,textTransform:'uppercase',letterSpacing:'0.08em',padding:'10px 0',whiteSpace:'nowrap'}
    const srOnly = SR_ONLY
    const ellipsis = {overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}

    // Split into one segment per company when sorted by company; otherwise
    // the whole list is a single table. `idx` stays the index into
    // renderItems so drag / move handlers are unchanged.
    const segments = []
    renderItems.forEach((p, idx) => {
      const prev = idx > 0 ? renderItems[idx-1] : null
      if (idx === 0 || (isByCompany && prev.company_id !== p.company_id)) segments.push({ co: p.company, rows: [] })
      segments[segments.length-1].rows.push({ p, idx })
    })

    return (
      <div>
        {segments.map((seg, si) => {
          const co = seg.co
          const showCompanyHeader = isByCompany && !!co
          return (
            <div key={seg.rows[0].p.id} style={{marginTop: si>0 ? (isByCompany ? 24 : 0) : 0}}>
              {showCompanyHeader&&(
                <CompanyHeader co={co} T={T} count={renderItems.filter(x=>x.company_id===co.id).length}
                  closed={coClosed(co.id)} onToggle={()=>toggleCo(co.id)} totals={coTotals.get(co.id)} fmt={fmt}
                  allIds={companyIds} setAllClosed={setClosedCos} anyOpen={anyCoOpen} showAll={si===0}/>
              )}
              {!(showCompanyHeader && coClosed(co.id)) && (
              <div role="table" aria-label={showCompanyHeader ? `${co.name} properties` : 'Properties'}
                style={{background:T.surface,border:`1px solid ${T.border}`,borderRadius:R.lg,overflow:'hidden'}}>
                <div role="row" style={rowGrid}>
                  {selection&&(()=>{
                    const ids = seg.rows.filter(r=>selection.canSelect(r.p)).map(r=>r.p.id)
                    const state = selectionState(selection.selected, ids)
                    return (
                      <div role="columnheader" style={{display:'flex',alignItems:'center',color:T.goldText}}>
                        <TickBox state={state} disabled={ids.length===0}
                          aria-label={showCompanyHeader ? `Select all ${co.name} properties` : 'Select all properties shown'}
                          onChange={()=>selection.onToggleMany(ids, state!=='all')}/>
                      </div>
                    )
                  })()}
                  {isCustomSort&&<div role="columnheader" style={th}><span style={srOnly}>Reorder</span></div>}
                  <div role="columnheader" style={th}>Property</div>
                  <div role="columnheader" style={th}>Type</div>
                  <div role="columnheader" style={{...th,textAlign:'right'}}>Rent</div>
                  <div role="columnheader" style={{...th,textAlign:'right'}}>Yield</div>
                  <div role="columnheader" style={{...th,textAlign:'right'}}>Value</div>
                  <div role="columnheader" style={th}>Status</div>
                </div>
                {seg.rows.map(({ p, idx }, ri) => {
                  const prev = idx > 0 ? renderItems[idx-1] : null
                  const tail = !isCustomSort ? buildingKeyFromName(p.name) : null
                  const buildingSize = tail ? (buildingCounts.get(tail) || 0) : 0
                  const inBuilding = buildingSize > 1
                  const prevTail = prev ? buildingKeyFromName(prev.name) : null
                  const showBuildingHeader = inBuilding && (tail !== prevTail || ri === 0)
                  const displayName = inBuilding ? (String(p.name||'').split(',')[0].trim() || p.name) : p.name
                  const bId = inBuilding ? buildingId(p, tail) : null
                  const bClosed = inBuilding && closedBuildings.includes(bId)
                  const isDropTarget = dragOver===idx && dragging!==idx
                  const open = () => openDetail(p)
                  const gy = calcGrossYield(p, yieldBasis)
                  const value = propValue(p)
                  const cfg = complianceBadge(complianceStatusFor(p), T)
                  return [
                    showBuildingHeader&&(
                      <div key={`b-${p.id}`} role="row" style={{borderTop:`1px solid ${T.border}`,background:T.bg}}>
                        <div role="cell" aria-colspan={colCount} style={{display:'flex',alignItems:'center',gap:8,padding:'6px 16px'}}>
                          <BuildingToggle label={buildingTailFromName(p.name)} units={buildingSize} closed={bClosed} onToggle={()=>toggleBuilding(bId)} T={T}/>
                        </div>
                      </div>
                    ),
                    !bClosed&&<div key={p.id} role="row"
                      draggable={isCustomSort}
                      onDragStart={e=>isCustomSort&&handleDragStart(e,idx)}
                      onDragOver={e=>isCustomSort&&handleDragOver(e,idx)}
                      onDrop={e=>isCustomSort&&handleDrop(e,idx)}
                      onDragEnd={handleDragEnd}
                      onClick={open}
                      onMouseEnter={e=>{e.currentTarget.style.background=T.card}}
                      onMouseLeave={e=>{e.currentTarget.style.background='transparent'}}
                      style={{...rowGrid,
                        borderTop:`1px solid ${T.border}`,
                        boxShadow: isDropTarget ? `inset 0 2px 0 ${T.gold}` : 'none',
                        opacity: dragging===idx ? 0.4 : 1,
                        transition:'opacity 0.15s, background 0.12s',
                        cursor:'pointer',
                      }}>
                      {selection&&(
                        <div role="cell" onClick={e=>e.stopPropagation()} style={{display:'flex',alignItems:'center',alignSelf:'stretch',cursor:'default',color:T.goldText}}>
                          <TickBox state={selection.selected.includes(p.id)?'all':'none'} disabled={!selection.canSelect(p)}
                            title={selection.canSelect(p) ? undefined : 'You don\'t have permission to edit this property'}
                            aria-label={`Select ${p.name}`} onChange={()=>selection.onToggle(p.id)}/>
                        </div>
                      )}
                      {isCustomSort&&(
                        <div role="cell" onClick={e=>e.stopPropagation()} style={{display:'flex',alignItems:'center',gap:6,cursor:'grab'}}>
                          <div style={{color:T.faint,fontSize:14,cursor:'grab',userSelect:'none'}} title="Drag to reorder" aria-hidden="true">&#x283F;</div>
                          {/* Move up / down — the non-drag way to reorder */}
                          {items.length>1&&(
                            <div style={{display:'flex',flexDirection:'column',gap:2,flexShrink:0}}>
                              {[[-1,'up','▲'],[1,'down','▼']].map(([dir,word,glyph])=>{
                                const off = idx+dir<0 || idx+dir>=items.length
                                return (
                                  <button key={word} type="button" onClick={()=>reorder(idx, idx+dir)} disabled={off}
                                    aria-label={`Move ${p.name} ${word}`}
                                    style={{fontFamily:MONO,fontSize:FS.xs,lineHeight:1,padding:'2px 6px',borderRadius:4,cursor:off?'default':'pointer',border:`1px solid ${T.border}`,background:T.surface,color:off?T.muted+'55':T.text}}>{glyph}</button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                      {/* Property — the row's one keyboard "open" control. The
                          click itself is handled once, on the row, so the
                          whole line is a mouse target. */}
                      <div role="cell" style={{minWidth:0,padding:photos?'8px 0':'11px 0'}}>
                        <div {...pressable(open, { onClick: undefined })}
                          style={{minWidth:0,cursor:'pointer',borderRadius:R.sm,outlineOffset:4,
                            ...(photos ? {display:'flex',alignItems:'center',gap:12} : null),
                            ...(inBuilding ? {marginLeft:6,paddingLeft:14,borderLeft:`2px solid ${T.gold}33`} : null)}}>
                          {photos&&<PropertyPhoto p={p} path={photos[p.id]} size={48} T={T}/>}
                          <div style={{minWidth:0,flex:1}}>
                          <div style={{display:'flex',alignItems:'center',gap:8,minWidth:0}}>
                            <span style={{fontFamily:SANS,fontSize:FS.body,fontWeight:600,color:T.text,...ellipsis}}>{displayName}</span>
                            {/* Under a company heading the chip would only
                                repeat it; everywhere else (search, other
                                sorts) it says whose property this is. */}
                            {!showCompanyHeader&&<span style={{flexShrink:0,display:'inline-flex'}}><CompanyPill company={p.company}/></span>}
                          </div>
                          <div style={{display:'flex',alignItems:'center',gap:8,minWidth:0,marginTop:2,fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
                            <span style={ellipsis}>{p.address}</span>
                            {p.managed_by&&<span style={{color:T.faint,display:'inline-flex',alignItems:'center',gap:4,flexShrink:0,maxWidth:'45%',...ellipsis}}><Icon name="building" size={11}/> {p.managed_by}</span>}
                          </div>
                          </div>
                        </div>
                      </div>
                      <div role="cell" style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,...ellipsis}} title={p.prop_type||undefined}>{p.prop_type || NONE}</div>
                      <div role="cell" style={{...num,color:p.rent_pcm>0?T.text:T.faint}}>
                        {p.rent_pcm>0
                          ? <>{fmt(p.rent_pcm)}<span style={{fontSize:FS.xs,color:T.muted}}>/mo</span></>
                          : <span title="No rent recorded">{NONE}</span>}
                        {p.arrears>0&&<div title="Arrears" style={{display:'flex',alignItems:'center',justifyContent:'flex-end',gap:4,marginTop:2,fontSize:FS.xs,color:T.red,fontWeight:700}}><Icon name="alert-triangle" size={12}/><span style={srOnly}>Arrears </span>{fmt(p.arrears)}</div>}
                      </div>
                      <div role="cell" style={{...num,fontWeight:hasYield(gy)?600:400,color:hasYield(gy)?T.goldText:T.faint}}>
                        {hasYield(gy) ? fmtYield(gy) : <span title="No yield — no rent or no cost/value recorded">{NONE}</span>}
                      </div>
                      <div role="cell" style={{...num,color:value>0?T.text:T.faint}}>
                        {value>0 ? fmt(value) : <span title="No value recorded">{NONE}</span>}
                      </div>
                      <div role="cell" style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:6,minWidth:0,padding:'8px 0'}}>
                        <Badge status={p.status}/>
                        {/* Compliance pill — only for something expired /
                            expiring / missing, as in the stacked row. */}
                        {cfg&&(
                          <div title="Tap to view compliance"
                            onClick={(e)=>{e.stopPropagation(); openDetail(p)}}
                            style={{display:'flex',alignItems:'center',gap:5,padding:'3px 9px',borderRadius:R.sm,
                              background:cfg.bg,color:cfg.color,
                              fontFamily:SANS,fontSize:FS.sm,fontWeight:700,whiteSpace:'nowrap'}}>
                            <Icon name={cfg.iconName} size={12}/><span>{cfg.label}</span>
                          </div>
                        )}
                      </div>
                    </div>,
                  ]
                })}
              </div>
              )}
            </div>
          )
        })}
        {/* Grand total for everything shown, on the table's own columns. */}
        <div role="group" aria-label="Total for the properties shown"
          style={{...rowGrid,marginTop:12,padding:'10px 16px',border:`1px solid ${T.border}`,borderRadius:R.lg,background:T.bg}}>
          {selection&&<span/>}
          {isCustomSort&&<span/>}
          <span style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text}}>Total <span style={{fontFamily:MONO,fontSize:FS.xs,fontWeight:400,color:T.muted}}>· {plural(grand.count,'property','properties')}</span></span>
          <span/>
          <span style={{...num,fontWeight:700,color:T.text}}><span style={srOnly}>Total rent </span>{fmt(grand.rent)}<span style={{fontSize:FS.xs,fontWeight:400,color:T.muted}}>/mo</span>{GRAND_RENT_NOTE}</span>
          <span/>
          <span style={{...num,fontWeight:700,color:T.text}}><span style={srOnly}>Total value </span>{fmt(grand.value)}</span>
          <span/>
        </div>
      </div>
    )
  }

  return (
    <div style={{display:'grid',gap:8}}>
      {renderItems.map((p, idx) => {
        // Company group header when sorted by company. Look back into the
        // already-rendered (post-grouping) order, not the input array.
        const prev = idx > 0 ? renderItems[idx-1] : null
        const showCompanyHeader = isByCompany && (idx===0 || prev.company_id !== p.company_id)
        const co = p.company

        // Building grouping: header when the *previous* item had a different
        // building tail and this building has 2+ properties in the visible
        // list. Indent the row itself if it belongs to a multi-unit building.
        const tail = !isCustomSort ? buildingKeyFromName(p.name) : null
        const buildingSize = tail ? (buildingCounts.get(tail) || 0) : 0
        const inBuilding = buildingSize > 1
        const prevTail = prev ? buildingKeyFromName(prev.name) : null
        const showBuildingHeader = inBuilding && (tail !== prevTail || showCompanyHeader)
        const bId = inBuilding ? buildingId(p, tail) : null
        const bClosed = inBuilding && closedBuildings.includes(bId)
        // Inside a multi-unit building, drop the redundant suffix from the
        // displayed name (so "Room 1, Watts Moses House" → "Room 1").
        const displayName = inBuilding ? (String(p.name||'').split(',')[0].trim() || p.name) : p.name
        // Select mode: the tick appears, and tapping the card ticks it
        // rather than leaving the list for the property's page.
        const tick = selection&&selecting ? <CardTick p={p} selection={selection} T={T}/> : null
        const ticked = !!tick && selection.selected.includes(p.id)
        const tapBody = () => { if (selection.canSelect(p)) selection.onToggle(p.id) }
        const bodyProps = tick ? { onClick: tapBody } : pressable(()=>openDetail(p))

        // A row folded away under its company or building renders nothing at
        // all: an empty wrapper would still take a grid gap, and a folded
        // company of 12 left a 90px hole under its heading.
        const coFolded = isByCompany && co && coClosed(co.id)
        if ((coFolded && !showCompanyHeader) || (bClosed && !showBuildingHeader && !showCompanyHeader)) return null

        return (
        <div key={p.id}>
          {showCompanyHeader&&co&&(
            <CompanyHeader co={co} T={T} count={renderItems.filter(x=>x.company_id===co.id).length}
              closed={coClosed(co.id)} onToggle={()=>toggleCo(co.id)} style={{marginTop:idx>0?16:0}} totals={coTotals.get(co.id)} fmt={fmt} narrow={isNarrow}
              allIds={companyIds} setAllClosed={setClosedCos} anyOpen={anyCoOpen} showAll={idx===0}/>
          )}
          {!(isByCompany && co && coClosed(co.id)) && (<>
          {showBuildingHeader&&(
            <div style={{display:'flex',alignItems:'center',gap:8,marginTop:showCompanyHeader?6:10,marginBottom:6,paddingLeft:isNarrow?0:8}}>
              <BuildingToggle label={buildingTailFromName(p.name)} units={buildingSize} closed={bClosed} onToggle={()=>toggleBuilding(bId)} T={T}/>
            </div>
          )}
          {!bClosed&&<div
          draggable={isCustomSort}
          onDragStart={e=>isCustomSort&&handleDragStart(e,idx)}
          onDragOver={e=>isCustomSort&&handleDragOver(e,idx)}
          onDrop={e=>isCustomSort&&handleDrop(e,idx)}
          onDragEnd={handleDragEnd}
          style={{
            opacity: dragging===idx ? 0.4 : 1,
            transform: dragOver===idx && dragging!==idx ? 'translateY(-2px)' : 'none',
            transition: 'opacity 0.15s, transform 0.15s',
          }}>
          <div className="card" style={{padding:isNarrow?'12px 14px':'16px 20px',display:'flex',alignItems:'center',gap:isNarrow?10:12,
            borderColor: dragOver===idx && dragging!==idx ? T.gold : T.border,
            cursor:isCustomSort?'grab':'default',
            marginLeft: inBuilding ? (isNarrow ? 12 : 22) : 0,
            borderLeft: inBuilding ? `2px solid ${T.gold}33` : `1px solid ${dragOver===idx && dragging!==idx ? T.gold : T.border}`,
            boxShadow: ticked ? `inset 0 0 0 1.5px ${T.gold}` : 'none',
          }}>
            {tick}
            {/* Drag handle - only show in custom sort mode */}
            {isCustomSort&&!isNarrow&&<div style={{color:T.faint,fontSize:14,cursor:'grab',padding:'0 4px',flexShrink:0,userSelect:'none'}} title="Drag to reorder" aria-hidden="true">&#x283F;</div>}
            {/* Move up / down — the non-drag way to reorder */}
            {isCustomSort&&items.length>1&&(
              <div style={{display:'flex',flexDirection:'column',gap:2,flexShrink:0}}>
                {[[-1,'up','▲'],[1,'down','▼']].map(([dir,word,glyph])=>{
                  const off = idx+dir<0 || idx+dir>=items.length
                  return (
                    <button key={word} type="button" onClick={()=>reorder(idx, idx+dir)} disabled={off}
                      aria-label={`Move ${p.name} ${word}`}
                      style={{fontFamily:MONO,fontSize:FS.xs,lineHeight:1,padding:'2px 6px',borderRadius:4,cursor:off?'default':'pointer',border:`1px solid ${T.border}`,background:T.surface,color:off?T.muted+'55':T.text}}>{glyph}</button>
                  )
                })}
              </div>
            )}
            {!isCustomSort&&!tick&&!isNarrow&&<div style={{width:4,flexShrink:0}}/>}
            {photos&&<div onClick={bodyProps.onClick} aria-hidden="true" style={{flexShrink:0,cursor:'pointer',alignSelf:isNarrow?'flex-start':'center'}}><PropertyPhoto p={p} path={photos[p.id]} size={isNarrow?52:56} T={T}/></div>}
            {isNarrow ? (
            /* Phone card: name + status on the first line, the address under
               it, then one line of figures. Nothing sits beside the address,
               so a long one no longer squeezes the status into two lines. */
            <div style={{flex:1,minWidth:0,cursor:'pointer'}} {...bodyProps}>
              <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:8}}>
                <div style={{display:'flex',alignItems:'center',gap:'4px 8px',flexWrap:'wrap',minWidth:0}}>
                  <span style={{fontSize:15,fontWeight:700,lineHeight:1.3,overflowWrap:'anywhere'}}>{displayName}</span>
                  {/* Under a company heading the chip would only repeat it. */}
                  {!(isByCompany&&co)&&<CompanyPill company={p.company}/>}
                </div>
                <span style={{flexShrink:0,whiteSpace:'nowrap',display:'inline-flex'}}><Badge status={p.status}/></span>
              </div>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted,marginTop:3,lineHeight:1.45}}>
                {[p.prop_type, p.address].filter(Boolean).join(' · ')}
                {p.managed_by&&<span style={{marginLeft:8,color:T.faint,display:'inline-flex',alignItems:'center',gap:4,verticalAlign:'middle'}}><Icon name="building" size={11}/> {p.managed_by}</span>}
              </div>
              <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'6px 10px',marginTop:8}}>
                <span style={{fontFamily:MONO,fontSize:FS.base,fontWeight:700,color:p.rent_pcm>0?T.text:T.muted,whiteSpace:'nowrap'}}>{fmt(p.rent_pcm)}<span style={{fontSize:FS.xs,fontWeight:400,color:T.muted}}>/mo</span></span>
                {(()=>{ const gy = calcGrossYield(p, yieldBasis); return hasYield(gy)
                  ? <span style={{fontFamily:MONO,fontSize:FS.base,fontWeight:700,color:T.goldText,whiteSpace:'nowrap'}}>{fmtYield(gy)} <span style={{fontSize:FS.xs,fontWeight:400,color:T.muted}}>yield</span></span>
                  : <span title="No yield — no rent or no cost/value recorded" style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted,whiteSpace:'nowrap'}}>No yield</span> })()}
                {p.arrears>0&&<span style={{display:'inline-flex',alignItems:'center',gap:4,fontFamily:MONO,fontSize:FS.sm,color:T.red,fontWeight:700,whiteSpace:'nowrap'}}><Icon name="alert-triangle" size={13}/><span style={SR_ONLY}>Arrears </span>{fmt(p.arrears)}</span>}
                {(() => {
                  const cfg = complianceBadge(complianceStatusFor(p), T)
                  if (!cfg) return null
                  return (
                    <span style={{marginLeft:'auto',display:'inline-flex',alignItems:'center',gap:5,padding:'3px 9px',borderRadius:999,
                      background:cfg.bg,color:cfg.color,fontFamily:SANS,fontSize:FS.sm,fontWeight:700,whiteSpace:'nowrap'}}>
                      <Icon name={cfg.iconName} size={12}/><span>{cfg.label}</span>
                    </span>
                  )
                })()}
              </div>
            </div>
            ) : (<>
            {/* Content */}
            <div style={{flex:1,minWidth:180,cursor:'pointer'}} {...bodyProps}>
              <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:3,flexWrap:'wrap'}}>
                <span style={{fontSize:15,fontWeight:700}}>{displayName}</span>
                <CompanyPill company={p.company}/>
              </div>
              <div style={{fontFamily:SANS,fontSize:FS.sm,color:T.muted}}>
                {[p.prop_type, p.address].filter(Boolean).join(' · ')}
                {p.managed_by&&<span style={{marginLeft:8,color:T.faint,display:'inline-flex',alignItems:'center',gap:4,verticalAlign:'middle'}}><Icon name="building" size={11}/> {p.managed_by}</span>}
              </div>
            </div>
            {/* Stats — same action as the name block, via pressable() so it
                carries role=button and Enter/Space handling. Kept out of the
                tab order (tabIndex -1): the name block above is already the
                row's focusable "open property" control, and two tab stops per
                row doubled the keyboard path through a long portfolio. */}
            <div style={{display:'flex',gap:14,alignItems:'center',flexWrap:'wrap',cursor:'pointer'}} {...(tick ? { onClick: tapBody } : pressable(()=>openDetail(p), { tabIndex: -1 }))}>
              {/* Compliance status pill — only renders for properties
                  that have something expired/expiring/missing. Silently
                  absent for fully-compliant or unoccupied properties so
                  the row stays clean. */}
              {(() => {
                const cs = complianceStatusFor(p)
                const cfg = complianceBadge(cs, T)
                if (!cfg) return null
                return (
                  <div title="Tap to view compliance"
                    onClick={(e)=>{e.stopPropagation(); openDetail(p)}}
                    style={{display:'flex',alignItems:'center',gap:5,padding:'3px 9px',borderRadius:999,
                      background:cfg.bg,color:cfg.color,
                      fontFamily:SANS,fontSize:FS.sm,fontWeight:700,whiteSpace:'nowrap'}}>
                    <Icon name={cfg.iconName} size={12}/><span>{cfg.label}</span>
                  </div>
                )
              })()}
              {p.arrears>0&&<div style={{display:'inline-flex',alignItems:'center',gap:4,fontFamily:MONO,fontSize:11,color:T.red,fontWeight:700}}><Icon name="alert-triangle" size={13}/> {fmt(p.arrears)}</div>}
              <div style={{textAlign:'right'}}>
                {(()=>{ const gy = calcGrossYield(p, yieldBasis); return hasYield(gy)
                  ? <div style={{fontFamily:MONO,fontSize:14,fontWeight:700,color:T.goldText}}>{fmtYield(gy)} yield</div>
                  : <div title="No yield — no rent or no cost/value recorded" style={{fontFamily:MONO,fontSize:14,fontWeight:700,color:T.muted}}>— <span style={{fontSize:FS.xs,fontWeight:400}}>yield</span></div> })()}
                <div style={{fontFamily:MONO,fontSize:11,color:T.muted}}>{fmt(p.rent_pcm) + "/mo"}</div>
              </div>
              <Badge status={p.status}/>
            </div>
            </>)}
          </div>
        </div>}
          </>)}
        </div>
      )})}
      {/* Grand total for everything shown */}
      <div role="group" aria-label="Total for the properties shown"
        style={{display:'flex',flexWrap:'wrap',alignItems:'baseline',justifyContent:'space-between',gap:'4px 14px',marginTop:6,padding:'10px 14px',border:`1px solid ${T.border}`,borderRadius:R.lg,background:T.bg}}>
        <span style={{fontFamily:SANS,fontSize:FS.sm,fontWeight:700,color:T.text}}>Total <span style={{fontFamily:MONO,fontSize:FS.xs,fontWeight:400,color:T.muted}}>· {plural(grand.count,'property','properties')}</span></span>
        <span style={{fontFamily:MONO,fontSize:FS.sm,fontWeight:700,color:T.text,fontVariantNumeric:'tabular-nums',display:'inline-flex',flexWrap:'wrap',gap:'2px 6px',marginLeft:'auto',justifyContent:'flex-end'}}>
          <span style={{whiteSpace:'nowrap'}}>{fmt(grand.rent)}<span style={{fontSize:FS.xs,fontWeight:400,color:T.muted}}>/mo</span>{GRAND_RENT_NOTE}</span><span aria-hidden="true" style={{color:T.muted,fontWeight:400}}>·</span><span style={{whiteSpace:'nowrap'}}>{fmt(grand.value)} <span style={{fontSize:FS.xs,fontWeight:400,color:T.muted}}>value</span></span>
        </span>
      </div>
    </div>
  )
}
