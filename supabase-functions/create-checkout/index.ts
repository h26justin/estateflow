// Stripe Checkout session creator.
//
// Creates (or reuses) a Stripe customer per company, then opens a
// Checkout Session for either initial subscription signup ('checkout'
// action) or the customer portal ('portal' action).
//
// CRITICAL FIXES (May 2026 vs prior version):
//
//   1. Redirect domain — previously hard-coded to www.ownproperly.com.
//      Users on the apex `ownproperly.com` got bounced to www after
//      payment, lost their browser session (localStorage is per-origin
//      and the two hostnames are different origins), and landed back at
//      the login screen. Now reads from the request body's
//      `return_origin` (which the client sends as window.location.origin)
//      with a safe-list of allowed origins. Falls back to apex.
//
//   2. Session metadata — previously only set metadata on
//      `subscription_data` and `customer`. The `checkout.session.completed`
//      webhook event reads `obj.metadata` (i.e. the session's own
//      metadata) and was silently skipping because that was empty.
//      Now sets it at session level too so the webhook can look it up.
//
//   3. Cancel URL points back through the trial gate, not /billing
//      success page. Cleaner UX — user just lands where they were.
//
// Nov 2026: a checkout request for a customer that already has a live
// Stripe subscription returns a billing-portal URL instead (still { url }),
// so "Upgrade" / "Add payment method" can never open a second subscription.
//
// Dec 2026: a card added while the in-app trial still has more than 48 hours
// left sets subscription_data.trial_end, so the first charge lands when the
// trial ends instead of at checkout (./trial.ts).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { billedQuantity, countBillableProperties, floorQuantity } from './billing.ts'
import { companyRoleFor, roleIsAdmin } from './authz.ts'
import { checkoutTrialEnd } from './trial.ts'

const STRIPE_SECRET_KEY  = Deno.env.get('STRIPE_SECRET_KEY')!
const SUPABASE_URL       = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY   = Deno.env.get('SERVICE_ROLE_KEY')!
const STRIPE_PRICE_ID    = Deno.env.get('STRIPE_PRICE_ID')!
// Per-tier pricing. Starter = STRIPE_PRICE_ID (legacy name kept so existing
// deploys keep working); Investor = STRIPE_PRICE_ID_INVESTOR.
const STRIPE_PRICE_ID_INVESTOR = Deno.env.get('STRIPE_PRICE_ID_INVESTOR') || ''

