// External Loans — money lent into a company from outside the mortgage book
// (private lenders, directors, family, bridging).
//
// Record who it is from, how much, when it came in, the term and the rate;
// the page works out the monthly payment and the full schedule, and each
// month is ticked off once it has been paid. A tick records a payment that
// already happened; nothing here moves money. All arithmetic lives in
// lib/externalLoans.js (pure, tested); this file is layout and forms.
//
// URL: #/loans | #/loans/new | #/loans/<id>
import CompanyFilter from './app/CompanyFilter'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { MONO, SANS, card as cardStyle, inp, monoLabel, fieldLabel, helpText, statusPill, FS } from '../lib/styles'
import { Icon } from '../lib/icons'
import * as api from '../lib/api'
import { useTheme } from '../lib/ThemeContext'
import { useIsMobile } from '../lib/useWindowSize'
import { useConfirm } from '../lib/ConfirmContext'
import { canDo } from '../lib/permissions'
import MoneyInput from '../lib/MoneyInput'
import {
  REPAYMENT_TYPES, LENDER_TYPES, monthlyPayment, buildSchedule, loanStatus,
  summariseLoans, upcomingPayments, validateLoan, firstPaymentDate, todayISO,
} from '../lib/externalLoans'
import { pressable } from '../lib/pressable'
import { Skeleton, SkeletonList } from '../lib/Skeleton'
import { EmptyState, Button } from './ui'
import { usePersistedCompanyFilter, inCompanySelection, soleCompany } from '../lib/companyFilter'
import { useClosedGroups } from '../lib/navGroups'
import { downloadCsv } from '../lib/csv'
import { groupLoansByCompany, loanTotals, buildLoanCsvRows } from '../lib/loanListView'

