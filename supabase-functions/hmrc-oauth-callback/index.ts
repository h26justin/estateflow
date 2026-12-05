// HMRC gov.uk OAuth 2.0 — Authorization Code flow for MTD ITSA.
//
// Without this, the mtd-submit edge function falls back to its mock path
// (the SANDBOX-xxxxx reference) because no per-user access token exists.
// After this flow completes, mtd_settings has hmrc_access_token +
// hmrc_refresh_token + hmrc_token_expires_at, and mtd-submit hits the
// real HMRC sandbox (or production) Property Business API.
//
// Two modes:
//   action='start' (POST, JWT-authed) → builds the gov.uk authorize URL
//                                       and returns it; client redirects.
//   GET ?code=&state=                 → HMRC redirects user here after
//                                       consent. We exchange the code for
//                                       tokens, persist them, redirect
//                                       the user back into the app.
//
// State token is HMAC-SHA256 signed (see ./oauth-state.ts) and carries a
// one-time nonce persisted in oauth_nonces at start and burned at callback.
// return_to is validated against the app-origin allow-list.
//
// Browser binding (see "Browser binding" in ./oauth-state.ts): start
// returns a launch URL on this function (GET ?launch=...) rather than the
// HMRC URL. The launch hop — accepted only from an app-origin Referer —
// sets an HttpOnly/Secure/SameSite=Lax cookie and puts its hash in the
// state; the callback refuses a state whose cookie isn't present, so
// another person's HMRC consent can't be landed on this account.
//
// Env vars (set on Supabase already by Justin earlier today):
//   HMRC_CLIENT_ID
//   HMRC_CLIENT_SECRET
//   HMRC_BASE_URL          (https://test-api.service.hmrc.gov.uk for sandbox)
//   HMRC_OAUTH_REDIRECT    (https://<ref>.supabase.co/functions/v1/hmrc-oauth-callback)
//                           — MUST also be registered in the HMRC dev hub app
//                           or HMRC rejects with redirect_uri_mismatch
//   APP_RETURN_BASE        (https://ownproperly.com — where to bounce
//                           the user after success/failure)
//
// Required scopes for MTD ITSA Property Business:
//   read:self-assessment  write:self-assessment
//   (HMRC also issues finer-grained scopes per API but these cover all
//    the MTD ITSA endpoints we call.)

import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { encryptToken } from './encryption.ts'
import {
  signState, verifyState, safeReturnTo, escapeHtml,
  launchRefererAllowed, randomToken, sha256Hex, bindCookieHeader, clearBindCookieHeader, browserBindingMatches,
} from './oauth-state.ts'

const SUPABASE_URL        = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const HMRC_CLIENT_ID      = Deno.env.get('HMRC_CLIENT_ID') || ''
const HMRC_CLIENT_SECRET  = Deno.env.get('HMRC_CLIENT_SECRET') || ''
const HMRC_BASE_URL       = Deno.env.get('HMRC_BASE_URL') || 'https://test-api.service.hmrc.gov.uk'
const HMRC_OAUTH_REDIRECT = Deno.env.get('HMRC_OAUTH_REDIRECT') || `${SUPABASE_URL}/functions/v1/hmrc-oauth-callback`
const APP_RETURN_BASE     = Deno.env.get('APP_RETURN_BASE') || 'https://ownproperly.com'

const SCOPES = 'read:self-assessment write:self-assessment'

// Browser-binding cookie, path-scoped to this function's public URL.
const BIND_COOKIE = '__Secure-ef_hmrc_oauth_bind'
const BIND_PATH = (() => { try { return new URL(HMRC_OAUTH_REDIRECT).pathname } catch { return '/' } })()

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}

