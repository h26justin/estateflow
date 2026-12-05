import { useState, useEffect, useCallback } from 'react'
import { MONO, CV, FS, SANS } from '../lib/styles'
import { useTheme } from '../lib/ThemeContext'
import { Icon, ICON_NAMES } from '../lib/icons'
import { useConfirm } from '../lib/ConfirmContext'
import * as api from '../lib/api'
import { showAppToast } from '../lib/toast'
import { SkeletonRows } from '../lib/Skeleton'
import { EmptyState, Button } from './ui'
import { useIsMobile } from '../lib/useWindowSize'

const mono = MONO

const TYPE_CONFIG = {
  properties:         { icon: 'home', label: 'Property',    color: CV.goldText },
  companies:          { icon: 'grid', label: 'Company',     color: CV.green },
  tenancy_details:    { icon: 'shield-check', label: 'Tenancy',     color: CV.blue },
  compliance_items:   { icon: 'shield-check', label: 'Certificate', color: '#7B68EE' },
  maintenance_jobs:   { icon: 'wrench', label: 'Repair',      color: CV.amber },
  property_expenses:  { icon: 'pound', label: 'Expense',     color: '#D46F97' },
  deals:              { icon: 'target', label: 'Deal',        color: '#3AAFB9' },
  property_documents: { icon: 'file-text', label: 'Document',    color: '#9B8AC2' },
}

// TYPE_CONFIG key (the row's table) -> fetchAllDeleted's group key. The old
// string-munging resolved property_documents to a non-existent group, so the
// Documents tab never appeared.
const GROUP_KEY = {
  properties: 'properties', companies: 'companies', tenancy_details: 'tenancies',
  compliance_items: 'compliance', maintenance_jobs: 'maintenance',
  property_expenses: 'expenses', deals: 'deals', property_documents: 'documents',
}

function daysAgo(dateStr) {
  if (!dateStr) return null
  const days = Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24))
  if (days === 0) return 'Today'
  if (days === 1) return '1 day ago'
  return `${days} days ago`
}

function daysUntilPurge(dateStr) {
  if (!dateStr) return null
  const deletedAt = new Date(dateStr)
  const purgeAt = new Date(deletedAt.getTime() + 30 * 24 * 60 * 60 * 1000)
  const days = Math.ceil((purgeAt - Date.now()) / (1000 * 60 * 60 * 24))
  return Math.max(0, days)
}

