// Bank statement upload: stores transactions a landlord parsed from their own
// CSV / OFX statement (src/lib/bankStatement.js) in bank_transactions.
//
// Why a function: bank_transactions and bank_accounts are server-owned
// (2026-10-14_financial_server_owned_columns.sql): the browser cannot insert
// them. Rows written here are tagged by their connection, provider
// 'statement_upload', so a statement line is never mistaken for a line from
// a live bank feed.
//
// It only stores. Nothing is matched to rent here; the landlord matches in
// Bank Inbox, where the client guard checks they can edit that property.
//
// Body: {
//   account_id?: uuid                  an existing statement-upload account
//   account?: { name, sort_code?, last4? }   or the account to create / reuse
//   rows: [{ date: 'YYYY-MM-DD', amount, description?, counterparty?, currency?, external_id }]
// }
// Returns { account_id, received, inserted, skipped }.

import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const PROVIDER = 'statement_upload'
const MAX_ROWS = 5000

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

class UserError extends Error {}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '')

function validDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  const y = d.getUTCFullYear()
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && y >= 1990 && y <= 2100
}

function cleanRows(input: unknown) {
  if (!Array.isArray(input) || input.length === 0) throw new UserError('No transactions in this statement')
  if (input.length > MAX_ROWS) throw new UserError(`Too many lines in one upload (max ${MAX_ROWS}), split the statement by date`)
  const out = []
  const ids = new Set<string>()
  for (const [i, r] of input.entries()) {
    const date = str(r?.date, 10)
    const amount = typeof r?.amount === 'number' ? Math.round(r.amount * 100) / 100 : NaN
    const externalId = str(r?.external_id, 200)
    if (!validDate(date)) throw new UserError(`Line ${i + 1}: unreadable date`)
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) >= 100_000_000) throw new UserError(`Line ${i + 1}: unreadable amount`)
    if (!externalId) throw new UserError(`Line ${i + 1}: missing id`)
    if (ids.has(externalId)) continue
    ids.add(externalId)
    const currency = str(r?.currency, 3).toUpperCase()
    out.push({
      provider_transaction_id: externalId,
      posted_at: date + 'T12:00:00Z',  // midday UTC: the date shows the same in UK time all year
      amount,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : 'GBP',
      description: str(r?.description, 500) || null,
      counterparty: str(r?.counterparty, 200) || null,
    })
  }
  return out
}

async function statementConnection(admin: any, userId: string) {
  const { data: existing, error } = await admin.from('bank_connections')
    .select('id').eq('user_id', userId).eq('provider', PROVIDER)
    .order('created_at', { ascending: true }).limit(1).maybeSingle()
  if (error) throw error
  if (existing) return existing.id as string
  const { data, error: insErr } = await admin.from('bank_connections')
    .insert({ user_id: userId, provider: PROVIDER, institution_name: 'Statement uploads', status: 'active' })
    .select('id').single()
  if (insErr) throw insErr
  return data.id as string
}

async function resolveAccount(admin: any, userId: string, body: any) {
  if (body.account_id) {
    const { data, error } = await admin.from('bank_accounts')
      .select('id, connection:bank_connections!inner(provider)')
      .eq('id', body.account_id).eq('user_id', userId).maybeSingle()
    if (error) throw error
    if (!data || data.connection?.provider !== PROVIDER) throw new UserError('That statement account was not found')
    return data.id as string
  }
  const name = str(body.account?.name, 80)
  const sortCode = digits(body.account?.sort_code).slice(0, 6)
  const last4 = digits(body.account?.last4).slice(-4)
  if (!name && !(sortCode.length === 6 && last4.length === 4)) throw new UserError('Give the account a name')
  // One account per real bank account: keyed by sort code + last four when
  // known, otherwise by the name the landlord typed.
  const key = sortCode.length === 6 && last4.length === 4 ? `sc:${sortCode}:${last4}` : `name:${name.toLowerCase()}`
  const connectionId = await statementConnection(admin, userId)
  const { data, error } = await admin.from('bank_accounts').upsert({
    connection_id: connectionId,
    user_id: userId,
    provider_account_id: key,
    display_name: name || `Account ending ${last4}`,
    account_number_last4: last4 || null,
    sort_code: sortCode || null,
    currency: 'GBP',
  }, { onConflict: 'connection_id,provider_account_id' }).select('id').single()
  if (error) throw error
  return data.id as string
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const token = (req.headers.get('Authorization') || '').replace('Bearer ', '')
  const { data: userData } = await admin.auth.getUser(token)
  const user = userData?.user
  if (!user) return json({ error: 'Unauthorised' }, 401)

  let body: any = {}
  try { body = await req.json() } catch { return json({ error: 'Invalid request' }, 400) }

  try {
    const rows = cleanRows(body.rows)
    const accountId = await resolveAccount(admin, user.id, body)

    let inserted = 0
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500).map(r => ({ ...r, account_id: accountId, user_id: user.id }))
      const { data, error } = await admin.from('bank_transactions')
        .upsert(batch, { onConflict: 'account_id,provider_transaction_id', ignoreDuplicates: true })
        .select('id')
      if (error) throw error
      inserted += (data || []).length
    }

    await admin.from('bank_connections')
      .update({ last_synced_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('user_id', user.id).eq('provider', PROVIDER)

    return json({ account_id: accountId, received: rows.length, inserted, skipped: rows.length - inserted })
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400)
    console.error('bank-statement-upload failed:', e)
    return json({ error: 'Something went wrong saving this statement, please try again' }, 500)
  }
})