function jsonError(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// Friendly HTML for callback failures so the user sees something useful
// instead of raw JSON if they hit the GET endpoint directly. Callers must
// escapeHtml() any dynamic values interpolated into `body`.
function htmlPage(title: string, body: string, returnTo: string) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:-apple-system,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;color:#2A343C;line-height:1.5}
h1{color:#2A343C;letter-spacing:-0.02em}.err{background:#FEF2F2;border:1px solid #FECACA;border-radius:6px;padding:14px 16px;color:#991B1B;font-family:Menlo,monospace;font-size:13px}
a.btn{display:inline-block;margin-top:18px;padding:10px 18px;background:#A85546;color:#FFFFFF;border-radius:6px;text-decoration:none;font-weight:600}</style></head>
<body><h1>${escapeHtml(title)}</h1>${body}<a class="btn" href="${escapeHtml(safeReturnTo(returnTo, APP_RETURN_BASE))}">← Back to Properly</a></body></html>`, {
    status: 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const url = new URL(req.url)

  // ── Launch hop (GET ?launch=...) — top-level navigation from the app ──
  // Sets the browser-binding cookie, then 302s to HMRC's consent screen.
  if (req.method === 'GET' && url.searchParams.has('launch')) {
    const launch = await verifyState(url.searchParams.get('launch') || '')
    if (!launch || launch.kind !== 'hmrc_launch' || !launch.user_id || !launch.nonce) {
      return htmlPage('Link expired',
        `<p>This HMRC sign-in link has expired — please retry from Settings → MTD Tax.</p>`, APP_RETURN_BASE)
    }
    const returnTo = safeReturnTo(launch.return_to, APP_RETURN_BASE)
    if (!launchRefererAllowed(req)) {
      return htmlPage('Start from Properly',
        `<p>Please start the HMRC connection from Properly (Settings → MTD Tax).</p>`, returnTo)
    }
    const { data: live } = await admin.from('oauth_nonces')
      .select('nonce')
      .eq('nonce', launch.nonce).eq('user_id', launch.user_id)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    if (!live) {
      return htmlPage('Link expired',
        `<p>This HMRC sign-in link has expired — please retry from Settings → MTD Tax.</p>`, returnTo)
    }

    const bindValue = randomToken()
    const state = await signState({
      kind: 'hmrc_state',
      user_id: launch.user_id,
      return_to: returnTo,
      nonce: launch.nonce,
      bind: await sha256Hex(bindValue),
      exp: Date.now() + 15 * 60_000,
    })

    // HMRC's authorize URL lives on test-www / www tax.service.hmrc.gov.uk,
    // NOT on the api host. Derive from HMRC_BASE_URL.
    const isSandbox = HMRC_BASE_URL.includes('test-api')
    const authHost = isSandbox
      ? 'https://test-www.tax.service.hmrc.gov.uk'
      : 'https://www.tax.service.hmrc.gov.uk'
    const authorizeUrl = `${authHost}/oauth/authorize?` + new URLSearchParams({
      response_type: 'code',
      client_id: HMRC_CLIENT_ID,
      scope: SCOPES,
      redirect_uri: HMRC_OAUTH_REDIRECT,
      state,
    }).toString()
    return new Response(null, {
      status: 302,
      headers: {
        Location: authorizeUrl,
        'Set-Cookie': bindCookieHeader(BIND_COOKIE, bindValue, BIND_PATH),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    })
  }

  // ── HMRC redirected user back with ?code=&state= ──
  if (req.method === 'GET' && (url.searchParams.has('code') || url.searchParams.has('error'))) {
    const state = await verifyState(url.searchParams.get('state') || '')
    const returnTo = safeReturnTo(state?.return_to, APP_RETURN_BASE)
    const oauthError = url.searchParams.get('error')

    if (oauthError) {
      // User denied at HMRC, or HMRC rejected something
      const desc = url.searchParams.get('error_description') || ''
      return htmlPage(
        'HMRC connection cancelled',
        `<p>HMRC returned: <span class="err">${escapeHtml(oauthError)}${desc ? ' — ' + escapeHtml(desc) : ''}</span></p>
         <p>You can try again from <strong>Settings → MTD Tax</strong>.</p>`,
        returnTo,
      )
    }

    if (!state || state.kind !== 'hmrc_state' || !state.user_id || !state.nonce) {
      return htmlPage('Invalid OAuth state',
        `<p class="err">The state parameter from HMRC failed verification. This usually means the link was forged or tampered with — please retry from Settings → MTD Tax.</p>`,
        APP_RETURN_BASE)
    }

    // The browser finishing the flow must be the one that launched it.
    if (!(await browserBindingMatches(req, BIND_COOKIE, state.bind))) {
      return htmlPage('Invalid OAuth state',
        `<p class="err">This HMRC sign-in was not started from this browser — please retry from Settings → MTD Tax.</p>`,
        APP_RETURN_BASE)
    }

    // Burn the one-time nonce — a state that wasn't minted by our "start"
    // step (or that has already been used) doesn't get to write tokens.
    const { data: burned } = await admin.from('oauth_nonces')
      .delete()
      .eq('nonce', state.nonce)
      .eq('user_id', state.user_id)
      .gt('expires_at', new Date().toISOString())
      .select('nonce')
    if (!burned || burned.length === 0) {
      return htmlPage('Invalid OAuth state',
        `<p class="err">This sign-in link has expired or was already used — please retry from Settings → MTD Tax.</p>`,
        APP_RETURN_BASE)
    }

    if (!HMRC_CLIENT_ID || !HMRC_CLIENT_SECRET) {
      return htmlPage('HMRC not configured',
        `<p class="err">Server-side HMRC credentials aren't set. Justin needs to add HMRC_CLIENT_ID + HMRC_CLIENT_SECRET to Supabase secrets.</p>`,
        returnTo)
    }

    const code = url.searchParams.get('code')!

    // Exchange code for tokens.
    // HMRC uses POST form-encoded with client_id + client_secret in the body
    // (NOT Basic auth, unlike many providers).
    const tokenRes = await fetch(`${HMRC_BASE_URL}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: HMRC_CLIENT_ID,
        client_secret: HMRC_CLIENT_SECRET,
        redirect_uri: HMRC_OAUTH_REDIRECT,
        code,
      }),
    })

    if (!tokenRes.ok) {
      const txt = await tokenRes.text()
      console.error('HMRC token exchange failed:', tokenRes.status, txt.slice(0, 500))
      return htmlPage('HMRC token exchange failed',
        `<p>HMRC rejected our token exchange request (status ${tokenRes.status}).</p>
         <p>Common causes: redirect URI mismatch in HMRC dev hub, or wrong env (sandbox vs production).</p>`,
        returnTo)
    }

    const tokens = await tokenRes.json()
    // HMRC token response shape:
    //   { access_token, refresh_token, expires_in, scope, token_type }
    const expiresAt = new Date(Date.now() + (tokens.expires_in || 14400) * 1000).toISOString()

    // Encrypt tokens at rest when OWNPROPERLY_TOKEN_KEY is configured.
    // Returns null when the key is absent → caller falls back to plaintext
    // columns so existing deployments without the secret keep working.
    let encAccess: string | null = null
    let encRefresh: string | null = null
    try {
      encAccess  = await encryptToken(tokens.access_token)
      encRefresh = await encryptToken(tokens.refresh_token)
    } catch (e) {
      // Bad OWNPROPERLY_TOKEN_KEY (wrong length etc) — fail visibly
      // instead of silently saving plaintext. Details go to the server
      // log, not the page.
      console.error('HMRC token encryption failed (check OWNPROPERLY_TOKEN_KEY):', (e as Error).message)
      return htmlPage('HMRC token encryption failed',
        `<p class="err">The connection could not be stored securely. Please contact support.</p>`,
        returnTo)
    }

    // Persist tokens on the user's mtd_settings row. Upsert so this also
    // works if the user hasn't yet saved any other settings.
    const { error: upErr } = await admin.from('mtd_settings').upsert({
      user_id: state.user_id,
      // When we have ciphertext, NULL the plaintext column so a DB dump
      // alone can't impersonate the user. When we don't have a key, fall
      // back to plaintext so the legacy path keeps working.
      hmrc_access_token:           encAccess  ? null : tokens.access_token,
      hmrc_refresh_token:          encRefresh ? null : tokens.refresh_token,
      encrypted_hmrc_access_token:  encAccess  || null,
      encrypted_hmrc_refresh_token: encRefresh || null,
      hmrc_token_expires_at: expiresAt,
    }, { onConflict: 'user_id' })

    if (upErr) {
      console.error('mtd_settings upsert failed:', upErr.message, upErr.code, upErr.details, upErr.hint)
      return htmlPage('Could not save HMRC tokens',
        `<p class="err">Could not save the connection — please retry from Settings → MTD Tax. If it keeps failing, contact support.</p>`,
        returnTo)
    }

    // Success — bounce the user back into the app with a marker so the
    // MTD page can show a "Connected ✓" toast on first load.
    const sep = returnTo.includes('?') ? '&' : '?'
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${returnTo}${sep}hmrc_connected=1`,
        'Set-Cookie': clearBindCookieHeader(BIND_COOKIE, BIND_PATH),
      },
    })
  }

  // ── Programmatic "start" — return the authorize URL ──
  const authHeader = req.headers.get('Authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
  if (!token) return jsonError(401, 'Missing Authorization header')
  const { data: userData, error: userErr } = await admin.auth.getUser(token)
  const caller = userData?.user
  if (userErr || !caller) return jsonError(401, 'Invalid or expired session')

  try {
    const body = await req.json().catch(() => ({}))
    if (body.action !== 'start') return jsonError(400, 'Unknown action — expected {action:"start"}')

    if (!HMRC_CLIENT_ID) {
      return jsonError(503, 'HMRC OAuth not configured — set HMRC_CLIENT_ID supabase secret.')
    }

    // Mint and persist a one-time nonce so the callback can prove this
    // state was issued by us to this user (burned on first use).
    const nonce = crypto.randomUUID()
    const { error: nonceErr } = await admin.from('oauth_nonces').insert({
      nonce, user_id: caller.id, provider: 'hmrc',
    })
    if (nonceErr) {
      console.error('oauth_nonces insert failed:', nonceErr.message)
      return jsonError(500, 'Could not start HMRC OAuth — please try again')
    }
    // Opportunistic cleanup of expired nonces (cheap, fire-and-forget)
    admin.from('oauth_nonces').delete().lt('expires_at', new Date().toISOString()).then(() => {}, () => {})

    // Short-lived launch token; the launch hop (GET ?launch=) binds the
    // browser and builds the real HMRC authorize URL + state. The client
    // still just does window.location.href = authorize_url.
    const launch = await signState({
      kind: 'hmrc_launch',
      user_id: caller.id,
      return_to: safeReturnTo(body.return_to, APP_RETURN_BASE),
      nonce,
      exp: Date.now() + 5 * 60_000,
    })
    const authorizeUrl = `${HMRC_OAUTH_REDIRECT}?` + new URLSearchParams({ launch }).toString()

    return new Response(JSON.stringify({ authorize_url: authorizeUrl }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error('hmrc-oauth start failed:', (e as Error).message)
    return jsonError(500, 'Could not start HMRC OAuth — please try again')
  }
})
