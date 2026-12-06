// "VAT registered" setting for a company (companies.vat_registered, default
// false). Most property companies are not VAT registered, so VAT on
// purchase costs (solicitors' fees and the like) cannot be reclaimed and is
// counted as a cost. A VAT-registered company can reclaim it, so converting
// a deal to a property leaves that VAT out (lib/dealConvert.js).

import { useState } from 'react'
import { MONO, FS, SANS } from '../lib/styles'
import * as api from '../lib/api'

export const VAT_REGISTERED_HELP = 'Not registered: VAT on purchase costs such as solicitors’ fees counts as part of what a property cost. Registered: that VAT can be reclaimed, so it is left out when a deal is converted to a property.'

// Presentational checkbox. value: boolean.
export function VatRegisteredChoice({ value, onChange, disabled = false, idPrefix = 'vat-registered', T }) {
  const id = `${idPrefix}-input`
  const helpId = `${idPrefix}-help`
  return (
    <div>
      <div style={{ marginBottom: 6, fontFamily: MONO, fontSize: FS.xs, fontWeight: 500, letterSpacing: '0.1em', textTransform: 'uppercase', color: T.muted }}>VAT</div>
      <label htmlFor={id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontFamily: SANS, fontSize: FS.sm, color: T.text,
        margin: 0, textTransform: 'none', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1 }}>
        <input type="checkbox" id={id} checked={!!value} disabled={disabled} aria-describedby={helpId}
          onChange={e => onChange(e.target.checked)} style={{ accentColor: T.gold, width: 'auto', margin: 0 }}/>
        <span style={{ fontWeight: 700 }}>VAT registered</span>
      </label>
      <p id={helpId} style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, lineHeight: 1.5, margin: '6px 0 0' }}>
        {VAT_REGISTERED_HELP}
      </p>
    </div>
  )
}

// Saves straight to the company (Portfolio → Companies). Read-only without
// edit rights.
export default function CompanyVatSetting({ company, canEdit, onUpdateCompany, showToast, T }) {
  const [saving, setSaving] = useState(false)

  async function save(next) {
    if (next === !!company.vat_registered) return
    setSaving(true)
    try {
      const row = await api.updateCompany(company.id, { vat_registered: next })
      onUpdateCompany?.(row)
      showToast?.(next
        ? `${company.name} marked as VAT registered: VAT on purchase costs is treated as reclaimable`
        : `${company.name} marked as not VAT registered: VAT on purchase costs counts as a cost`)
    } catch (e) {
      showToast?.(e.message || 'Could not save the VAT setting', 'error')
    }
    setSaving(false)
  }

  return (
    <div className="card" style={{ padding: '14px 16px', marginBottom: 22 }}>
      <VatRegisteredChoice T={T} value={!!company.vat_registered} onChange={save}
        disabled={!canEdit || saving} idPrefix={`co-vat-${company.id}`}/>
    </div>
  )
}
