import { useState, useEffect } from 'react'
import { MONO, FS, SANS } from '../lib/styles'
import { Icon } from '../lib/icons'
import { useTheme } from '../lib/ThemeContext'
import * as api from '../lib/api'
import { fmt, plural } from '../lib/format'
import { showAppToast } from '../lib/toast'
import { calcMonthlyPrice, TIERS } from '../lib/tierGating'
import { SkeletonList } from '../lib/Skeleton'
import { billingDisplayStatus, subscriptionGrantsLive } from '../lib/subscriptionLive'
import { Button } from './ui'

export default function BillingPage({ companies, user, isPlatformAdmin }) {
  const { T } = useTheme()
  const mono = MONO
  const [subs, setSubs]         = useState([])
  // Live billable property count per company — what checkout bills on.
  // subscriptions.property_count is only written once Stripe holds a
  // subscription, so it reads 0 during a trial.
  const [propCounts, setPropCounts] = useState({})
  const [loading, setLoading]   = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [working, setWorking]   = useState(null)
  // Set when the Investor price isn't configured server-side — hides the
  // upgrade button instead of letting users hit the same error repeatedly.
  const [investorUnavailable, setInvestorUnavailable] = useState(false)
  // Platform admin state
  const [allCompanies, setAllCompanies] = useState([])
  const [adminTab, setAdminTab] = useState(() => isPlatformAdmin ? 'admin' : 'billing')

  // Mount-only: Retry and post-action refreshes call loadData directly; a
  // changing `companies` prop must not refetch billing on every parent render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadData() }, [])

  async function loadData() {
    setLoading(true)
    setLoadError(null)
    try {
      const ids = companies.map(c => c.id)
      const data = await api.fetchSubscriptions(ids)
      setSubs(data)
      try {
        setPropCounts(await api.fetchBillablePropertyCounts(ids))
      } catch (e) {
        // Fall back to the subscription row's count rather than blocking billing.
        console.warn('BillingPage: billable property count failed', e)
        setPropCounts({})
      }
      if (isPlatformAdmin) {
        const all = await api.fetchAllCompaniesAdmin()
        setAllCompanies(all)
      }
    } catch(e) {
      setLoadError(e.message || 'Failed to load billing data')
    }
    setLoading(false)
  }

  async function handleCheckout(companyId, action = 'checkout', tier) {
    setWorking(companyId)
    try {
      const url = await api.createCheckoutSession(companyId, action, tier)
      window.location.href = url
    } catch(e) {
      // Prefer the machine-readable code from create-checkout; the regex is a
      // fallback that matches the actual server message ("isn't available …")
      // for deploys that predate the code field.
      if (tier === 'investor' && (e.code === 'investor_unavailable' || /isn['’]t available|not configured|unavailable|no price/i.test(e.message || ''))) {
        setInvestorUnavailable(true)
        showAppToast('The Investor plan isn\'t available yet — contact support to upgrade.', 'error')
      } else {
        showAppToast('Billing error: ' + e.message, 'error')
      }
    }
    setWorking(null)
  }

  async function toggleFreeTier(companyId, current) {
    try {
      await api.setCompanyFreeTier(companyId, !current, user.id)
      await loadData()
    } catch(e) { showAppToast(e.message, 'error') }
  }

  const card = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, padding: '24px 26px', marginBottom: 16 }
  const label = { fontFamily: SANS, fontSize: FS.sm, fontWeight: 600, color: T.muted, marginBottom: 6, display: 'block' }

  function StatusBadge({ status }) {
    const cfg = {
      active:    { bg: T.green+'22', color: T.green,  label: 'Active' },
      trialing:  { bg: T.blue+'22',  color: T.blue,   label: 'Free Trial' },
      past_due:  { bg: T.amber+'22', color: T.amber,  label: 'Payment due' },
      canceled:  { bg: T.red+'22',   color: T.red,    label: 'Cancelled' },
      free_tier: { bg: T.gold+'22',  color: T.goldText,   label: 'Free tier' },
      needs_subscription: { bg: T.amber+'22', color: T.amber, label: 'Not active' },
    }[status] || { bg: T.border, color: T.muted, label: status }
    return <span style={{ fontFamily: SANS, fontSize: FS.sm, fontWeight: 700, padding: '3px 10px', borderRadius: 4, background: cfg.bg, color: cfg.color }}>{cfg.label}</span>
  }

  if (loading) return <div style={{ padding: 40 }}><SkeletonList count={2} height={120}/></div>

  // A failed load must never masquerade as "no subscription / free trial".
  if (loadError) return (
    <div style={{ padding: 40, textAlign: 'center' }}>
      <div style={{ fontFamily: mono, fontSize: 12, color: T.red, marginBottom: 14 }}>Couldn't load billing data — {loadError}</div>
      <Button variant="secondary" size="sm" onClick={loadData}>Retry</Button>
    </div>
  )

  return (
    <div style={{ maxWidth: 720 }}>

      {/* Platform admin tabs */}
      {isPlatformAdmin && (
        <div style={{ display: 'flex', gap: 4, marginBottom: 24, borderBottom: `1px solid ${T.border}`, paddingBottom: 0 }}>
          {[['billing','My Billing'],['admin','Admin: All Accounts']].map(([k,l]) => (
            <button key={k} onClick={()=>setAdminTab(k)} style={{
              fontFamily: SANS, fontSize: FS.sm, padding: '8px 16px', borderRadius: '8px 8px 0 0',
              border: 'none', cursor: 'pointer', transition: 'all 0.15s',
              background: adminTab===k ? T.gold+'22' : 'transparent',
              color: adminTab===k ? T.goldText : T.muted, fontWeight: adminTab===k ? 600 : 400,
            }}>{l}</button>
          ))}
        </div>
      )}

      {/* ── MY BILLING ── */}
      {adminTab === 'billing' && (
        <>
          <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 16 }}>
            Your subscriptions
          </div>

          {companies.map(co => {
            const sub = subs.find(s => s.company_id === co.id)
            const status = billingDisplayStatus(co, sub)
            const propCount = propCounts[co.id] ?? sub?.property_count ?? 0
            // A company with a live Stripe subscription changes payment
            // details and plan in the Stripe portal — a new checkout would
            // open a second subscription on the same customer.
            const hasLiveStripeSub = subscriptionGrantsLive(sub)
            const tierKey  = sub?.tier || 'starter'
            const monthly  = calcMonthlyPrice(propCount, tierKey)
            const tierMeta = TIERS[tierKey] || TIERS.starter
            const periodEnd = sub?.current_period_end ? new Date(sub.current_period_end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null
            const trialEnd = co.trial_ends_at ? new Date(co.trial_ends_at) : null
            const trialDaysLeft = trialEnd ? Math.max(0, Math.ceil((trialEnd - new Date()) / (1000*60*60*24))) : 0

            return (
              <div key={co.id} style={card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                      <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, padding: '2px 8px', borderRadius: 4, background: (co.color||T.gold)+'22', color: co.color||T.goldText, border: `1px solid ${(co.color||T.gold)}44` }}>{co.abbr}</span>
                      <span style={{ fontSize: 16, fontWeight: 600, color: T.text }}>{co.name}</span>
                    </div>
                    <StatusBadge status={status}/>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {status !== 'free_tier' && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end', marginBottom: 2 }}>
                          <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: tierMeta.color + '22', color: tierMeta.color, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            {tierMeta.label}
                          </span>
                        </div>
                        <div style={{ fontSize: 24, fontWeight: 700, color: T.goldText, letterSpacing: '-0.02em' }}><span style={{ fontSize: 13, color: T.muted, fontFamily: mono }}>from </span>{fmt(monthly)}<span style={{ fontSize: 13, color: T.muted, fontFamily: mono }}>/mo</span></div>
                        <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>
                          {propCount} {propCount===1?'property':'properties'} × £{tierMeta.pricePerProp}/mo · £10/mo minimum applies
                        </div>
                      </>
                    )}
                    {status === 'free_tier' && <div style={{ fontFamily: SANS, fontSize: FS.base, color: T.goldText, fontWeight: 700 }}>Free tier ✓</div>}
                  </div>
                </div>

                {/* Trial warning */}
                {status === 'trialing' && hasLiveStripeSub && trialEnd && trialDaysLeft > 0 && (
                  <div style={{ background: T.green+'22', border: `1px solid ${T.green}44`, borderRadius: 6, padding: '10px 14px', marginBottom: 12, fontFamily: SANS, fontSize: FS.sm, color: T.green }}>
                    Card on file. Your first payment is taken when the trial ends on {trialEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
                  </div>
                )}
                {status === 'trialing' && !hasLiveStripeSub && trialDaysLeft <= 7 && trialDaysLeft > 0 && (
                  <div style={{ background: T.amber+'22', border: `1px solid ${T.amber}44`, borderRadius: 6, padding: '10px 14px', marginBottom: 12, fontFamily: SANS, fontSize: FS.sm, color: T.amber }}>
                    Trial ends in {trialDaysLeft} day{trialDaysLeft!==1?'s':''}. Add a payment method to keep access.
                  </div>
                )}
                {status === 'needs_subscription' && (
                  <div style={{ background: T.amber+'22', border: `1px solid ${T.amber}44`, borderRadius: 6, padding: '10px 14px', marginBottom: 12, fontFamily: SANS, fontSize: FS.sm, color: T.amber }}>
                    {trialEnd ? 'Trial ended.' : 'No free trial on this company.'} Subscribe to activate it — until then it is read-only.
                  </div>
                )}
                {status === 'past_due' && (
                  <div style={{ background: T.red+'22', border: `1px solid ${T.red}44`, borderRadius: 6, padding: '10px 14px', marginBottom: 12, fontFamily: SANS, fontSize: FS.sm, color: T.red }}>
                    Payment failed. Update your payment method to restore full access.
                  </div>
                )}

                {periodEnd && <div style={{ fontFamily: mono, fontSize: 11, color: T.muted, marginBottom: 14 }}>Next billing date: {periodEnd}</div>}

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {(status === 'trialing' || status === 'needs_subscription') && !hasLiveStripeSub && (
                    <Button variant="primary" size="sm" onClick={() => handleCheckout(co.id, 'checkout')} disabled={!!working}>
                      {working===co.id ? 'Redirecting…' : 'Add payment method'}
                    </Button>
                  )}
                  {(status === 'past_due' || (status === 'trialing' && hasLiveStripeSub)) && (
                    <Button variant="primary" size="sm" onClick={() => handleCheckout(co.id, 'portal')} disabled={!!working}>
                      {working===co.id ? 'Redirecting…' : 'Update payment method'}
                    </Button>
                  )}
                  {status === 'active' && (
                    <Button variant="secondary" size="sm" onClick={() => handleCheckout(co.id, 'portal')} disabled={!!working}>
                      {working===co.id ? 'Redirecting…' : 'Manage subscription'}
                    </Button>
                  )}
                  {(status === 'active' || status === 'trialing' || status === 'needs_subscription') && tierKey !== 'investor' && !investorUnavailable && (
                    <Button variant="secondary" size="sm" onClick={() => hasLiveStripeSub ? handleCheckout(co.id, 'portal') : handleCheckout(co.id, 'subscribe', 'investor')} disabled={!!working} style={{color: TIERS.investor.color, borderColor: TIERS.investor.color}}>
                      {working===co.id ? 'Redirecting…' : <><Icon name="star" size={13} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 6 }}/>{`Upgrade to Investor — £${TIERS.investor.pricePerProp}/property`}</>}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </>
      )}

      {/* ── ADMIN: ALL ACCOUNTS ── */}
      {adminTab === 'admin' && isPlatformAdmin && (
        <>
          <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 16 }}>
            All customer accounts — {plural(allCompanies.length,'company','companies')}
          </div>
          <div style={{ background: T.amber+'22', border: `1px solid ${T.amber}44`, borderRadius: 6, padding: '10px 14px', marginBottom: 16, fontFamily: SANS, fontSize: FS.sm, color: T.amber }}>
            Toggle free tier to exempt any company from billing permanently.
          </div>
          {allCompanies.map(co => (
            <div key={co.id} style={{ ...card, padding: '16px 20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span style={{ fontFamily: mono, fontSize: FS.xs, fontWeight: 700, padding: '2px 8px', borderRadius: 4, background: (co.color||T.gold)+'22', color: co.color||T.goldText }}>{co.abbr}</span>
                    <span style={{ fontSize: 14, fontWeight: 600, color: T.text }}>{co.name}</span>
                    {co.is_free_tier && <span style={{ fontFamily: mono, fontSize: FS.xs, background: T.gold+'22', color: T.goldText, padding: '2px 8px', borderRadius: 6 }}>FREE TIER</span>}
                  </div>
                  <div style={{ fontFamily: mono, fontSize: FS.xs, color: T.muted }}>
                    Owner: {co.owner_email || co.owner_id?.slice(0,8)}
                    {co.free_tier_reason && <span style={{ marginLeft: 10, color: T.goldText }}>· {co.free_tier_reason}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted }}>{co.is_free_tier ? 'Free' : 'Paid'}</span>
                  <button role="switch" aria-checked={!!co.is_free_tier}
                    aria-label={`Free tier for ${co.name}`}
                    onClick={() => toggleFreeTier(co.id, co.is_free_tier)}
                    style={{ width: 40, height: 22, borderRadius: 11, border: 'none', padding: 0, background: co.is_free_tier ? T.gold : T.border, cursor: 'pointer', position: 'relative', transition: 'background 0.2s' }}>
                    <div style={{ position: 'absolute', top: 3, left: co.is_free_tier ? 21 : 3, width: 16, height: 16, borderRadius: 8, background: 'white', transition: 'left 0.2s' }}/>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
