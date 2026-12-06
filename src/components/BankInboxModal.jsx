import { useState, useEffect, useMemo, useCallback } from 'react'
import { useTheme } from '../lib/ThemeContext'
import { MONO, FS, SANS } from '../lib/styles'
import { showAppToast } from '../lib/toast'
import * as api from '../lib/api'
import { Button, EmptyState, Modal } from './ui'
import { SkeletonRows } from '../lib/Skeleton'
import BankStatementUpload from './BankStatementUpload'

// Bank Inbox — review and match incoming transactions to rent payments.
//
// Shows recent bank_transactions (defaults to unmatched first). Each card:
//   - amount, date, counterparty, description
//   - if auto-matched: shows the link to property + month + an "unmatch" button
//   - if unmatched: a property picker → month picker → confirm
//
// We deliberately keep the picker tight (only unpaid months for active
// properties) so the list of options is small and obvious.

// Every status that means the month has not been fully paid. ('paid' is
// settled and 'refurb' has no rent due; anything else — overdue, missed,
// pending, partial, late, void, blank — can still be matched to a payment.)
const SETTLED_STATUSES = ['paid', 'refurb']
export const isMatchableRentRow = rp => !SETTLED_STATUSES.includes(rp?.status)

function fmtAmount(n, c = 'GBP') {
  const sign = n < 0 ? '-' : ''
  return sign + new Intl.NumberFormat('en-GB', { style: 'currency', currency: c }).format(Math.abs(n))
}
function fmtDate(s) {
  if (!s) return ''
  return new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default function BankInboxModal({ onClose, properties = [], onMatched }) {
  const { T } = useTheme()
  const mono = MONO

  const [txs, setTxs]               = useState([])
  const [loading, setLoading]       = useState(true)
  const [filter, setFilter]         = useState('unmatched') // unmatched | all
  const [matchingId, setMatchingId] = useState(null)
  const [selPropId, setSelPropId]   = useState('')
  const [selRpId, setSelRpId]       = useState('')
  const [busy, setBusy]             = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  // Sync only means something once a live Open Banking connection exists;
  // until then transactions arrive by statement upload.
  const [hasLiveFeed, setHasLiveFeed] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.fetchBankConnections()
      .then(rows => { if (!cancelled) setHasLiveFeed(rows.some(r => r.status === 'active' && r.provider !== api.STATEMENT_PROVIDER)) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const list = await api.fetchBankTransactions({
        limit: 200,
        unmatchedOnly: filter === 'unmatched',
      })
      setTxs(list)
    } catch (e) {
      showAppToast(e.message || 'Failed to load transactions', 'error')
    }
    setLoading(false)
  }, [filter])

  useEffect(() => { reload() }, [reload])

  // Unpaid rent_payments grouped by property — fed to the match picker.
  const unpaidByProperty = useMemo(() => {
    const map = {}
    for (const p of properties) {
      const unpaid = (p.rent_payments || []).filter(isMatchableRentRow)
      if (unpaid.length > 0) map[p.id] = { property: p, unpaid: unpaid.sort((a, b) => (b.year - a.year) || (b.month - a.month)) }
    }
    return map
  }, [properties])

  function openMatcher(txId) {
    setMatchingId(txId)
    setSelPropId('')
    setSelRpId('')
  }

  // The data layer throws when nothing was updated, so the success toast
  // only follows a write that actually landed.
  async function confirmMatch() {
    if (busy || !matchingId || !selRpId) return
    setBusy(true)
    try {
      await api.matchTransactionToRentPayment(matchingId, selRpId)
      showAppToast('Matched.')
      setMatchingId(null)
      reload()
      onMatched?.()
    } catch (e) {
      showAppToast(`Match failed: ${e?.message || 'unknown error'}`, 'error')
    } finally { setBusy(false) }
  }

  async function unmatch(txId) {
    if (busy) return
    setBusy(true)
    try {
      await api.unmatchTransaction(txId)
      showAppToast('Unmatched.')
      reload()
      onMatched?.()
    } catch (e) {
      showAppToast(`Unmatch failed: ${e?.message || 'unknown error'}`, 'error')
    } finally { setBusy(false) }
  }

  async function syncNow() {
    try {
      const r = await api.syncBankTransactions()
      showAppToast(`Synced ${r?.inserted || 0} transactions (${r?.matched || 0} auto-matched)`)
      reload()
      onMatched?.()
    } catch (e) {
      showAppToast(e.message || 'Sync failed', 'error')
    }
  }

  const propertyForId = id => properties.find(p => p.id === id)

  return (
    <Modal onClose={onClose} size="lg" labelledBy="bank-inbox-title">
        <div style={{ padding: '22px 26px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <h2 id="bank-inbox-title" style={{ fontSize: 19, fontWeight: 700, letterSpacing: '-0.02em', color: T.text }}>
              Bank Inbox
            </h2>
            <p style={{ fontFamily: SANS, fontSize: FS.base, color: T.muted, marginTop: 4 }}>
              Upload a bank statement, then match incoming payments to rent.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {!showUpload && <Button variant="primary" size="sm" onClick={() => setShowUpload(true)}>Upload statement</Button>}
            {hasLiveFeed && <Button variant="secondary" size="sm" onClick={syncNow}>↻ Sync</Button>}
          </div>
        </div>

        <div style={{ padding: '14px 26px 22px' }}>
          {showUpload && (
            <BankStatementUpload
              onDone={() => { setFilter('unmatched'); reload(); onMatched?.() }}
              onCancel={() => setShowUpload(false)}
            />
          )}
          {/* Filter tabs */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            {['unmatched', 'all'].map(f => (
              <button key={f} onClick={() => setFilter(f)}
                style={{
                  fontFamily: SANS, fontSize: FS.sm, fontWeight: 600,
                  padding: '5px 14px', borderRadius: 4, cursor: 'pointer',
                  border: `1px solid ${filter === f ? T.gold : T.border}`,
                  background: filter === f ? T.gold + '22' : 'transparent',
                  color: filter === f ? T.goldText : T.muted,
                  textTransform: 'capitalize',
                }}>
                {f}
              </button>
            ))}
          </div>

          {loading ? (
            <SkeletonRows rows={4} height={56}/>
          ) : txs.length === 0 ? (
            <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6 }}>
              {filter === 'unmatched'
                ? <EmptyState compact icon="check-circle" title="No unmatched transactions" body="Everything is accounted for."/>
                : <EmptyState compact icon="inbox" title="No transactions yet" body="Upload a CSV or OFX statement from your bank to bring them in."/>}
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 8, maxHeight: '60vh', overflowY: 'auto', paddingRight: 4 }}>
              {txs.map(t => {
                const isCredit = t.amount > 0
                const matched = !!t.matched_rent_payment_id
                const matchProp = matched && t.rent_payment?.property?.address
                return (
                  <div key={t.id} style={{
                    background: T.card, border: `1px solid ${matched ? T.green + '66' : T.border}`,
                    borderRadius: 6, padding: '12px 14px',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                          <span style={{ fontFamily: mono, fontSize: 14, fontWeight: 700, color: isCredit ? T.green : T.text }}>
                            {fmtAmount(t.amount, t.currency)}
                          </span>
                          <span style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted }}>
                            {fmtDate(t.posted_at)}{t.account?.display_name ? ` · ${t.account.display_name}` : ''}
                          </span>
                          {matched && (
                            <span style={{
                              fontFamily: mono, fontSize: FS.xs, fontWeight: 700, letterSpacing: '0.08em',
                              padding: '2px 7px', borderRadius: 6,
                              background: T.green + '22', color: T.green,
                            }}>
                              MATCHED {t.match_confidence < 1 ? `· ${Math.round(t.match_confidence * 100)}%` : ''}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 13, color: T.text, marginBottom: 2 }}>
                          {t.counterparty || t.description || '—'}
                        </div>
                        {t.description && t.counterparty && (
                          <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>{t.description}</div>
                        )}
                        {matched && (
                          <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.green, marginTop: 4 }}>
                            → {matchProp || 'property'} · {t.rent_payment?.month_label || `${t.rent_payment?.month}/${t.rent_payment?.year}`}
                          </div>
                        )}
                      </div>
                      <div style={{ flexShrink: 0 }}>
                        {matched ? (
                          <Button variant="secondary" size="sm" onClick={() => unmatch(t.id)} disabled={busy}>
                            Unmatch
                          </Button>
                        ) : isCredit ? (
                          <button onClick={() => openMatcher(t.id)}
                            style={{
                              fontFamily: SANS, fontSize: FS.sm, fontWeight: 700,
                              padding: '6px 12px', borderRadius: 6, cursor: 'pointer',
                              border: `1px solid ${T.gold}`, background: T.gold + '22', color: T.goldText,
                            }}>
                            Match →
                          </button>
                        ) : (
                          <span style={{ fontFamily: mono, fontSize: FS.xs, color: T.faint }}>OUTGOING</span>
                        )}
                      </div>
                    </div>

                    {matchingId === t.id && !matched && (
                      <div style={{ marginTop: 10, padding: 12, background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6 }}>
                        <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                          Match this {fmtAmount(t.amount)} payment to…
                        </div>
                        <select value={selPropId} onChange={e => { setSelPropId(e.target.value); setSelRpId('') }}
                          style={{ width: '100%', fontFamily: SANS, fontSize: FS.sm, padding: '8px 10px', background: T.surface, border: `1px solid ${T.border}`, color: T.text, borderRadius: 4, marginBottom: 8 }}>
                          <option value="">— Choose a property —</option>
                          {Object.values(unpaidByProperty).map(({ property }) => (
                            <option key={property.id} value={property.id}>{property.address}</option>
                          ))}
                        </select>
                        {selPropId && (
                          <select value={selRpId} onChange={e => setSelRpId(e.target.value)}
                            style={{ width: '100%', fontFamily: SANS, fontSize: FS.sm, padding: '8px 10px', background: T.surface, border: `1px solid ${T.border}`, color: T.text, borderRadius: 4, marginBottom: 8 }}>
                            <option value="">— Choose a month —</option>
                            {unpaidByProperty[selPropId]?.unpaid.map(rp => (
                              <option key={rp.id} value={rp.id}>
                                {rp.month_label || `${rp.month}/${rp.year}`} · expected £{rp.amount || propertyForId(selPropId)?.rent_pcm || '?'} · {rp.status}
                              </option>
                            ))}
                          </select>
                        )}
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <Button variant="secondary" size="sm" onClick={() => setMatchingId(null)}>Cancel</Button>
                          <Button variant="primary" size="sm" onClick={confirmMatch} disabled={!selRpId} loading={busy}>Confirm match</Button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
            <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      </Modal>
  )
}