export default function TrashPage({ user, onRestored }) {
  const { T } = useTheme()
  const confirmDialog = useConfirm()
  const phone = useIsMobile(641)
  const [loading, setLoading] = useState(true)
  const [groups, setGroups] = useState({})
  const [filter, setFilter] = useState('all')
  const [working, setWorking] = useState(null)
  // A failed load used to render as "Your trash is empty".
  const [loadError, setLoadError] = useState(null)
  // Ticked rows, keyed type-id. Only for "Restore selected": there is no bulk
  // purge, permanent deletion stays one item at a time.
  const [selected, setSelected] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const keyOf = item => `${item._type}-${item.id}`
  const chooseFilter = key => { setFilter(key); setSelected([]) }

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await api.fetchAllDeleted(user?.id)
      setGroups(data)
    } catch(e) {
      console.error('Failed to load trash', e)
      setLoadError(e?.message || 'Could not load the Trash')
    }
    setLoading(false)
  }, [user?.id])

  useEffect(() => { if (user?.id) load() }, [user?.id, load])

  async function restore(item) {
    if (!await confirmDialog({ title: `Restore "${item._name}"?`, confirmLabel: 'Restore' })) return
    setWorking(item.id)
    try {
      await restoreOne(item)
      setSelected(prev => prev.filter(k => k !== keyOf(item)))
      await load()
      if (onRestored) onRestored()
    } catch(e) { showAppToast('Restore failed: ' + (e.message || 'unknown error'), 'error') }
    setWorking(null)
  }

  // The one restore path, used by the row button and by "Restore selected".
  // Companies use a cascade-aware restore so cascade-deleted properties also come back.
  function restoreOne(item) {
    return item._type === 'companies'
      ? api.restoreCompanyAndCascade(item.id, user.id)
      : api.restoreEntity(item._type, item.id)
  }

  async function restoreSelected(items) {
    if (!items.length || bulkBusy) return
    const names = items.slice(0, 5).map(i => i._name || 'Unnamed').join(', ') + (items.length > 5 ? ` and ${items.length - 5} more` : '')
    if (!await confirmDialog({ title: `Restore ${items.length} item${items.length === 1 ? '' : 's'}?`, body: names, confirmLabel: 'Restore selected' })) return
    setBulkBusy(true)
    // Parents first, so a company or property is back before the things in it.
    const rank = t => t === 'companies' ? 0 : t === 'properties' ? 1 : 2
    let done = 0
    const failed = []
    for (const item of [...items].sort((a, b) => rank(a._type) - rank(b._type))) {
      try { await restoreOne(item); done++ }
      catch (e) { console.error('Restore failed', item._type, item.id, e); failed.push(item) }
    }
    setSelected(failed.map(keyOf))
    try { await load() } catch { /* load reports its own failure */ }
    if (done && onRestored) onRestored()
    setBulkBusy(false)
    showAppToast(failed.length
      ? `${done} restored, ${failed.length} failed. The ones that failed are still ticked.`
      : `${done} item${done === 1 ? '' : 's'} restored`, failed.length ? 'error' : undefined)
  }

  async function purgeNow(item) {
    if (!await confirmDialog({
      title: `Permanently delete "${item._name}"?`,
      body: 'This cannot be undone.',
      confirmLabel: 'Delete forever',
      destructive: true,
    })) return
    setWorking(item.id)
    try {
      if (item._type === 'property_documents') {
        await api.hardDeleteDocument(item)
      } else {
        await api.hardDeleteEntity(item._type, item.id)
      }
      await load()
    } catch(e) { showAppToast('Delete failed: ' + (e.message || 'unknown error'), 'error') }
    setWorking(null)
  }

  const allItems = [
    ...(groups.properties || []),
    ...(groups.companies || []),
    ...(groups.tenancies || []),
    ...(groups.compliance || []),
    ...(groups.maintenance || []),
    ...(groups.expenses || []),
    ...(groups.deals || []),
    ...(groups.documents || []),
  ].sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at))

  const filtered = filter === 'all' ? allItems : allItems.filter(i => i._type === filter)
  const totalCount = allItems.length
  const selectedItems = filtered.filter(i => selected.includes(keyOf(i)))
  const allTicked = filtered.length > 0 && selectedItems.length === filtered.length
  const toggleOne = item => setSelected(prev => prev.includes(keyOf(item)) ? prev.filter(k => k !== keyOf(item)) : [...prev, keyOf(item)])
  const COLS = '28px 100px 1fr 140px 140px 200px'

  // Tabs with counts
  const tabs = [
    { key: 'all', label: 'Everything', count: totalCount },
    ...Object.keys(TYPE_CONFIG).map(k => ({
      key: k,
      label: TYPE_CONFIG[k].label,
      icon: TYPE_CONFIG[k].icon,
      count: (groups[GROUP_KEY[k]] || []).length
    })).filter(t => t.count > 0)
  ]

  if (loading) {
    return <SkeletonRows rows={5}/>
  }

  return (
    <div>
      {/* Header */}
      <div style={{marginBottom:20}}>
        <h2 style={{fontSize:20,fontWeight:700,color:T.text,margin:0,marginBottom:4}}>Trash</h2>
        <p style={{fontFamily:SANS,fontSize:FS.base,color:T.muted,lineHeight:1.6}}>
          Deleted items are kept here for 30 days before being permanently removed. You can restore anything during that window.
        </p>
      </div>

      {loadError ? (
        <EmptyState icon="alert-triangle" title="We couldn't load the Trash" body="Your deleted items are still safe. This is usually a temporary connection problem."
          action={<Button variant="primary" size="sm" onClick={load}>Retry</Button>}/>
      ) : totalCount === 0 ? (
        <EmptyState icon="trash" title="Your trash is empty" body="Deleted items will appear here"/>
      ) : (
        <>
          {/* Filter tabs */}
          <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:16}}>
            {tabs.map(tab => (
              <button key={tab.key} onClick={() => chooseFilter(tab.key)} aria-pressed={filter===tab.key}
                style={{
                  fontFamily:SANS, fontSize:FS.sm, padding:'6px 14px', borderRadius:4, cursor:'pointer',
                  border:`1px solid ${filter===tab.key?T.gold:T.border}`,
                  background:filter===tab.key?T.gold:'transparent',
                  color:filter===tab.key?'#1C2830':T.muted,
                  fontWeight:filter===tab.key?700:400,
                }}>
                {tab.icon && <span style={{marginRight:4,display:'inline-flex',verticalAlign:'-2px'}}>{ICON_NAMES.includes(tab.icon)?<Icon name={tab.icon} size={13}/>:tab.icon}</span>}
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          {/* Bulk restore for the ticked rows */}
          <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',marginBottom:10,minHeight:32}}>
            <span role="status" style={{fontFamily:SANS,fontSize:FS.sm,color:selectedItems.length?T.text:T.muted,fontWeight:selectedItems.length?700:400}}>
              {selectedItems.length ? `${selectedItems.length} selected` : 'Tick items to restore several at once'}
            </span>
            {selectedItems.length > 0 && <>
              <Button variant="secondary" size="sm" onClick={()=>restoreSelected(selectedItems)} disabled={bulkBusy}>{bulkBusy ? 'Restoring…' : 'Restore selected'}</Button>
              <Button variant="ghost" size="sm" onClick={()=>setSelected([])} disabled={bulkBusy}>Clear selection</Button>
            </>}
          </div>

          {/* Items — horizontal scroll on narrow screens, same pattern as the compliance matrix */}
          <div style={{background:T.card,border:`1px solid ${T.border}`,borderRadius:8,overflow:'hidden'}}>
            <div style={{overflowX:'auto',WebkitOverflowScrolling:'touch'}}>
            {/* Phones: each item is a stacked card (tick · type · purge countdown,
                then the full name, when it was deleted, and the two actions),
                so nothing scrolls sideways. */}
            <div style={{minWidth:phone?0:700}} data-trash-layout={phone?'cards':'table'}>
            <div style={{display:'grid',gridTemplateColumns:phone?'auto 1fr':COLS,gap:12,padding:phone?'10px 14px':'12px 20px',background:T.bg,borderBottom:`1px solid ${T.border}`,alignItems:'center'}}>
              <input type="checkbox" id="trash-select-all" aria-label="Select all shown" checked={allTicked} disabled={bulkBusy}
                onChange={()=>setSelected(allTicked ? [] : filtered.map(keyOf))} style={{width:'auto',margin:0}}/>
              {phone
                ? <label htmlFor="trash-select-all" style={{margin:0,fontFamily:SANS,fontSize:FS.sm,fontWeight:400,color:T.muted}}>Select all {filtered.length} shown</label>
                : ['Type','Item','Deleted','Auto-purge in','Actions'].map(h=><div key={h} style={{fontFamily:mono,fontSize:FS.xs,color:T.muted,textTransform:'uppercase',letterSpacing:'0.1em'}}>{h}</div>)}
            </div>
            {filtered.map(item => {
              const cfg = TYPE_CONFIG[item._type]
              const purgeDays = daysUntilPurge(item.deleted_at)
              const urgent = purgeDays <= 3
              return (
                <div key={`${item._type}-${item.id}`} style={{display:'grid',gridTemplateColumns:phone?'auto minmax(0,1fr) auto':COLS,gap:phone?'6px 12px':12,padding:phone?'12px 14px':'13px 20px',borderBottom:`1px solid ${T.border}`,alignItems:'center'}}>
                  <input type="checkbox" aria-label={`Select ${cfg.label} ${item._name || 'Unnamed'}`} checked={selected.includes(keyOf(item))} disabled={bulkBusy}
                    onChange={()=>toggleOne(item)} style={{width:'auto',margin:0}}/>
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <span style={{display:'inline-flex'}}>{ICON_NAMES.includes(cfg.icon)?<Icon name={cfg.icon} size={15}/>:cfg.icon}</span>
                    <span style={{fontFamily:SANS,fontSize:FS.sm,color:cfg.color,fontWeight:700}}>{cfg.label}</span>
                  </div>
                  <div style={phone?{gridColumn:'2 / 4',gridRow:2,fontSize:14,fontWeight:600,color:T.text,overflowWrap:'anywhere'}:{fontSize:13,color:T.text,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{item._name || 'Unnamed'}</div>
                  <div style={{fontFamily:mono,fontSize:11,color:T.muted,...(phone?{gridColumn:'2 / 4',gridRow:3}:null)}}>{phone?'Deleted ':''}{daysAgo(item.deleted_at)}</div>
                  <div style={{fontFamily:mono,fontSize:11,color:urgent?T.red:T.muted,fontWeight:urgent?700:400,...(phone?{gridColumn:3,gridRow:1,textAlign:'right'}:null)}}>
                    {phone?'Purged in ':''}{purgeDays} {purgeDays===1?'day':'days'}
                  </div>
                  <div style={{display:'flex',gap:6,...(phone?{gridColumn:'2 / 4',gridRow:4,marginTop:4}:null)}}>
                    <button onClick={()=>restore(item)} disabled={working===item.id||bulkBusy}
                      style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 12px',borderRadius:4,cursor:working===item.id?'wait':'pointer',border:`1px solid ${T.green}44`,background:T.green+'11',color:T.green,fontWeight:700}}>
                      {working===item.id?'…':'↶ Restore'}
                    </button>
                    <button onClick={()=>purgeNow(item)} disabled={working===item.id||bulkBusy}
                      style={{fontFamily:SANS,fontSize:FS.sm,padding:'5px 12px',borderRadius:4,cursor:working===item.id?'wait':'pointer',border:`1px solid ${T.red}44`,background:'transparent',color:T.red}}>
                      Purge now
                    </button>
                  </div>
                </div>
              )
            })}
            </div>
            </div>
          </div>

          <div style={{fontFamily:mono,fontSize:11,color:T.faint,marginTop:12,textAlign:'center'}}>
            Showing {filtered.length} of {totalCount} deleted items
          </div>
        </>
      )}
    </div>
  )
}
