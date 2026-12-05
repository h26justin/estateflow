import { useState, useEffect, useCallback, useRef } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import { MONO, FS, SANS } from '../../lib/styles'
import * as api from '../../lib/api'
import { supabase } from '../../lib/supabase'
import { useLoadGuard } from '../../lib/useLoadGuard'
import { logError } from '../../lib/logError'
import { Icon } from '../../lib/icons'
import { SkeletonRows } from '../../lib/Skeleton'
import { Button, EmptyState } from '../ui'
import { filterDocs } from '../../lib/docSearch'

// ── COMPANY DOCUMENTS TAB ────────────────────────────────────────────────────
export function CompanyDocumentsTab({companyId, showToast, isAdmin, user}) {
  const { T } = useTheme()
  const [docs, setDocs] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState('other')
  const [docName, setDocName] = useState('')
  const inputRef = useRef(null)
  const [filterCategory, setFilterCategory] = useState('all')
  const [search, setSearch] = useState('')

  const COMPANY_DOC_CATEGORIES = [
    {value:'insurance',   label:'Company Insurance',   icon:'shield-check'},
    {value:'bank',        label:'Bank / Finance',      icon:'landmark'},
    {value:'legal',       label:'Legal',               icon:'scale'},
    {value:'tax',         label:'Tax / HMRC',          icon:'calculator'},
    {value:'accounts',    label:'Annual Accounts',     icon:'pie-chart'},
    {value:'contracts',   label:'Contracts',           icon:'file-text'},
    {value:'other',       label:'Other',               icon:'folder'},
  ]

  const beginLoad = useLoadGuard()

  const loadDocs = useCallback(async () => {
    const isCurrent = beginLoad()
    setLoading(true)
    try {
      const {data} = await supabase.from('company_documents')
        .select('*').eq('company_id', companyId)
        .is('deleted_at', null)
        .order('created_at', {ascending:false})
      if (!isCurrent()) return
      setDocs(data||[])
    } catch(e) {
      if (!isCurrent()) return
      logError('CompanyDocumentsTab:loadDocs', e)
    }
    setLoading(false)
  }, [beginLoad, companyId])
  useEffect(()=>{ loadDocs() },[loadDocs])

  async function handleUpload(files) {
    if (!files || files.length === 0) return
    setUploading(true)

    for (const file of Array.from(files)) {
      try {
        // Type / size check before anything is uploaded.
        api.validateUpload(file)
        const {data:{user:u}} = await supabase.auth.getUser()
        // Storage key without the raw file name: {ts}_{random}.{ext}, the
        // same shape as uploadDealDocument. The display name lives in the row.
        const rawExt = (file.name.split('.').pop() || '').toLowerCase()
        const ext = /^[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : 'bin'
        const filePath = `${u.id}/company_documents/${companyId}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`

        const {error:uploadErr} = await supabase.storage
          .from('property-documents')
          .upload(filePath, file, {cacheControl:'3600', upsert:false})
        if (uploadErr) throw uploadErr

        // Private bucket — no public URL stored. Signed URL minted at view time.
        // company_documents uses `type`/`size` columns (NOT file_type/file_size
        // like property_documents) — inserting the wrong keys fails with a
        // schema-cache error and no document is saved.
        const { error: insertErr } = await supabase.from('company_documents').insert({
          company_id: companyId,
          user_id: u.id,
          name: docName || file.name,
          file_path: filePath,
          type: file.type,
          size: file.size,
          category: selectedCategory,
        })
        if (insertErr) throw insertErr
        showToast('Document uploaded')
        setDocName('')
        await loadDocs()
      } catch(e) {
        showToast('Upload failed: ' + e.message, 'error')
      }
    }
    setUploading(false)
  }

  async function handleDelete(doc) {
    try {
      await api.deleteCompanyDocument(doc)
      setDocs(prev=>prev.filter(d=>d.id!==doc.id))
      showToast('Deleted')
    } catch(e) { showToast(e.message,'error') }
  }

  function formatSize(b) {
    if (!b) return ''
    if (b<1024) return b+'B'
    if (b<1024*1024) return (b/1024).toFixed(1)+'KB'
    return (b/(1024*1024)).toFixed(1)+'MB'
  }

  function getCat(val) {
    return COMPANY_DOC_CATEGORIES.find(c=>c.value===val)||COMPANY_DOC_CATEGORIES[COMPANY_DOC_CATEGORIES.length-1]
  }

  const filtered = filterDocs(docs, { category: filterCategory, query: search })
  const pill = on => ({fontFamily:SANS,fontSize:FS.sm,padding:'3px 10px',borderRadius:4,cursor:'pointer',
    border:`1px solid ${on?T.gold:T.border}`,background:on?T.gold+'22':'transparent',color:on?T.goldText:T.muted})

  return (
    <div>
      {isAdmin&&<div
        onDrop={e=>{e.preventDefault();setDragOver(false);handleUpload(e.dataTransfer.files)}}
        onDragOver={e=>{e.preventDefault();setDragOver(true)}}
        onDragLeave={()=>setDragOver(false)}
        onClick={()=>inputRef.current?.click()}
        role="button" tabIndex={0} aria-label="Upload company documents: drop files here or press Enter to browse"
        onKeyDown={e=>{ if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();inputRef.current?.click()} }}
        style={{border:`2px dashed ${dragOver?T.gold:T.border}`,borderRadius:8,
          padding:'20px',textAlign:'center',cursor:'pointer',marginBottom:14,
          background:dragOver?T.gold+'11':'transparent',transition:'all 0.2s'}}>
        <div style={{display:'flex',justifyContent:'center',marginBottom:6}}><Icon name="upload" size={24} color={T.muted}/></div>
        <div style={{fontSize:13,fontWeight:600,color:T.text,marginBottom:4}}>
          {uploading?'Uploading...':'Drop company documents here or click to browse'}
        </div>
        <div style={{display:'flex',gap:8,justifyContent:'center',marginTop:8,flexWrap:'wrap'}}>
          <select value={selectedCategory} onChange={e=>{e.stopPropagation();setSelectedCategory(e.target.value)}}
            onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} aria-label="Document category" style={{fontSize:11,padding:'4px 8px',width:'auto'}}>
            {COMPANY_DOC_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <input value={docName} onChange={e=>{e.stopPropagation();setDocName(e.target.value)}}
            onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} aria-label="Custom document name (optional)" placeholder="Custom name (optional)"
            style={{fontSize:11,padding:'4px 8px',width:160}}/>
        </div>
        <input ref={inputRef} type="file" multiple aria-label="Upload company documents" style={{display:'none'}}
          onChange={e=>handleUpload(e.target.files)}/>
      </div>}

      {/* Search and category filter, the same as a property's Documents tab */}
      {docs.length>0&&<div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center',marginBottom:14}}>
        <input type="search" value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search company documents"
          placeholder="Search by name…"
          style={{fontFamily:SANS,fontSize:FS.sm,padding:'4px 10px',width:230,maxWidth:'100%',borderRadius:6}}/>
        <button onClick={()=>setFilterCategory('all')} aria-pressed={filterCategory==='all'} style={pill(filterCategory==='all')}>
          All ({docs.length})
        </button>
        {COMPANY_DOC_CATEGORIES.filter(c=>docs.some(d=>d.category===c.value)).map(c=>(
          <button key={c.value} onClick={()=>setFilterCategory(c.value)} aria-pressed={filterCategory===c.value} style={pill(filterCategory===c.value)}>
            <Icon name={c.icon} size={12} style={{display:'inline-block',verticalAlign:'-2px'}}/> {c.label} ({docs.filter(d=>d.category===c.value).length})
          </button>
        ))}
      </div>}

      {loading
        ? <SkeletonRows rows={3} height={36}/>
        : docs.length===0
          ? <EmptyState compact icon="folder" title="No company documents yet"/>
          : filtered.length===0
          ? <EmptyState compact icon="search" title="No documents match" body="Try a different search or category."
              action={<Button variant="secondary" size="sm" onClick={()=>{setSearch('');setFilterCategory('all')}}>Show all documents</Button>}/>
          : <div style={{display:'grid',gap:8}}>
              {filtered.map(doc=>{
                const cat = getCat(doc.category)
                return (
                  <div key={doc.id} style={{background:T.bg,borderRadius:6,padding:'12px 16px',
                    display:'flex',alignItems:'center',gap:12,border:`1px solid ${T.border}`,flexWrap:'wrap'}}>
                    <div style={{flexShrink:0,color:T.muted}}><Icon name={cat.icon} size={22}/></div>
                    <div style={{flex:1,minWidth:150}}>
                      <div style={{fontSize:13,fontWeight:600,color:T.text,marginBottom:2}}>{doc.name}</div>
                      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                        <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.goldText,
                          background:T.gold+'22',padding:'1px 6px',borderRadius:4}}>
                          <Icon name={cat.icon} size={12} style={{display:'inline-block',verticalAlign:'-2px'}}/> {cat.label}
                        </span>
                        <span style={{fontFamily:MONO,fontSize:FS.xs,color:T.muted}}>
                          {new Date(doc.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}
                        </span>
                        {doc.size&&<span style={{fontFamily:MONO,fontSize:FS.xs,color:T.faint}}>
                          {formatSize(doc.size)}
                        </span>}
                      </div>
                    </div>
                    <div style={{display:'flex',gap:6}}>
                      <Button variant="secondary" size="sm" onClick={async()=>{
                        try {
                          const url = await api.getDocumentSignedUrl(doc.file_path)
                          if (url) window.open(url, '_blank', 'noopener,noreferrer')
                          else showToast('Could not generate view link', 'error')
                        } catch(e) { showToast('Could not view: ' + (e.message||'unknown'), 'error') }
                      }}>
                        View
                      </Button>
                      {isAdmin&&<Button variant="secondary" destructive size="sm" onClick={()=>handleDelete(doc)}>
                        Delete
                      </Button>}
                    </div>
                  </div>
                )
              })}
            </div>
      }
    </div>
  )
}
