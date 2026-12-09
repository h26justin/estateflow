// Agent weekly report: emails each letting agent a PDF of the Rent Tracker
// for every property they look after. First user:
// Gareth at Propertunity, Mondays 07:00 UK.
//
// Schedules live in public.agent_report_schedules (one row per owner + agent).
// pg_cron calls this hourly; a schedule sends on its weekday at or after its
// send hour in Europe/London, once: last_sent_at is claimed (compare-and-set)
// before sending and put back if the send fails, so a failed hourly run is
// retried by the next one that day and two runs can never both send. The UTC
// cron covers GMT and BST without editing. Schedules whose owner has no live
// company (company_is_live) are skipped.
//
// The report itself is src/lib/agentReport.js + agentReportPdf.js, and the
// email around it agentReportEmail.js, all bundled into ./report.bundle.js by
// scripts/build-agent-report.mjs, so the email is the same document as the
// Reports page download.
//
// Week on week: each real send stores the report's figures as a
// report_snapshots row (kind agent_weekly, no tenant names or notes), and the
// next report compares itself with the latest one. Until that kind is allowed
// by the table (supabase-migrations/2026-12-09_report_snapshots_agent_weekly.sql)
// the insert is refused and logged, and the report simply goes out without
// the comparison. Previews and dry runs never store one.
//
// Auth: x-cron-secret only (fails closed). Body options, all optional:
//   { "schedule_id": "<uuid>" }  only this schedule
//   { "preview": true }          send now to the schedule's cc list only (the
//                                owner), subject marked Preview, ignores
//                                enabled / day / hour, does not mark it sent
//   { "dry_run": true }          send nothing, return the headline figures
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET, and an email
// provider: GOOGLE_SA_KEY + GMAIL_SENDER (Gmail) or RESEND_API_KEY (Resend,
// what production uses today). Replies go to the schedule owner (first cc).

import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { encode as b64encode } from 'https://deno.land/std@0.190.0/encoding/base64.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
// Same jsPDF major as the web app (package.json); 2.5.x pulled a vulnerable
// dompurify. Only doc.output('arraybuffer') + drawing APIs are used here.
import { jsPDF } from 'https://esm.sh/jspdf@4.2.1'
import { sendGmail } from './gmail.ts'
import { buildAgentReport, drawAgentReportPdf, agentReportFilename, currentNotes, AGENT_REPORT_INCLUDE_NOTES, emailSubject, emailHtml, loadReportFonts, weeklySnapshot, WEEKLY_SNAPSHOT_KIND, FORMULA_VERSION } from './report.bundle.js'
import { secretMatches } from './secrets.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CRON_SECRET = Deno.env.get('CRON_SECRET') || ''
const GMAIL_SENDER = Deno.env.get('GMAIL_SENDER') || 'noreply@ownproperly.com'
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const LOGO_URL = 'https://www.ownproperly.com/icon-512.png'
// The site's own font files (public/fonts/*.ttf), so the PDF is set in the
// same faces as the website. If they cannot be fetched the report is drawn
// in Helvetica rather than held back.
const SITE_URL = 'https://www.ownproperly.com'

// Same joins the rent engine needs as fetchProperties (src/lib/api/_monolith.js).
const PROPERTY_SELECT = 'id,user_id,company_id,name,address,status,rent_pcm,rent_due_day,tenancy_end,tenant_since,tenant_name,stl_manager_id,vacant_since,managed_by,managed_by_agent_id,deleted_at,archived_at,' +
  'company:companies(id,name,color),' +
  'rent_payments(id,property_id,year,month,month_label,status,amount,period_start,period_end),' +
  'stl_bookings(id,rent_payment_id),' +
  'rent_receipts(id,tenancy_id,received_date,amount,kind,payer,source,review_status,reverses_receipt_id,rent_allocations(id,tenancy_id,rent_payment_id,target,amount,payment_plan_id)),' +
  'non_chargeable_periods(id,start_date,end_date,reason),' +
  'rent_overrides(id,rent_payment_id,state,reason,expected_amount,created_at),' +
  'tenancies(id,tenant_name,tenancy_start,tenancy_end,notice_received_date,expected_move_out,rent_amount,rent_frequency,rent_due_day,rent_due_anchor,payment_window_days,status,payment_source,benefit_type,benefit_contribution,tenant_contribution,benefit_frequency,benefit_next_payment_date,benefit_paid_to,opening_arrears,opening_arrears_date)'