const mono = MONO
const fmt = n => '£' + Math.round(Number(n) || 0).toLocaleString('en-GB')
// Minimum touch target for the tick-off boxes (WCAG 2.5.5).
const TICK_TARGET = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44, cursor: 'pointer' }
const fmtP = n => '£' + (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDate = d => d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const typeLabel = v => REPAYMENT_TYPES.find(t => t.value === v)?.short || v
const lenderTypeLabel = v => LENDER_TYPES.find(t => t.value === v)?.label || v
const termLabel = m => {
  const n = Number(m) || 0
  if (n && n % 12 === 0) return `${n / 12} yr${n === 12 ? '' : 's'}`
  return `${n} mo`
}

// Shared house recipes (lib/styles + the .btn classes in App.jsx), so this
// page reads like Compliance, Short-Term Let Income and Reports.
const inputStyle = T => inp(T)
// The form offers two ways to repay. Rolled-up stays in the engine but only
// appears here when editing a loan that already uses it.
const REPAYMENT_CHOICES = [
  { value: 'repayment',     title: 'Capital + interest', sub: 'Cleared by the last payment' },
  { value: 'interest_only', title: 'Interest only',      sub: 'Capital repaid at the end' },
  { value: 'rolled_up',     title: 'Rolled up',          sub: 'All repaid at the end' },
]
const card = T => cardStyle(T)
const thStyle = T => ({ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em', textAlign: 'left', padding: '8px 10px', borderBottom: `1px solid ${T.border}`, whiteSpace: 'nowrap', fontWeight: 400 })
const tdStyle = T => ({ fontFamily: mono, fontSize: 12, color: T.text, padding: '9px 10px', borderBottom: `1px solid ${T.border}`, verticalAlign: 'middle', fontVariantNumeric: 'tabular-nums' })

function CoChip({ company, T }) {
  if (!company) return null
  const col = company.color || T.gold
  return <span style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 700, padding: '2px 8px', borderRadius: 4, background: col + '22', color: col, whiteSpace: 'nowrap' }}>{company.abbr || company.name}</span>
}

// Status pills use the redesign's semantic palette (always with a label).
function StatusChip({ status }) {
  const { darkMode } = useTheme()
  const [label, key] = { active: ['Running', 'ok'], overdue: ['Overdue', 'bad'], repaid: ['Repaid', 'void'] }[status] || ['-', 'void']
  return <span style={{ ...statusPill(key, darkMode), fontSize: FS.xs, padding: '2px 9px' }}>{label}</span>
}

// KPI tile, same recipe as the Short-Term Let Income page.
function Stat({ label, value, color, sub, T, isMobile }) {
  return <div style={{ ...card(T), padding: isMobile ? '12px 14px' : '16px 18px', borderTop: color ? `3px solid ${color}` : undefined }}>
    <div style={{ ...monoLabel(T), marginBottom: 6 }}>{label}</div>
    <div style={{ fontFamily: mono, fontSize: isMobile ? 18 : 22, fontWeight: 700, color: color || T.text, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    {sub && <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.faint, marginTop: 4 }}>{sub}</div>}
  </div>
}

function Field({ label, hint, children, T }) {
  return <label style={{ display: 'block' }}>
    <span style={fieldLabel(T)}>{label}</span>
    {children}
    {hint && <div style={{ ...helpText(T), color: T.faint, marginTop: 4 }}>{hint}</div>}
  </label>
}

// ── Add / edit form, with the monthly payment worked out as you type ──────
// A function, not a constant: "today" must be worked out when the form opens,
// not once when the module loaded (a tab left open overnight showed yesterday).
const emptyLoan = () => ({ company_id: '', property_id: '', lender_name: '', lender_type: 'private', reference: '', principal: null,
  received_date: todayISO(), term_months: 12, annual_rate: null, repayment_type: 'repayment', first_payment_date: '', purpose: '', notes: '' })

function LoanForm({ initial, companies, properties, editableCompanies, onSave, onCancel, T, isMobile }) {
  const [f, setF] = useState(() => ({ ...emptyLoan(), company_id: editableCompanies.length === 1 ? editableCompanies[0].id : '', ...(initial || {}) }))
  const [termUnit, setTermUnit] = useState(() => (Number(initial?.term_months) || 12) % 12 === 0 ? 'years' : 'months')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setF(prev => ({ ...prev, [k]: v }))

  const termValue = termUnit === 'years' ? (Number(f.term_months) || 0) / 12 : f.term_months
  const setTerm = v => set('term_months', termUnit === 'years' ? Math.round((Number(v) || 0) * 12) : Math.round(Number(v) || 0))

  const draft = { ...f, principal: Number(f.principal) || 0, annual_rate: Number(f.annual_rate) || 0, first_payment_date: f.first_payment_date || null }
  const preview = useMemo(() => {
    const rows = buildSchedule(draft)
    const total = rows.reduce((s, r) => s + r.payment, 0)
    return { pay: monthlyPayment(draft), rows, total, interest: total - draft.principal }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.principal, draft.annual_rate, draft.term_months, draft.repayment_type, draft.received_date, draft.first_payment_date])

  const coProps = useMemo(() => properties.filter(p => p.company_id === f.company_id && p.status !== 'sold'), [properties, f.company_id])

  async function submit() {
    const err = validateLoan(draft)
    if (err) { setError(err); return }
    setError(null); setSaving(true)
    const ok = await onSave({ ...draft, lender_name: f.lender_name.trim(), property_id: f.property_id || null })
    setSaving(false)
    if (!ok) setError('Could not save. Check the details and try again.')
  }

  const grid = { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }
  const ist = inputStyle(T)
  return <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0,1.6fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }}>
    <div style={{ ...card(T), display: 'grid', gap: 14 }}>
      <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.01em' }}>{initial?.id ? 'Edit loan' : 'New external loan'}</div>
      <div style={grid}>
        <Field label="Who is it from" T={T}>
          <input style={ist} value={f.lender_name} onChange={e => set('lender_name', e.target.value)} placeholder="Lender name" autoFocus />
        </Field>
        <Field label="Type of lender" T={T}>
          <select style={ist} value={f.lender_type} onChange={e => set('lender_type', e.target.value)}>
            {LENDER_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Company receiving it" T={T}>
          <select style={ist} value={f.company_id} onChange={e => { set('company_id', e.target.value); set('property_id', '') }} disabled={!!initial?.id}>
            <option value="">Choose a company</option>
            {editableCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Property (optional)" hint="Secured on, or used for" T={T}>
          <select style={ist} value={f.property_id || ''} onChange={e => set('property_id', e.target.value)} disabled={!f.company_id}>
            <option value="">Not linked to a property</option>
            {coProps.map(p => <option key={p.id} value={p.id}>{p.name || p.address}</option>)}
          </select>
        </Field>
        <Field label="Amount borrowed" T={T}>
          <MoneyInput prefix="£" value={f.principal} onChange={v => set('principal', v)} style={ist} placeholder="0" />
        </Field>
        <Field label="Date the money came in" T={T}>
          <input type="date" style={ist} value={f.received_date || ''} onChange={e => set('received_date', e.target.value)} />
        </Field>
        <Field label="How long for" T={T}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type="number" min="1" step={termUnit === 'years' ? '0.5' : '1'} style={ist} value={termValue || ''} onChange={e => setTerm(e.target.value)} />
            <select style={{ ...ist, width: 110 }} value={termUnit} onChange={e => setTermUnit(e.target.value)}>
              <option value="months">months</option>
              <option value="years">years</option>
            </select>
          </div>
        </Field>
        <Field label="Interest rate (per year)" T={T}>
          <MoneyInput suffix="%" value={f.annual_rate} onChange={v => set('annual_rate', v)} style={ist} placeholder="0" />
        </Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="How it is repaid" T={T}>
            <div role="radiogroup" aria-label="How it is repaid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {REPAYMENT_CHOICES.filter(c => c.value !== 'rolled_up' || f.repayment_type === 'rolled_up').map(c => {
                const on = f.repayment_type === c.value
                const pay = monthlyPayment({ ...draft, repayment_type: c.value })
                return <button key={c.value} type="button" role="radio" aria-checked={on} onClick={() => set('repayment_type', c.value)}
                  style={{ textAlign: 'left', padding: '10px 12px', borderRadius: 6, cursor: 'pointer', background: on ? T.gold + '1f' : T.bg, border: `1.5px solid ${on ? T.gold : T.border}`, color: T.text }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{c.title}</div>
                  <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginTop: 2 }}>{c.sub}</div>
                  {c.value !== 'rolled_up' && <div style={{ fontFamily: mono, fontSize: 12, fontWeight: 700, color: on ? T.goldText : T.muted, marginTop: 6 }}>{pay > 0 ? `${fmtP(pay)} a month` : '—'}</div>}
                </button>
              })}
            </div>
          </Field>
        </div>
        <Field label={f.repayment_type === 'rolled_up' ? 'Repayment due' : 'First payment due'}
          hint={f.repayment_type === 'rolled_up' ? 'Defaults to the end of the term' : 'Defaults to one month after the money came in'} T={T}>
          <input type="date" style={ist} value={f.first_payment_date || ''} onChange={e => set('first_payment_date', e.target.value)} />
        </Field>
        <Field label="Reference (optional)" T={T}>
          <input style={ist} value={f.reference || ''} onChange={e => set('reference', e.target.value)} placeholder="Agreement or account ref" />
        </Field>
        <Field label="What it is for (optional)" T={T}>
          <input style={ist} value={f.purpose || ''} onChange={e => set('purpose', e.target.value)} placeholder="e.g. deposit on a purchase" />
        </Field>
      </div>
      <Field label="Notes" T={T}>
        <textarea style={{ ...ist, minHeight: 60, resize: 'vertical' }} value={f.notes || ''} onChange={e => set('notes', e.target.value)} />
      </Field>
      {error && <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.red }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={submit} disabled={saving}>{saving ? 'Saving…' : initial?.id ? 'Save changes' : 'Add loan'}</Button>
      </div>
    </div>

    <div style={{ ...card(T), position: isMobile ? 'static' : 'sticky', top: 16 }}>
      <div style={{ fontFamily: mono, fontSize: FS.xs, letterSpacing: '0.1em', textTransform: 'uppercase', color: T.muted }}>
        {f.repayment_type === 'rolled_up' ? 'Repaid in one payment' : 'Monthly payment'}
      </div>
      <div style={{ fontFamily: mono, fontSize: 30, fontWeight: 800, color: T.goldText, margin: '6px 0 12px', fontVariantNumeric: 'tabular-nums' }}>
        {f.repayment_type === 'rolled_up' ? fmtP(preview.total) : fmtP(preview.pay)}
      </div>
      {[
        ['Payments', preview.rows.length || '—'],
        ['First due', fmtDate(preview.rows[0]?.due_date || firstPaymentDate(draft))],
        ['Final due', fmtDate(preview.rows[preview.rows.length - 1]?.due_date)],
        f.repayment_type === 'interest_only' && preview.rows.length ? ['Final payment (incl. capital)', fmtP(preview.rows[preview.rows.length - 1].payment)] : null,
        ['Total interest', fmtP(Math.max(0, preview.interest))],
        ['Total to repay', fmtP(preview.total)],
      ].filter(Boolean).map(([k, v]) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontFamily: mono, fontSize: 12, padding: '6px 0', borderTop: `1px solid ${T.border}` }}>
        <span style={{ color: T.muted }}>{k}</span><span style={{ fontWeight: 700 }}>{v}</span>
      </div>)}
    </div>
  </div>
}

