import { useMemo } from 'react'
import { useTheme } from '../../lib/ThemeContext'
import { FS, SANS, MONO, statusPill } from '../../lib/styles'
import { Icon } from '../../lib/icons'
import { isoToday } from '../../lib/rentEngine'
import { upcomingFixedRates, isUnconfirmed } from '../../lib/mortgageProducts'

const PILL = { green: 'ok', amber: 'warn', red: 'bad', reverted: 'void', none: 'void' }
const fmtDate = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

// Dashboard "Fixed rates ending": the next five loans to come off their fixed
// rate, soonest first, coloured by time left (red under 6 months, amber 6 to
// 12, green beyond). Loans on a property outside the dashboard's company
// filter are left out. Clicking a row opens that loan.
export default function FixedRatesCard({ properties, mortgages, onOpen, isMobile }) {
  const { T, darkMode } = useTheme()
  const today = isoToday()
  const rows = useMemo(() => {
    const ids = new Set((properties || []).map(p => p.id))
    const products = (mortgages?.products || []).filter(m => (m.mortgage_product_properties || []).some(l => ids.has(l.property_id)))
    return upcomingFixedRates(products, properties || [], { indices: mortgages?.indices || [], today })
  }, [properties, mortgages, today])
  const padX = isMobile ? 14 : 20

  return (
    <section aria-labelledby="fixed-rates-heading"
      style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, marginBottom: 20, minWidth: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, padding: `16px ${padX}px 12px` }}>
        <h2 id="fixed-rates-heading" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', margin: 0 }}>Fixed rates ending</h2>
        <button type="button" onClick={() => onOpen(null)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.goldText }}>All mortgages</button>
      </div>
      {mortgages?.status === 'loading' ? <p style={{ margin: 0, padding: `0 ${padX}px 16px`, fontFamily: SANS, fontSize: 14, color: T.muted }}>Loading…</p>
        : rows.length === 0 ? <p style={{ margin: 0, padding: `0 ${padX}px 16px`, fontFamily: SANS, fontSize: 14, color: T.muted }}>
          No fixed-rate end dates recorded. Add them on the Mortgages page to be warned before a fix ends.
        </p>
        : <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map(r => (
            <li key={r.id} style={{ borderTop: `1px solid ${T.border}` }}>
              <button type="button" onClick={() => onOpen(r.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 44, padding: `10px ${padX}px`, background: 'transparent', border: 'none', borderRadius: 0, cursor: 'pointer', textAlign: 'left', fontFamily: SANS, color: T.text }}>
                <span style={{ ...statusPill(PILL[r.status.key], darkMode), fontSize: FS.xs, padding: '2px 9px', minWidth: 96, justifyContent: 'center' }}>
                  {fmtDate(r.fixedUntil)}{isUnconfirmed(r.m, 'fixed_until') ? ' est.' : ''}
                </span>
                <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.label}</span>
                  <span style={{ fontSize: FS.sm, color: T.muted }}>
                    {[r.lender, r.rate !== null ? `${+(r.rate * 100).toFixed(2)}%` : null, r.revertsTo ? `then ${r.revertsTo}` : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {!isMobile && <span style={{ fontFamily: MONO, fontSize: 12, color: T.muted, whiteSpace: 'nowrap' }}>{r.monthsLeft} mo</span>}
                <Icon name="chevron-right" size={16} color={T.muted} style={{ flex: '0 0 auto' }} />
              </button>
            </li>
          ))}
        </ul>}
    </section>
  )
}