const validEmail = (e: string) => /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(e)

// Weekday (0 = Sunday), hour and ISO date in Europe/London.
function londonNow(d = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { weekday, hour: Number(p.hour), iso: `${p.year}-${p.month}-${p.day}` }
}

// A PNG as { data, w, h } for jsPDF (width and height from the IHDR chunk).
// Anything that is not a PNG is skipped; the header then shows the name only.
async function loadPng(url: string): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const r = await fetch(url); if (!r.ok) return null
    const b = new Uint8Array(await r.arrayBuffer())
    if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4E || b[3] !== 0x47) return null
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return { data: 'data:image/png;base64,' + b64encode(b), w: dv.getUint32(16), h: dv.getUint32(20) }
  } catch (_) { return null }
}

// Every row of a query, past PostgREST's 1,000-row page.
async function allRows(build: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data || []))
    if (!data || data.length < 1000) return out
  }
}

// Short-term-let bookings, adjustments, managers and listing mappings for the
// owner's short-let properties: what stlIncome.js needs for the STL section.
async function loadStl(admin: any, props: any[]) {
  const stl = props.filter(p => p.status === 'short_term_let')
  if (!stl.length) return null
  const ids = stl.map(p => p.id)
  const coIds = [...new Set(stl.map(p => p.company_id).filter(Boolean))]
  const [bookings, adjustments, managers, mappings] = await Promise.all([
    allRows((a, b) => admin.from('stl_bookings')
      .select('id,property_id,source,status,arrival,departure,total_amount,channel_commission,hostaway_commission,hostaway_listing_id,lodgify_property_id')
      .in('property_id', ids).order('id').range(a, b)),
    allRows((a, b) => admin.from('stl_adjustments').select('id,property_id,adjustment_date,amount,kind')
      .in('property_id', ids).order('id').range(a, b)),
    admin.from('stl_managers').select('id,company_id,name,percentage,basis,active').in('company_id', coIds).then((r: any) => r.data || []),
    admin.from('hostaway_property_mappings').select('id,property_id,hostaway_listing_id').in('property_id', ids).then((r: any) => r.data || []),
  ])
  return { bookings, adjustments, managers, mappings }
}

// Company logos live in this project's public-assets bucket; nothing else is
// fetched. Uploads can be thousands of pixels square, too big to decode inside
// the edge CPU budget, so ask Storage for a 400px copy first.
const LOGO_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/public-assets/`
async function loadLogo(url: string) {
  if (!url.startsWith(LOGO_PREFIX)) return null
  const path = url.slice(LOGO_PREFIX.length).split('?')[0]
  const small = `${SUPABASE_URL}/storage/v1/render/image/public/public-assets/${path}?width=400&height=400&resize=contain&format=origin`
  return (await loadPng(small)) || (await loadPng(url))
}

async function sendReport({ to, cc, replyTo, subject, html, filename, pdf }: {
  to: string[]; cc: string[]; replyTo?: string; subject: string; html: string; filename: string; pdf: string
}) {
  const from = `Properly <${GMAIL_SENDER}>`
  if (Deno.env.get('GOOGLE_SA_KEY')) {
    await sendGmail({ from, to: to.join(', '), cc, replyTo, subject, html,
      attachments: [{ filename, contentType: 'application/pdf', base64: pdf }] })
    return
  }
  if (!RESEND_API_KEY) throw new Error('No email provider configured: set GOOGLE_SA_KEY or RESEND_API_KEY')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to, subject, html,
      ...(cc.length ? { cc } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      attachments: [{ filename, content: pdf }],
    }),
  })
  if (!res.ok) throw new Error(`Resend send failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
}