// ── One loan: facts + schedule with tick boxes ────────────────────────────
function ScheduleRow({ row, canEdit, onTick, onUntick, onUpdateTick, T, isMobile }) {
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(row.paid?.amount ?? row.payment)
  const [date, setDate] = useState(row.paid?.paid_date || '')
  const [busy, setBusy] = useState(false)
  const paid = !!row.paid
  const tone = paid ? T.green : row.overdue ? T.red : T.text
  const td = tdStyle(T)

  async function toggle() {
    if (!canEdit || busy) return
    setBusy(true)
    if (paid) await onUntick(row)
    else await onTick(row)
    setBusy(false)
  }
  async function saveEdit() {
    setBusy(true)
    const ok = await onUpdateTick(row, { amount: Number(amount) || 0, paid_date: date || row.paid.paid_date })
    setBusy(false)
    if (ok) setEditing(false)
  }

  return <tr style={{ background: row.overdue ? T.red + '0d' : 'transparent', opacity: paid ? 0.8 : 1 }}>
    <td style={{ ...td, width: 44, padding: 0 }}>
      {/* The label is the 44px tap target; the box stays 18px. */}
      <label style={{ ...TICK_TARGET, cursor: canEdit && !busy ? 'pointer' : 'default' }}>
        <input type="checkbox" checked={paid} onChange={toggle} disabled={!canEdit || busy}
          aria-label={paid ? `Untick payment ${row.period}` : `Tick off payment ${row.period} as paid`}
          style={{ width: 18, height: 18, margin: 0, cursor: canEdit ? 'pointer' : 'default', accentColor: T.green }} />
      </label>
    </td>
    <td style={{ ...td, color: T.muted }}>{row.period}</td>
    <td style={{ ...td, color: tone, fontWeight: row.overdue ? 700 : 400 }}>{fmtDate(row.due_date)}{row.overdue && <span style={{ fontSize: FS.xs, marginLeft: 6 }}>OVERDUE</span>}</td>
    <td style={{ ...td, fontWeight: 700, textAlign: 'right' }}>{fmtP(row.payment)}</td>
    {!isMobile && <td style={{ ...td, color: T.muted, textAlign: 'right' }}>{fmtP(row.interest)}</td>}
    {!isMobile && <td style={{ ...td, color: T.muted, textAlign: 'right' }}>{fmtP(row.principal)}</td>}
    {!isMobile && <td style={{ ...td, color: T.muted, textAlign: 'right' }}>{fmtP(row.balance)}</td>}
    <td style={{ ...td, minWidth: 150 }}>
      {paid && !editing && <span style={{ color: T.green }}>
        Paid {fmtDate(row.paid.paid_date)}{Math.abs(Number(row.paid.amount) - row.payment) > 0.005 && ` · ${fmtP(row.paid.amount)}`}
        {canEdit && <Button variant="secondary" size="sm" onClick={() => { setAmount(row.paid.amount); setDate(row.paid.paid_date); setEditing(true) }} style={{marginLeft: 6}}>Edit</Button>}
      </span>}
      {paid && editing && <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
        <MoneyInput prefix="£" value={amount} onChange={setAmount} style={{ ...inputStyle(T), width: 100, padding: '3px 6px' }} />
        <input type="date" value={date || ''} onChange={e => setDate(e.target.value)} style={{ ...inputStyle(T), width: 130, padding: '3px 6px' }} />
        <Button variant="primary" size="sm" onClick={saveEdit} disabled={busy}>Save</Button>
        <Button variant="ghost" size="sm" icon="x" aria-label="Close" onClick={() => setEditing(false)} />
      </div>}
    </td>
  </tr>
}

