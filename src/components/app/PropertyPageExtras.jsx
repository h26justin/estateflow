// Small pieces of the property page that help you move around from it:
// Previous / Next stepping, the other units in the same building, and the
// external loans recorded against the property. All read-only.
import { useEffect, useMemo, useState } from 'react'
import * as api from '../../lib/api'
import { MONO, FS, SANS } from '../../lib/styles'
import { fmt } from '../../lib/appFmt'
import { loanStatus } from '../../lib/externalLoans'
import { adjacentProperties, steppingList, otherUnitsInBuilding, loansForProperty } from '../../lib/propertyNav'
import { buildingTailFromName } from '../../lib/addressUtils'
import { Button } from '../ui'
import { Badge } from './Badges'

const eyebrow = T => ({ fontFamily: MONO, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em' })

// Previous / Next through the list the Portfolio is showing (its filters and
// sort). Stepping keeps the current tab. Disabled at either end.
export function PropertyStepper({ ordered, properties, selected, onStep, T }) {
  const list = useMemo(() => steppingList(ordered, properties, selected.id), [ordered, properties, selected.id])
  const { prev, next, index, total } = adjacentProperties(list, selected.id)
  if (index < 0 || total < 2) return null
  return (
    <nav aria-label="Step through properties" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span aria-live="polite" style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted }}>{index + 1} of {total}</span>
      <Button variant="secondary" size="sm" disabled={!prev} onClick={() => prev && onStep(prev)}
        aria-label={prev ? `Previous property: ${prev.name}` : 'Previous property'} title={prev?.name}>← Previous</Button>
      <Button variant="secondary" size="sm" disabled={!next} onClick={() => next && onStep(next)}
        aria-label={next ? `Next property: ${next.name}` : 'Next property'} title={next?.name}>Next →</Button>
    </nav>
  )
}

const rowButton = T => ({
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', textAlign: 'left',
  padding: '8px 10px', background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6, marginBottom: 6,
  cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, color: T.text, textDecoration: 'none',
})

// Shown only when the property is a unit in a multi-unit building.
export function BuildingUnitsCard({ properties, selected, onOpen, T }) {
  const units = useMemo(() => otherUnitsInBuilding(properties, selected), [properties, selected])
  if (units.length === 0) return null
  const tail = buildingTailFromName(selected.name)
  return (
    <div className="card" style={{ padding: '18px 20px' }}>
      <div style={{ ...eyebrow(T), marginBottom: 4 }}>Other units in this building</div>
      <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginBottom: 10 }}>{tail} · {units.length + 1} units</div>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {units.map(u => (
          <button key={u.id} type="button" onClick={() => onOpen(u)} style={rowButton(T)}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{u.name}</span>
            <Badge status={u.status} />
          </button>
        ))}
      </div>
    </div>
  )
}

// External loans recorded against this property (external_loans.property_id,
// set on the Loans page). Loads the same list the Loans page does — row
// security decides what comes back — and shows nothing when there are none.
export function PropertyLoansCard({ propertyId, T }) {
  const [loans, setLoans] = useState([])
  useEffect(() => {
    let live = true
    api.fetchExternalLoans().then(rows => { if (live) setLoans(rows || []) }).catch(() => { /* the card simply stays hidden */ })
    return () => { live = false }
  }, [])
  const mine = useMemo(() => loansForProperty(loans, propertyId), [loans, propertyId])
  if (mine.length === 0) return null
  const STATUS = { overdue: ['Overdue', T.red], active: ['Active', T.muted], repaid: ['Repaid', T.green] }
  return (
    <div className="card" style={{ padding: '18px 20px' }}>
      <div style={{ ...eyebrow(T), marginBottom: 10 }}>External loans</div>
      {mine.map(l => {
        const s = loanStatus(l)
        const [label, color] = STATUS[s.status] || STATUS.active
        return (
          <a key={l.id} href={`#/loans/${l.id}`} style={rowButton(T)} aria-label={`Open loan from ${l.lender_name || 'lender'}`}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.lender_name || 'Loan'}</span>
              <span style={{ display: 'block', fontFamily: MONO, fontSize: FS.xs, color }}>{label}</span>
            </span>
            <span style={{ textAlign: 'right', flexShrink: 0 }}>
              <span style={{ display: 'block', fontFamily: MONO, fontSize: 11, fontWeight: 700, color: T.goldText }}>{fmt(s.outstanding)}</span>
              <span style={{ display: 'block', fontFamily: MONO, fontSize: FS.xs, color: T.muted }}>of {fmt(l.principal)}</span>
            </span>
          </a>
        )
      })}
      <a href="#/loans" style={{ fontFamily: SANS, fontSize: FS.sm, color: T.goldText }}>All external loans →</a>
    </div>
  )
}