// Safe-list of origins we'll honour for return_url. Anything else
// falls back to APEX_URL — defence against open-redirect via the
// optional `return_origin` request param.
const APEX_URL = 'https://ownproperly.com'
const ALLOWED_ORIGINS = new Set([
  'https://ownproperly.com',
  'https://www.ownproperly.com',
  'http://localhost:5173',
  'http://localhost:3000',
])

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() })

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return err('Unauthorized', 401)

    const { data: { user } } = await createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!)
      .auth.getUser(authHeader.replace('Bearer ', ''))
    if (!user) return err('Unauthorized', 401)

    const body = await req.json().catch(() => ({}))
    const { company_id, action, return_origin, tier: rawTier } = body

    if (!company_id) return err('company_id required')

    // Tier is server-validated — the webhook persists it from session
    // metadata, so it must never be a free-text passthrough.
    if (rawTier != null && rawTier !== 'starter' && rawTier !== 'investor') {
      return err('Invalid tier — must be "starter" or "investor"')
    }
    const tier = rawTier === 'investor' ? 'investor' : 'starter'
    let priceId = STRIPE_PRICE_ID
    if (tier === 'investor') {
      if (!STRIPE_PRICE_ID_INVESTOR) {
        return err('The Investor plan isn\'t available for self-serve checkout yet — please contact support to upgrade.', 400, 'investor_unavailable')
      }
      priceId = STRIPE_PRICE_ID_INVESTOR
    }

    // Resolve the redirect base — honour client's origin if it's in
    // the safe-list, else apex. This means localhost devs return to
    // localhost; production users stay on whichever domain they came in on.
    const baseUrl = ALLOWED_ORIGINS.has(return_origin) ? return_origin : APEX_URL

    const { data: company } = await supabase.from('companies').select('*').eq('id', company_id).single()
    const { data: sub } = await supabase.from('subscriptions').select('*').eq('company_id', company_id).single()

    // SECURITY: verify the caller actually has the right to manage billing
    // for THIS company. Without this check an authenticated attacker can:
    //   * call action='portal' with any company_id → receive a billing-
    //     portal URL pointing at the victim's Stripe customer, then cancel
    //     or modify the victim's subscription.
    //   * call action='checkout' with another tenant's company_id →
    //     overwrite their stripe_customer_id with the attacker's metadata,
    //     diverting future invoice events to the attacker's row.
    //
    // Allowed: platform admin, company owner, or an access row whose
    // effective role (role-first, see ./authz.ts) is owner / admin — the
    // same rules as has_company_write's admin tier.
    if (!company) return err('Company not found', 404)
    const role = await companyRoleFor(supabase, user.id, user.email, company_id)
    if (!roleIsAdmin(role)) return err('You do not have permission to manage billing for this company', 403)

    const portalUrl = async (customer: string) => {
      const portalRes = await stripe('POST', '/billing_portal/sessions', {
        customer,
        return_url: `${baseUrl}?billing=success`,
      })
      return portalRes.url
    }

    if (action === 'portal') {
      if (!sub?.stripe_customer_id) return err('No subscription found')
      return ok({ url: await portalUrl(sub.stripe_customer_id) })
    }

    // Never open a second subscription. If Stripe already holds a live
    // subscription for this customer (paying, trialing, or failing payment),
    // send the caller to the billing portal instead — card updates and plan
    // changes happen there, by the customer, in Stripe's own UI. Checked
    // against Stripe, not just our row, so a missed webhook can't let a
    // second subscription through. Response shape stays { url }.
    if (sub?.stripe_customer_id) {
      const live = await hasLiveStripeSubscription(sub.stripe_customer_id)
      const rowLive = !!sub.stripe_subscription_id && LIVE_STRIPE_STATUSES.includes(sub.status)
      if (live || rowLive) return ok({ url: await portalUrl(sub.stripe_customer_id) })
    }

    // Real billable count (Trash excluded). Fail rather than bill on a guess.
    const propertyCount = await countBillableProperties(supabase, company_id)
    if (propertyCount === null) throw new Error('could not count properties')
    // £10/month floor as a minimum quantity (5 Starter / 2 Investor). Stored
    // on the subscription as min_quantity so sync-subscription-quantity keeps
    // applying it as the portfolio changes.
    const minQuantity = floorQuantity(tier)

    let customerId = sub?.stripe_customer_id
    if (!customerId) {
      const customer = await stripe('POST', '/customers', {
        email: user.email,
        name: company?.name || user.email,
        metadata: { company_id, owner_id: user.id },
      })
      customerId = customer.id
      // SECURITY (Oct 2026): creating the Stripe customer must NOT grant
      // liveness. This used to upsert status 'trialing', which
      // company_is_live() counted as live with no expiry — so opening
      // checkout and abandoning it unlocked the company for good. Only
      // stripe-webhook may set active / trialing / past_due, once Stripe
      // confirms a subscription. Here we just remember the customer id:
      //   * existing row → set stripe_customer_id only, status untouched
      //     (a free_tier / canceled row keeps what it had);
      //   * no row       → insert with status 'incomplete' (not live).
      // The webhook upserts on company_id, so it updates this same row.
      if (sub) {
        const { error: upErr } = await supabase.from('subscriptions')
          .update({ stripe_customer_id: customerId, updated_at: new Date().toISOString() })
          .eq('company_id', company_id)
          .is('stripe_customer_id', null)
        if (upErr) throw new Error(`subscriptions update: ${upErr.message}`)
      } else {
        const { error: insErr } = await supabase.from('subscriptions').insert({
          company_id, owner_id: user.id,
          stripe_customer_id: customerId,
          status: 'incomplete',
          property_count: propertyCount,
        })
        if (insErr) throw new Error(`subscriptions insert: ${insErr.message}`)
      }
    }

    // Card added mid-trial: Stripe holds the first charge until the in-app
    // trial ends (subscription status 'trialing' until then). A free-tier
    // company never reaches checkout with a trial worth keeping, and an owner's
    // second company has trial_ends_at NULL, so both bill now as before.
    const trialEnd = company.is_free_tier ? null : checkoutTrialEnd(company.trial_ends_at, Date.now())

    const session = await stripe('POST', '/checkout/sessions', {
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: billedQuantity(propertyCount, minQuantity) }],
      // Metadata at THREE levels:
      //   - session.metadata        → read by checkout.session.completed
      //   - subscription_data       → propagates to subscription.created
      //   - customer.metadata       → set when we created the customer above
      // This way any one of the webhook events can identify the company.
      metadata: { company_id, owner_id: user.id, tier },
      subscription_data: {
        metadata: { company_id, owner_id: user.id, tier, min_quantity: minQuantity },
        ...(trialEnd ? { trial_end: trialEnd } : {}),
      },
      success_url: `${baseUrl}?billing=success`,
      cancel_url: `${baseUrl}?billing=cancelled`,
      allow_promotion_codes: true,
    })

    return ok({ url: session.url })

  } catch (e) {
    console.error('checkout error:', e)
    return err('Billing is temporarily unavailable — please try again', 500)
  }
})

// Subscription statuses where the customer still has a subscription that
// bills (or is trying to). A new checkout for any of these double-bills.
const LIVE_STRIPE_STATUSES = ['active', 'trialing', 'past_due', 'unpaid']

// True if any of the customer's Stripe subscriptions is live. Read-only.
// Throws on a Stripe error — we must not open checkout on a guess.
async function hasLiveStripeSubscription(customerId: string): Promise<boolean> {
  const qs = new URLSearchParams({ customer: customerId, status: 'all', limit: '100' })
  const res = await fetch(`https://api.stripe.com/v1/subscriptions?${qs}`, {
    headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` },
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error?.message || 'Stripe error')
  return (data.data || []).some((s: any) => LIVE_STRIPE_STATUSES.includes(s?.status))
}

async function stripe(method: string, path: string, body: object) {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: encode(body),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error?.message || 'Stripe error')
  return data
}

function encode(obj: object, prefix = ''): string {
  return Object.entries(obj).map(([k, v]) => {
    const key = prefix ? `${prefix}[${k}]` : k
    if (typeof v === 'object' && v !== null) return encode(v as object, key)
    return `${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`
  }).join('&')
}

function corsHeaders() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
}
function ok(data: object) {
  return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...corsHeaders() } })
}
// `code` is an optional machine-readable error identifier — clients switch on
// it instead of regex-matching the human message (which is free to change).
function err(msg: string, status = 400, code?: string) {
  return new Response(JSON.stringify({ error: msg, ...(code ? { code } : {}) }), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders() } })
}