function LoanDetail({ loan, company, property, canEdit, onDownload, pdfBusy, onBack, onEdit, onDelete, onTick, onUntick, onUpdateTick, openDetail, T, isMobile }) {
  const s = useMemo(() => loanStatus(loan), [loan])
  const [showAll, setShowAll] = useState(false)
  // Long schedules: show everything up to the next unpaid row plus a year.
  const cutoff = s.nextDue ? s.nextDue.period + 11 : s.periods
  const rows = showAll ? s.rows : s.rows.filter(r => r.period <= cutoff || !r.paid && r.overdue)
  const th = thStyle(T)
  const pct = s.periods ? Math.round(s.paidCount / s.periods * 100) : 0

  return <div className="fade">
    <Button variant="secondary" size="sm" onClick={onBack} style={{marginBottom: 14}}><Icon name="chevron-left" size={13} /> All loans</Button>
    <div style={{ ...card(T), marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 700, letterSpacing: '-0.02em' }}>{loan.lender_name}</h2>
            <StatusChip status={s.status} T={T} />
            <CoChip company={company} T={T} />
          </div>
          <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginTop: 6 }}>
            {lenderTypeLabel(loan.lender_type)} · {fmt(loan.principal)} received {fmtDate(loan.received_date)} · {Number(loan.annual_rate) || 0}% · {termLabel(loan.term_months)} · {typeLabel(loan.repayment_type)}
            {loan.reference && ` · Ref ${loan.reference}`}
          </div>
          {property && <div style={{ fontFamily: mono, fontSize: 11, marginTop: 4 }}>
            Property: <button onClick={() => openDetail?.(property)} style={{ background: 'none', border: 'none', padding: 0, color: T.goldText, cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm }}>{property.name || property.address}</button>
          </div>}
          {loan.purpose && <div style={{ fontSize: 13, marginTop: 6 }}>{loan.purpose}</div>}
          {loan.notes && <div style={{ fontSize: 12, color: T.muted, marginTop: 4, whiteSpace: 'pre-wrap' }}>{loan.notes}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="primary" size="sm" onClick={onDownload} disabled={pdfBusy} title="Download a statement to send to the lender: loan terms, payments made and still to come">
            <Icon name="download" size={13} /> {pdfBusy ? 'Preparing PDF…' : 'Download PDF statement'}
          </Button>
          {canEdit && <Button variant="secondary" size="sm" onClick={onEdit}>Edit</Button>}
          {canEdit && <Button variant="danger" size="sm" onClick={onDelete}>Delete</Button>}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(5, 1fr)', gap: 10, marginTop: 14 }}>
        <Stat T={T} isMobile={isMobile} label={loan.repayment_type === 'rolled_up' ? 'Repaid at end' : 'Monthly payment'} value={fmtP(loan.repayment_type === 'rolled_up' ? s.totalRepayable : s.regularPayment)} color={T.gold} />
        <Stat T={T} isMobile={isMobile} label="Capital outstanding" value={fmt(s.outstanding)} />
        <Stat T={T} isMobile={isMobile} label="Paid so far" value={fmt(s.paidToDate)} color={T.green} sub={`${s.paidCount} of ${s.periods} payments`} />
        <Stat T={T} isMobile={isMobile} label="Total interest" value={fmt(s.totalInterest)} sub={`${fmt(s.totalRepayable)} to repay in all`} />
        <Stat T={T} isMobile={isMobile} label={s.overdueCount ? 'Overdue' : 'Next due'} value={s.overdueCount ? fmtP(s.overdueAmount) : s.nextDue ? fmtDate(s.nextDue.due_date) : 'Repaid'}
          color={s.overdueCount ? T.red : undefined} sub={s.overdueCount ? `${s.overdueCount} payment${s.overdueCount === 1 ? '' : 's'}` : s.nextDue ? fmtP(s.nextDue.payment) : null} />
      </div>
      <div style={{ height: 6, background: T.bg, borderRadius: 3, overflow: 'hidden', marginTop: 14, border: `1px solid ${T.border}` }}>
        <div style={{ width: `${pct}%`, height: '100%', background: T.green }} />
      </div>
    </div>

    <div style={{ ...card(T), padding: 0, overflowX: 'auto' }}>
      <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700 }}>Payment schedule</div>
        <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>{canEdit ? 'Tick a payment once it has been made' : 'View only'}</div>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>
          <th style={th}>Paid</th><th style={th}>#</th><th style={th}>Due</th><th style={{ ...th, textAlign: 'right' }}>Payment</th>
          {!isMobile && <><th style={{ ...th, textAlign: 'right' }}>Interest</th><th style={{ ...th, textAlign: 'right' }}>Capital</th><th style={{ ...th, textAlign: 'right' }}>Balance after</th></>}
          <th style={th}></th>
        </tr></thead>
        <tbody>{rows.map(r => <ScheduleRow key={r.period + ':' + (r.paid?.id || '')} row={r} canEdit={canEdit} onTick={onTick} onUntick={onUntick} onUpdateTick={onUpdateTick} T={T} isMobile={isMobile} />)}</tbody>
      </table>
      {rows.length < s.rows.length && <div style={{ padding: 12, textAlign: 'center' }}>
        <Button variant="secondary" size="sm" onClick={() => setShowAll(true)}>Show all {s.rows.length} payments</Button>
      </div>}
    </div>
  </div>
}

