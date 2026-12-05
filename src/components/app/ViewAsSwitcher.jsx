import { useEffect, useRef, useState } from 'react'
import { SANS, MONO, FS } from '../../lib/styles'
import { Icon } from '../../lib/icons'
import { ROLE_PREVIEW_OPTIONS, rolePreviewLabel } from '../../lib/permissions'

// The view a platform admin is in. Pure, so it can be tested.
export function viewAsMode({ devModeActive, impersonatingUser, rolePreview = null }) {
  if (impersonatingUser) return 'user'
  if (rolePreviewLabel(rolePreview)) return 'role'
  return devModeActive ? 'developer' : 'regular'
}

export function viewAsLabel(mode, impersonatingUser, rolePreview = null) {
  if (mode === 'role') return `${rolePreviewLabel(rolePreview) || 'A role'} (preview)`
  if (mode === 'user') return impersonatingUser?.name || impersonatingUser?.email || 'A user'
  return mode === 'developer' ? 'Developer' : 'Regular user'
}

// "Viewing as" switcher for platform admins: a button at the foot of the side
// menu that opens a pop-up menu. Replaces the full-width developer-mode banner.
// It only changes which existing mode is on (developer mode, regular view, or
// leaving "view as a user"); it grants nothing new. "Preview a role" shows the
// admin's own account as a member with that role would see it: App.jsx swaps
// the permissions map for the role's defaults, which can only take away.
export function ViewAsSwitcher({ T, compact = false, devModeActive, impersonatingUser, rolePreview = null, onSelectMode, onStopImpersonating, onPickUser, onPreviewRole, onStopPreview }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const menu = useRef(null)
  const mode = viewAsMode({ devModeActive, impersonatingUser, rolePreview })
  const label = viewAsLabel(mode, impersonatingUser, rolePreview)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  // In the phone drawer the menu opens upwards inside a scrolling column, so
  // its top can start out of sight: bring the whole menu into view.
  useEffect(() => {
    if (open && !compact) menu.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, compact])

  const options = [
    { key: 'developer', label: 'Developer', desc: 'All data across the platform' },
    { key: 'regular', label: 'Regular user', desc: 'Your own account, as a customer sees it' },
  ]
  const item = { display:'flex', alignItems:'flex-start', gap:10, width:'100%', padding:'9px 12px', background:'none', border:'none', cursor:'pointer', textAlign:'left', fontFamily:SANS, color:T.text, borderRadius:4 }
  const tick = (on) => <span aria-hidden="true" style={{ width:16, flexShrink:0, display:'flex', paddingTop:2, color:T.goldText }}>{on && <Icon name="check" size={15}/>}</span>

  return (
    <div ref={wrap} style={{ position:'relative', flexShrink:0, borderTop:`1px solid ${T.border}` }}>
      {open && (
        <div ref={menu} role="menu" aria-label="Viewing as"
          style={{ position:'absolute', bottom:compact?4:'calc(100% + 4px)', left:compact?'calc(100% + 6px)':8, width:compact?250:'calc(100% - 16px)', minWidth:230,
            background:T.surface, border:`1px solid ${T.border}`, borderRadius:8, boxShadow:'0 10px 30px rgba(42,52,60,0.16)', padding:6, zIndex:300, maxHeight:'calc(100vh - 90px)', overflowY:'auto' }}>
          <div style={{ fontFamily:MONO, fontSize:FS.xs, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:'0.12em', padding:'6px 12px 4px' }}>Viewing as</div>
          {options.map(o => (
            <button key={o.key} type="button" role="menuitemradio" aria-checked={mode === o.key} style={item}
              onClick={() => { setOpen(false); if (mode !== o.key) onSelectMode(o.key) }}
              onMouseEnter={e => { e.currentTarget.style.background = T.card }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
              {tick(mode === o.key)}
              <span>
                <span style={{ display:'block', fontSize:FS.base, fontWeight:600 }}>{o.label}</span>
                <span style={{ display:'block', fontSize:FS.sm, color:T.muted, marginTop:1 }}>{o.desc}</span>
              </span>
            </button>
          ))}
          {onPreviewRole && (
            <>
              <div aria-hidden="true" style={{ height:1, background:T.border, margin:'6px 0' }}/>
              <div id="view-as-role-preview" style={{ fontFamily:MONO, fontSize:FS.xs, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:'0.12em', padding:'6px 12px 2px' }}>Preview a role</div>
              <div style={{ fontFamily:SANS, fontSize:FS.sm, color:T.muted, padding:'0 12px 4px' }}>Your own account, as a member with that role</div>
              <div role="group" aria-labelledby="view-as-role-preview">
                {ROLE_PREVIEW_OPTIONS.map(o => {
                  const on = mode === 'role' && rolePreview === o.value
                  return (
                    <button key={o.value} type="button" role="menuitemradio" aria-checked={on} style={{ ...item, padding:'7px 12px' }}
                      onClick={() => { setOpen(false); if (!on) onPreviewRole(o.value) }}
                      onMouseEnter={e => { e.currentTarget.style.background = T.card }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
                      {tick(on)}
                      <span>
                        <span style={{ display:'block', fontSize:FS.base, fontWeight:600 }}>{o.label}</span>
                        <span style={{ display:'block', fontSize:FS.sm, color:T.muted, marginTop:1 }}>{o.desc}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {mode === 'role' && onStopPreview && (
                <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); onStopPreview() }}
                  onMouseEnter={e => { e.currentTarget.style.background = T.card }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
                  <span style={{ width:16, flexShrink:0 }}/>
                  <span style={{ fontSize:FS.base, fontWeight:600, color:T.goldText }}>Stop previewing</span>
                </button>
              )}
            </>
          )}
          <div aria-hidden="true" style={{ height:1, background:T.border, margin:'6px 0' }}/>
          {impersonatingUser ? (
            <>
              <div style={{ ...item, cursor:'default' }}>
                {tick(true)}
                <span>
                  <span style={{ display:'block', fontSize:FS.base, fontWeight:600 }}>{viewAsLabel('user', impersonatingUser)}</span>
                  <span style={{ display:'block', fontSize:FS.sm, color:T.muted, marginTop:1 }}>Their data, read-only</span>
                </span>
              </div>
              <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); onStopImpersonating() }}
                onMouseEnter={e => { e.currentTarget.style.background = T.card }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
                <span style={{ width:16, flexShrink:0 }}/>
                <span style={{ fontSize:FS.base, fontWeight:600, color:T.goldText }}>Stop viewing as this user</span>
              </button>
            </>
          ) : (
            <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); onPickUser() }}
              onMouseEnter={e => { e.currentTarget.style.background = T.card }} onMouseLeave={e => { e.currentTarget.style.background = 'none' }}>
              <span style={{ width:16, flexShrink:0, display:'flex', paddingTop:2, color:T.muted }}><Icon name="users" size={15}/></span>
              <span>
                <span style={{ display:'block', fontSize:FS.base, fontWeight:600 }}>A specific user…</span>
                <span style={{ display:'block', fontSize:FS.sm, color:T.muted, marginTop:1 }}>Pick someone in Admin (read-only)</span>
              </span>
            </button>
          )}
        </div>
      )}
      <button type="button" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Viewing as ${label}. Change view`}
        title={compact ? `Viewing as ${label}` : undefined}
        style={{ display:'flex', alignItems:'center', gap:10, width:'100%', padding:compact?'12px 0':'10px 16px', justifyContent:compact?'center':'flex-start',
          background:open?T.card:'none', border:'none', cursor:'pointer', color:T.text, fontFamily:SANS, textAlign:'left' }}>
        <span style={{ display:'flex', flexShrink:0, color:mode==='regular'?T.muted:T.goldText }}><Icon name="eye" size={18}/></span>
        {!compact && (
          <>
            <span style={{ minWidth:0, flex:1 }}>
              <span style={{ display:'block', fontFamily:MONO, fontSize:FS.xs, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:'0.1em' }}>Viewing as</span>
              <span style={{ display:'block', fontSize:FS.base, fontWeight:mode==='role'?700:600, color:mode==='role'?T.goldText:undefined, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{label}</span>
            </span>
            <span aria-hidden="true" style={{ display:'flex', color:T.muted, transform:open?'none':'rotate(180deg)', transition:'transform 160ms ease' }}><Icon name="chevron-down" size={14}/></span>
          </>
        )}
      </button>
    </div>
  )
}
