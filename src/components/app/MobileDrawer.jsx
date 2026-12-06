import { Fragment } from 'react'
import { supabase } from '../../lib/supabase'
import { ChromeLogo } from '../Logo'
import { MONO, FS, SANS } from '../../lib/styles'
import { Icon, ICON_NAMES } from '../../lib/icons'
import { Button } from '../ui'
import FocusTrap from '../../lib/FocusTrap'
import { useClosedNavGroups } from '../../lib/navGroups'

// Mobile navigation drawer (opened from the bottom nav's More button).
// Moved verbatim from App.jsx; every value it reads is passed in explicitly.
// FocusTrap keeps Tab inside the drawer, focuses its first control (Close),
// closes it on Escape and hands focus back to whatever opened it.
export function MobileDrawer({
  setShowDrawer, T, setShowPalette, navItems, view, setView, setSelectedId, setEditProp,
  setShowAddProp, openWorkflow, setShowAddCo, setShowReceiptScan, activeProperties, setDetailTab,
  showToast, openSettingsTab, viewAs = null, canNew = () => true,
}) {
  const [closedGroups, toggleGroup] = useClosedNavGroups()
  return (
    <FocusTrap onEscape={()=>setShowDrawer(false)} style={{position:'fixed',inset:0,zIndex:300,display:'flex',width:'auto',justifyContent:'normal'}}>
      {/* Backdrop */}
      <div style={{flex:1,background:'var(--scrim)'}} onClick={()=>setShowDrawer(false)}/>
      {/* Drawer panel */}
      <div role="dialog" aria-modal="true" aria-label="Navigation menu" style={{width:260,maxWidth:'86vw',background:T.surface,height:'100%',display:'flex',flexDirection:'column',borderLeft:`1px solid ${T.border}`,paddingTop:'env(safe-area-inset-top, 0px)'}}>
        {/* Drawer header */}
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'16px 20px',borderBottom:`1px solid ${T.border}`}}>
          <div style={{display:'flex',alignItems:'center'}}>
            <ChromeLogo height={26}/>
          </div>
          <button onClick={()=>setShowDrawer(false)} aria-label="Close menu"
            style={{background:'none',border:'none',color:T.muted,fontSize:20,cursor:'pointer',padding:'4px'}}>✕</button>
        </div>
        {/* Search row — the palette's only other mobile entry point is
            the header icon; keyboard ⌘K needs a keyboard. */}
        <button onClick={()=>{setShowDrawer(false);setShowPalette(true)}}
          style={{display:'flex',alignItems:'center',gap:10,margin:'12px 16px 0',padding:'10px 12px',
            background:T.bg,border:`1px solid ${T.border}`,borderRadius:6,cursor:'pointer',textAlign:'left'}}>
          <Icon name="search" size={16} color={T.muted}/>
          <span style={{fontFamily:SANS,fontSize:FS.base,color:T.muted}}>Search & jump…</span>
        </button>
        {/* Everything below the search row scrolls as one column. The nav
            used to be the only scrolling part, and on a short phone (iPhone
            SE, 667px) the quick actions below squeezed it to nothing. On a
            tall phone the nav still grows, keeping the actions at the foot. */}
        {/* A rule and a gap under the search row so headings scrolling up
            stop at a clear edge instead of looking tucked under the box. */}
        <div data-drawer-scroll style={{flex:1,minHeight:0,marginTop:12,borderTop:`1px solid ${T.border}`,overflowY:'auto',overscrollBehavior:'contain',WebkitOverflowScrolling:'touch',display:'flex',flexDirection:'column'}}>
        {/* Nav items — grouped with the same section headers as the
            desktop rail */}
        <nav aria-label="Primary" style={{flex:'1 0 auto',padding:'12px 0'}}>
          {navItems.map((n,i)=>{
            const active = view===n.key||(view==='detail'&&n.key==='properties')
            const newGroup = i>0 && n.group !== navItems[i-1].group
            // A folded section hides its links, except the page you are on.
            if (closedGroups.includes(n.group) && !active) return newGroup ? <Fragment key={n.key}><button type="button" onClick={()=>toggleGroup(n.group)} aria-expanded={!closedGroups.includes(n.group)}
              style={{display:'flex',alignItems:'center',width:'100%',background:'none',border:'none',cursor:'pointer',textAlign:'left',minHeight:40,
                fontFamily:MONO,fontSize:FS.xs,fontWeight:700,color:T.faint,textTransform:'uppercase',letterSpacing:'0.12em',padding:'14px 20px 4px'}}>
              <span>{n.group}</span>
              <span aria-hidden="true" style={{marginLeft:'auto',display:'flex',transform:closedGroups.includes(n.group)?'rotate(-90deg)':'none',transition:'transform 160ms ease'}}><Icon name="chevron-down" size={14}/></span>
            </button></Fragment> : null
            return (
            <Fragment key={n.key}>
            {newGroup && <button type="button" onClick={()=>toggleGroup(n.group)} aria-expanded={!closedGroups.includes(n.group)}
              style={{display:'flex',alignItems:'center',width:'100%',background:'none',border:'none',cursor:'pointer',textAlign:'left',minHeight:40,
                fontFamily:MONO,fontSize:FS.xs,fontWeight:700,color:T.faint,textTransform:'uppercase',letterSpacing:'0.12em',padding:'14px 20px 4px'}}>
              <span>{n.group}</span>
              <span aria-hidden="true" style={{marginLeft:'auto',display:'flex',transform:closedGroups.includes(n.group)?'rotate(-90deg)':'none',transition:'transform 160ms ease'}}><Icon name="chevron-down" size={14}/></span>
            </button>}
            <button aria-current={active?'page':undefined}
              onClick={()=>{setView(n.key);setSelectedId(null);setShowDrawer(false)}}
              style={{width:'100%',display:'flex',alignItems:'center',gap:14,padding:'13px 20px',
                background:active?T.gold+'18':'none',
                border:'none',borderLeft:active?`3px solid ${T.gold}`:'3px solid transparent',
                cursor:'pointer',textAlign:'left',transition:'all 0.15s'}}>
              <span style={{width:24,display:'flex',justifyContent:'center',color:active?T.goldText:T.muted}}>{ICON_NAMES.includes(n.icon)?<Icon name={n.icon} size={19}/>:<span style={{fontSize:18}}>{n.icon}</span>}</span>
              <span style={{fontSize:14,fontWeight:active?600:400,color:active?T.goldText:T.text}}>{n.label}</span>
            </button>
            </Fragment>
          )})}
        </nav>
        {viewAs}
        {/* Drawer footer */}
        <div style={{padding:'16px 20px calc(16px + env(safe-area-inset-bottom, 0px))',borderTop:`1px solid ${T.border}`,display:'flex',flexDirection:'column',gap:6,flexShrink:0}}>
          {[
            {key:'add-property',icon:'home',label:'Add property',    action:()=>{setEditProp(null);setShowAddProp(true);setShowDrawer(false)}},
            {key:'bulk-add',icon:'building',label:'Add block of flats', action:()=>{openWorkflow('bulk-add');setShowDrawer(false)}},
            {key:'add-company',icon:'grid',label:'Add company',     action:()=>{setShowAddCo(true);setShowDrawer(false)}},
            {key:'import',icon:'file-text',label:'Import statement',action:()=>{openWorkflow('import');setShowDrawer(false)}},
            {key:'statement-audit',icon:'clipboard-check',label:'Rental statement audit',action:()=>{openWorkflow('statement-audit');setShowDrawer(false)}},
            {key:'import-data',icon:'upload',label:'Import historic data',action:()=>{openWorkflow('import-data');setShowDrawer(false)}},
            {key:'scan-receipt',icon:'receipt',label:'Scan receipt',    action:()=>{setShowReceiptScan(true);setShowDrawer(false)}},
            {key:'log-expense',icon:'pound',label:'Log expense',     action:()=>{
              if (activeProperties.length === 1) { setSelectedId(activeProperties[0].id); setDetailTab('expenses'); setView('detail') }
              else { setView('properties'); showToast(activeProperties.length ? 'Pick a property to log against' : 'Add a property first', activeProperties.length ? 'success' : 'error') }
              setShowDrawer(false)
            }},
            {key:'log-maintenance',icon:'wrench',label:'Log maintenance', action:()=>{
              if (activeProperties.length === 1) { setSelectedId(activeProperties[0].id); setDetailTab('maintenance'); setView('detail') }
              else { setView('properties'); showToast(activeProperties.length ? 'Pick a property to log a job on' : 'Add a property first', activeProperties.length ? 'success' : 'error') }
              setShowDrawer(false)
            }},
          ].filter(item=>canNew(item.key)).map(item=>(
            <button key={item.label} onClick={item.action}
              style={{width:'100%',display:'flex',alignItems:'center',gap:10,padding:'10px 12px',
                background:T.bg,border:`1px solid ${T.border}`,borderRadius:6,cursor:'pointer',textAlign:'left'}}>
              <span style={{display:'flex',color:T.muted}}>{ICON_NAMES.includes(item.icon)?<Icon name={item.icon} size={15}/>:<span style={{fontSize:15}}>{item.icon}</span>}</span>
              <span style={{fontFamily:SANS,fontSize:FS.sm,color:T.text,fontWeight:500}}>{item.label}</span>
            </button>
          ))}
          <Button variant="secondary" size="sm" onClick={()=>{openSettingsTab('help');setShowDrawer(false)}} style={{width:'100%', marginTop:4}}>
            Help & guides
          </Button>
          <Button variant="secondary" size="sm" onClick={()=>{setView('feedback');setSelectedId(null);setShowDrawer(false)}} style={{width:'100%'}}>
            Send feedback
          </Button>
          <Button variant="secondary" size="sm" onClick={()=>supabase.auth.signOut()} style={{width:'100%'}}>
            Sign out
          </Button>
        </div>
        </div>
      </div>
    </FocusTrap>
  )
}