// Every arrears note version for these properties, reduced to the current
// one per property by the same currentNotes() the app uses. Paged so a
// large portfolio is never silently truncated at PostgREST's row cap.
// The figures of the last report this owner's schedule sent for the agent,
// to compare this one with. Null when there is none (or it cannot be read):
// the report then carries no "since the last report" figures.
async function loadPreviousSnapshot(admin: any, sch: any, today: string) {
  const { data, error } = await admin.from('report_snapshots').select('as_of,summary,lines')
    .eq('kind', WEEKLY_SNAPSHOT_KIND).eq('agent_id', sch.agent_id).eq('created_by', sch.user_id)
    .lt('as_of', today).order('as_of', { ascending: false }).order('created_at', { ascending: false }).limit(1)
  if (error) { console.error('[agent-weekly-report] previous snapshot', sch.id, error.message); return null }
  return data?.[0] || null
}

async function loadArrearsNotes(admin: any, props: any[]) {
  const ids = [...new Set(props.map((p: any) => p.id))]
  const rows: any[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100)
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from('arrears_notes')
        .select('id,property_id,period,reason,status,next_action,follow_up_date,owner,supersedes,created_at')
        .in('property_id', part).order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, from + 999)
      if (error) throw new Error(`arrears_notes: ${error.message}`)
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
  }
  return currentNotes(rows)
}

