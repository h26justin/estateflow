// Mortgages — one row per loan, with when its fixed rate ends, what it
// reverts to, the ERC today and what it costs a month and a year.
//
// A loan can cover several units (one loan over 5 & 7 Jubilee Road, or a
// whole block of flats). The database copies each loan's figures onto its
// units, so every other report keeps working from the property record.
// Nothing here moves money or contacts a lender; it is a record.
// All arithmetic lives in lib/mortgageProducts.js (pure, tested).
//
// URL: #/mortgages | /new | /import | /rates | /<id> | /<id>/edit | /<id>/switch
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import CompanyFilter from './app/CompanyFilter'
import { MONO, SANS, card as cardStyle, inp, monoLabel, fieldLabel, helpText, statusPill, FS } from '../lib/styles'
import { Icon } from '../lib/icons'
import * as api from '../lib/api'
import { useTheme } from '../lib/ThemeContext'
import { useIsMobile } from '../lib/useWindowSize'
import { useConfirm } from '../lib/ConfirmContext'
import { canDo } from '../lib/permissions'
import MoneyInput from '../lib/MoneyInput'
import { SkeletonList } from '../lib/Skeleton'
import { EmptyState, Button } from './ui'
import { usePersistedCompanyFilter, inCompanySelection } from '../lib/companyFilter'
import { downloadCsv } from '../lib/csv'
import { parseCsv } from '../lib/csvImport'
import { isoToday } from '../lib/rentEngine'
import { groupPropertiesByBuilding } from '../lib/addressUtils'
import {
  REPAYMENT_TYPES, RATE_TYPES, DOCUMENT_KINDS, CONFIRMABLE_FIELDS, IMPORT_COLUMNS, repaymentLabel, rateTypeLabel,
  buildMortgageProductRows, normaliseErcSchedule, ercBand, maskAccount, isUnconfirmed, productLabel,
  importDraftsFromRows, unitConflicts, paymentAt, reversionRate,
} from '../lib/mortgageProducts'

