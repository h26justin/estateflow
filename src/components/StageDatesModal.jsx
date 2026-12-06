// Asks for the real exchange / completion date when a deal moves to those
// stages (lib/dealStageDates). Defaults to today; any earlier date is fine,
// so a Friday-night completion can be recorded on Monday. Moving to
// Exchanged also reminds the person to arrange buildings insurance: from
// exchange the buyer is legally bound to complete and normally carries the
// risk of the property.
//
// Cancel leaves the stage where it was. Save hands the dates back; the
// caller saves them with the new stage in one write.
import { useState } from 'react'
import { Modal, Button } from './ui'
import { useTheme } from '../lib/ThemeContext'
import { MONO, SANS, FS } from '../lib/styles'
import { stageDateErrors } from '../lib/dealStageDates'

export default function StageDatesModal({ title, description, asks, initial, today, deal = {}, insuranceReminder = false, onCancel, onSave, saving = false }) {
  const { T } = useTheme()
  const [values, setValues] = useState(initial)
  const [tried, setTried] = useState(false)
  const errors = stageDateErrors(values, today, deal)
  const valid = !Object.keys(errors).length

  function save() {
    setTried(true)
    if (valid) onSave(values)
  }

  return (
    <Modal onClose={onCancel} title={title} description={description}
      footer={<>
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={save} loading={saving} disabled={saving}>Save</Button>
      </>}>
      <div style={{display:'grid', gap:14}}>
        {asks.map(({ field, label }) => (
          <div key={field}>
            <label htmlFor={`stage-date-${field}`} style={{display:'block', fontFamily:MONO, fontSize:FS.xs, color:T.muted, marginBottom:4, textTransform:'uppercase', letterSpacing:'0.08em'}}>{label}</label>
            <input id={`stage-date-${field}`} type="date" value={values[field] || ''} max={today}
              aria-invalid={tried && errors[field] ? 'true' : undefined}
              aria-describedby={tried && errors[field] ? `stage-date-${field}-err` : undefined}
              onChange={e => setValues(v => ({ ...v, [field]: e.target.value }))}
              style={{fontFamily:MONO, fontSize:FS.sm, background:T.bg, border:`1px solid ${tried && errors[field] ? T.red : T.border}`, color:T.text, borderRadius:4, padding:'6px 10px'}}/>
            {tried && errors[field] && (
              <span id={`stage-date-${field}-err`} role="alert" style={{display:'block', fontFamily:SANS, fontSize:FS.xs, color:T.red, marginTop:4}}>{errors[field]}</span>
            )}
          </div>
        ))}
        <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted, lineHeight:1.5}}>
          The date it actually happened, not today’s if you are catching up. The stage history still records when the stage was changed here.
        </div>
        {insuranceReminder && (
          <div role="note" data-testid="insurance-reminder"
            style={{border:`1px solid ${T.amber}`, background:T.amber + '14', color:T.text, borderRadius:6, padding:'10px 12px', fontFamily:SANS, fontSize:FS.sm, lineHeight:1.5}}>
            <strong>Reminder: arrange buildings insurance.</strong> From exchange you are legally committed to buy and normally carry the risk of the property, so cover should start from the exchange date.
          </div>
        )}
      </div>
    </Modal>
  )
}
