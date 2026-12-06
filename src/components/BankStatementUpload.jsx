import { useState, useEffect, useRef } from 'react'
import { useTheme } from '../lib/ThemeContext'
import { useConfirm } from '../lib/ConfirmContext'
import { FS, SANS } from '../lib/styles'
import * as api from '../lib/api'
import { parseBankStatement, MAPPING_FIELDS } from '../lib/bankStatement'
import { Button } from './ui'

// Upload a bank statement (CSV or OFX) into Bank Inbox. Shown inside
// BankInboxModal. Nothing is saved until the landlord has seen what was read
// from the file and pressed Add; the same statement uploaded twice adds
// nothing the second time.

const MAX_BYTES = 5 * 1024 * 1024
const FIELD_LABEL = {
  date: 'Date', amount: 'Amount (+ in, - out)', in: 'Money in', out: 'Money out',
  description: 'Description', counterparty: 'Payer / payee',
}
const fmt = n => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n || 0)
const fmtDate = s => (s ? new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '')

export default function BankStatementUpload({ onDone, onCancel }) {
  const { T } = useTheme()
  const confirm = useConfirm()
  const fileRef = useRef(null)
  const [fileName, setFileName] = useState('')
  const [text, setText] = useState('')
  const [parsed, setParsed] = useState(null)
  const [mapping, setMapping] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [accountId, setAccountId] = useState('new')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  useEffect(() => {
    let cancelled = false
    api.fetchStatementAccounts()
      .then(list => { if (!cancelled) { setAccounts(list); if (list.length) setAccountId(list[0].id) } })
      .catch(() => { /* first upload: no accounts yet */ })
    return () => { cancelled = true }
  }, [])

  async function pickFile(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(''); setResult(null)
    if (file.size > MAX_BYTES) { setError('That file is over 5 MB. Download a shorter date range from your bank.'); return }
    const t = await file.text()
    const p = parseBankStatement(t)
    setFileName(file.name); setText(t); setParsed(p); setMapping(p.needsMapping ? {} : null)
    // An OFX or a bank CSV with sort code + account number names the account:
    // pick the matching statement account if there is one.
    const known = p.account?.last4 && accounts.find(a => a.account_number_last4 === p.account.last4 && (!p.account.sortCode || a.sort_code === p.account.sortCode))
    if (known) setAccountId(known.id)
    else if (p.account?.last4) { setAccountId('new'); setName(`Account ending ${p.account.last4}`) }
  }

  function setMap(field, value) {
    const next = { ...(mapping || {}) }
    if (value === '') delete next[field]; else next[field] = Number(value)
    setMapping(next)
    setParsed(parseBankStatement(text, { mapping: next }))
  }

  async function removeAccount(a) {
    if (!(await confirm({
      title: `Remove ${a.display_name}?`,
      body: 'This deletes the account and every statement line uploaded into it. You can upload the statement again afterwards.',
      confirmLabel: 'Remove account', destructive: true,
    }))) return
    setError('')
    try {
      await api.deleteStatementAccount(a.id)
      const rest = accounts.filter(x => x.id !== a.id)
      setAccounts(rest)
      if (accountId === a.id) setAccountId(rest[0]?.id || 'new')
      onDone?.({ removed: a.id })
    } catch (e) { setError(e.message || 'Could not remove the account') }
  }

  async function save() {
    if (busy || !parsed?.rows.length) return
    if (accountId === 'new' && !name.trim() && !parsed.account?.last4) { setError('Give the account a name, e.g. "ExH rent account".'); return }
    setBusy(true); setError('')
    try {
      const r = await api.uploadBankStatement({
        accountId: accountId === 'new' ? null : accountId,
        account: { name: name.trim(), sortCode: parsed.account?.sortCode, last4: parsed.account?.last4 },
        rows: parsed.rows,
      })
      setResult(r)
      onDone?.(r)
    } catch (e) {
      setError(e.message || 'Upload failed')
    } finally { setBusy(false) }
  }

  const box = { background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6, padding: '12px 14px', marginBottom: 12 }
  const input = { width: '100%', fontFamily: SANS, fontSize: 16, padding: '8px 10px', background: T.surface, border: `1px solid ${T.border}`, color: T.text, borderRadius: 4 }
  const label = { fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginBottom: 4, display: 'block' }

  if (result) {
    return (
      <div style={box} role="status">
        <div style={{ fontSize: 14, fontWeight: 700, color: T.text, marginBottom: 4 }}>
          Added {result.inserted} transaction{result.inserted === 1 ? '' : 's'}
        </div>
        <div style={{ fontFamily: SANS, fontSize: FS.base, color: T.muted }}>
          {result.skipped > 0 ? `${result.skipped} were already in Properly from an earlier upload and were skipped. ` : ''}
          Match the rent below.
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 10 }}>
          <Button variant="secondary" size="sm" onClick={() => { setResult(null); setParsed(null); setFileName('') }}>Upload another</Button>
          <Button variant="primary" size="sm" onClick={onCancel}>Done</Button>
        </div>
      </div>
    )
  }

  return (
    <div style={box}>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.text, marginBottom: 4 }}>Upload a bank statement</div>
      <p style={{ fontFamily: SANS, fontSize: FS.base, color: T.muted, margin: '0 0 10px', lineHeight: 1.55 }}>
        Download a CSV or OFX file from your bank's online banking (often under "Export" or "Download transactions") and add it here. Nothing is saved until you check it and press Add.
      </p>
      <input ref={fileRef} type="file" accept=".csv,.ofx,.qbo,.txt,text/csv" onChange={pickFile} style={{ display: 'none' }} aria-label="Choose a bank statement file"/>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: parsed ? 12 : 0 }}>
        <Button variant={parsed ? 'secondary' : 'primary'} size="sm" onClick={() => fileRef.current?.click()}>
          {parsed ? 'Choose a different file' : 'Choose file'}
        </Button>
        {fileName && <span style={{ fontFamily: SANS, fontSize: FS.base, color: T.text, overflowWrap: 'anywhere' }}>{fileName}</span>}
        {!parsed && <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>}
      </div>

      {!parsed && accounts.length > 0 && (
        <details style={{ marginTop: 10, fontFamily: SANS, fontSize: FS.base, color: T.muted }}>
          <summary style={{ cursor: 'pointer' }}>Uploaded accounts ({accounts.length})</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            {accounts.map(a => (
              <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ color: T.text }}>{a.display_name}{a.account_number_last4 ? ` (…${a.account_number_last4})` : ''}</span>
                <Button variant="secondary" size="sm" onClick={() => removeAccount(a)}>Remove</Button>
              </div>
            ))}
          </div>
        </details>
      )}

      {parsed && mapping && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontFamily: SANS, fontSize: FS.base, color: T.text, marginBottom: 8 }}>
            We didn't recognise this layout. Tell us which column is which:
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 8 }}>
            {MAPPING_FIELDS.map(f => (
              <label key={f}>
                <span style={label}>{FIELD_LABEL[f]}</span>
                <select id={`stmt-map-${f}`} value={mapping[f] ?? ''} onChange={e => setMap(f, e.target.value)} style={input}>
                  <option value="">Not in this file</option>
                  {parsed.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {parsed && parsed.rows.length === 0 && !parsed.needsMapping && (
        <div style={{ fontFamily: SANS, fontSize: FS.base, color: T.red, marginBottom: 10 }}>
          No transactions found in this file. Check it is a statement export (CSV or OFX), not a PDF.
        </div>
      )}

      {parsed && parsed.rows.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', fontFamily: SANS, fontSize: FS.base, color: T.text, marginBottom: 8 }}>
            <span><b>{parsed.summary.count}</b> transactions</span>
            <span>{fmtDate(parsed.summary.from)} to {fmtDate(parsed.summary.to)}</span>
            <span style={{ color: T.green }}>In {fmt(parsed.summary.moneyIn)}</span>
            <span>Out {fmt(Math.abs(parsed.summary.moneyOut))}</span>
          </div>
          <div style={{ overflowX: 'auto', border: `1px solid ${T.border}`, borderRadius: 4, marginBottom: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: SANS, fontSize: FS.base }}>
              <tbody>
                {parsed.rows.slice(0, 6).map(r => (
                  <tr key={r.externalId} style={{ borderBottom: `1px solid ${T.border}` }}>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', color: T.muted }}>{fmtDate(r.date)}</td>
                    <td style={{ padding: '6px 8px', color: T.text }}>{r.counterparty ? `${r.counterparty} · ` : ''}{r.description}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', textAlign: 'right', color: r.amount > 0 ? T.green : T.text }}>{fmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {parsed.rows.length > 6 && (
              <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, padding: '6px 8px' }}>and {parsed.rows.length - 6} more</div>
            )}
          </div>
          {parsed.errors.length > 0 && (
            <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.amber, marginBottom: 10 }}>
              {parsed.errors.length} line{parsed.errors.length === 1 ? '' : 's'} could not be read and will be left out
              (line {parsed.errors.slice(0, 5).map(e => e.line).join(', ')}{parsed.errors.length > 5 ? ', …' : ''}).
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 8, marginBottom: 10 }}>
            <label>
              <span style={label}>Which account is this?</span>
              <select id="stmt-account" value={accountId} onChange={e => setAccountId(e.target.value)} style={input}>
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>{a.display_name}{a.account_number_last4 ? ` (…${a.account_number_last4})` : ''}</option>
                ))}
                <option value="new">A new account</option>
              </select>
            </label>
            {accountId === 'new' && (
              <label>
                <span style={label}>Account name</span>
                <input id="stmt-account-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. ExH rent account" style={input} maxLength={80}/>
              </label>
            )}
          </div>
        </>
      )}

      {error && <div role="alert" style={{ fontFamily: SANS, fontSize: FS.base, color: T.red, marginBottom: 10 }}>{error}</div>}

      {parsed && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
          <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" size="sm" onClick={save} disabled={!parsed.rows.length} loading={busy}>
            Add {parsed.rows.length || ''} transaction{parsed.rows.length === 1 ? '' : 's'}
          </Button>
        </div>
      )}
    </div>
  )
}