// ── Page ──────────────────────────────────────────────────────────────────
export default function ExternalLoansPage({ companies = [], companySettings = {}, properties = [], permissionsMap, devModeActive = false, showToast, openDetail }) {
  const { T } = useTheme()
  const isMobile = useIsMobile(769)
  const confirmDialog = useConfirm()
  const canEditFor = useCallback(companyId => devModeActive
    || canDo(permissionsMap, companyId, 'edit_financial')
    || canDo(permissionsMap, companyId, 'edit_properties'), [permissionsMap, devModeActive])
  const editableCompanies = useMemo(() => companies.filter(c => canEditFor(c.id)), [companies, canEditFor])

  const parseHash = () => {
    const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
    if (parts[0] !== 'loans') return null
    if (parts[1] === 'new') return { mode: 'new' }
    if (parts[1]) return { mode: 'view', id: parts[1] }
    return { mode: 'list' }
  }
  const initial = parseHash() || { mode: 'list' }
  const [mode, setMode] = useState(initial.mode)
  const [selectedId, setSelectedId] = useState(initial.id || null)
  const [loans, setLoans] = useState([])
  const [loading, setLoading] = useState(true)
  const [coFilter, setCoFilter] = usePersistedCompanyFilter('properly.loans.company', companies)
  const [closedCos, toggleCo, setClosedCos] = useClosedGroups('properly.loans.closedCompanies')
  const [showRepaid, setShowRepaid] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(null) // 'one' | 'all' | null

  // The PDF module (and jsPDF behind it) loads only when first used.
  async function downloadPdf(list, which = 'all') {
    setPdfBusy(which)
    try {
      const { exportLoansPdf } = await import('../lib/loanPdf')
      await exportLoansPdf({ loans: list, companies, companySettings, properties, companyId: soleCompany(coFilter) })
    } catch (e) {
      console.error('loan PDF failed', e)
      showToast?.('Could not create the PDF. ' + (e?.message || ''), 'error')
    }
    setPdfBusy(null)
  }

  useEffect(() => {
    let live = true
    api.fetchExternalLoans()
      .then(d => { if (live) setLoans(d) })
      .catch(e => { console.error(e); showToast?.('Could not load loans', 'error') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [showToast])

  useEffect(() => {
    const target = mode === 'new' ? '#/loans/new' : (mode === 'view' || mode === 'edit') && selectedId ? `#/loans/${selectedId}` : '#/loans'
    if (window.location.hash !== target) window.location.hash = target
  }, [mode, selectedId])
  useEffect(() => {
    const onHash = () => { const h = parseHash(); if (!h) return; setMode(h.mode); setSelectedId(h.id || null) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const coById = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies])
  const propById = useMemo(() => new Map(properties.map(p => [p.id, p])), [properties])
  const filtered = useMemo(() => loans.filter(l => inCompanySelection(coFilter, l.company_id)), [loans, coFilter])
  const summary = useMemo(() => summariseLoans(filtered), [filtered])
  const upcoming = useMemo(() => upcomingPayments(filtered, { limit: 8 }), [filtered])
  const withStatus = useMemo(() => filtered.map(l => ({ loan: l, s: loanStatus(l) })), [filtered])
  const listed = useMemo(() => {
    const order = { overdue: 0, active: 1, repaid: 2 }
    return withStatus.filter(x => showRepaid || x.s.status !== 'repaid')
      .sort((a, b) => (order[a.s.status] - order[b.s.status]) || String(a.s.nextDue?.due_date || '9999').localeCompare(String(b.s.nextDue?.due_date || '9999')))
  }, [withStatus, showRepaid])
  const repaidCount = withStatus.filter(x => x.s.status === 'repaid').length
  // Company sections with subtotals; the totals row sums the rows on screen.
  const groups = useMemo(() => groupLoansByCompany(listed, companies), [listed, companies])
  const listTotals = useMemo(() => loanTotals(listed), [listed])
  const grouped = groups.length > 1
  const groupIds = groups.map(g => g.company?.id || 'none')
  const anyGroupOpen = groupIds.some(id => !closedCos.includes(id))
  // Like the PDF, the CSV carries every loan for the company filter,
  // repaid ones included (they are marked in the Status column).
  const exportCsv = () => {
    const order = { overdue: 0, active: 1, repaid: 2 }
    const items = groupLoansByCompany([...withStatus].sort((a, b) => order[a.s.status] - order[b.s.status]), companies).flatMap(g => g.items)
    downloadCsv(`external-loans-${todayISO()}.csv`, buildLoanCsvRows(items, {
      companyName: id => coById.get(id)?.name || '',
      propertyName: id => { const pr = propById.get(id); return pr ? (pr.name || pr.address || '') : '' },
      lenderTypeLabel, repaymentLabel: typeLabel,
    }))
  }
  const selected = selectedId ? loans.find(l => l.id === selectedId) : null

  const run = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) showToast?.(okMsg); return r ?? true }
    catch (e) { console.error(e); showToast?.(e.message || 'Something went wrong', 'error'); return null }
  }
  const replaceLoan = next => setLoans(list => list.map(l => l.id === next.id ? next : l))
  const patchPayments = (loanId, fn) => setLoans(list => list.map(l => l.id === loanId ? { ...l, external_loan_payments: fn(l.external_loan_payments || []) } : l))

  async function handleCreate(fields) {
    const created = await run(() => api.createExternalLoan(fields), 'Loan added')
    if (created) { setLoans(list => [created, ...list]); setSelectedId(created.id); setMode('view') }
    return !!created
  }
  async function handleUpdate(fields) {
    const updated = await run(() => api.updateExternalLoan(selected.id, fields), 'Loan updated')
    if (updated) { replaceLoan(updated); setMode('view') }
    return !!updated
  }
  async function handleDelete() {
    const ticks = (selected.external_loan_payments || []).filter(p => !p.deleted_at).length
    if (!await confirmDialog({
      title: 'Delete this loan?',
      body: `${selected.lender_name}, ${fmt(selected.principal)}.${ticks ? ` Its ${ticks} ticked payment${ticks === 1 ? '' : 's'} go with it.` : ''} It moves out of the tracker; nothing in your bank or accounts changes.`,
      confirmLabel: 'Delete', destructive: true,
    })) return
    const ok = await run(() => api.deleteExternalLoan(selected.id), 'Loan deleted')
    if (ok) { setLoans(list => list.filter(l => l.id !== selected.id)); setSelectedId(null); setMode('list') }
  }
  const tickFor = loan => async row => {
    const today = todayISO()
    const created = await run(() => api.tickExternalLoanPayment(loan.id, {
      period: row.period, due_date: row.due_date, amount: row.payment,
      paid_date: row.due_date <= today ? row.due_date : today,
    }))
    if (created) patchPayments(loan.id, ps => [...ps, created])
    return !!created
  }
  // Records the payment in this tracker only; nothing is paid or moved.
  async function confirmQuickTick(loan, row) {
    if (!await confirmDialog({
      title: 'Tick off this payment?',
      body: `${loan.lender_name}, ${fmtP(row.payment)} due ${fmtDate(row.due_date)}. This records it as paid in the tracker; nothing in your bank or accounts changes. You can untick it on the loan's schedule.`,
      confirmLabel: 'Tick off',
    })) return
    await tickFor(loan)(row)
  }
  const untickFor = loan => async row => {
    const ok = await run(() => api.untickExternalLoanPayment(row.paid.id))
    if (ok) patchPayments(loan.id, ps => ps.filter(p => p.id !== row.paid.id))
    return !!ok
  }
  const updateTickFor = loan => async (row, fields) => {
    const updated = await run(() => api.updateExternalLoanPayment(row.paid.id, fields), 'Payment updated')
    if (updated) patchPayments(loan.id, ps => ps.map(p => p.id === updated.id ? updated : p))
    return !!updated
  }

  const pageHead = <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
    <div>
      <h1 style={{ fontSize: isMobile ? 20 : 26, fontWeight: 700, letterSpacing: '-0.03em', marginBottom: 4 }}>External loans</h1>
      <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, lineHeight: 1.6 }}>
        {summary.active} running · {fmt(summary.outstanding)} capital outstanding · {fmt(summary.monthlyOutgoing)} a month
      </div>
    </div>
    {mode === 'list' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {filtered.length > 0 && <Button variant="secondary" size="sm" onClick={() => downloadPdf(filtered)} disabled={!!pdfBusy} title="Download a PDF of every loan shown, with each loan's payment schedule">
        <Icon name="download" size={13} /> {pdfBusy === 'all' ? 'Preparing PDF…' : 'Download PDF'}
      </Button>}
      {filtered.length > 0 && <Button variant="secondary" size="sm" onClick={exportCsv} title="Download a spreadsheet of every loan shown, repaid loans included">
        <Icon name="download" size={13} /> Export CSV
      </Button>}
      {editableCompanies.length > 0 && <Button variant="primary" size="sm" onClick={() => setMode('new')}>
        <Icon name="plus" size={13} /> New loan
      </Button>}
    </div>}
  </div>

  if (mode === 'new') return <div className="fade">{pageHead}
    <LoanForm companies={companies} properties={properties} editableCompanies={editableCompanies} onSave={handleCreate} onCancel={() => setMode('list')} T={T} isMobile={isMobile} />
  </div>

  if ((mode === 'view' || mode === 'edit') && selectedId && !selected) {
    return <div className="fade">{pageHead}<div style={{ ...card(T), textAlign: 'center', color: T.muted, fontFamily: SANS, fontSize: FS.sm }}>
      {loading ? <Skeleton w="40%" h={14} style={{ margin: '0 auto' }}/> : <>That loan was not found. <Button variant="secondary" size="sm" onClick={() => { setSelectedId(null); setMode('list') }}>All loans</Button></>}
    </div></div>
  }

  if (mode === 'edit' && selected) return <div className="fade">{pageHead}
    <LoanForm initial={selected} companies={companies} properties={properties} editableCompanies={companies.filter(c => c.id === selected.company_id)} onSave={handleUpdate} onCancel={() => setMode('view')} T={T} isMobile={isMobile} />
  </div>

  if (mode === 'view' && selected) return <div>{pageHead}
    <LoanDetail loan={selected} company={coById.get(selected.company_id)} property={propById.get(selected.property_id)} canEdit={canEditFor(selected.company_id)}
      onBack={() => { setSelectedId(null); setMode('list') }} onEdit={() => setMode('edit')} onDelete={handleDelete}
      onDownload={() => downloadPdf([selected], 'one')} pdfBusy={pdfBusy === 'one'} onTick={tickFor(selected)} onUntick={untickFor(selected)} onUpdateTick={updateTickFor(selected)} openDetail={openDetail} T={T} isMobile={isMobile} />
  </div>

  const th = thStyle(T)
  const td = tdStyle(T)
  const colCount = isMobile ? 4 : 6
  // Subtotal / total line: same columns as the loan rows above it.
  const totalsRow = (label, t, strong) => {
    const cell = { ...td, fontWeight: 700, background: strong ? T.bg : 'transparent', borderTop: strong ? `1px solid ${T.border}` : undefined, borderBottom: strong ? 'none' : td.borderBottom }
    return <tr>
      <th scope="row" style={{ ...cell, textAlign: 'left', fontFamily: SANS, fontSize: FS.sm, color: strong ? T.text : T.muted }}>{label}</th>
      {!isMobile && <td style={{ ...cell, textAlign: 'right' }}>{fmt(t.borrowed)}</td>}
      {!isMobile && <td style={cell} />}
      <td style={{ ...cell, textAlign: 'right' }}>{fmtP(t.monthly)}</td>
      <td style={{ ...cell, textAlign: 'right' }}>{fmt(t.outstanding)}</td>
      <td style={cell} />
    </tr>
  }

  return <div className="fade">
    {pageHead}

    <CompanyFilter companies={companies} value={coFilter} onChange={setCoFilter} T={T} style={{ marginBottom: 14 }} />

    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(5, 1fr)', gap: 10, marginBottom: 16 }}>
      <Stat T={T} isMobile={isMobile} label="Loans running" value={summary.active} sub={`${fmt(summary.borrowed)} borrowed`} />
      <Stat T={T} isMobile={isMobile} label="Capital outstanding" value={fmt(summary.outstanding)} color={T.gold} />
      <Stat T={T} isMobile={isMobile} label="Monthly payments" value={fmt(summary.monthlyOutgoing)} />
      <Stat T={T} isMobile={isMobile} label="Due next 30 days" value={fmt(summary.dueNext30)} />
      <Stat T={T} isMobile={isMobile} label="Overdue" value={summary.overdueCount ? fmt(summary.overdueAmount) : 'None'} color={summary.overdueCount ? T.red : T.green}
        sub={summary.overdueCount ? `${summary.overdueCount} payment${summary.overdueCount === 1 ? '' : 's'} not ticked` : null} />
    </div>

    {loading ? <SkeletonList count={3}/>
    : loans.length === 0 ? <EmptyState icon="wallet" title="No external loans yet"
      body="Add a loan from a private lender, director or family member. Properly works out the monthly payment and you tick each one off once it is paid."
      action={editableCompanies.length > 0 ? <Button icon="plus" size="sm" onClick={() => setMode('new')}>Add your first loan</Button> : null}/>
    : <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0,2fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }}>
      <div style={{ ...card(T), padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th style={th}>Lender</th>
            {!isMobile && <th style={{ ...th, textAlign: 'right' }}>Borrowed</th>}
            {!isMobile && <th style={th}>Terms</th>}
            <th style={{ ...th, textAlign: 'right' }}>Monthly</th>
            <th style={{ ...th, textAlign: 'right' }} title="Capital still owed: the amount borrowed less the capital part of every payment ticked off">Outstanding</th>
            <th style={th}>Progress</th>
          </tr></thead>
          {groups.map((g, gi) => {
            const gid = g.company?.id || 'none'
            const closed = grouped && closedCos.includes(gid)
            const name = g.company?.name || 'Other'
            return <tbody key={gid}>
              {grouped && <tr>
                <th colSpan={colCount} scope="rowgroup" style={{ ...td, background: T.bg, padding: '4px 10px', textAlign: 'left', fontWeight: 400 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <button type="button" onClick={() => toggleCo(gid)} aria-expanded={!closed}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', textAlign: 'left' }}>
                      <span aria-hidden="true" style={{ display: 'flex', color: T.muted, transform: closed ? 'rotate(-90deg)' : 'none', transition: 'transform 160ms ease' }}><Icon name="chevron-down" size={15} /></span>
                      <span style={{ width: 3, height: 14, borderRadius: 2, background: g.company?.color || T.gold, flexShrink: 0 }} />
                      {g.company?.abbr && <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, color: g.company.color || T.goldText }}>{g.company.abbr}</span>}
                      <span style={{ fontFamily: SANS, fontSize: 12, fontWeight: 600, color: T.text }}>{name}</span>
                      <span style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted }}>{g.items.length} loan{g.items.length === 1 ? '' : 's'}{closed ? ` · ${fmt(g.totals.outstanding)} outstanding` : ''}</span>
                    </button>
                    {gi === 0 && <button type="button" onClick={() => setClosedCos(anyGroupOpen ? groupIds : [])}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.goldText, padding: '4px 0', flexShrink: 0 }}>
                      {anyGroupOpen ? 'Collapse all' : 'Expand all'}
                    </button>}
                  </div>
                </th>
              </tr>}
              {!closed && g.items.map(({ loan, s }) => (
            <tr key={loan.id} {...pressable(() => { setSelectedId(loan.id); setMode('view') }, { role: null })} style={{ cursor: 'pointer' }}>
              <td style={td}>
                <div style={{ fontFamily: 'inherit', fontSize: 13, fontWeight: 600, color: T.text }}>{loan.lender_name}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 3, alignItems: 'center', flexWrap: 'wrap' }}>
                  {!grouped && <CoChip company={coById.get(loan.company_id)} T={T} />}<StatusChip status={s.status} T={T} />
                </div>
              </td>
              {!isMobile && <td style={{ ...td, textAlign: 'right' }}>{fmt(loan.principal)}<div style={{ fontSize: FS.xs, color: T.muted }}>{fmtDate(loan.received_date)}</div></td>}
              {!isMobile && <td style={{ ...td, color: T.muted }}>{Number(loan.annual_rate) || 0}% · {termLabel(loan.term_months)}<div style={{ fontSize: FS.xs }}>{typeLabel(loan.repayment_type)}</div></td>}
              <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{loan.repayment_type === 'rolled_up' ? <span style={{ color: T.muted, fontWeight: 400 }}>at end</span> : fmtP(s.regularPayment)}</td>
              <td style={{ ...td, textAlign: 'right' }}>{s.status === 'repaid' ? <span style={{ color: T.muted }}>Repaid</span> : fmt(s.outstanding)}</td>
              <td style={{ ...td, minWidth: 120 }}>
                <div style={{ fontSize: 11 }}>{s.paidCount}/{s.periods} paid</div>
                <div style={{ height: 5, background: T.bg, borderRadius: 3, overflow: 'hidden', marginTop: 4, border: `1px solid ${T.border}` }}>
                  <div style={{ width: `${s.periods ? s.paidCount / s.periods * 100 : 0}%`, height: '100%', background: s.status === 'overdue' ? T.red : T.green }} />
                </div>
                {s.nextDue && <div style={{ fontSize: FS.xs, color: s.nextDue.overdue ? T.red : T.muted, marginTop: 3 }}>{s.nextDue.overdue ? 'Overdue' : 'Next'} {fmtDate(s.nextDue.due_date)}</div>}
              </td>
            </tr>
              ))}
              {grouped && !closed && totalsRow(`${g.company?.abbr || name} subtotal`, g.totals, false)}
            </tbody>
          })}
          {listed.length > 0 && <tfoot>{totalsRow(`Total · ${listTotals.count} loan${listTotals.count === 1 ? '' : 's'}`, listTotals, true)}</tfoot>}
        </table>
        {repaidCount > 0 && <div style={{ padding: 10, textAlign: 'center' }}>
          <Button variant="secondary" size="sm" onClick={() => setShowRepaid(v => !v)}>{showRepaid ? 'Hide' : 'Show'} {repaidCount} repaid loan{repaidCount === 1 ? '' : 's'}</Button>
        </div>}
      </div>

      <div style={card(T)}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Coming up</div>
        {upcoming.length === 0 && <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>Nothing left to pay.</div>}
        {upcoming.map(({ loan, row }) => {
          const canEdit = canEditFor(loan.company_id)
          return <div key={loan.id + ':' + row.period} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: `1px solid ${T.border}` }}>
            {/* A tick here takes the row off the list, so a stray tap is
                confirmed first; the label gives the box a 44px tap target. */}
            {canEdit && <label style={{ ...TICK_TARGET, flexShrink: 0 }}>
              <input type="checkbox" checked={false} onChange={() => confirmQuickTick(loan, row)} aria-label={`Tick off ${loan.lender_name} payment due ${row.due_date}`}
                style={{ width: 18, height: 18, margin: 0, cursor: 'pointer', accentColor: T.green }} />
            </label>}
            <button onClick={() => { setSelectedId(loan.id); setMode('view') }} style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: T.text }}>
              <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{loan.lender_name}</div>
              <div style={{ fontFamily: mono, fontSize: FS.xs, color: row.overdue ? T.red : T.muted }}>{row.overdue ? 'Overdue · ' : ''}{fmtDate(row.due_date)}</div>
            </button>
            <div style={{ fontFamily: mono, fontSize: 12, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtP(row.payment)}</div>
          </div>
        })}
      </div>
    </div>}
  </div>
}
