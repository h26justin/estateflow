import { useMemo, useState } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import { FS, SANS } from '../../lib/styles'
import { Icon } from '../../lib/icons'
import { isoToday } from '../../lib/rentEngine'
import { thisWeekItems, thisWeekCount, MAX_ROWS } from '../../lib/thisWeek'

// What each dot means, said in words for screen readers (the row's own text
// already says "overdue", "expired" or "expires in N days").
const SEVERITY_LABEL = { bad: 'Overdue', warn: 'Coming up' }

// Dashboard "This week" panel: overdue rent, expired legal certificates and
// what expires or ends in the next 30 days, from data the dashboard already
// holds. `properties` is the company-filtered list and `summaries` the shared
// compliance rollup (useComplianceSummaries); selection lives in lib/thisWeek.
export default function ThisWeekPanel({ properties, summaries, mortgageProducts, onOpen, isMobile }) {
  const { T } = useTheme()
  const [showAll, setShowAll] = useState(false)
  const today = isoToday()
  const items = useMemo(() => thisWeekItems({ properties, summaries, today, mortgageProducts }), [properties, summaries, today, mortgageProducts])
  const shown = showAll ? items : items.slice(0, MAX_ROWS)
  const padX = isMobile ? 14 : 20

  return (
    <section aria-labelledby="this-week-heading"
      style={{background:T.surface,border:`1px solid ${T.border}`,borderRadius:8,marginBottom:20,minWidth:0,overflow:'hidden'}}>
      <div style={{display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:'2px 12px',padding:`16px ${padX}px 12px`}}>
        <h2 id="this-week-heading" style={{fontSize:18,fontWeight:600,letterSpacing:'-0.02em',margin:0}}>This week</h2>
        {items.length > 0 && <span style={{fontFamily:SANS,fontSize:FS.base,color:T.muted}}>{thisWeekCount(items.length)}</span>}
      </div>
      {items.length === 0 ? (
        <p style={{display:'flex',alignItems:'center',gap:8,margin:0,padding:`0 ${padX}px 16px`,fontFamily:SANS,fontSize:14,color:T.text}}>
          <Icon name="check-circle" size={18} color={T.green}/>
          Nothing needs you this week.
        </p>
      ) : (
        <ul style={{listStyle:'none',margin:0,padding:0}}>
          {shown.map((it, i) => (
            <li key={`${it.kind}-${it.target.propertyId || ''}-${i}`} style={{borderTop:`1px solid ${T.border}`}}>
              <button type="button" onClick={() => onOpen(it.target)}
                style={{display:'flex',alignItems:'center',gap:12,width:'100%',minHeight:44,padding:`10px ${padX}px`,
                  background:'transparent',border:'none',borderRadius:0,cursor:'pointer',textAlign:'left',fontFamily:SANS,color:T.text}}>
                <span aria-hidden="true" style={{flex:'0 0 auto',width:8,height:8,borderRadius:'50%',background:it.severity === 'bad' ? T.red : T.amber}}/>
                <span style={{position:'absolute',width:1,height:1,overflow:'hidden',clip:'rect(0 0 0 0)',whiteSpace:'nowrap'}}>{SEVERITY_LABEL[it.severity]}: </span>
                <span style={{flex:'1 1 auto',minWidth:0,display:'flex',flexDirection:isMobile?'column':'row',alignItems:isMobile?'flex-start':'baseline',gap:isMobile?2:12}}>
                  <span style={{fontSize:14,fontWeight:600,color:T.text,overflowWrap:'anywhere'}}>{it.title}</span>
                  <span style={{fontSize:FS.base,color:T.muted,overflowWrap:'anywhere'}}>{it.detail}</span>
                </span>
                <Icon name="chevron-right" size={16} color={T.muted} style={{flex:'0 0 auto'}}/>
              </button>
            </li>
          ))}
          {items.length > MAX_ROWS && (
            <li style={{borderTop:`1px solid ${T.border}`}}>
              <button type="button" onClick={() => setShowAll(v => !v)} aria-expanded={showAll}
                style={{width:'100%',minHeight:40,padding:`8px ${padX}px`,background:'transparent',border:'none',borderRadius:0,cursor:'pointer',
                  textAlign:'left',fontFamily:SANS,fontSize:FS.sm,fontWeight:600,color:T.goldText}}>
                {showAll ? 'Show fewer' : `Show all (${items.length})`}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}