serve(async (req) => {
  const cronSecret = req.headers.get('x-cron-secret') || ''
  if (!secretMatches(cronSecret, CRON_SECRET)) return new Response('Forbidden', { status: 403 })

  let body: any = {}
  try { body = await req.json() } catch (_) { body = {} }
  const preview = body.preview === true
  const dryRun = body.dry_run === true
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const now = londonNow()

  let q = admin.from('agent_report_schedules').select('*, agent:estate_agents(id,name,user_id)')
  if (body.schedule_id) q = q.eq('id', body.schedule_id)
  else if (!preview && !dryRun) q = q.eq('enabled', true)
  const { data: schedules, error } = await q
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 })

  const results: any[] = []
  let mark: { data: string; w: number; h: number } | null | undefined
  let fonts: Record<string, string> | null | undefined
  for (const sch of schedules || []) {
    const due = sch.enabled && sch.weekday === now.weekday && Number.isInteger(sch.send_hour) && now.hour >= sch.send_hour
      && !(sch.last_sent_at && londonNow(new Date(sch.last_sent_at)).iso === now.iso)
    if (!preview && !dryRun && !due) { results.push({ id: sch.id, skipped: 'not due' }); continue }
    try {
      // Owner-scoped: an agent row belongs to one owner, and only that
      // owner's properties are ever read for their schedule.
      if (!sch.agent || sch.agent.user_id !== sch.user_id) throw new Error('agent does not belong to the schedule owner')
      const { data: props, error: pErr } = await admin.from('properties').select(PROPERTY_SELECT)
        .eq('user_id', sch.user_id).is('deleted_at', null).is('archived_at', null)
      if (pErr) throw new Error(pErr.message)
      // Only properties of live companies (company_is_live); none → skip.
      const liveCo = new Set<string>()
      for (const cid of [...new Set((props || []).map((p: any) => p.company_id).filter(Boolean))] as string[]) {
        const { data: live, error: liveErr } = await admin.rpc('company_is_live', { p_company_id: cid })
        if (liveErr) throw new Error(`company_is_live: ${liveErr.message}`)
        if (live === true) liveCo.add(cid)
      }
      if (!liveCo.size) { results.push({ id: sch.id, skipped: 'no live company' }); continue }
      const liveProps = (props || []).filter((p: any) => liveCo.has(p.company_id))
      const [{ data: cos }, { data: settings }] = await Promise.all([
        admin.from('companies').select('id,name,color').eq('user_id', sch.user_id),
        admin.from('company_settings').select('company_id,logo_url').eq('user_id', sch.user_id),
      ])
      const logoUrl = new Map((settings || []).map((r: any) => [r.company_id, r.logo_url]))
      const companies = (cos || []).map((c: any) => ({ ...c, logo_url: logoUrl.get(c.id) || null }))
      const stl = await loadStl(admin, liveProps)
      const notesByProperty = AGENT_REPORT_INCLUDE_NOTES ? await loadArrearsNotes(admin, liveProps) : null
      const previous = await loadPreviousSnapshot(admin, sch, now.iso)
      const model = buildAgentReport(liveProps, { agent: sch.agent, companies, asOf: now.iso, stl, includeNotes: AGENT_REPORT_INCLUDE_NOTES, notesByProperty, previous })
      if (dryRun) {
        const stlSummary = (model.stl || []).map((b: any) => ({ name: b.name, rooms: b.rooms, of: b.totalRooms, month: { ...b.month, months: undefined }, year: { ...b.year, months: undefined } }))
        results.push({ id: sch.id, summary: model.summary, lines: model.lines.length, stl: stlSummary, comparedWith: model.changes?.since || null }); continue
      }

      const to = ((preview ? sch.cc : sch.recipients) || []).filter(validEmail)
      const cc = preview ? [] : (sch.cc || []).filter(validEmail)
      if (!to.length) throw new Error(preview ? 'no cc address to preview to' : 'no recipients')
      if (mark === undefined) mark = await loadPng(LOGO_URL)
      if (fonts === undefined) fonts = await loadReportFonts(SITE_URL)
      const logos: Record<string, unknown> = {}
      await Promise.all(model.byCompany.map(async (g: any) => {
        const im = g.logoUrl ? await loadLogo(String(g.logoUrl)) : null
        if (im) logos[g.companyId] = im
      }))
      const doc = drawAgentReportPdf(jsPDF, model, { logos, mark, fonts })
      const pdf = b64encode(new Uint8Array(doc.output('arraybuffer')))
      const subject = emailSubject(model, preview)
      const send = () => sendReport({ to, cc, replyTo: (sch.cc || []).find(validEmail), subject, html: emailHtml(model), filename: agentReportFilename(model), pdf })
      if (!preview) {
        // Claim today's send first (compare-and-set on the last_sent_at we
        // read), so an overlapping run cannot send it too.
        let claim = admin.from('agent_report_schedules').update({ last_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', sch.id)
        claim = sch.last_sent_at ? claim.eq('last_sent_at', sch.last_sent_at) : claim.is('last_sent_at', null)
        const { data: claimed, error: claimErr } = await claim.select('id')
        if (claimErr) throw new Error(`claim: ${claimErr.message}`)
        if (!claimed?.length) { results.push({ id: sch.id, skipped: 'already sent' }); continue }
        try {
          await send()
        } catch (e) {
          // Release the claim so the next hourly run today retries.
          await admin.from('agent_report_schedules').update({ last_sent_at: sch.last_sent_at ?? null }).eq('id', sch.id)
          throw e
        }
        await admin.from('agent_report_schedules').update({ last_status: `sent ${model.summary.units} properties`, updated_at: new Date().toISOString() }).eq('id', sch.id)
        // Keep this report's figures for next week's comparison. The email
        // has gone, so a failure here is logged and never fails the run.
        const { error: snapErr } = await admin.from('report_snapshots').insert({ ...weeklySnapshot(model), formula_version: FORMULA_VERSION, created_by: sch.user_id })
        if (snapErr) console.error('[agent-weekly-report] snapshot', sch.id, snapErr.message)
      } else {
        await send()
      }
      results.push({ id: sch.id, sent: to.length + cc.length, preview, units: model.summary.units, pages: doc.getNumberOfPages(), fonts: fonts ? 'site' : 'fallback' })
    } catch (e) {
      const msg = (e as Error).message || String(e)
      console.error('[agent-weekly-report]', sch.id, msg)
      if (!preview && !dryRun) await admin.from('agent_report_schedules').update({ last_status: `error: ${msg.slice(0, 200)}`, updated_at: new Date().toISOString() }).eq('id', sch.id)
      results.push({ id: sch.id, error: msg })
    }
  }
  return new Response(JSON.stringify({ london: now, results }), { headers: { 'Content-Type': 'application/json' } })
})
