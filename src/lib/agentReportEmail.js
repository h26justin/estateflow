// ── AGENT RENT REPORT EMAIL ─────────────────────────────────────────────────
// The email the weekly agent report PDF travels in (agent-weekly-report edge
// function). It is the headlines only: every figure is a count or total from
// the same buildAgentReport() model the attached PDF draws, so the two can
// never disagree.
//
// Pure functions, no React, no Supabase: bundled into the edge function with
// the report itself (scripts/build-agent-report.mjs) and tested here.
//
// Property names and amounts appear in the body; tenant names stay in the
// attachment only.

import { dateLong, dateShort } from './agentReportPdf'

export const APP_URL = 'https://www.ownproperly.com/#/rent'
const LOCKUP_URL = 'https://www.ownproperly.com/brand/email-lockup.png'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money0 = n => '£' + Math.round(Number(n) || 0).toLocaleString('en-GB')
// Short money for the subject line: £48.8k, £950.
const moneyK = n => {
  const v = Math.round(Number(n) || 0)
  return Math.abs(v) >= 10000 ? `£${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : money0(v)
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const owedOf = c => c.shortfallYear + c.arrears

const INK = '#2A343C', MUTED = '#5A6269', RED = '#B8392D', AMBER = '#8A5600', GREEN = '#2F6F47', BLUE = '#2D6FA8'
const STATUS_COLOUR = { reviewed: MUTED, review: AMBER, no_record: BLUE, disputed: '#6E44B8', query: '#1F7F8C' }

export function emailSubject(model, preview = false) {
  const owed = model.summary.shortfallYear + model.summary.arrears
  const head = model.owing.length ? `${moneyK(owed)} owed across ${plural(model.owing.length, 'property', 'properties')}` : 'nothing owed'
  return `${preview ? '[Preview] ' : ''}Rent report ${dateLong(model.asOf)}: ${head}`
}

// The largest debts, for the table under the rent owed headline.
export function topOwing(model, count = 5) {
  return model.owing.slice(0, count).map(c => ({ name: c.name, since: c.oldestMissed || '', owed: owedOf(c), status: c.owedStatus?.label || '', statusKey: c.owedStatus?.key || '', isNew: !!c.newOwing }))
}

/** What moved since the last report, as { tone, label, value, detail } rows. Empty with nothing to compare. */
export function emailChanges(model) {
  const ch = model.changes
  if (!ch) return []
  const names = list => list.slice(0, 3).map(x => x.name).join('; ') + (list.length > 3 ? ` and ${list.length - 3} more` : '')
  const out = []
  if (ch.received != null) out.push({ tone: ch.received > 0 ? 'ok' : 'info', label: 'Rent received', value: money0(ch.received), detail: '' })
  out.push(ch.cleared.length
    ? { tone: 'ok', label: 'Arrears cleared', value: money0(ch.clearedTotal), detail: names(ch.cleared) }
    : { tone: 'info', label: 'Arrears cleared', value: 'None', detail: '' })
  out.push(ch.newOwing.length
    ? { tone: 'bad', label: 'New arrears', value: money0(ch.newOwingTotal), detail: names(ch.newOwing) }
    : { tone: 'ok', label: 'New arrears', value: 'None', detail: '' })
  out.push({
    tone: ch.owed.delta > 0 ? 'bad' : ch.owed.delta < 0 ? 'ok' : 'info', label: 'Rent owed',
    value: ch.owed.delta === 0 ? 'No change' : `${ch.owed.delta > 0 ? 'Up' : 'Down'} ${money0(Math.abs(ch.owed.delta))}`,
    detail: `${money0(ch.owed.old)} last time, ${money0(ch.owed.new)} now`,
  })
  return out
}

/** The headline lines: { tone: 'bad'|'warn'|'ok'|'info', title, text }. */
export function emailHeadlines(model) {
  const s = model.summary
  const owedTotal = s.shortfallYear + s.arrears
  const out = []

  if (model.owing.length) {
    const verify = s.owedSplit?.toVerify > 0 ? ` ${money0(s.owedSplit.toVerify)} of it is still to verify.` : ''
    out.push({ tone: 'bad', title: 'Rent owed', text: `${money0(owedTotal)} across ${plural(model.owing.length, 'property', 'properties')}.${verify}` })
  } else {
    out.push({ tone: 'ok', title: 'Rent owed', text: 'Nothing overdue: every collectible month is paid.' })
  }

  const notLet = model.notLet.filter(c => !c.stl)
  if (notLet.length) {
    const byLabel = new Map()
    for (const c of notLet) byLabel.set(c.letLabel, (byLabel.get(c.letLabel) || 0) + 1)
    const parts = [...byLabel.entries()].sort((x, y) => y[1] - x[1]).map(([l, n]) => `${n} ${String(l).toLowerCase()}`).join(', ')
    const cost = s.emptyCost > 0 ? ` ${money0(s.emptyCost)} a month of rent is not coming in from the ones ready to let.` : ''
    out.push({ tone: 'warn', title: 'Not let', text: `${notLet.length} of ${s.units}: ${parts}.${cost}` })
  }

  // Leaving dates that have already gone by are records to fix, not the
  // next tenant to leave.
  const notice = model.lines.filter(c => c.status === 'notice_given')
  if (notice.length) {
    const next = notice.filter(c => c.tenancyEndIso && !c.tenancyEndPassed).map(c => c.tenancyEndIso).sort()[0]
    const passed = notice.filter(c => c.tenancyEndPassed)
    const stale = passed.length ? ` ${plural(passed.length, 'leaving date has', 'leaving dates have')} already passed (${passed.map(c => c.name).slice(0, 3).join('; ')}): the record needs updating.` : ''
    out.push({ tone: 'warn', title: 'Notice given', text: `${plural(notice.length, 'tenant')} leaving${next ? `, the next on ${dateLong(next)}` : ''}.${stale}` })
  }

  const gaps = (model.records || []).filter(r => ['no_tenancy', 'no_start', 'no_tenant', 'no_empty_since', 'no_rent'].includes(r.key))
  if (gaps.length) {
    const words = { no_tenancy: 'with no tenancy record', no_start: 'with no tenancy start date', no_tenant: 'with no tenant name', no_empty_since: 'not let with no empty-since date', no_rent: 'with no rent set' }
    out.push({ tone: 'info', title: 'Records to complete', text: gaps.map(r => `${r.count} ${words[r.key]}`).join(', ') + '. The list is in the PDF.' })
  }
  return out
}

/**
 * The email body.
 * @param {object} model  buildAgentReport() output
 * @param {object} [o]    { appUrl }: where "Open the Rent Tracker" goes
 */
export function emailHtml(model, { appUrl = APP_URL } = {}) {
  const s = model.summary
  const tones = { bad: RED, warn: AMBER, ok: GREEN, info: BLUE }
  const owedTotal = s.shortfallYear + s.arrears
  const month = MONTHS_LONG[model.thisMonth.month - 1]
  const share = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '-')

  // Four figures, two a row so they hold up on a phone. Label, value and note
  // sit in the same place in every card, so the values line up.
  const card = (label, value, note, colour = INK) => `<td valign="top" width="50%" style="padding:12px 14px;background:#F6F1EC;border-radius:6px">
        <div style="font-size:10px;line-height:14px;color:${MUTED};text-transform:uppercase;letter-spacing:0.08em;white-space:nowrap">${esc(label)}</div>
        <div style="font-size:22px;line-height:28px;font-weight:700;color:${colour};white-space:nowrap">${esc(value)}</div>
        <div style="font-size:12px;line-height:16px;color:${MUTED}">${esc(note)}</div>
      </td>`
  const row = cells => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:6px 0;margin:0 0 6px"><tr>${cells}</tr></table>`
  const cards = row(
    card(`Collected ${model.year}`, money0(s.yearCollected), `${s.yearRate == null ? '-' : Math.round(s.yearRate) + '%'} of ${money0(s.yearDue)} due`) +
    card(`${month} so far`, money0(s.monthCollected), `${share(s.monthCollected, s.monthDue)} of ${money0(s.monthDue)} due this month`)) +
    row(
      card('Rent owed', money0(owedTotal), s.owedSplit?.toVerify > 0 ? `${money0(s.owedSplit.toVerify)} to verify, ${plural(s.owingCount, 'property', 'properties')}` : plural(s.owingCount, 'property', 'properties'), owedTotal > 0 ? RED : GREEN) +
      card('Not let', `${s.notLetUnits} of ${s.units}`, s.emptyCost > 0 ? `${money0(s.emptyCost)}/mo ready to let` : 'none ready to let'))

  const heading = t => `<p style="margin:22px 0 8px;font-weight:700;font-size:14px;color:${INK}">${esc(t)}</p>`

  const changes = emailChanges(model)
  const changesHtml = changes.length ? heading(`Since the last report (${dateShort(model.changes.since)})`) +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E6DED6;border-radius:6px">${changes.map((c, i) => `<tr>
        <td style="padding:8px 12px;font-size:13px;color:${MUTED};${i ? 'border-top:1px solid #EFE8E1;' : ''}white-space:nowrap" width="120">${esc(c.label)}</td>
        <td style="padding:8px 12px;font-size:14px;font-weight:700;color:${tones[c.tone]};${i ? 'border-top:1px solid #EFE8E1;' : ''}white-space:nowrap" width="90">${esc(c.value)}</td>
        <td style="padding:8px 12px;font-size:12px;line-height:1.4;color:${MUTED};${i ? 'border-top:1px solid #EFE8E1;' : ''}">${esc(c.detail)}</td>
      </tr>`).join('')}</table>` : ''

  const top = topOwing(model)
  const th = (t, right) => `<th align="${right ? 'right' : 'left'}" style="padding:6px 10px;font-size:10px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:0.06em;border-bottom:1px solid #E6DED6">${t}</th>`
  const topHtml = top.length ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:2px 0 14px">
      <tr>${th('Largest')}${th('Since')}${th('Status')}${th('Owed', true)}</tr>${top.map(t => `<tr>
        <td style="padding:7px 10px;font-size:13px;color:${INK};border-bottom:1px solid #EFE8E1">${esc(t.name)}${t.isNew ? ` <span style="font-size:10px;font-weight:700;color:${RED}">NEW</span>` : ''}</td>
        <td style="padding:7px 10px;font-size:12px;color:${MUTED};border-bottom:1px solid #EFE8E1;white-space:nowrap">${esc(t.since)}</td>
        <td style="padding:7px 10px;font-size:12px;color:${STATUS_COLOUR[t.statusKey] || MUTED};border-bottom:1px solid #EFE8E1">${esc(t.status)}</td>
        <td align="right" style="padding:7px 10px;font-size:13px;font-weight:700;color:${RED};border-bottom:1px solid #EFE8E1;white-space:nowrap">${esc(money0(t.owed))}</td>
      </tr>`).join('')}</table>` : ''

  const line = h => `<tr><td style="padding:9px 0 9px 12px;border-left:3px solid ${tones[h.tone]};font-size:14px;line-height:1.5;color:${INK}"><b style="color:${tones[h.tone]}">${esc(h.title)}.</b> ${esc(h.text)}${h.title === 'Rent owed' ? topHtml && `<div style="margin-top:8px">${topHtml}</div>` : ''}</td></tr><tr><td style="height:6px"></td></tr>`
  const lines = emailHeadlines(model).map(line).join('')

  return `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;max-width:620px;margin:0 auto;padding:28px 22px;color:${INK}">
    <div style="text-align:center;margin-bottom:22px"><img src="${LOCKUP_URL}" alt="Properly" style="height:36px;width:auto"/></div>
    <h2 style="margin:0 0 6px;font-size:20px">Rent report</h2>
    <p style="margin:0 0 18px;color:${MUTED};font-size:14px">${esc(dateLong(model.asOf))} &middot; ${s.units} properties managed by ${esc(model.agent?.name || 'you')}</p>
    <div style="margin:0 -6px">${cards}</div>
    ${changesHtml}
    ${heading('What needs attention')}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${lines}</table>
    <p style="margin:18px 0 0;color:${MUTED};font-size:13px;line-height:1.6">The full detail, property by property and company by company, is in the attached PDF. Rent owed means rent still unpaid after its payment window.</p>
    <p style="margin:20px 0 0"><a href="${esc(appUrl)}" style="display:inline-block;background:#A85546;color:#FFFFFF;padding:11px 22px;border-radius:6px;text-decoration:none;font-weight:700;font-size:14px">Open the Rent Tracker</a></p>
    <p style="margin:26px 0 0;color:#676C71;font-size:11px;line-height:1.6;text-align:center">Sent every week by Properly on behalf of the property owner.<br/>Replies go to the owner. To change who gets this report, or when, reply to this email.</p>
  </div>`
}
