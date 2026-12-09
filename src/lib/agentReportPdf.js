// ── AGENT RENT REPORT PDF ───────────────────────────────────────────────────
// The weekly report for a letting agent (agentReport.js), built to be read in
// a minute and acted on:
//
//   page 1   the position: what moved since the last report, the year's rent
//            due vs collected and how much of what is owed is still to
//            verify, this month, the rent roll and what empty properties
//            cost, every status, and one line per company
//   page 2+  what needs doing: rent owed in one table (who to chase, how old
//            the debt is, where it stands, the written reason and the next
//            step), notices given, every property not let, and the records
//            to complete
//   then     each company on its own page in its brand colours: logo, its
//            figures, its statuses, and a one-line-per-property register
//            with the year's months as coloured squares. Companies with
//            nothing let share one page.
//   then     short-term lets: nights, occupancy, average nightly rate, income
//            after platform fees and after the manager's fee, month by month
//
// drawAgentReportPdf() takes the jsPDF constructor and pre-loaded images, so
// the browser (bundled jsPDF, lib/pdfLibs) and the agent-weekly-report edge function
// (jsPDF from esm.sh) draw exactly the same document. Built-in Helvetica only.

import { loadJsPDF } from './pdfLibs'
import { PALETTE as P, fitBox, hexToRgb, mix, loadPdfImage } from './reportPdfKit'
import { GO_LIVE } from './rentEngine'


const WHITE = [255, 255, 255]
const hex = h => hexToRgb(h)
// Month colours: the Rent Tracker's light-theme status pairs, [ink, fill].
const TILE = {
  paid:            [hex('#147A49'), hex('#CFEBDB')],
  due:             [hex('#8A5600'), hex('#F6E2BF')],
  part_paid:       [hex('#8A5600'), hex('#F6E2BF')],
  missed:          [hex('#A83328'), hex('#F2C9C3')],
  not_collectible: [hex('#5C6168'), hex('#E6E4DE')],
  stl:             [hex('#6E44B8'), hex('#E2D7F6')],
}
const LEGACY_KEY = { paid: 'paid', overdue: 'missed', missed: 'missed', late: 'due', partial: 'due' }
// Status colours, light versions of the tracker's STATUS_CFG.
const PILL = {
  rented:           hex('#147A49'),
  short_term_let:   hex('#6E44B8'),
  notice_given:     hex('#8A5600'),
  let_agreed:       hex('#8A6A12'),
  on_rental_market: hex('#1F7F8C'),
  vacant:           hex('#A83328'),
  refurb:           hex('#2D6FA8'),
}
const RED = TILE.missed[0], GREEN = TILE.paid[0], AMBER = TILE.due[0]
const GO_LIVE_YEAR = GO_LIVE.slice(0, 4)

// A company's brand colour. Very light colours would vanish on white paper,
// so they fall back to the Properly accent.
function brandColour(h) {
  const c = hexToRgb(h)
  if (!c) return P.gold
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255
  return lum > 0.8 ? P.gold : c
}

const money0 = n => '£' + Math.round(Number(n) || 0).toLocaleString('en-GB')
const pct = n => (n == null ? '-' : `${Math.round(n)}%`)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
// Locale-free date formatting: Deno's Intl data is not guaranteed to match
// the browser's, and the email must read the same as the download.
const parts = iso => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() } }
// A value that is not an ISO date (properties.tenancy_end is free text and
// holds things like "Monthly Rolling" or "2nd August 2025") is shown as
// written rather than rendered "undefined undefined".
const isIsoDate = v => /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) && !Number.isNaN(Date.parse(String(v).slice(0, 10)))
export const dateShort = iso => { if (!iso) return '-'; if (!isIsoDate(iso)) return String(iso).trim() || '-'; const p = parts(iso); return `${p.d} ${MONTHS[p.m - 1]} ${p.y}` }
export const dateLong = iso => { if (!isIsoDate(iso)) return iso ? String(iso).trim() : '-'; const p = parts(iso); return `${DAYS[p.dow]} ${p.d} ${MONTHS_LONG[p.m - 1]} ${p.y}` }

// Helvetica only has Latin-1 glyphs. The middle dot is one of them and is the
// separator throughout, as in the email.
const clean = s => String(s ?? '')
  .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/…/g, '...').replace(/•/g, '·')
  .replace(/[^\t\n -~ -ÿ]/g, '').replace(/ {2,}/g, ' ').trim()
const DOT = ' · '

export function agentReportFilename(model) {
  const who = clean(model.agent?.name || 'Agent').replace(/[^A-Za-z0-9]+/g, ' ').trim()
  return `${who} rent report ${model.asOf}.pdf`
}

// Colour of each owed status (agentReport.js OWED_STATUS).
const STATUS_INK = {
  reviewed: hex('#2C3842'), review: hex('#8A5600'), no_record: hex('#2D6FA8'),
  disputed: hex('#6E44B8'), query: hex('#1F7F8C'),
}

/**
 * Draw the report. Returns the jsPDF document.
 * @param {Function} JsPDF  the jsPDF constructor
 * @param {object}   model  buildAgentReport() output
 * @param {object}  [opts]
 * @param {object}  [opts.logos]  { [companyId]: { data, w, h } } PNG data URLs
 * @param {object}  [opts.mark]   the Properly icon, same shape
 */
