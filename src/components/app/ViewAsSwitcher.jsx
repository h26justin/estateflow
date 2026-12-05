import { useEffect, useRef, useState } from 'react'
import { SANS, MONO, FS } from '../../lib/styles'
import { Icon } from '../../lib/icons'

// The view a platform admin is in. Pure, so it can be tested.
export function viewAsMode({ devModeActive, impersonatingUser }) {
  if (impersonatingUser) return 'user'
  return devModeActive ? 'developer' : 'regular'
}

export function viewAsLabel(mode, impersonatingUser) {
  if (mode === 'user') return impersonatingUser?.name || impersonatingUser?.email || 'A user'
  return mode === 'developer' ? 'Developer' : 'Regular user'
}

// "Viewing as" switcher for platform admins: a button at the foot of the side
// menu that opens a pop-up menu. Replaces the full-width developer-mode banner.
// It only changes which existing mode is on (developer mode, regular view, or
// leaving "view as a user"); it grants nothing new.
export function ViewAsSwitcher({ T, compact = false, devModeActive, impersonatingUser, onSelectMode, onStopImpersonating, onPickUser }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const mode = viewAsMode({ devModeActive, impersonatingUser })

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const options = [
    { key: 'developer', label: 'Developer', desc: 'All data across the platform' },
    { key: 'regular', label: 'Regular user', desc: 'Your own account, as a customer sees it' },
  ]
  const item = { display:'flex', alignItems:'flex-start', gap:10, width:'100%', padding:'9px 12px', background:'none', border:'none', cursor:'pointer', textAlign:'left', fontFamily:SANS, color:T.text, borderRadius:4 }
  const tick = (on) => <span aria-hidden="true" style={{ width:16, flexShrink:0, display:'flex', paddingTop:2, color:T.goldText }}>{on && <Icon name="check" size={15}/>}</span>

  return (
    <div ref={wrap} style={{ position:'relative', flexShrink:0, borderTop:`1px solid ${T.border}` }}>
      {open && (
        <div role="menu" aria-label="Viewing as"
          style={{ position:'absolute', bottom:compact?4:'calc(100% + 4px)', left:compact?'calc(100% + 6px)':8, width:compact?250:'calc(100% - 16px)', minWidth:230,
            background:T.surface, border:`1px solid ${T.border}`, borderRadius:8, boxShadow:'0 10px 30px rgba(42,52,60,0.16)', padding:6, zIndex:300 }}>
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
        aria-label={`Viewing as ${viewAsLabel(mode, impersonatingUser)}. Change view`}
        title={compact ? `Viewing as ${viewAsLabel(mode, impersonatingUser)}` : undefined}
        style={{ display:'flex', alignItems:'center', gap:10, width:'100%', padding:compact?'12px 0':'10px 16px', justifyContent:compact?'center':'flex-start',
          background:open?T.card:'none', border:'none', cursor:'pointer', color:T.text, fontFamily:SANS, textAlign:'left' }}>
        <span style={{ display:'flex', flexShrink:0, color:mode==='regular'?T.muted:T.goldText }}><Icon name="eye" size={18}/></span>
        {!compact && (
          <>
            <span style={{ minWidth:0, flex:1 }}>
              <span style={{ display:'block', fontFamily:MONO, fontSize:FS.xs, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:'0.1em' }}>Viewing as</span>
              <span style={{ display:'block', fontSize:FS.base, fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{viewAsLabel(mode, impersonatingUser)}</span>
            </span>
            <span aria-hidden="true" style={{ display:'flex', color:T.muted, transform:open?'none':'rotate(180deg)', transition:'transform 160ms ease' }}><Icon name="chevron-down" size={14}/></span>
          </>
        )}
      </button>
    </div>
  )
}