const mono = MONO
const fmt = n => (n === null || n === undefined ? '—' : '£' + Math.round(Number(n) || 0).toLocaleString('en-GB'))
const fmtP = n => (n === null || n === undefined ? '—' : '£' + (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const fmtDate = d => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const pct = r => (r === null || r === undefined ? '—' : `${(+(Number(r) * 100).toFixed(3))}%`)
const toPct = r => (r === null || r === undefined || r === '' ? '' : +(Number(r) * 100).toFixed(4))
const fromPct = v => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : +(Number(v) / 100).toFixed(6))
const card = T => cardStyle(T)
const thStyle = T => ({ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em', textAlign: 'left', padding: '8px 10px', borderBottom: `1px solid ${T.border}`, whiteSpace: 'nowrap', fontWeight: 400 })
const tdStyle = T => ({ fontFamily: mono, fontSize: 12, color: T.text, padding: '9px 10px', borderBottom: `1px solid ${T.border}`, verticalAlign: 'middle', fontVariantNumeric: 'tabular-nums' })
const STATUS_PILL = { green: 'ok', amber: 'warn', red: 'bad', reverted: 'void', none: 'void' }
const FIELD_LABELS = {
  current_balance: 'Balance', initial_rate: 'Rate', fixed_until: 'Fixed until', repayment_type: 'Repayment type',
  monthly_payment: 'Monthly payment', reversion_basis: 'Reverts to', erc_schedule: 'ERC schedule', lender: 'Lender',
  fees_added_to_loan: 'Fees added',
}

export function FixStatusPill({ status, children }) {
  const { darkMode } = useTheme()
  return <span style={{ ...statusPill(STATUS_PILL[status?.key] || 'void', darkMode), fontSize: FS.xs, padding: '2px 9px' }}>{children || status?.label}</span>
}

function Estimate({ on, T }) {
  if (!on) return null
  return <span title="Estimate: not yet confirmed by an offer or statement" style={{ fontFamily: SANS, fontSize: 10, fontWeight: 700, color: T.amber, marginLeft: 5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>est.</span>
}

function Stat({ label, value, color, sub, T, isMobile }) {
  return <div style={{ ...card(T), padding: isMobile ? '12px 14px' : '16px 18px', borderTop: color ? `3px solid ${color}` : undefined }}>
    <div style={{ ...monoLabel(T), marginBottom: 6 }}>{label}</div>
    <div style={{ fontFamily: mono, fontSize: isMobile ? 18 : 22, fontWeight: 700, color: color || T.text, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    {sub && <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.faint, marginTop: 4 }}>{sub}</div>}
  </div>
}

function Field({ label, hint, children, T, wide }) {
  return <label style={{ display: 'block', gridColumn: wide ? '1 / -1' : undefined }}>
    <span style={fieldLabel(T)}>{label}</span>
    {children}
    {hint && <div style={{ ...helpText(T), color: T.faint, marginTop: 4 }}>{hint}</div>}
  </label>
}

function KV({ k, v, T }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontFamily: mono, fontSize: 12, padding: '6px 0', borderTop: `1px solid ${T.border}` }}>
    <span style={{ color: T.muted }}>{k}</span><span style={{ fontWeight: 700, textAlign: 'right' }}>{v}</span>
  </div>
}

// ── Form ────────────────────────────────────────────────────────────────────
const emptyProduct = () => ({
  company_id: '', lender: '', account_number: '', original_advance: null, fees_added_to_loan: null, fees_added_detail: '',
  fees_paid_upfront: null, broker_name: '', broker_fee: null, current_balance: null, balance_as_of: isoToday(),
  repayment_type: 'interest_only', rate_type: 'fixed', initial_rate: null, fixed_until: '', reversion_basis: '',
  reversion_index: '', reversion_margin: null, erc_schedule: [], term_start: '', term_end: '', monthly_payment: null,
  unconfirmed_fields: [], notes: '',
})

function ProductForm({ initial, title, saveLabel, products, properties, indices, editableCompanies, onSave, onCancel, T, isMobile }) {
  const [f, setF] = useState(() => {
    const base = { ...emptyProduct(), company_id: editableCompanies.length === 1 ? editableCompanies[0].id : '', ...(initial || {}) }
    return { ...base, initial_rate: toPct(base.initial_rate), reversion_margin: toPct(base.reversion_margin), erc_schedule: normaliseErcSchedule(base.erc_schedule) }
  })
  const [units, setUnits] = useState(() => new Map((initial?.mortgage_product_properties || []).map(l => [l.property_id, l.apportionment_pct ?? ''])))
  const [unitSearch, setUnitSearch] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setF(prev => ({ ...prev, [k]: v }))
  const ist = inp(T)

  const coProps = useMemo(() => properties.filter(p => p.company_id === f.company_id && p.status !== 'sold'), [properties, f.company_id])
  const shownProps = useMemo(() => {
    const q = unitSearch.trim().toLowerCase()
    return coProps.filter(p => units.has(p.id) || !q || `${p.name} ${p.address || ''}`.toLowerCase().includes(q))
  }, [coProps, unitSearch, units])
  const conflicts = useMemo(() => unitConflicts([...units.keys()], products, { excludeId: initial?.id }), [units, products, initial?.id])
  const indexOptions = useMemo(() => {
    const seen = new Map()
    for (const i of indices) if (!i.company_id || i.company_id === f.company_id) seen.set(i.key, i.label)
    return [...seen]
  }, [indices, f.company_id])

  const draft = { ...f, company_id: f.company_id, initial_rate: fromPct(f.initial_rate), reversion_margin: fromPct(f.reversion_margin) }
  const previewPay = paymentAt(draft, draft.initial_rate)
  const rev = reversionRate(draft, indices)
  const revPay = rev ? paymentAt(draft, rev.rate, f.fixed_until || isoToday()) : null

  // A whole block in one go (this replaces the old building mortgage editor).
  const buildings = useMemo(() => groupPropertiesByBuilding(coProps).filter(g => g.isBuilding && g.items.length >= 2), [coProps])
  const tickBuilding = tail => {
    const g = buildings.find(b => b.tail === tail)
    if (g) setUnits(prev => { const n = new Map(prev); g.items.forEach(p => { if (!n.has(p.id)) n.set(p.id, '') }); return n })
  }
  // Scan an offer or statement: the existing document reader fills in what it
  // finds. The file is kept on the first ticked unit's documents.
  const scanRef = useRef(null)
  const [scan, setScan] = useState(null)
  async function scanDocument(file) {
    const first = [...units.keys()][0]
    if (!file || !first) return
    setScan({ busy: true })
    try {
      const { extracted: x } = await api.uploadAndExtractMortgageDocument(file, first, 'mortgage')
      if (!x || x._parse_error) return setScan({ error: 'Could not read that document. Fill the form in by hand.' })
      const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
      setF(prev => ({
        ...prev,
        lender: prev.lender || x.lender || '',
        original_advance: prev.original_advance ?? num(x.loan_amount),
        current_balance: prev.current_balance ?? num(x.loan_amount),
        monthly_payment: prev.monthly_payment ?? num(x.monthly_repayment),
        initial_rate: prev.initial_rate !== '' && prev.initial_rate !== null ? prev.initial_rate : (num(x.interest_rate_percent) ?? ''),
        repayment_type: ['interest_only', 'repayment'].includes(x.repayment_type) ? x.repayment_type : prev.repayment_type,
        notes: num(x.arrangement_fees) ? [prev.notes, `Document shows fees of £${num(x.arrangement_fees).toLocaleString('en-GB')}: enter them as added to the loan or paid upfront.`].filter(Boolean).join('\n') : prev.notes,
      }))
      setScan({ done: 'Filled in what the document shows. Check every figure before saving.' })
    } catch (e) {
      console.error('Mortgage document scan failed', e)
      setScan({ error: 'Could not scan the document. Fill the form in by hand.' })
    }
  }
  const toggleUnit = id => setUnits(prev => { const n = new Map(prev); if (n.has(id)) n.delete(id); else n.set(id, ''); return n })
  const setShare = (id, v) => setUnits(prev => new Map(prev).set(id, v))
  const toggleUnconfirmed = k => set('unconfirmed_fields', f.unconfirmed_fields.includes(k) ? f.unconfirmed_fields.filter(x => x !== k) : [...f.unconfirmed_fields, k])
  const setBand = (i, k, v) => set('erc_schedule', f.erc_schedule.map((b, j) => (j === i ? { ...b, [k]: v } : b)))
  const addBand = () => {
    const last = f.erc_schedule[f.erc_schedule.length - 1]
    set('erc_schedule', [...f.erc_schedule, { from: last?.to ? nextDay(last.to) : (f.term_start || ''), to: '', percent: '' }])
  }

  async function submit() {
    if (!f.company_id) return setError('Choose the company that has the mortgage.')
    if (!units.size) return setError('Tick at least one property the loan is secured on.')
    const shares = [...units.values()].filter(v => v !== '' && v !== null)
    if (shares.some(v => !(Number(v) > 0 && Number(v) <= 100))) return setError('A unit share must be between 0 and 100%.')
    if (shares.reduce((s, v) => s + Number(v), 0) > 100.001) return setError('Unit shares add up to more than 100%.')
    if (draft.initial_rate !== null && !(draft.initial_rate >= 0 && draft.initial_rate < 1)) return setError('Enter the rate as a percentage, e.g. 4.59.')
    const bands = f.erc_schedule.filter(b => b.to || b.percent !== '')
    if (bands.some(b => !b.to || b.percent === '' || !(Number(b.percent) >= 0))) return setError('Each ERC band needs an end date and a percentage.')
    setError(null); setSaving(true)
    const fields = {
      ...draft,
      lender: f.lender.trim() || null,
      account_number: (f.account_number || '').trim() || null,
      erc_schedule: bands.map(b => ({ from: b.from || null, to: b.to, percent: Number(b.percent) })),
      reversion_index: f.reversion_index || null,
    }
    delete fields.mortgage_product_properties; delete fields.mortgage_product_history; delete fields.mortgage_product_documents
    const ok = await onSave(fields, [...units].map(([property_id, apportionment_pct]) => ({ property_id, apportionment_pct })), conflicts)
    setSaving(false)
    if (!ok) setError('Could not save. Check the details and try again.')
  }

  const grid = { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }
  const section = t => <div style={{ gridColumn: '1 / -1', fontWeight: 700, fontSize: 13, marginTop: 6, paddingTop: 10, borderTop: `1px solid ${T.border}` }}>{t}</div>
  return <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0,1.7fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }}>
    <div style={{ ...card(T), display: 'grid', gap: 14 }}>
      <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.01em' }}>{title}</div>
      <div style={grid}>
        <Field label="Company" T={T}>
          <select style={ist} value={f.company_id} onChange={e => { set('company_id', e.target.value); setUnits(new Map()) }} disabled={!!initial?.company_id}>
            <option value="">Choose a company</option>
            {editableCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Lender" T={T}><input style={ist} value={f.lender || ''} onChange={e => set('lender', e.target.value)} placeholder="e.g. Fleet, Paragon" /></Field>
        <Field label="Account number" hint="Shown as the last 4 digits except on this loan's page" T={T}>
          <input style={ist} value={f.account_number || ''} onChange={e => set('account_number', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Broker" T={T}><input style={ist} value={f.broker_name || ''} onChange={e => set('broker_name', e.target.value)} /></Field>

        <Field wide label="Secured on" hint="Tick every unit the loan covers. Leave the share blank to split equally; it only affects per-unit reporting." T={T}>
          <div style={{ border: `1px solid ${T.border}`, borderRadius: 6, padding: 8 }}>
            {buildings.length > 0 && <select aria-label="Tick every unit in a building" style={{ ...ist, marginBottom: 6 }} value="" onChange={e => tickBuilding(e.target.value)}>
              <option value="">Tick every unit in a building…</option>
              {buildings.map(g => <option key={g.tail} value={g.tail}>{g.name || g.tail} ({g.items.length} units)</option>)}
            </select>}
            {coProps.length > 8 && <input style={{ ...ist, marginBottom: 6 }} placeholder="Search properties" value={unitSearch} onChange={e => setUnitSearch(e.target.value)} />}
            {!initial?.id && units.size > 0 && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <input ref={scanRef} type="file" accept="application/pdf,image/*" style={{ display: 'none' }} onChange={e => { scanDocument(e.target.files?.[0]); e.target.value = '' }} />
              <Button variant="secondary" size="sm" type="button" disabled={scan?.busy} onClick={() => scanRef.current?.click()}>{scan?.busy ? 'Reading…' : 'Fill in from an offer or statement'}</Button>
              {scan?.done && <span style={{ fontSize: 12, color: T.green }}>{scan.done}</span>}
              {scan?.error && <span role="alert" style={{ fontSize: 12, color: T.red }}>{scan.error}</span>}
            </div>}
            {!f.company_id ? <div style={{ ...helpText(T) }}>Choose a company first.</div>
              : <div style={{ maxHeight: 220, overflowY: 'auto', display: 'grid', gap: 2 }}>
                {shownProps.map(p => <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 4px' }}>
                  <input type="checkbox" id={`mu-${p.id}`} checked={units.has(p.id)} onChange={() => toggleUnit(p.id)} />
                  <label htmlFor={`mu-${p.id}`} style={{ flex: 1, fontSize: 13, cursor: 'pointer' }}>{p.name || p.address}</label>
                  {units.has(p.id) && units.size > 1 && <input aria-label={`Share for ${p.name}`} style={{ ...ist, width: 80, padding: '4px 6px' }} placeholder="equal" value={units.get(p.id)} onChange={e => setShare(p.id, e.target.value)} />}
                </div>)}
              </div>}
          </div>
          {conflicts.length > 0 && <div style={{ ...helpText(T), color: T.amber, marginTop: 6 }}>
            {conflicts.map(c => c.retire
              ? `Replaces the existing ${c.product.lender || ''} loan on ${c.moving.length} unit${c.moving.length === 1 ? '' : 's'}.`
              : `Moves ${c.moving.length} unit${c.moving.length === 1 ? '' : 's'} off another ${c.product.lender || ''} loan.`).join(' ')}
          </div>}
        </Field>

        {section('Balance and payment')}
        <Field label="Current balance" hint="From the latest statement, including fees added to the loan" T={T}>
          <MoneyInput prefix="£" value={f.current_balance} onChange={v => set('current_balance', v)} style={ist} />
        </Field>
        <Field label="Balance as of" T={T}><input type="date" style={ist} value={f.balance_as_of || ''} onChange={e => set('balance_as_of', e.target.value)} /></Field>
        <Field label="Repayment type" T={T}>
          <select style={ist} value={f.repayment_type} onChange={e => set('repayment_type', e.target.value)}>
            {REPAYMENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Monthly payment" hint={previewPay ? `At this rate: ${fmtP(previewPay)}. Enter the statement figure.` : 'Enter the figure from the statement'} T={T}>
          <MoneyInput prefix="£" value={f.monthly_payment} onChange={v => set('monthly_payment', v)} style={ist} />
        </Field>

        {section('Rate')}
        <Field label="Rate type" T={T}>
          <select style={ist} value={f.rate_type} onChange={e => set('rate_type', e.target.value)}>
            {RATE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Rate now" T={T}><MoneyInput suffix="%" value={f.initial_rate} onChange={v => set('initial_rate', v)} style={ist} /></Field>
        <Field label={f.rate_type === 'fixed' ? 'Fixed until' : 'Product ends'} T={T}>
          <input type="date" style={ist} value={f.fixed_until || ''} onChange={e => set('fixed_until', e.target.value)} />
        </Field>
        <Field label="Reverts to" hint="As the offer words it" T={T}>
          <input style={ist} value={f.reversion_basis || ''} onChange={e => set('reversion_basis', e.target.value)} placeholder="e.g. Bank Rate + 3.00%" />
        </Field>
        <Field label="Reversion index" hint="Used to estimate the rate after the fix. Keep the rates under Index rates." T={T}>
          <select style={ist} value={f.reversion_index || ''} onChange={e => set('reversion_index', e.target.value)}>
            <option value="">None</option>
            {indexOptions.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            {f.reversion_index && !indexOptions.some(([k]) => k === f.reversion_index) && <option value={f.reversion_index}>{f.reversion_index} (no rate yet)</option>}
          </select>
        </Field>
        <Field label="Margin (+/−)" hint="e.g. 3 for Bank Rate + 3%, −1.25 for SVR − 1.25%" T={T}>
          <input inputMode="decimal" style={ist} value={f.reversion_margin ?? ''} onChange={e => set('reversion_margin', e.target.value.replace(/[^0-9.\-−]/g, '').replace('−', '-'))} placeholder="e.g. 3 or -1.25" />
        </Field>

        <Field wide label="Early repayment charges" hint="One line per band: the date it runs to and the charge on the balance." T={T}>
          <div style={{ display: 'grid', gap: 6 }}>
            {f.erc_schedule.map((b, i) => <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="date" aria-label="From" style={{ ...ist, width: 160 }} value={b.from || ''} onChange={e => setBand(i, 'from', e.target.value)} />
              <span style={{ color: T.muted, fontSize: 12 }}>to</span>
              <input type="date" aria-label="To" style={{ ...ist, width: 160 }} value={b.to || ''} onChange={e => setBand(i, 'to', e.target.value)} />
              <input aria-label="Percent" style={{ ...ist, width: 80 }} value={b.percent ?? ''} onChange={e => setBand(i, 'percent', e.target.value)} placeholder="%" />
              <span style={{ color: T.muted, fontSize: 12 }}>%</span>
              <Button variant="secondary" size="sm" onClick={() => set('erc_schedule', f.erc_schedule.filter((_, j) => j !== i))} aria-label="Remove band"><Icon name="x" size={12} /></Button>
            </div>)}
            <div><Button variant="secondary" size="sm" onClick={addBand}><Icon name="plus" size={12} /> Add band</Button></div>
          </div>
        </Field>

        {section('Fees and term')}
        <Field label="Original advance" T={T}><MoneyInput prefix="£" value={f.original_advance} onChange={v => set('original_advance', v)} style={ist} /></Field>
        <Field label="Fees added to the loan" T={T}><MoneyInput prefix="£" value={f.fees_added_to_loan} onChange={v => set('fees_added_to_loan', v)} style={ist} /></Field>
        <Field label="Which fees" T={T}><input style={ist} value={f.fees_added_detail || ''} onChange={e => set('fees_added_detail', e.target.value)} placeholder="e.g. completion fee" /></Field>
        <Field label="Fees paid upfront" T={T}><MoneyInput prefix="£" value={f.fees_paid_upfront} onChange={v => set('fees_paid_upfront', v)} style={ist} /></Field>
        <Field label="Broker fee" T={T}><MoneyInput prefix="£" value={f.broker_fee} onChange={v => set('broker_fee', v)} style={ist} /></Field>
        <div />
        <Field label="Term start" T={T}><input type="date" style={ist} value={f.term_start || ''} onChange={e => set('term_start', e.target.value)} /></Field>
        <Field label="Term end" T={T}><input type="date" style={ist} value={f.term_end || ''} onChange={e => set('term_end', e.target.value)} /></Field>

        <Field wide label="Not yet confirmed" hint="Tick anything that is an estimate. It shows as est. until a document confirms it." T={T}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
            {CONFIRMABLE_FIELDS.map(k => <label key={k} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>
              <input type="checkbox" checked={f.unconfirmed_fields.includes(k)} onChange={() => toggleUnconfirmed(k)} />{FIELD_LABELS[k] || k}
            </label>)}
          </div>
        </Field>
        <Field wide label="Notes" T={T}><textarea style={{ ...ist, minHeight: 60, resize: 'vertical' }} value={f.notes || ''} onChange={e => set('notes', e.target.value)} /></Field>
      </div>
      {error && <div role="alert" style={{ fontFamily: SANS, fontSize: FS.sm, color: T.red }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={submit} disabled={saving}>{saving ? 'Saving…' : saveLabel}</Button>
      </div>
    </div>

    <div style={{ ...card(T), position: isMobile ? 'static' : 'sticky', top: 16 }}>
      <div style={{ ...monoLabel(T) }}>Monthly payment</div>
      <div style={{ fontFamily: mono, fontSize: 30, fontWeight: 800, color: T.goldText, margin: '6px 0 12px', fontVariantNumeric: 'tabular-nums' }}>
        {fmtP(Number(f.monthly_payment) > 0 ? f.monthly_payment : previewPay)}
      </div>
      <KV T={T} k="Yearly" v={fmtP((Number(f.monthly_payment) > 0 ? Number(f.monthly_payment) : previewPay || 0) * 12)} />
      <KV T={T} k="Units" v={units.size || '—'} />
      <KV T={T} k="ERC today" v={(() => { const b = ercBand({ erc_schedule: f.erc_schedule.filter(x => x.to && x.percent !== '') }); return b ? `${b.percent}%` : '—' })()} />
      <KV T={T} k="Rate after the fix" v={rev ? `${pct(rev.rate)} est.` : '—'} />
      <KV T={T} k="Payment after the fix" v={revPay ? `${fmtP(revPay)} est.` : '—'} />
    </div>
  </div>
}

function nextDay(iso) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

// ── Detail ──────────────────────────────────────────────────────────────────
function ProductDetail({ row, product, company, propById, canEdit, onBack, onEdit, onSwitch, onRedeem, onDelete, onDocsChanged, openDetail, showToast, T, isMobile }) {
  const [showAcct, setShowAcct] = useState(false)
  const [docBusy, setDocBusy] = useState(false)
  const [link, setLink] = useState({ url: '', label: '', kind: 'statement' })
  const [uploadKind, setUploadKind] = useState('statement')
  const fileRef = useRef(null)
  const m = product
  const bands = normaliseErcSchedule(m.erc_schedule)
  const today = isoToday()
  const th = thStyle(T), td = tdStyle(T)
  const est = k => <Estimate on={isUnconfirmed(m, k)} T={T} />

  async function upload(file) {
    if (!file) return
    setDocBusy(true)
    try { await api.uploadMortgageDocument(m, file, { kind: uploadKind }); showToast?.('Document added'); onDocsChanged() }
    catch (e) { showToast?.(e.message || 'Upload failed', 'error') }
    setDocBusy(false)
    if (fileRef.current) fileRef.current.value = ''
  }
  async function addLink() {
    setDocBusy(true)
    try { await api.addMortgageDocumentLink(m.id, link); setLink({ url: '', label: '', kind: 'statement' }); showToast?.('Link added'); onDocsChanged() }
    catch (e) { showToast?.(e.message || 'Could not add the link', 'error') }
    setDocBusy(false)
  }
  async function openDoc(d) {
    if (d.url) { window.open(d.url, '_blank', 'noopener,noreferrer'); return }
    const url = await api.getCompanyDocumentSignedUrlById(d.company_document_id)
    if (url) window.open(url, '_blank', 'noopener,noreferrer'); else showToast?.('Could not open the document', 'error')
  }
  async function removeDoc(d) {
    try { await api.removeMortgageDocument(d.id); onDocsChanged() } catch (e) { showToast?.(e.message, 'error') }
  }

  return <div className="fade">
    <Button variant="secondary" size="sm" onClick={onBack} style={{ marginBottom: 14 }}><Icon name="chevron-left" size={13} /> All mortgages</Button>
    <div style={{ ...card(T), marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 700, letterSpacing: '-0.02em' }}>{row.label}</h2>
            <FixStatusPill status={row.status} />
            {m.status === 'redeemed' && <FixStatusPill status={{ key: 'none' }}>Redeemed</FixStatusPill>}
          </div>
          <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginTop: 6 }}>
            {m.lender || 'Lender not set'}{est('lender')} · {company?.name || ''} · {rateTypeLabel(m.rate_type)} · {repaymentLabel(m.repayment_type)}{est('repayment_type')}
          </div>
          {m.account_number && <div style={{ fontFamily: mono, fontSize: 12, marginTop: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
            Account {showAcct ? m.account_number : maskAccount(m.account_number)}
            <button type="button" aria-label={showAcct ? 'Hide the full account number' : 'Show the full account number'} onClick={() => setShowAcct(s => !s)} style={{ background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm }}>{showAcct ? 'Hide' : 'Show'}</button>
          </div>}
          {m.source && <div style={{ ...helpText(T), color: T.faint, marginTop: 4 }}>Source: {m.source}</div>}
        </div>
        {canEdit && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="primary" size="sm" onClick={onEdit}>Edit</Button>
          <Button variant="secondary" size="sm" onClick={onSwitch} title="Record a remortgage or rate switch on this loan. The current product goes to its history.">New product / rate switch</Button>
          {m.status !== 'redeemed' && <Button variant="secondary" size="sm" onClick={onRedeem}>Mark redeemed</Button>}
          <Button variant="danger" size="sm" onClick={onDelete}>Delete</Button>
        </div>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(5, 1fr)', gap: 10, marginTop: 14 }}>
        <Stat T={T} isMobile={isMobile} label="Balance" value={<>{fmt(row.balance)}{est('current_balance')}</>} sub={row.balanceAsOf ? `as of ${fmtDate(row.balanceAsOf)}` : 'date not recorded'} color={T.gold} />
        <Stat T={T} isMobile={isMobile} label="Rate" value={<>{pct(row.rate)}{est('initial_rate')}</>} sub={rateTypeLabel(m.rate_type)} />
        <Stat T={T} isMobile={isMobile} label="Monthly" value={<>{fmtP(row.monthly)}{est('monthly_payment')}</>} sub={row.monthly === null ? 'not recorded' : row.monthlyRecorded ? `${fmt(row.yearly)} a year, from the statement` : `${fmt(row.yearly)} a year, calculated`} />
        <Stat T={T} isMobile={isMobile} label="Fixed until" value={<>{fmtDate(row.fixedUntil)}{est('fixed_until')}</>} sub={row.fixedUntil ? (row.monthsLeft >= 0 ? `${row.monthsLeft} months left` : 'ended') : null}
          color={{ green: T.green, amber: T.amber, red: T.red }[row.status.key]} />
        <Stat T={T} isMobile={isMobile} label="ERC today" value={row.erc ? `${row.erc.percent}%` : '—'} sub={row.erc?.amount != null ? `${fmt(row.erc.amount)} on today's balance` : null} />
      </div>
    </div>

    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 14, alignItems: 'start' }}>
      <div style={{ ...card(T) }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>After the fix</div>
        <KV T={T} k="Reverts to" v={<>{m.reversion_basis || '—'}{est('reversion_basis')}</>} />
        <KV T={T} k="Estimated rate" v={row.reversionRate !== null ? `${pct(row.reversionRate)} est.` : 'Add the index rate'} />
        <KV T={T} k="Estimated payment" v={row.paymentAfter !== null ? `${fmtP(row.paymentAfter)} a month` : '—'} />
        <KV T={T} k="Yearly interest now" v={fmt(row.yearlyInterest)} />
        <KV T={T} k="Yearly increase" v={row.yearlyIncrease !== null ? fmt(row.yearlyIncrease) : '—'} />
        <KV T={T} k="LTV" v={row.ltv !== null ? `${row.ltv.toFixed(1)}%` : '—'} />
      </div>
      <div style={{ ...card(T) }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Loan</div>
        <KV T={T} k="Original advance" v={fmt(m.original_advance)} />
        <KV T={T} k="Fees added to the loan" v={<>{fmt(m.fees_added_to_loan)}{m.fees_added_detail ? ` (${m.fees_added_detail})` : ''}{est('fees_added_to_loan')}</>} />
        <KV T={T} k="Fees paid upfront" v={fmt(m.fees_paid_upfront)} />
        <KV T={T} k="Broker" v={m.broker_name ? `${m.broker_name}${Number(m.broker_fee) ? `, ${fmt(m.broker_fee)}` : ''}` : (Number(m.broker_fee) ? fmt(m.broker_fee) : '—')} />
        <KV T={T} k="Term" v={m.term_start || m.term_end ? `${fmtDate(m.term_start)} to ${fmtDate(m.term_end)}` : '—'} />
        {m.notes && <div style={{ fontSize: 12, color: T.muted, marginTop: 8, whiteSpace: 'pre-wrap' }}>{m.notes}</div>}
      </div>

      <div style={{ ...card(T), padding: 0, overflowX: 'auto' }}>
        <div style={{ padding: '12px 14px', fontWeight: 700 }}>Early repayment charges{est('erc_schedule')}</div>
        {bands.length ? <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>From</th><th style={th}>To</th><th style={{ ...th, textAlign: 'right' }}>Charge</th><th style={{ ...th, textAlign: 'right' }}>On today's balance</th></tr></thead>
          <tbody>{bands.map((b, i) => {
            const now = (!b.from || b.from <= today) && today <= b.to
            return <tr key={i} style={{ background: now ? T.gold + '14' : undefined }}>
              <td style={td}>{b.from ? fmtDate(b.from) : 'Start'}</td><td style={td}>{fmtDate(b.to)}</td>
              <td style={{ ...td, textAlign: 'right', fontWeight: now ? 700 : 400 }}>{b.percent}%</td>
              <td style={{ ...td, textAlign: 'right' }}>{row.balance !== null ? fmt(row.balance * b.percent / 100) : '—'}</td>
            </tr>
          })}</tbody>
        </table> : <div style={{ padding: '0 14px 14px', ...helpText(T) }}>No ERC schedule recorded.</div>}
      </div>

      <div style={{ ...card(T) }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Secured on</div>
        {row.propertyIds.map(id => {
          const p = propById.get(id)
          const share = (m.mortgage_product_properties || []).find(l => l.property_id === id)?.apportionment_pct
          return <div key={id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0', borderTop: `1px solid ${T.border}` }}>
            {p ? <button onClick={() => openDetail?.(p)} style={{ background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, textAlign: 'left' }}>{p.name || p.address}</button> : <span>Unknown property</span>}
            <span style={{ fontFamily: mono, fontSize: 12, color: T.muted }}>{share ? `${share}%` : row.propertyIds.length > 1 ? 'equal share' : ''}</span>
          </div>
        })}
      </div>

      <div style={{ ...card(T), gridColumn: isMobile ? undefined : '1 / -1' }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Documents</div>
        {(m.mortgage_product_documents || []).length === 0 && <div style={{ ...helpText(T), marginBottom: 8 }}>No offer or statements yet.</div>}
        {(m.mortgage_product_documents || []).map(d => <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderTop: `1px solid ${T.border}`, fontSize: 13 }}>
          <span style={{ fontFamily: mono, fontSize: 11, color: T.muted, minWidth: 90 }}>{DOCUMENT_KINDS.find(k => k.value === d.kind)?.label || d.kind}</span>
          <button onClick={() => openDoc(d)} style={{ flex: 1, background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', textAlign: 'left', fontFamily: SANS, fontSize: FS.sm }}>
            {d.label || d.url || 'Document'}{d.url ? ' ↗' : ''}
          </button>
          {d.document_date && <span style={{ fontFamily: mono, fontSize: 11, color: T.muted }}>{fmtDate(d.document_date)}</span>}
          {canEdit && <Button variant="secondary" size="sm" onClick={() => removeDoc(d)} aria-label="Remove document"><Icon name="x" size={12} /></Button>}
        </div>)}
        {canEdit && <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12, marginTop: 10 }}>
          <div>
            <div style={fieldLabel(T)}>Upload and store (recommended)</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <select style={{ ...inp(T), width: 150 }} value={uploadKind} onChange={e => setUploadKind(e.target.value)} aria-label="Document type">
                {DOCUMENT_KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
              <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" disabled={docBusy} onChange={e => upload(e.target.files?.[0])} style={{ fontSize: 12 }} />
            </div>
          </div>
          <div>
            <div style={fieldLabel(T)}>Or link to it (e.g. Google Drive)</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input style={{ ...inp(T), flex: 2, minWidth: 160 }} placeholder="https://…" value={link.url} onChange={e => setLink(l => ({ ...l, url: e.target.value }))} />
              <input style={{ ...inp(T), flex: 1, minWidth: 100 }} placeholder="Label" value={link.label} onChange={e => setLink(l => ({ ...l, label: e.target.value }))} />
              <Button variant="secondary" size="sm" onClick={addLink} disabled={docBusy || !link.url}>Add link</Button>
            </div>
          </div>
        </div>}
      </div>

      <div style={{ ...card(T), gridColumn: isMobile ? undefined : '1 / -1', padding: 0, overflowX: 'auto' }}>
        <div style={{ padding: '12px 14px', fontWeight: 700 }}>Product history</div>
        {(m.mortgage_product_history || []).length ? <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Ended', 'Lender', 'Rate', 'Type', 'Fixed until', 'Reverted to', 'Monthly', 'Balance'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{m.mortgage_product_history.map(h => <tr key={h.id}>
            <td style={td}>{fmtDate(h.ended_on)}</td><td style={td}>{h.lender || '—'}</td><td style={td}>{pct(h.rate)} {rateTypeLabel(h.rate_type).toLowerCase()}</td>
            <td style={td}>{repaymentLabel(h.repayment_type)}</td><td style={td}>{fmtDate(h.fixed_until)}</td><td style={td}>{h.reversion_basis || '—'}</td>
            <td style={td}>{fmtP(h.monthly_payment)}</td><td style={td}>{fmt(h.balance)}</td>
          </tr>)}</tbody>
        </table> : <div style={{ padding: '0 14px 14px', ...helpText(T) }}>No earlier products. Use "New product / rate switch" when this loan is remortgaged, so the old terms are kept here.</div>}
      </div>
    </div>
  </div>
}

// ── CSV import ──────────────────────────────────────────────────────────────
function ImportView({ companies, editableCompanies, properties, products, onImport, onCancel, T }) {
  const [companyId, setCompanyId] = useState(editableCompanies.length === 1 ? editableCompanies[0].id : '')
  const [drafts, setDrafts] = useState(null)
  const [busy, setBusy] = useState(false)
  const ist = inp(T)
  const th = thStyle(T), td = tdStyle(T)

  async function readFile(file) {
    if (!file) return
    const text = await file.text()
    const { rows } = parseCsv(text)
    const normalised = rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), v])))
    setDrafts(importDraftsFromRows(normalised, { properties, companyId }))
  }
  const template = () => downloadCsv('mortgage-products-template.csv', [IMPORT_COLUMNS, [
    '5 Jubilee Road; 7 Jubilee Road', 'Fleet', '', '114790.73', '2026-03-31', 'interest_only', 'fixed', '3.49', '2027-09-30',
    'Bank Rate + 3.00%', 'bank_rate', '3', '2023-09-30:5; 2024-09-30:4; 2025-09-30:3; 2026-09-30:2; 2027-09-30:1',
    '', '', '', '', '', '', '2022-09-30', '', '333.83', 'fixed_until', '',
  ]])
  const ok = (drafts || []).filter(d => !d.errors.length)
  const conflictsCount = ok.reduce((s, d) => s + unitConflicts(d.links.map(l => l.property_id), products).length, 0)

  return <div style={{ ...card(T), display: 'grid', gap: 14 }}>
    <div style={{ fontSize: 16, fontWeight: 700 }}>Import mortgages from a spreadsheet</div>
    <div style={{ ...helpText(T) }}>
      One row per loan. Name the properties it covers in the <b>properties</b> column, separated by ";". Rates as percentages (4.59).
      ERC bands as end-date:percent separated by ";". Dates as yyyy-mm-dd or dd/mm/yyyy. Put field names in <b>unconfirmed_fields</b> for anything that is an estimate.
      {' '}<button onClick={template} style={{ background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm }}>Download a template</button>
    </div>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <Field label="Company" T={T}>
        <select style={{ ...ist, minWidth: 220 }} value={companyId} onChange={e => { setCompanyId(e.target.value); setDrafts(null) }}>
          <option value="">Choose a company</option>
          {editableCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <input type="file" accept=".csv,text/csv" disabled={!companyId} onChange={e => readFile(e.target.files?.[0])} />
    </div>
    {drafts && <>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Row', 'Properties', 'Lender', 'Balance', 'Rate', 'Fixed until', 'Monthly', 'Problems'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{drafts.map(d => <tr key={d.row}>
            <td style={td}>{d.row}</td><td style={{ ...td, fontFamily: SANS }}>{d.links.map(l => l.name).join(', ') || '—'}</td>
            <td style={td}>{d.product.lender || '—'}</td><td style={td}>{fmtP(d.product.current_balance)}</td><td style={td}>{pct(d.product.initial_rate)}</td>
            <td style={td}>{fmtDate(d.product.fixed_until)}</td><td style={td}>{fmtP(d.product.monthly_payment)}</td>
            <td style={{ ...td, fontFamily: SANS, color: d.errors.length ? T.red : T.green }}>{d.errors.length ? d.errors.join('; ') : 'OK'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {conflictsCount > 0 && <div style={{ ...helpText(T), color: T.amber }}>Some of these units already have a loan recorded. Importing replaces those loans (or moves the units off them), so no debt is counted twice.</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" disabled={!ok.length || busy} onClick={async () => { setBusy(true); await onImport(ok); setBusy(false) }}>
          {busy ? 'Importing…' : `Import ${ok.length} loan${ok.length === 1 ? '' : 's'}`}{drafts.length > ok.length ? ` (skip ${drafts.length - ok.length})` : ''}
        </Button>
      </div>
    </>}
    {!drafts && <div><Button variant="secondary" size="sm" onClick={onCancel}>Back</Button></div>}
    <span hidden>{companies.length}</span>
  </div>
}

// ── Index rates ─────────────────────────────────────────────────────────────
function RatesView({ indices, editableCompanies, onSaved, onCancel, showToast, T }) {
  const [form, setForm] = useState({ company_id: editableCompanies[0]?.id || '', key: '', label: '', rate: '', as_of: isoToday() })
  const ist = inp(T), th = thStyle(T), td = tdStyle(T)
  async function save(row) {
    try {
      const key = (row.key || row.label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
      if (!key || !row.label.trim()) throw new Error('Give the rate a name.')
      const rate = fromPct(row.rate)
      if (rate === null || rate < 0 || rate >= 1) throw new Error('Enter the rate as a percentage, e.g. 4.00.')
      await api.saveMortgageRateIndex({ ...row, key, label: row.label.trim(), rate })
      showToast?.('Rate saved'); onSaved()
      setForm(f => ({ ...f, key: '', label: '', rate: '' }))
    } catch (e) { showToast?.(e.message, 'error') }
  }
  return <div style={{ ...card(T), display: 'grid', gap: 14 }}>
    <div style={{ fontSize: 16, fontWeight: 700 }}>Index rates</div>
    <div style={{ ...helpText(T) }}>
      The rates loans revert to: Bank Rate, each lender's SVR. Keep them up to date by hand; every estimate after a fix uses them and shows the date they were last set.
      A company's own figure is used ahead of a shared one.
    </div>
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr>{['Rate', 'Value', 'As of', 'Applies to', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
      <tbody>{indices.map(i => <tr key={i.id}>
        <td style={{ ...td, fontFamily: SANS }}>{i.label} <span style={{ color: T.faint }}>({i.key})</span></td>
        <td style={td}>{pct(i.rate)}</td><td style={td}>{fmtDate(i.as_of)}</td>
        <td style={{ ...td, fontFamily: SANS }}>{i.company_id ? (editableCompanies.find(c => c.id === i.company_id)?.name || 'Your company') : 'Everyone (shared)'}</td>
        <td style={td}>{i.company_id && editableCompanies.some(c => c.id === i.company_id) &&
          <Button variant="secondary" size="sm" onClick={() => setForm({ ...i, rate: toPct(i.rate), as_of: isoToday() })}>Update</Button>}</td>
      </tr>)}</tbody>
    </table>
    {editableCompanies.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <Field label="Company" T={T}>
        <select style={ist} value={form.company_id} onChange={e => setForm(f => ({ ...f, company_id: e.target.value }))} disabled={!!form.id}>
          {editableCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="Name" T={T}><input style={ist} value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} placeholder="e.g. Paragon SVR" disabled={!!form.id} /></Field>
      <Field label="Rate" T={T}><MoneyInput suffix="%" style={{ ...ist, width: 110 }} value={form.rate} onChange={v => setForm(f => ({ ...f, rate: v }))} /></Field>
      <Field label="As of" T={T}><input type="date" style={ist} value={form.as_of} onChange={e => setForm(f => ({ ...f, as_of: e.target.value }))} /></Field>
      <Button variant="primary" size="sm" onClick={() => save(form)}>{form.id ? 'Save rate' : 'Add rate'}</Button>
      {form.id && <Button variant="secondary" size="sm" onClick={() => setForm({ company_id: editableCompanies[0]?.id || '', key: '', label: '', rate: '', as_of: isoToday() })}>Cancel</Button>}
    </div>}
    <div><Button variant="secondary" size="sm" onClick={onCancel}>Back</Button></div>
  </div>
}

// ── Page ────────────────────────────────────────────────────────────────────
function parseHash() {
  const parts = window.location.hash.replace(/^#\/?/, '').split(/[/?]/).filter(Boolean)
  if (parts[0] !== 'mortgages') return null
  if (['new', 'import', 'rates'].includes(parts[1])) return { mode: parts[1] }
  if (parts[1]) return { mode: parts[2] === 'edit' ? 'edit' : parts[2] === 'switch' ? 'switch' : 'view', id: parts[1] }
  return { mode: 'list' }
}

export default function MortgagesPage({ companies = [], properties = [], mortgages, permissionsMap, devModeActive = false, showToast, openDetail }) {
  const { T } = useTheme()
  const isMobile = useIsMobile(769)
  const confirmDialog = useConfirm()
  const { products = [], indices = [], status = 'loading', reload, afterWrite } = mortgages || {}
  const canEditFor = useCallback(companyId => devModeActive
    || canDo(permissionsMap, companyId, 'edit_financial')
    || canDo(permissionsMap, companyId, 'edit_properties'), [permissionsMap, devModeActive])
  const editableCompanies = useMemo(() => companies.filter(c => canEditFor(c.id)), [companies, canEditFor])

  const initial = parseHash() || { mode: 'list' }
  const [mode, setMode] = useState(initial.mode)
  const [selectedId, setSelectedId] = useState(initial.id || null)
  const [coFilter, setCoFilter] = usePersistedCompanyFilter('properly.mortgages.company', companies)
  const [showRedeemed, setShowRedeemed] = useState(false)

  useEffect(() => {
    const target = ['new', 'import', 'rates'].includes(mode) ? `#/mortgages/${mode}`
      : selectedId && mode === 'view' ? `#/mortgages/${selectedId}`
      : selectedId && (mode === 'edit' || mode === 'switch') ? `#/mortgages/${selectedId}/${mode}` : '#/mortgages'
    if (window.location.hash !== target) window.location.hash = target
  }, [mode, selectedId])
  useEffect(() => {
    const onHash = () => { const h = parseHash(); if (!h) return; setMode(h.mode); setSelectedId(h.id || null) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const coById = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies])
  const propById = useMemo(() => new Map(properties.map(p => [p.id, p])), [properties])
  const filtered = useMemo(() => products.filter(m => inCompanySelection(coFilter, m.company_id)), [products, coFilter])
  const model = useMemo(() => buildMortgageProductRows(filtered, properties, { indices }), [filtered, properties, indices])
  const redeemed = useMemo(() => filtered.filter(m => m.status === 'redeemed'), [filtered])
  const selected = selectedId ? products.find(m => m.id === selectedId) : null
  const selectedRow = useMemo(() => selected && buildMortgageProductRows([{ ...selected, status: 'active' }], properties, { indices }).rows[0], [selected, properties, indices])
  const next = model.rows.find(r => r.fixedUntil && r.fixedUntil >= isoToday())

  const run = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) showToast?.(okMsg); return r ?? true }
    catch (e) { console.error(e); showToast?.(e.message || 'Something went wrong', 'error'); return null }
  }

  async function handleCreate(fields, links, conflicts) {
    const created = await run(async () => {
      const c = await api.createMortgageProduct(fields, links)
      await api.resolveMortgageUnitConflicts(conflicts)
      return c
    }, 'Mortgage added')
    if (created) { await afterWrite?.([...links.map(l => l.property_id), ...conflicts.flatMap(c => c.moving)]); setSelectedId(created.id); setMode('view') }
    return !!created
  }
  async function handleUpdate(fields, links, conflicts) {
    const before = (selected.mortgage_product_properties || []).map(l => l.property_id)
    const ok = await run(async () => {
      await api.setMortgageProductUnits(selected.id, links)
      await api.updateMortgageProduct(selected.id, fields)
      await api.resolveMortgageUnitConflicts(conflicts)
      return true
    }, 'Mortgage updated')
    if (ok) { await afterWrite?.([...before, ...links.map(l => l.property_id)]); setMode('view') }
    return !!ok
  }
  async function handleSwitch(fields, links, conflicts) {
    const ok = await run(async () => {
      await api.setMortgageProductUnits(selected.id, links)
      await api.switchMortgageProduct(selected, fields, { endedOn: fields.term_start || isoToday() })
      await api.resolveMortgageUnitConflicts(conflicts)
      return true
    }, 'New product recorded; the old one is in the history')
    if (ok) { await afterWrite?.(links.map(l => l.property_id)); setMode('view') }
    return !!ok
  }
  async function handleRedeem() {
    if (!await confirmDialog({ title: 'Mark this loan redeemed?', body: `${selectedRow?.label}. It leaves the tracker totals and alerts. The property records keep their last mortgage figures until you edit them.`, confirmLabel: 'Mark redeemed' })) return
    const ok = await run(() => api.updateMortgageProduct(selected.id, { status: 'redeemed' }), 'Marked redeemed')
    if (ok) await afterWrite?.([])
  }
  async function handleDelete() {
    if (!await confirmDialog({ title: 'Delete this mortgage?', body: `${selectedRow?.label}, ${selected.lender || ''}. It moves out of the tracker; the property records keep their last mortgage figures. Nothing at the lender changes.`, confirmLabel: 'Delete', destructive: true })) return
    const ok = await run(() => api.deleteMortgageProduct(selected.id), 'Mortgage deleted')
    if (ok) { await afterWrite?.([]); setSelectedId(null); setMode('list') }
  }
  async function handleImport(drafts) {
    let done = 0
    const touched = []
    let current = products
    for (const d of drafts) {
      const conflicts = unitConflicts(d.links.map(l => l.property_id), current)
      const ok = await run(async () => {
        const c = await api.createMortgageProduct(d.product, d.links)
        await api.resolveMortgageUnitConflicts(conflicts)
        return c
      })
      if (ok) {
        done++
        touched.push(...d.links.map(l => l.property_id), ...conflicts.flatMap(c => c.moving))
        const retired = new Set(conflicts.filter(c => c.retire).map(c => c.product.id))
        current = [...current.filter(m => !retired.has(m.id)), ok]
      }
    }
    showToast?.(`Imported ${done} of ${drafts.length} loan${drafts.length === 1 ? '' : 's'}`)
    await afterWrite?.(touched)
    setMode('list')
  }

  const exportCsv = () => {
    downloadCsv(`mortgages-${isoToday()}.csv`, [
      ['Property', 'Company', 'Lender', 'Account', 'Balance', 'Balance as of', 'Rate %', 'Rate type', 'Repayment', 'Fixed until', 'Months left', 'Status',
        'ERC today %', 'ERC today £', 'Reverts to', 'Est. rate after fix %', 'Est. payment after fix', 'Fees added', 'Monthly', 'Yearly', 'LTV %', 'Unconfirmed'],
      ...model.rows.map(r => [r.label, coById.get(r.m.company_id)?.name || '', r.lender, r.account, r.balance ?? '', r.balanceAsOf || '',
        r.rate !== null ? +(r.rate * 100).toFixed(3) : '', rateTypeLabel(r.rateType), repaymentLabel(r.repaymentType), r.fixedUntil || '', r.monthsLeft ?? '', r.status.label,
        r.erc ? r.erc.percent : '', r.erc?.amount ?? '', r.revertsTo, r.reversionRate !== null ? +(r.reversionRate * 100).toFixed(3) : '', r.paymentAfter ?? '',
        r.feesAdded, r.monthly ?? '', r.yearly ?? '', r.ltv !== null ? r.ltv.toFixed(1) : '', r.unconfirmed.join('; ')]),
      ['Total', '', '', '', model.totals.balance, '', '', '', '', '', '', '', '', '', '', '', model.totals.paymentAfter, model.totals.feesAdded, model.totals.monthly, model.totals.yearly, '', ''],
    ])
  }

  const pageHead = <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
    <div>
      <h1 style={{ fontSize: isMobile ? 20 : 26, fontWeight: 700, letterSpacing: '-0.03em', marginBottom: 4 }}>Mortgages</h1>
      <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, lineHeight: 1.6 }}>
        {model.rows.length} loan{model.rows.length === 1 ? '' : 's'} · {fmt(model.totals.balance)} owed · {fmt(model.totals.monthly)} a month
      </div>
    </div>
    {mode === 'list' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <Button variant="secondary" size="sm" onClick={() => setMode('rates')}>Index rates</Button>
      {model.rows.length > 0 && <Button variant="secondary" size="sm" onClick={exportCsv}><Icon name="download" size={13} /> Export CSV</Button>}
      {editableCompanies.length > 0 && <Button variant="secondary" size="sm" onClick={() => setMode('import')}><Icon name="upload" size={13} /> Import CSV</Button>}
      {editableCompanies.length > 0 && <Button variant="primary" size="sm" onClick={() => setMode('new')}><Icon name="plus" size={13} /> New mortgage</Button>}
    </div>}
  </div>

  if (status === 'error') return <div className="fade">{pageHead}
    <div role="alert" style={{ ...card(T), color: T.red, fontFamily: SANS, fontSize: FS.sm, display: 'flex', gap: 12, alignItems: 'center' }}>
      Couldn't load mortgages. <Button variant="secondary" size="sm" onClick={reload}>Retry</Button>
    </div>
  </div>
  if (mode === 'new') return <div className="fade">{pageHead}
    <ProductForm title="New mortgage" saveLabel="Add mortgage" products={products} properties={properties} indices={indices} editableCompanies={editableCompanies} onSave={handleCreate} onCancel={() => setMode('list')} T={T} isMobile={isMobile} />
  </div>
  if (mode === 'import') return <div className="fade">{pageHead}
    <ImportView companies={companies} editableCompanies={editableCompanies} properties={properties} products={products} onImport={handleImport} onCancel={() => setMode('list')} T={T} />
  </div>
  if (mode === 'rates') return <div className="fade">{pageHead}
    <RatesView indices={indices} editableCompanies={editableCompanies} onSaved={reload} onCancel={() => setMode('list')} showToast={showToast} T={T} />
  </div>
  if (selectedId && !selected) return <div className="fade">{pageHead}<div style={{ ...card(T), textAlign: 'center', color: T.muted, fontFamily: SANS, fontSize: FS.sm }}>
    {status === 'loading' ? 'Loading…' : <>That mortgage was not found. <Button variant="secondary" size="sm" onClick={() => { setSelectedId(null); setMode('list') }}>All mortgages</Button></>}
  </div></div>
  if (mode === 'edit' && selected) return <div className="fade">{pageHead}
    <ProductForm initial={selected} title="Edit mortgage" saveLabel="Save changes" products={products} properties={properties} indices={indices} editableCompanies={companies.filter(c => c.id === selected.company_id)} onSave={handleUpdate} onCancel={() => setMode('view')} T={T} isMobile={isMobile} />
  </div>
  if (mode === 'switch' && selected) return <div className="fade">{pageHead}
    <ProductForm initial={{ ...selected, initial_rate: null, fixed_until: '', erc_schedule: [], monthly_payment: null, reversion_basis: selected.reversion_basis, term_start: isoToday(), unconfirmed_fields: [], balance_as_of: isoToday() }}
      title={`New product on ${selectedRow?.label}`} saveLabel="Save new product" products={products} properties={properties} indices={indices}
      editableCompanies={companies.filter(c => c.id === selected.company_id)} onSave={handleSwitch} onCancel={() => setMode('view')} T={T} isMobile={isMobile} />
  </div>
  if (selected && selectedRow) return <div>{pageHead}
    <ProductDetail row={selectedRow} product={selected} company={coById.get(selected.company_id)} propById={propById} canEdit={canEditFor(selected.company_id)}
      onBack={() => { setSelectedId(null); setMode('list') }} onEdit={() => setMode('edit')} onSwitch={() => setMode('switch')} onRedeem={handleRedeem} onDelete={handleDelete}
      onDocsChanged={reload} openDetail={openDetail} showToast={showToast} T={T} isMobile={isMobile} />
  </div>

  const th = thStyle(T), td = tdStyle(T)
  const cols = isMobile
    ? ['Property', 'Fixed until', 'Monthly']
    : ['Property', 'Lender', 'Balance', 'Rate', 'Type', 'Fixed until', 'Months left', 'ERC today', 'Reverts to', 'Est. after fix', 'Monthly']
  const right = new Set(['Balance', 'Rate', 'Months left', 'ERC today', 'Est. after fix', 'Monthly'])
  return <div className="fade">
    {pageHead}
    <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T} style={{ marginBottom: 14 }} />
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 10, marginBottom: 16 }}>
      <Stat T={T} isMobile={isMobile} label="Owed" value={fmt(model.totals.balance)} color={T.gold} sub={`${model.rows.length} loan${model.rows.length === 1 ? '' : 's'}`} />
      <Stat T={T} isMobile={isMobile} label="Monthly" value={fmt(model.totals.monthly)} sub={model.totals.missingPayment ? `${model.totals.missingPayment} payment${model.totals.missingPayment === 1 ? '' : 's'} not recorded` : `${fmt(model.totals.yearly)} a year`} />
      <Stat T={T} isMobile={isMobile} label="Next fix ends" value={next ? fmtDate(next.fixedUntil) : '—'} sub={next ? next.label : null} color={next ? { green: T.green, amber: T.amber, red: T.red }[next.status.key] : undefined} />
      <Stat T={T} isMobile={isMobile} label="Ending within 12 months" value={model.rows.filter(r => r.status.key === 'red' || r.status.key === 'amber').length} sub={model.totals.yearlyIncrease ? `${fmt(model.totals.yearlyIncrease)} a year more if all revert` : null} />
    </div>
    {status === 'loading' ? <SkeletonList count={4} />
      : model.rows.length === 0 ? <EmptyState icon="landmark" title="No mortgages recorded yet"
        body="Add each loan with its fixed-rate end date, so you're warned well before it ends."
        action={editableCompanies.length > 0 ? <Button variant="primary" onClick={() => setMode('new')}>New mortgage</Button> : null} />
      : <div style={{ ...card(T), padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{cols.map(c => <th key={c} style={{ ...th, textAlign: right.has(c) ? 'right' : 'left' }}>{c}</th>)}</tr></thead>
          <tbody>{model.rows.map(r => {
            const u = k => r.unconfirmed.includes(k)
            return <tr key={r.id} {...{ role: 'link', tabIndex: 0 }} onClick={() => { setSelectedId(r.id); setMode('view') }}
              onKeyDown={e => { if (e.key === 'Enter') { setSelectedId(r.id); setMode('view') } }} style={{ cursor: 'pointer' }}>
              <td style={{ ...td, fontFamily: SANS, fontSize: 13 }}>{r.label}{r.m.source === 'Backfilled from the property record' && <span style={{ color: T.faint, fontSize: 11 }}> · needs details</span>}</td>
              {!isMobile && <td style={td}>{r.lender || '—'}<Estimate on={u('lender')} T={T} /></td>}
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{fmt(r.balance)}<Estimate on={u('current_balance')} T={T} />{r.balanceAsOf && <div style={{ fontSize: 10, color: T.faint }}>{fmtDate(r.balanceAsOf)}</div>}</td>}
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{pct(r.rate)}<Estimate on={u('initial_rate')} T={T} /></td>}
              {!isMobile && <td style={td}>{rateTypeLabel(r.rateType)}<div style={{ fontSize: 10, color: T.faint }}>{repaymentLabel(r.repaymentType)}</div></td>}
              <td style={td}><FixStatusPill status={r.status}>{r.fixedUntil ? fmtDate(r.fixedUntil) : r.status.label}</FixStatusPill><Estimate on={u('fixed_until')} T={T} /></td>
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{r.monthsLeft !== null && r.monthsLeft >= 0 ? r.monthsLeft : '—'}</td>}
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{r.erc ? `${r.erc.percent}%` : '—'}</td>}
              {!isMobile && <td style={{ ...td, fontFamily: SANS }}>{r.revertsTo || '—'}</td>}
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{r.paymentAfter !== null ? fmtP(r.paymentAfter) : '—'}</td>}
              <td style={{ ...td, textAlign: 'right' }}>{fmtP(r.monthly)}<Estimate on={u('monthly_payment')} T={T} /></td>
            </tr>
          })}</tbody>
        </table>
      </div>}
    {redeemed.length > 0 && <div style={{ marginTop: 12 }}>
      <Button variant="secondary" size="sm" onClick={() => setShowRedeemed(s => !s)}>{showRedeemed ? 'Hide' : 'Show'} {redeemed.length} redeemed</Button>
      {showRedeemed && <div style={{ ...card(T), marginTop: 8 }}>{redeemed.map(m => <div key={m.id} style={{ padding: '4px 0' }}>
        <button onClick={() => { setSelectedId(m.id); setMode('view') }} style={{ background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm }}>{productLabel(m, propById)}</button> <span style={{ color: T.muted, fontSize: 12 }}>{m.lender}</span>
      </div>)}</div>}
    </div>}
  </div>
}