export function drawAgentReportPdf(JsPDF, model, { logos = {}, mark = null } = {}) {
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const W = 210, H = 297, M = 12, CW = W - M * 2, BOTTOM = H - 16
  const s = model.summary
  const monthLong = MONTHS_LONG[model.thisMonth.month - 1]
  const owedTotal = s.shortfallYear + s.arrears
  let y = 0

  const font = (size, style = 'normal', color = P.ink) => { doc.setFontSize(size); doc.setFont('helvetica', style); doc.setTextColor(...color) }
  const text = (str, x, yy, o) => doc.text(clean(str), x, yy, o)
  const width = str => doc.getTextWidth(clean(str))
  const wrap = (str, w) => doc.splitTextToSize(clean(str), Math.max(w, 4))
  // Text that must stay on one line inside `w` mm: the type steps down to
  // `min` points first, and only then is it cut, with dots to show it.
  // The font (style and colour) must already be set; returns the size used.
  function put(str, x, yy, w, { align, size, min = Math.max(5.6, size - 0.8) } = {}) {
    let t = clean(str), sz = size
    doc.setFontSize(sz)
    while (doc.getTextWidth(t) > w && sz > min) { sz = Math.max(min, sz - 0.3); doc.setFontSize(sz) }
    if (doc.getTextWidth(t) > w) {
      while (t.length > 1 && doc.getTextWidth(`${t}...`) > w) t = t.slice(0, -1).trimEnd()
      t = `${t}...`
    }
    doc.text(t, x, yy, align === 'right' ? { align: 'right' } : align === 'center' ? { align: 'center' } : undefined)
    return sz
  }
  // Up to `max` wrapped lines, the last one ending in dots when there is more.
  function lines(str, w, max) {
    const all = wrap(str, w)
    if (all.length <= max) return all
    const out = all.slice(0, max)
    let last = out[max - 1]
    while (last.length > 1 && doc.getTextWidth(`${last}...`) > w) last = last.slice(0, -1).trimEnd()
    out[max - 1] = `${last}...`
    return out
  }
  const img = (im, x, yy, w, h) => { try { doc.addImage(im.data, 'PNG', x, yy, w, h, im.alias || undefined, 'FAST') } catch (_) { /* unreadable image */ } }
  // One alias per image so a logo repeated on every page is embedded once.
  Object.entries(logos).forEach(([id, im]) => { if (im) im.alias = `logo-${id}` })
  if (mark) mark.alias = 'properly-mark'

  let brand = P.gold
  const paper = () => { doc.setFillColor(...WHITE); doc.rect(0, 0, W, H, 'F'); doc.setFillColor(...brand); doc.rect(0, 0, W, 3, 'F') }
  // onNewPage draws whatever a continuation page starts with (a running
  // head, the table header), so callers never draw a header again themselves.
  let onNewPage = null
  const newPage = () => { doc.addPage(); paper(); y = 10; if (onNewPage) onNewPage() }
  const ensure = h => { if (y + h > BOTTOM) newPage() }
  const coColour = id => brandColour(model.byCompany.find(g => g.companyId === id)?.color)

  function sectionTitle(title, sub, accent = P.gold, need = 22) {
    ensure(need)
    font(12, 'bold'); text(title, M, y + 5)
    if (sub) { font(7.6, 'normal', P.muted); text(sub, W - M, y + 5, { align: 'right' }) }
    doc.setFillColor(...accent); doc.rect(M, y + 7.4, 22, 0.9, 'F')
    y += 12
  }

  // A row of figure tiles. items: { label, value, sub, color }
  function tiles(items, h = 21) {
    ensure(h + 4)
    const gap = 4, kw = (CW - gap * (items.length - 1)) / items.length
    items.forEach((k, j) => {
      const x = M + j * (kw + gap), col = k.color || P.ink
      doc.setFillColor(...mix(col === P.ink ? P.faint : col, WHITE, 0.08)); doc.roundedRect(x, y, kw, h, 2, 2, 'F')
      doc.setFillColor(...col); doc.rect(x, y + 3, 1.1, h - 6, 'F')
      font(6.6, 'bold', P.muted); put(k.label.toUpperCase(), x + 4.5, y + 6.2, kw - 7, { size: 6.6 })
      font(15, 'bold', col); put(k.value, x + 4.5, y + 13.4, kw - 7, { size: 15, min: 9 })
      if (k.sub) { font(6.4, 'normal', P.faint); put(k.sub, x + 4.5, y + 18, kw - 7, { size: 6.4, min: 5.4 }) }
    })
    y += h + 5
  }

  // Status guide: one tile per status, every status always shown.
  const STATUS_ORDER = [['rented', 'Rented'], ['notice_given', 'Notice given'], ['let_agreed', 'Let agreed'], ['on_rental_market', 'On the market'], ['vacant', 'Vacant'], ['refurb', 'Refurbing'], ['short_term_let', 'Short-term let']]
  function statusGuide(cards, title) {
    ensure(26)
    font(6.8, 'bold', P.muted); text(title, M, y + 3); y += 5
    const gap = 2.6, n = STATUS_ORDER.length, tw = (CW - gap * (n - 1)) / n, th = 15
    STATUS_ORDER.forEach(([k, label], i) => {
      const count = cards.filter(c => c.status === k).length
      const col = count ? PILL[k] : mix(P.faint, WHITE, 0.6)
      const x = M + i * (tw + gap)
      doc.setFillColor(...mix(count ? col : P.faint, WHITE, count ? 0.1 : 0.05)); doc.roundedRect(x, y, tw, th, 1.8, 1.8, 'F')
      doc.setFillColor(...col); doc.rect(x, y + 2, 0.9, th - 4, 'F')
      font(14, 'bold', col); text(String(count), x + tw / 2, y + 8.2, { align: 'center' })
      font(6.2, 'bold', count ? col : mix(P.faint, WHITE, 0.7)); put(label, x + tw / 2, y + 12.4, tw - 2, { size: 6.2, align: 'center' })
    })
    y += th + 6
  }

  // A table that carries on over pages, repeating its header. cols:
  // [{ label, w (mm), align }]; rows: [{ cells, bar, tint, sub }]; totals:
  // cells. A row's `sub` is a second, wrapped line of small print under it:
  // a string, or { t, next } where `next` is set in darker type on its own
  // line. The last three rows (and the totals) always travel together, so a
  // page never ends up carrying one stray row.
  function table(cols, rows, { emptyText = '', totals = null, rh = 6.4, size = 7.6, subLines = 2 } = {}) {
    const xs = []; let acc = M
    cols.forEach(c => { xs.push(acc); acc += c.w })
    const cx = (i, a) => a === 'right' ? xs[i] + cols[i].w - 2.5 : xs[i] + 2.5
    const head = () => {
      doc.setFillColor(...P.head); doc.rect(M, y, CW, 6.6, 'F')
      cols.forEach((c, i) => { font(6.2, 'bold', P.muted); put(c.label.toUpperCase(), cx(i, c.align), y + 4.4, c.w - 3, { size: 6.2, align: c.align, min: 5 }) })
      y += 6.6
    }
    const cell = (c, i, yy, bold) => {
      if (c == null || c === '') return
      const v = typeof c === 'object' ? c : { t: c }
      const w = cols[i].w - 4
      if (v.pill) {
        // A status in a tinted lozenge.
        font(6.2, 'bold', v.color || P.slate)
        const tw = Math.min(width(v.t) + 4, w + 1), px = cols[i].align === 'right' ? xs[i] + cols[i].w - 2 - tw : xs[i] + 2
        doc.setFillColor(...mix(v.color || P.slate, WHITE, 0.12)); doc.roundedRect(px, yy - 3, tw, 4.2, 1.2, 1.2, 'F')
        put(v.t, px + tw / 2, yy, tw - 2.4, { size: 6.2, align: 'center', min: 5.2 })
        return
      }
      font(v.size || size, v.bold || bold ? 'bold' : 'normal', v.color || P.slate)
      const tagW = v.tag ? 8 : 0
      put(v.t ?? '', cx(i, cols[i].align), yy, w - tagW, { size: v.size || size, align: cols[i].align })
      if (v.tag) {
        const tx = cx(i, cols[i].align) + Math.min(width(v.t), w - tagW) + 1.4
        doc.setFillColor(...RED); doc.roundedRect(tx, yy - 2.6, 6.6, 3.4, 0.9, 0.9, 'F')
        font(4.8, 'bold', WHITE); text(v.tag, tx + 3.3, yy - 0.1, { align: 'center' })
      }
    }
    // Lay each row out first: its small print decides its height.
    const SUBW = CW - 7
    font(6.4, 'normal')
    const laid = rows.map(r => {
      const sub = r.sub ? (typeof r.sub === 'object' ? r.sub : { t: r.sub }) : null
      const a = sub?.t ? lines(sub.t, SUBW, subLines) : []
      const b = sub?.next ? lines(sub.next, SUBW, 1) : []
      return { r, a, b, h: rh + (a.length + b.length) * 2.9 + (a.length + b.length ? 0.9 : 0) }
    })
    const totalH = totals ? 7 : 0
    ensure(6.6 + laid.slice(0, 3).reduce((t, l) => t + l.h, 0) + (laid.length <= 3 ? totalH : 0))
    const prev = onNewPage
    onNewPage = () => { if (prev) prev(); head() }
    head()
    if (!rows.length) { font(8, 'normal', GREEN); text(emptyText, M + 3, y + 5); y += 11; onNewPage = prev; return }
    laid.forEach((l, i) => {
      const tail = laid.length - i === 3 ? laid.slice(i).reduce((t, x) => t + x.h, 0) + totalH : 0
      if (y + l.h > BOTTOM || (tail && y + tail > BOTTOM)) newPage()
      const { r } = l
      if (r.tint) { doc.setFillColor(...r.tint); doc.rect(M, y, CW, l.h, 'F') }
      if (r.bar) { doc.setFillColor(...r.bar); doc.rect(M, y + 1.2, 1, l.h - 2.4, 'F') }
      r.cells.forEach((c, j) => cell(c, j, y + rh / 2 + 1.3))
      let sy = y + rh + 1.6
      font(6.4, 'normal', P.muted); l.a.forEach(t => { doc.text(t, M + 2.5, sy); sy += 2.9 })
      font(6.4, 'bold', P.slate); l.b.forEach(t => { doc.text(t, M + 2.5, sy); sy += 2.9 })
      doc.setDrawColor(...P.rule); doc.setLineWidth(0.15); doc.line(M, y + l.h, W - M, y + l.h)
      y += l.h
    })
    if (totals) {
      if (y + 7 > BOTTOM) newPage()
      doc.setFillColor(...P.tile); doc.rect(M, y, CW, 7, 'F')
      totals.forEach((c, i) => cell(c, i, y + 4.7, true))
      y += 7
    }
    onNewPage = prev
    y += 6
  }
  const red = v => ({ t: v > 0 ? money0(v) : '-', color: v > 0 ? RED : P.faint, bold: v > 0 })
  const rateColour = r => (r == null ? P.faint : r >= 95 ? GREEN : r >= 85 ? AMBER : RED)
  const none = { t: '-', color: P.faint }

  // ── Page 1: the position ──────────────────────────────────────────────
  paper()
  y = 9
  let tx = M
  if (mark) { const b = fitBox(mark.w, mark.h, 12, 12); img(mark, M, y, b.w, b.h); tx = M + b.w + 4 }
  font(18, 'bold'); text('Rent report', tx, y + 6.5)
  font(9.5, 'normal', P.muted)
  text([model.agent?.name || 'Agent', `${s.units} properties`, dateLong(model.asOf)].join(DOT), tx, y + 12)
  y += 17
  doc.setDrawColor(...P.border); doc.setLineWidth(0.25); doc.line(M, y, W - M, y)
  doc.setFillColor(...P.gold); doc.rect(M, y - 0.5, 28, 1, 'F')
  y += 5

  // What moved since the last report went out.
  const ch = model.changes
  if (ch) {
    const count = (n, word) => `${n} ${n === 1 ? word : (word === 'property' ? 'properties' : word + 's')}`
    const items = [
      ch.received != null && { label: 'Rent received', value: money0(ch.received), color: ch.received > 0 ? GREEN : P.muted },
      { label: 'Arrears cleared', value: ch.cleared.length ? money0(ch.clearedTotal) : 'None', sub: ch.cleared.length ? count(ch.cleared.length, 'property') : '', color: ch.cleared.length ? GREEN : P.muted },
      { label: 'New arrears', value: ch.newOwing.length ? money0(ch.newOwingTotal) : 'None', sub: ch.newOwing.length ? count(ch.newOwing.length, 'property') : '', color: ch.newOwing.length ? RED : P.muted },
      { label: 'Rent owed', value: ch.owed.delta === 0 ? 'No change' : `${ch.owed.delta > 0 ? 'Up' : 'Down'} ${money0(Math.abs(ch.owed.delta))}`, sub: `was ${money0(ch.owed.old)}`, color: ch.owed.delta > 0 ? RED : ch.owed.delta < 0 ? GREEN : P.muted },
    ].filter(Boolean)
    const h = 12.5, lw = 34, iw = (CW - lw) / items.length
    doc.setFillColor(...P.tile); doc.roundedRect(M, y, CW, h, 2, 2, 'F')
    font(6.4, 'bold', P.muted); text('SINCE THE LAST REPORT', M + 4, y + 5.4)
    font(7, 'normal', P.slate); text(`${dateShort(ch.since)}${DOT}${ch.days} days`, M + 4, y + 9.4)
    items.forEach((it, i) => {
      const x = M + lw + i * iw
      doc.setDrawColor(...P.border); doc.setLineWidth(0.2); doc.line(x, y + 2.5, x, y + h - 2.5)
      font(6, 'bold', P.muted); text(it.label.toUpperCase(), x + 3.5, y + 4.8)
      font(9.5, 'bold', it.color); put(it.value, x + 3.5, y + 9.6, iw - 5, { size: 9.5, min: 7 })
      if (it.sub) { const vw = width(it.value); font(6.2, 'normal', P.faint); put(it.sub, x + 3.5 + vw + 2, y + 9.6, iw - 7 - vw, { size: 6.2, min: 5.2 }) }
    })
    y += h + 5
  } else y += 1

  sectionTitle(`Rent in ${model.year} so far`, 'long-term lets, every month whose payment window has closed')
  const split = s.owedSplit
  tiles([
    { label: 'Rent due', value: money0(s.yearDue), sub: `1 Jan to ${dateShort(model.asOf)}, window closed` },
    { label: 'Collected', value: money0(s.yearCollected), color: GREEN, sub: 'received against that rent' },
    { label: 'Collected %', value: pct(s.yearRate), color: rateColour(s.yearRate), sub: 'of the rent due' },
    { label: 'Owed', value: money0(owedTotal), color: owedTotal > 0 ? RED : GREEN,
      sub: split?.toVerify > 0 ? `${money0(split.toVerify)} to verify${DOT}${s.owingCount} properties` : `${s.missedMonths} missed months, ${s.owingCount} properties` },
  ])

  sectionTitle(`${monthLong} ${model.year}`, 'this month so far')
  tiles([
    { label: `Due in ${monthLong}`, value: money0(s.monthDue), sub: 'rent for this month' },
    { label: 'Collected so far', value: money0(s.monthCollected), color: GREEN, sub: s.monthDue ? `${Math.round((s.monthCollected / s.monthDue) * 100)}% of the month` : '' },
    { label: 'Still to come', value: money0(s.monthStill), color: s.monthStill > 0 ? AMBER : GREEN, sub: 'due later this month' },
    { label: 'Rent roll', value: `${money0(s.rentRoll)}/mo`, sub: 'monthly rent of the long-term lets' },
  ])
  // What empty properties cost.
  font(8, 'normal', P.slate)
  const emptyBits = [`Empty and ready to let: ${money0(s.emptyCost)}/mo of rent not coming in`]
  if (s.refurbRent > 0) emptyBits.push(`In refurb: ${money0(s.refurbRent)}/mo once let`)
  text(emptyBits.join(DOT), M, y + 1); y += 7

  statusGuide(model.lines, `STATUS OF ALL ${s.units} PROPERTIES`)

  sectionTitle('By company', 'worst collection first')
  table([
    { label: 'Company', w: 44 }, { label: 'Let', w: 20, align: 'right' }, { label: 'Rent roll', w: 22, align: 'right' },
    { label: `Due ${model.year}`, w: 24, align: 'right' }, { label: 'Collected', w: 24, align: 'right' },
    { label: '%', w: 12, align: 'right' }, { label: 'Owed', w: 20, align: 'right' }, { label: 'Empty /mo', w: 20, align: 'right' },
  ], [...model.byCompany].sort((a, b) => (a.yearRate ?? 101) - (b.yearRate ?? 101)).map(g => ({
    bar: brandColour(g.color),
    // A company with no rent due yet shows dashes, not a row of green zeros.
    cells: [{ t: g.company, bold: true, color: P.ink }, `${g.cards.filter(c => c.let).length} of ${g.cards.length}`,
      g.rentRoll ? money0(g.rentRoll) : none, g.yearDue ? money0(g.yearDue) : none, g.yearDue ? { t: money0(g.yearCollected), color: GREEN } : none,
      { t: pct(g.yearRate), color: rateColour(g.yearRate), bold: true }, red(g.owed), { t: g.emptyCost ? money0(g.emptyCost) : '-', color: g.emptyCost ? AMBER : P.faint }],
  })), { totals: [{ t: 'All companies' }, `${s.letUnits} of ${s.units}`, money0(s.rentRoll), money0(s.yearDue), { t: money0(s.yearCollected), color: GREEN }, { t: pct(s.yearRate), color: rateColour(s.yearRate) }, red(owedTotal), { t: money0(s.emptyCost), color: AMBER }] })

  if (model.stl?.length) {
    const mo = MONTHS[model.thisMonth.month - 1]
    sectionTitle('Short-term lets', `after platform fees and the manager's fee`)
    table([
      { label: 'Building', w: 44 }, { label: 'Rooms open', w: 20, align: 'right' }, { label: `${mo} occupancy`, w: 24, align: 'right' },
      { label: 'Avg per night', w: 22, align: 'right' }, { label: `${mo} to owner`, w: 24, align: 'right' },
      { label: 'Occupancy', w: 28, align: 'right' }, { label: `${model.year} to owner`, w: 24, align: 'right' },
    ], model.stl.map(b => ({
      bar: PILL.short_term_let,
      cells: [{ t: b.name, bold: true, color: P.ink }, `${b.rooms} of ${b.totalRooms}`, pct(b.month.occupancy), b.year.adr ? money0(b.year.adr) : '-',
        { t: money0(b.month.toOwner), color: GREEN }, `${pct(b.year.occupancy)}${b.year.occupancyFrom ? ` since ${b.year.occupancyFrom}` : ''}`, { t: money0(b.year.toOwner), color: GREEN, bold: true }],
    })))
  }

  // Small print, wrapped to the page. What the records are missing is on the
  // next page under Records to complete, not buried here.
  const notes = [
    'Owed = rent still unpaid after its payment window. Due = collected + owed; rent still inside its window is shown under this month.',
    `Collection % = rent collected / rent due, 1 Jan to ${dateShort(model.asOf)}, months whose payment window has closed only. Rent tracking starts 1 Jan ${GO_LIVE_YEAR}.`,
  ]
  if (split?.toVerify > 0) notes.push(`To verify = owed on properties with no tenancy record (an estimate), no written explanation yet, a note that says nothing is owed, or a note marked for investigation.`)
  if (s.aged?.total > 0) notes.push(`Owed by age: days since each payment window closed${s.aged.historic > 0 ? '; historic = opening arrears from before tracking began, age unknown' : ''}.`)
  font(6.6, 'normal', P.muted)
  const noteLines = notes.flatMap(n => wrap(n, CW))
  ensure(noteLines.length * 3.2 + 2)
  noteLines.forEach(n => { doc.text(n, M, y + 2); y += 3.2 })

  // ── What needs doing ─────────────────────────────────────────────────
  newPage()
  font(16, 'bold'); text('What needs doing', M, y + 6); y += 12

  const owing = model.owing
  const owedOf = c => c.shortfallYear + c.arrears
  sectionTitle('Rent owed', `${owing.length} ${owing.length === 1 ? 'property' : 'properties'}, largest first`, RED)

  // How much of it can be relied on, status by status.
  if (split?.parts?.length && (split.notesKnown || split.toVerify > 0)) {
    const parts = split.notesKnown ? split.parts : [{ key: 'rest', label: 'Tenancy on record', amount: split.reviewed, count: owing.length - split.toVerifyCount }, ...split.parts]
    const gap = 2.6, n = Math.max(parts.length, 4), tw = (CW - gap * (n - 1)) / n, th = 13
    ensure(th + 5)
    parts.filter(x => x.count).forEach((x, i) => {
      const col = STATUS_INK[x.key] || P.slate, px = M + i * (tw + gap)
      doc.setFillColor(...mix(col, WHITE, 0.08)); doc.roundedRect(px, y, tw, th, 1.8, 1.8, 'F')
      doc.setFillColor(...col); doc.rect(px, y + 2, 0.9, th - 4, 'F')
      font(11, 'bold', col); put(money0(x.amount), px + 4, y + 6, tw - 6, { size: 11, min: 8 })
      font(6.4, 'bold', col); put(`${x.label}${DOT}${x.count}`, px + 4, y + 10.4, tw - 6, { size: 6.4, min: 5.2 })
    })
    y += th + 4
  }

  // One row per property: who owes, since when, how old the debt is, and
  // where it stands. Under each, the company, the written reason and the
  // next step. With includeNotes off there is no reason text at all.
  const withNotes = !!model.includeNotes
  const hasHistoric = s.aged?.historic > 0
  const age = (v, col) => ({ t: v > 0 ? money0(v) : '-', color: v > 0 ? col : P.faint, bold: v > 0 })
  const ageCells = a => [age(a['0-30'], AMBER), age(a['31-60'], RED), age(a['61-90'], RED), age(a['90+'], RED), ...(hasHistoric ? [age(a.historic, P.slate)] : [])]
  const AW = 13
  const ageCols = [{ label: '0-30 days', w: AW + 1, align: 'right' }, { label: '31-60', w: AW, align: 'right' }, { label: '61-90', w: AW, align: 'right' }, { label: '90+', w: AW, align: 'right' }, ...(hasHistoric ? [{ label: 'Historic', w: AW, align: 'right' }] : [])]
  const ageW = ageCols.reduce((t, c) => t + c.w, 0)
  const fixed = 15 + ageW + 17 + 31
  const nameW = Math.round((CW - fixed) * 0.6)
  table([
    { label: 'Property', w: nameW }, { label: 'Tenant', w: CW - fixed - nameW }, { label: 'Since', w: 15, align: 'right' },
    ...ageCols, { label: 'Owed', w: 17, align: 'right' }, { label: 'Status', w: 31, align: 'right' },
  ], owing.map(c => {
    const said = withNotes && c.explanation && c.explanation !== 'Awaiting review' ? c.explanation : ''
    const next = c.nextAction ? `Next: ${c.nextAction}${c.actionOwner ? ` (${c.actionOwner})` : ''}${c.followUp ? `, by ${dateShort(c.followUp)}` : ''}` : ''
    return {
      bar: coColour(c.companyId),
      cells: [{ t: c.name, bold: true, color: P.ink, tag: c.newOwing ? 'NEW' : null }, c.tenant || { t: c.let ? 'not recorded' : 'no tenant now', color: P.faint },
        c.oldestMissed || '-', ...ageCells(c.aged), red(owedOf(c)),
        c.owedStatus?.label ? { t: c.owedStatus.label, pill: true, color: STATUS_INK[c.owedStatus.key] } : ''],
      sub: { t: [shortCo(c.company), c.missedMonths ? `${c.missedMonths} ${c.missedMonths === 1 ? 'month' : 'months'} missed` : '', said].filter(Boolean).join(DOT), next },
    }
  }), {
    emptyText: 'Nothing owed: every collectible month is paid.',
    totals: owing.length ? ['Total', '', '', ...ageCells(s.aged), red(owedTotal), ''] : null,
  })

  // The same money company by company.
  if (owing.length && model.byCompany.length > 1) {
    const cos = model.byCompany.filter(g => g.aged?.total > 0).sort((a, b) => b.aged.total - a.aged.total)
    ensure(12 + cos.length * 6.4 + 7)
    font(6.8, 'bold', P.muted); text('OWED BY COMPANY AND AGE', M, y + 3); y += 5
    const rest = CW - ageW - 20 - 24
    table([{ label: 'Company', w: rest }, ...ageCols, { label: 'Owed', w: 20, align: 'right' }, { label: 'To verify', w: 24, align: 'right' }],
      cos.map(g => ({ bar: brandColour(g.color), cells: [{ t: g.company, bold: true, color: P.ink }, ...ageCells(g.aged), red(g.aged.total), g.toVerify > 0 ? { t: money0(g.toVerify), color: STATUS_INK.review } : none] })),
      { totals: ['All companies', ...ageCells(s.aged), red(s.aged.total), split?.toVerify > 0 ? { t: money0(split.toVerify), color: STATUS_INK.review } : ''] })
  }

  // Tenants leaving: few rows and time-critical, so ahead of the empties.
  const notice = model.lines.filter(c => c.status === 'notice_given')
  if (notice.length) {
    sectionTitle('Notice given', 'still let, tenant leaving', AMBER, 22 + Math.min(notice.length, 3) * 6.4)
    table([
      { label: 'Property', w: 54 }, { label: 'Company', w: 26 }, { label: 'Tenant', w: 42 }, { label: 'Leaving', w: 42, align: 'right' }, { label: 'Rent /mo', w: 22, align: 'right' },
    ], notice.map(c => ({
      bar: coColour(c.companyId),
      cells: [{ t: c.name, bold: true, color: P.ink }, shortCo(c.company), c.tenant || { t: 'not recorded', color: P.faint },
        !c.tenancyEnd ? { t: 'date not recorded', color: P.faint }
          : c.tenancyEndPassed ? { t: `${dateShort(c.tenancyEndIso)}${DOT}date has passed`, color: RED, bold: true }
            : dateShort(c.tenancyEndIso || c.tenancyEnd),
        c.rent ? money0(c.rent) : none],
    })))
  }

  // Not let. Units of one building in the same state (nine flats of a block
  // in refurb) are one line, not nine identical ones.
  const buildingOf = new Map()
  for (const g of model.byCompany) for (const gr of g.groups) if (gr.building) for (const c of gr.cards) buildingOf.set(c.id, gr.name)
  const daysEmpty = c => (c.vacantSince ? Math.max(0, Math.round((Date.parse(model.asOf) - Date.parse(c.vacantSince)) / 864e5)) : null)
  function collapse(cards) {
    const out = [], byKey = new Map()
    for (const c of cards) {
      const b = buildingOf.get(c.id)
      const key = b ? `${c.companyId}|${b}|${c.status}|${c.vacantSince || ''}` : `solo|${c.id}`
      if (!byKey.has(key)) { byKey.set(key, { building: b, cards: [] }); out.push(byKey.get(key)) }
      byKey.get(key).cards.push(c)
    }
    return out.flatMap(g => (g.cards.length >= 3 ? [g] : g.cards.map(c => ({ building: null, cards: [c] }))))
  }
  const unitsLabel = g => `${g.building}${DOT}${g.cards.length} units`
  const rentCell = g => {
    const total = g.cards.reduce((t, c) => t + (c.rent || 0), 0)
    if (!total) return { t: 'no rent set', color: P.faint }
    const each = g.cards.every(c => c.rent === g.cards[0].rent)
    return g.cards.length > 1 && each ? `${g.cards.length} x ${money0(g.cards[0].rent)}` : money0(total)
  }
  const NOT_LET_ORDER = ['on_rental_market', 'let_agreed', 'vacant', 'refurb']
  const rank = c => { const i = NOT_LET_ORDER.indexOf(c.status); return i < 0 ? 9 : i }
  const notLet = [...model.notLet].filter(c => !c.stl).sort((a, b) => rank(a) - rank(b) || (daysEmpty(b) ?? -1) - (daysEmpty(a) ?? -1))
  const lost = g => g.cards.reduce((t, c) => { const d = daysEmpty(c); return t + (c.lettable && c.rent && d != null ? c.rent * 12 / 365 * d : 0) }, 0)
  sectionTitle('Not let', `${notLet.length} ${notLet.length === 1 ? 'property' : 'properties'}${DOT}on the market first, then vacant, then refurbs`, AMBER)
  table([
    { label: 'Property', w: 56 }, { label: 'Company', w: 26 }, { label: 'Status', w: 28 },
    { label: 'Empty since', w: 38, align: 'right' }, { label: 'Rent /mo', w: 20, align: 'right' }, { label: 'Lost to date', w: 18, align: 'right' },
  ], collapse(notLet).map(g => {
    const c = g.cards[0], d = daysEmpty(c), l = lost(g)
    return {
      bar: coColour(c.companyId),
      cells: [{ t: g.building ? unitsLabel(g) : c.name, bold: true, color: P.ink }, shortCo(c.company), { t: c.letLabel, color: PILL[c.status] || P.muted, bold: true },
        c.vacantSince ? `${dateShort(c.vacantSince)}${DOT}${d} days` : { t: 'not recorded', color: P.faint },
        rentCell(g), { t: l > 0 ? money0(l) : '-', color: l > 0 ? AMBER : P.faint }],
    }
  }), { emptyText: 'Every property is let.' })

  // Records to complete: the gaps that make the figures above less certain.
  if (model.records?.length) {
    sectionTitle('Records to complete', 'what to fill in so the report can be relied on', STATUS_INK.no_record, 30)
    table([{ label: 'What is missing', w: CW - 34 }, { label: 'Properties', w: 16, align: 'right' }, { label: 'Amount', w: 18, align: 'right' }],
      model.records.map(r => ({
        cells: [{ t: r.label, bold: true, color: P.ink }, String(r.count), r.amount ? money0(r.amount) : none],
        sub: `${r.names.slice(0, 12).join(', ')}${r.names.length > 12 ? ` and ${r.names.length - 12} more` : ''}`,
      })), { subLines: 3 })
  }

  // ── A page per company ───────────────────────────────────────────────
  let accent = P.gold, tint = P.tile

  function companyTitle(g) {
    let yy = 13
    const logo = logos[g.companyId]
    if (logo) { const b = fitBox(logo.w, logo.h, 50, 26); img(logo, (W - b.w) / 2, yy, b.w, b.h); yy += b.h + 6 }
    font(17, 'bold'); text(g.company, W / 2, yy + 4, { align: 'center' })
    font(8.5, 'normal', P.muted)
    text([`${g.cards.length} properties`, `${g.cards.filter(c => c.let).length} let`, `rent roll ${money0(g.rentRoll)}/mo`].join(DOT), W / 2, yy + 10, { align: 'center' })
    y = yy + 15
    doc.setFillColor(...accent); doc.rect(M, y, CW, 0.8, 'F'); y += 5
  }
  function runningHead(g) {
    const logo = logos[g.companyId]
    let x = M
    if (logo) { const b = fitBox(logo.w, logo.h, 16, 8); img(logo, M, 6.5 + (8 - b.h) / 2, b.w, b.h); x = M + b.w + 3 }
    font(9.5, 'bold'); text(g.company, x, 12)
    const cx = x + width(g.company) + 3
    font(7, 'normal', P.muted); text('continued', cx, 12)
    doc.setFillColor(...accent); doc.rect(M, 16, CW, 0.6, 'F')
    y = 19
  }

  // Register: one line per property, the year's months as coloured squares.
  const COLS = { name: 50, tenant: 32, status: 24, rent: 15, owed: 18 }
  const MW = (CW - COLS.name - COLS.tenant - COLS.status - COLS.rent - COLS.owed) / 12
  const RH = 6
  const GREY = TILE.not_collectible
  function registerHead() {
    doc.setFillColor(...P.head); doc.rect(M, y, CW, 6.6, 'F')
    font(6.2, 'bold', P.muted)
    let x = M
    text('PROPERTY', x + 2.5, y + 4.4); x += COLS.name
    text('TENANT', x + 2, y + 4.4); x += COLS.tenant
    text('STATUS', x + 2, y + 4.4); x += COLS.status
    text('RENT', x + COLS.rent - 2, y + 4.4, { align: 'right' }); x += COLS.rent
    MONTHS.forEach((m, i) => {
      // This month is marked on the header, not ringed on every row.
      const now = i === model.thisMonth.month - 1
      font(6.2, 'bold', now ? P.ink : P.muted); text(m[0], x + i * MW + MW / 2, y + 4.4, { align: 'center' })
      if (now) { doc.setFillColor(...P.ink); doc.rect(x + i * MW + 0.8, y + 5.5, MW - 1.6, 0.5, 'F') }
    })
    font(6.2, 'bold', P.muted)
    x += MW * 12
    text('OWED', x + COLS.owed - 2.5, y + 4.4, { align: 'right' })
    y += 6.6
  }
  // Each state has its own shape as well as its own colour, so the grid
  // still reads in black and white:
  //   paid         solid green          paid, no amount   green outline
  //   due          solid amber          missed            red with a dark centre
  //   nothing due  a short grey dash    no record         a faint dot
  //   months still to come are left blank
  function monthSquare(x, yy, m) {
    const w = MW - 1, h = RH - 2
    if (m.future) return
    const key = m.state === 'legacy' ? (LEGACY_KEY[m.legacyStatus] || 'not_collectible') : m.state
    const pair = TILE[key]
    if (!pair) { doc.setFillColor(...mix(P.faint, WHITE, 0.45)); doc.circle(x + w / 2, yy + h / 2, 0.35, 'F'); return }
    if (key === 'not_collectible') { doc.setFillColor(...mix(GREY[0], WHITE, 0.4)); doc.rect(x + w * 0.25, yy + h / 2 - 0.25, w * 0.5, 0.5, 'F'); return }
    if (key === 'paid' && m.needsBackfill) { doc.setDrawColor(...mix(pair[0], WHITE, 0.45)); doc.setLineWidth(0.3); doc.roundedRect(x + 0.15, yy + 0.15, w - 0.3, h - 0.3, 0.7, 0.7, 'S'); return }
    doc.setFillColor(...pair[1]); doc.roundedRect(x, yy, w, h, 0.7, 0.7, 'F')
    if (key === 'missed') { doc.setFillColor(...pair[0]); doc.roundedRect(x + w * 0.25, yy + h * 0.3, w * 0.5, h * 0.4, 0.3, 0.3, 'F') }
  }
  let groupBand = null
  function drawGroupBand(label, note) {
    doc.setFillColor(...tint); doc.rect(M, y, CW, 5.4, 'F')
    font(7, 'bold', P.ink); text(label, M + 2.5, y + 3.8)
    const nx = M + 2.5 + width(label) + 2
    font(6.4, 'normal', P.muted); text(note, nx, y + 3.8)
    y += 5.4
  }
  function registerRow(c, indent) {
    const owed = c.shortfallYear + c.arrears
    const rowTint = owed > 0 ? mix(RED, WHITE, 0.06) : !c.let ? mix(AMBER, WHITE, 0.06) : null
    if (rowTint) { doc.setFillColor(...rowTint); doc.rect(M, y, CW, RH, 'F') }
    let x = M
    const ty = y + RH / 2 + 1.2
    font(7.2, 'bold'); put(indent ? c.name.split(',')[0].trim() : c.name, x + (indent ? 4.5 : 2.5), ty, COLS.name - (indent ? 6 : 4), { size: 7.2 }); x += COLS.name
    font(6.8, 'normal', c.tenant ? P.slate : P.faint); put(c.tenant || (c.let ? 'not recorded' : '-'), x + 2, ty, COLS.tenant - 3, { size: 6.8, min: 6.4 }); x += COLS.tenant
    font(6.8, 'bold', PILL[c.status] || P.muted); put(c.letLabel, x + 2, ty, COLS.status - 3, { size: 6.8 }); x += COLS.status
    font(6.8, 'normal', P.slate); text(c.rent ? money0(c.rent) : '-', x + COLS.rent - 2, ty, { align: 'right' }); x += COLS.rent
    c.months.forEach((m, i) => monthSquare(x + i * MW + 0.5, y + 1, m))
    x += MW * 12
    font(7.2, owed > 0 ? 'bold' : 'normal', owed > 0 ? RED : P.faint); text(owed > 0 ? money0(owed) : '-', x + COLS.owed - 2.5, ty, { align: 'right' })
    doc.setDrawColor(...P.rule); doc.setLineWidth(0.15); doc.line(M, y + RH, W - M, y + RH)
    y += RH
  }
  function registerKey() {
    font(6.4, 'normal', P.muted)
    let kx = M
    const item = (m, l) => { monthSquare(kx, y - 2.9, m); text(l, kx + MW, y); kx += MW + width(l) + 4 }
    item({ state: 'paid' }, 'Paid')
    item({ state: 'paid', needsBackfill: true }, 'Paid, amount not entered')
    item({ state: 'due' }, 'Due')
    item({ state: 'missed' }, 'Missed')
    item({ state: 'not_collectible' }, 'Nothing due')
    item({ state: null }, 'No record')
    doc.setFillColor(...mix(RED, WHITE, 0.12)); doc.rect(kx, y - 2.6, 4, 3.4, 'F'); text('Owes rent', kx + 5.5, y); kx += 5.5 + width('Owes rent') + 4
    doc.setFillColor(...mix(AMBER, WHITE, 0.12)); doc.rect(kx, y - 2.6, 4, 3.4, 'F'); text('Not let', kx + 5.5, y)
    y += 5
  }

  // A company with nothing let, nothing due and nothing owed has no register
  // worth a page: those share one page at the end of the companies.
  const quietCo = g => !g.cards.some(c => c.let) && !(g.owed > 0) && !(g.yearDue > 0)
  for (const g of model.byCompany.filter(x => !quietCo(x))) {
    accent = brandColour(g.color); tint = mix(accent, WHITE, 0.08); brand = accent
    onNewPage = null
    newPage()
    companyTitle(g)
    tiles([
      { label: `Due ${model.year}`, value: money0(g.yearDue) },
      { label: 'Collected', value: money0(g.yearCollected), color: GREEN, sub: pct(g.yearRate) + ' of rent due' },
      { label: 'Owed', value: money0(g.owed), color: g.owed > 0 ? RED : GREEN, sub: g.toVerify > 0 ? `${money0(g.toVerify)} of it to verify` : `${g.missedMonths} missed months` },
      { label: `${monthLong} still to come`, value: money0(g.monthStill), color: g.monthStill > 0 ? AMBER : GREEN, sub: `${money0(g.monthCollected)} of ${money0(g.monthDue)} in` },
    ], 19)
    statusGuide(g.cards, 'STATUS')
    registerKey()
    groupBand = null
    onNewPage = () => { runningHead(g); registerHead(); if (groupBand) drawGroupBand(groupBand, 'continued') }
    registerHead()
    // Flatten to rows first so the last three always share a page.
    const items = []
    for (const gr of g.groups) {
      const lt = gr.cards.filter(c => !c.stl)
      if (!lt.length) continue
      const grouped = gr.building && lt.length > 1
      lt.forEach((c, i) => items.push({ c, grouped, first: grouped && i === 0, name: gr.name, n: lt.length }))
    }
    items.forEach((it, i) => {
      if (!it.grouped) groupBand = null
      const left = items.length - i
      const need = (it.first ? 5.4 + RH : 0) + RH
      if (y + need > BOTTOM || (left === 3 && y + 3 * RH + (it.first ? 5.4 : 0) > BOTTOM)) {
        // A new group starts the page itself; a running one is re-announced.
        if (it.first) groupBand = null
        newPage()
      }
      if (it.first) { groupBand = it.name; drawGroupBand(it.name, `${it.n} units`) }
      registerRow(it.c, it.grouped)
    })
    groupBand = null
    const stlHere = model.stl?.filter(b => b.companyId === g.companyId) || []
    for (const b of stlHere) {
      if (y + RH > BOTTOM) newPage()
      doc.setFillColor(...mix(PILL.short_term_let, WHITE, 0.07)); doc.rect(M, y, CW, RH, 'F')
      font(7.2, 'bold', P.ink); text(`${b.name} (${b.totalRooms} short-let rooms)`, M + 2.5, y + RH / 2 + 1.2)
      font(6.8, 'normal', PILL.short_term_let); text('see the short-term let page', W - M - 2.5, y + RH / 2 + 1.2, { align: 'right' })
      y += RH
    }
    onNewPage = null
  }

  const quiet = model.byCompany.filter(quietCo)
  if (quiet.length) {
    brand = P.gold; accent = P.gold
    onNewPage = null
    newPage()
    font(16, 'bold'); text('Nothing let yet', M, y + 6)
    font(8.5, 'normal', P.muted); text(`${quiet.length === 1 ? 'A company' : 'Companies'} with no property let: no rent due and none owed`, M, y + 12)
    y += 19
    for (const g of quiet) {
      const col = brandColour(g.color), logo = logos[g.companyId]
      const rows = collapse([...g.cards].sort((a, b) => rank(a) - rank(b)))
      ensure(20 + Math.min(rows.length, 3) * 6.4 + 7)
      let x = M
      if (logo) { const b = fitBox(logo.w, logo.h, 20, 11); img(logo, M, y, b.w, b.h); x = M + b.w + 4 }
      const counts = STATUS_ORDER.map(([k, l]) => [g.cards.filter(c => c.status === k).length, l]).filter(([n]) => n).map(([n, l]) => `${n} ${l.toLowerCase()}`)
      const potential = g.cards.reduce((t, c) => t + (c.rent || 0), 0)
      font(11.5, 'bold'); text(g.company, x, y + 4.6)
      font(7.8, 'normal', P.muted); text([`${g.cards.length} properties`, ...counts, potential ? `${money0(potential)}/mo once let` : ''].filter(Boolean).join(DOT), x, y + 9.4)
      y += 13
      doc.setFillColor(...col); doc.rect(M, y, CW, 0.7, 'F'); y += 2.5
      table([{ label: 'Property', w: 76 }, { label: 'Status', w: 34 }, { label: 'Empty since', w: 40, align: 'right' }, { label: 'Rent /mo once let', w: 36, align: 'right' }],
        rows.map(r => {
          const c = r.cards[0], d = daysEmpty(c)
          return { bar: col, cells: [{ t: r.building ? unitsLabel(r) : c.name, bold: true, color: P.ink }, { t: c.letLabel, color: PILL[c.status] || P.muted, bold: true },
            c.vacantSince ? `${dateShort(c.vacantSince)}${DOT}${d} days` : { t: 'not recorded', color: P.faint }, rentCell(r)] }
        }), { totals: ['Total', '', '', potential ? `${money0(potential)}/mo` : ''] })
      y += 2
    }
  }

  // ── Short-term lets ──────────────────────────────────────────────────
  for (const b of model.stl || []) {
    const co = model.byCompany.find(g => g.companyId === b.companyId)
    accent = PILL.short_term_let; brand = brandColour(co?.color)
    onNewPage = null
    newPage()
    font(16, 'bold'); text(`${b.name}${DOT}short-term let`, M, y + 6)
    font(8.5, 'normal', P.muted)
    put([b.company, `${b.rooms} of ${b.totalRooms} rooms open for bookings`, b.manager ? `managed by ${b.manager.name} at ${Number(b.manager.percentage)}% of income after platform fees` : ''].filter(Boolean).join(DOT), M, y + 12, CW, { size: 8.5, min: 6.5 })
    y += 18
    const since = b.year.occupancyFrom ? ` since ${b.year.occupancyFrom}` : ''
    tiles([
      { label: `${monthLong} occupancy`, value: pct(b.month.occupancy), sub: `${b.month.nights} nights booked`, color: PILL.short_term_let },
      { label: `Occupancy${since || ` ${model.year}`}`, value: pct(b.year.occupancy), sub: `${b.year.nights} nights${DOT}${b.year.adr ? `${money0(b.year.adr)} a night` : 'no bookings'}`, color: PILL.short_term_let },
      { label: `${monthLong} to owner`, value: money0(b.month.toOwner), color: GREEN, sub: 'after all fees' },
      { label: `${model.year} to owner`, value: money0(b.year.toOwner), color: GREEN, sub: 'after all fees' },
    ])
    sectionTitle('Month by month', 'bookings counted in the month the guest arrives', accent)
    const mRows = b.byMonth.filter(m => m.bookings || m.nights || m.gross)
    table([
      { label: 'Month', w: 18 }, { label: 'Nights', w: 16, align: 'right' }, { label: 'Occupancy', w: 20, align: 'right' },
      { label: 'Avg /night', w: 20, align: 'right' }, { label: 'Booking value', w: 24, align: 'right' }, { label: 'Platform fees', w: 22, align: 'right' },
      { label: 'After fees', w: 22, align: 'right' }, { label: 'Manager', w: 20, align: 'right' }, { label: 'To owner', w: 24, align: 'right' },
    ], mRows.map(m => ({
      cells: [{ t: m.label, bold: true, color: P.ink }, String(m.nights), pct(m.occupancy), m.adr ? money0(m.adr) : '-', money0(m.gross),
        { t: m.platformFees ? `-${money0(m.platformFees)}` : '-', color: P.muted }, money0(m.netAfterFees),
        { t: m.managerFee ? `-${money0(m.managerFee)}` : '-', color: P.muted }, { t: money0(m.toOwner), color: GREEN, bold: true }],
    })), {
      emptyText: 'No bookings yet this year.',
      totals: [`${model.year}`, String(b.year.nights), pct(b.year.occupancy), b.year.adr ? money0(b.year.adr) : '-', money0(b.year.gross),
        { t: `-${money0(b.year.platformFees)}`, color: P.muted }, money0(b.year.netAfterFees), { t: `-${money0(b.year.managerFee)}`, color: P.muted }, { t: money0(b.year.toOwner), color: GREEN }],
    })
    font(6.6, 'normal', P.muted)
    const stlNote = `Occupancy = nights sold over nights available in the rooms open for bookings${b.year.occupancyFrom ? `; the ${model.year} figure runs from the first month with a booking (${b.year.occupancyFrom}), so the months before opening do not count as empty` : ''}. This month is to date. Platform fees are the channel and Hostaway commission; where a channel has not reported yet they are estimated from its usual rate.`
    wrap(stlNote, CW).forEach(t => { doc.text(t, M, y); y += 3.2 })
    y += 5
  }

  // Footers.
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    font(6.8, 'normal', P.faint)
    text([`Prepared for ${model.agent?.name || 'the agent'} by Properly`, 'ownproperly.com', dateShort(model.asOf)].join(DOT), M, H - 7)
    text(`Page ${i} of ${pages}`, W - M, H - 7, { align: 'right' })
  }
  return doc
}

// "ExH Property Group" -> "ExH": the short name keeps tables readable.
function shortCo(name) {
  return String(name || '').replace(/\s+(Property Group|Group|Properties|Limited|Ltd)\.?$/i, '').trim() || name
}

// Browser: load jsPDF and the logos, build and download.
// companyLogos: { [companyId]: logo_url }
export async function downloadAgentReportPdf(model, companyLogos = {}) {
  const jsPDF = await loadJsPDF()
  const ids = [...new Set(model.byCompany.map(g => g.companyId).filter(id => companyLogos[id]))]
  const [mark, ...imgs] = await Promise.all([loadPdfImage('/icon-512.png', 256), ...ids.map(id => loadPdfImage(companyLogos[id], 600))])
  const logos = {}
  ids.forEach((id, i) => { if (imgs[i]) logos[id] = imgs[i] })
  const doc = drawAgentReportPdf(jsPDF, model, { logos, mark })
  doc.save(agentReportFilename(model))
}
