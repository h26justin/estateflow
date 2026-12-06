// Bank statement upload: turns a CSV or OFX file downloaded from a UK bank
// into clean transaction rows, ready for the bank-statement-upload edge
// function to store in bank_transactions.
//
// Why this exists: no UK Open Banking provider will give a small company a
// live feed without a sales process and an agent registration (research,
// 6 Dec 2026). A landlord uploading their own statement is not a regulated
// service, every UK bank offers CSV or OFX, and the rows land in the same
// table a live feed will use, so Bank Inbox matching works the same way.
//
// Pure: no network, no React. Never guesses a US date order: UK banks write
// day first, so 03/04/2026 is 3 April.

// ── CSV TOKENISING ──────────────────────────────────────────────────────────
// RFC4180 with a chosen delimiter. Unlike csvImport.parseCsv this keeps raw
// rows, because bank exports often put account details on the lines above
// the real header row.
export function csvRows(text, delim = ',') {
  const src = String(text || '').replace(/^﻿/, '')
  const rows = []
  let row = [], field = '', inQuotes = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else field += c
      continue
    }
    if (c === '"') inQuotes = true
    else if (c === delim) { row.push(field); field = '' }
    else if (c === '\r') continue
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.map(r => r.map(v => String(v).trim())).filter(r => r.some(v => v !== ''))
}

// ── VALUE PARSING ───────────────────────────────────────────────────────────
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const pad = n => String(n).padStart(2, '0')

function isoIfValid(y, m, d) {
  if (y < 100) y += 2000
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1) return null  // 31/02 etc.
  return `${y}-${pad(m)}-${pad(d)}`
}

// Returns 'YYYY-MM-DD' or null.
export function parseStatementDate(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)                 // 2026-01-05 or ISO with time
  if (m) return isoIfValid(+m[1], +m[2], +m[3])
  m = /^(\d{4})(\d{2})(\d{2})/.exec(s)                           // 20260105 (OFX)
  if (m) return isoIfValid(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(s)     // 05/01/2026, 5-1-26, 05.01.2026
  if (m) return isoIfValid(+m[3], +m[2], +m[1])
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-,]+(\d{2}|\d{4})\b/.exec(s) // 05 Jan 2026, 5-Jan-26
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)]
    return mon ? isoIfValid(+m[3], mon, +m[1]) : null
  }
  return null
}

// Returns a number rounded to pence, or null. Handles £, commas, (brackets)
// and trailing CR / DR markers.
export function parseStatementAmount(raw) {
  let s = String(raw ?? '').trim()
  if (!s) return null
  let sign = 1
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  const cd = /\s*(CR|DR|D|C)$/i.exec(s)
  if (cd) { if (/^d/i.test(cd[1])) sign = -sign; s = s.slice(0, cd.index) }
  s = s.replace(/[£$€,\s]|GBP/gi, '')
  if (s.startsWith('+')) s = s.slice(1)
  if (!/^-?\d+(\.\d+)?$/.test(s) && !/^-?\.\d+$/.test(s)) return null
  const n = Number(s) * sign
  if (!Number.isFinite(n)) return null
  return Math.round(n * 100) / 100
}

// ── COLUMN DETECTION ────────────────────────────────────────────────────────
const norm = h => String(h || '').toLowerCase().replace(/\((£|gbp)\)/g, '').replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim()

const ALIASES = {
  date:        ['date', 'transaction date', 'posting date', 'posted date', 'completed date', 'value date', 'booking date', 'started date', 'trans date'],
  amount:      ['amount', 'value', 'amount gbp', 'transaction amount', 'net amount'],
  in:          ['paid in', 'money in', 'credit', 'credit amount', 'credits', 'in', 'receipts'],
  out:         ['paid out', 'money out', 'debit', 'debit amount', 'debits', 'out', 'withdrawn', 'payments'],
  description: ['description', 'transaction description', 'memo', 'narrative', 'details', 'transaction details', 'reference', 'transactions', 'particulars'],
  counterparty:['counter party', 'counterparty', 'name', 'payee', 'merchant', 'payer', 'payee name'],
  id:          ['transaction id', 'transaction reference', 'fitid', 'id'],
  direction:   ['credit/debit', 'dr/cr', 'debit/credit', 'cr/dr'],
  currency:    ['currency'],
  sortCode:    ['sort code'],
  accountNo:   ['account number'],
}
export const MAPPING_FIELDS = ['date', 'amount', 'in', 'out', 'description', 'counterparty']

export function detectMapping(headers) {
  const n = headers.map(norm)
  const out = {}
  for (const [field, list] of Object.entries(ALIASES)) {
    for (const alias of list) {
      const idx = n.indexOf(alias)
      if (idx >= 0 && !Object.values(out).includes(idx)) { out[field] = idx; break }
    }
  }
  return out
}

const mappingUsable = m => m.date != null && (m.amount != null || m.in != null || m.out != null)

// Find the header row: the first of the opening lines whose cells name a
// date column and an amount column.
function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const m = detectMapping(rows[i])
    if (mappingUsable(m)) return { index: i, mapping: m }
  }
  return null
}

// HSBC and some others export with no header: date, description, amount
// (and sometimes balance). Accept that shape only when every sampled row
// fits it.
function headerlessMapping(rows) {
  const sample = rows.slice(0, 10)
  if (!sample.length) return null
  const fits = sample.every(r => r.length >= 3 && parseStatementDate(r[0]) && parseStatementAmount(r[2]) != null)
  return fits ? { date: 0, description: 1, amount: 2 } : null
}

// ── IDS ─────────────────────────────────────────────────────────────────────
// Stable per transaction so re-uploading the same or an overlapping statement
// adds nothing twice. FNV-1a 32-bit, written out to keep this synchronous.
function fnv(str) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}
const normDesc = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()

function assignIds(rows) {
  const seen = new Map()
  for (const r of rows) {
    if (r.externalId) continue
    const pence = Math.round(r.amount * 100)
    const key = `${r.date}|${pence}|${normDesc(r.description)}|${normDesc(r.counterparty)}`
    const n = seen.get(key) || 0
    seen.set(key, n + 1)
    r.externalId = `s:${r.date}:${pence}:${fnv(key)}:${n}`
  }
  return rows
}

// ── OFX ─────────────────────────────────────────────────────────────────────
const isOfx = text => /<OFX>|OFXHEADER/i.test(String(text || '').slice(0, 2000))
const tag = (block, name) => {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block)
  return m ? m[1].trim() : ''
}

function parseOfx(text) {
  const rows = [], errors = []
  const blocks = String(text).match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) || []
  const currency = tag(text, 'CURDEF') || 'GBP'
  blocks.forEach((b, i) => {
    const date = parseStatementDate(tag(b, 'DTPOSTED'))
    const amount = parseStatementAmount(tag(b, 'TRNAMT'))
    if (!date || amount == null) { errors.push({ line: i + 1, message: 'Missing date or amount' }); return }
    const name = tag(b, 'NAME'), memo = tag(b, 'MEMO')
    const fitid = tag(b, 'FITID')
    rows.push({
      line: i + 1, date, amount, currency,
      description: memo || name, counterparty: memo && name ? name : '',
      externalId: fitid ? `ofx:${fitid}` : null,
    })
  })
  const bankId = tag(text, 'BANKID').replace(/\D/g, '')
  const acct = tag(text, 'ACCTID').replace(/\D/g, '')
  const sortCode = bankId.length === 6 ? bankId : (acct.length === 14 ? acct.slice(0, 6) : '')
  return { format: 'ofx', headers: [], mapping: null, rows, errors, account: { sortCode, last4: acct.slice(-4) } }
}

// ── MAIN ────────────────────────────────────────────────────────────────────
// parseBankStatement(text, { mapping }) → {
//   format: 'ofx' | 'csv', headers, mapping, needsMapping,
//   rows: [{ line, date, amount, description, counterparty, currency, externalId }],
//   errors: [{ line, message }], account: { sortCode, last4 }, summary
// }
// Pass `mapping` (column indexes keyed by MAPPING_FIELDS) to override what
// was detected, for exports this does not recognise.
export function parseBankStatement(text, { mapping: override } = {}) {
  if (isOfx(text)) return finish(parseOfx(text))

  const firstLine = String(text || '').split('\n')[0] || ''
  const delim = firstLine.split('\t').length > firstLine.split(',').length ? '\t' : ','
  const all = csvRows(text, delim)
  const found = findHeader(all)
  let mapping = found ? found.mapping : headerlessMapping(all)
  // Unrecognised layout: treat the first line as the header (for the column
  // mapper) unless it is already a transaction.
  let headerIdx = found ? found.index : (mapping || parseStatementDate(all[0]?.[0]) ? -1 : 0)
  const headers = headerIdx >= 0 ? all[headerIdx] : (all[0] || []).map((_, i) => `Column ${i + 1}`)
  if (override) mapping = { ...override }
  const base = { format: 'csv', headers, mapping: mapping || {}, rows: [], errors: [], account: { sortCode: '', last4: '' } }
  if (!mapping || !mappingUsable(mapping)) return finish({ ...base, needsMapping: true })

  const get = (r, k) => (mapping[k] == null ? '' : (r[mapping[k]] ?? ''))
  const firstData = all[headerIdx + 1] || []
  base.account = {
    sortCode: get(firstData, 'sortCode').replace(/\D/g, '').slice(0, 6),
    last4: get(firstData, 'accountNo').replace(/\D/g, '').slice(-4),
  }
  all.slice(headerIdx + 1).forEach((r, i) => {
    const line = headerIdx + i + 2
    const rawDate = get(r, 'date')
    const date = parseStatementDate(rawDate)
    let amount = null
    if (mapping.amount != null) {
      amount = parseStatementAmount(get(r, 'amount'))
      const dir = norm(get(r, 'direction'))
      if (amount != null && amount > 0 && /^(dr|debit|d)$/.test(dir)) amount = -amount
    } else {
      const inn = parseStatementAmount(get(r, 'in'))
      const out = parseStatementAmount(get(r, 'out'))
      if (inn != null || out != null) amount = Math.round(((inn || 0) - Math.abs(out || 0)) * 100) / 100
    }
    if (!date && !rawDate.trim()) return                            // footer / spacer line
    if (!date) { base.errors.push({ line, message: `Unreadable date "${rawDate}"` }); return }
    if (amount == null) { base.errors.push({ line, message: 'No amount' }); return }
    if (amount === 0) return                                        // balance-only lines
    const description = get(r, 'description')
    const counterparty = get(r, 'counterparty')
    const id = get(r, 'id')
    base.rows.push({
      line, date, amount,
      description: (description || counterparty).slice(0, 500),
      counterparty: description ? counterparty.slice(0, 200) : '',
      currency: (get(r, 'currency') || 'GBP').toUpperCase().slice(0, 3),
      externalId: id ? `csv:${id}` : null,
    })
  })
  return finish({ ...base, needsMapping: false })
}

function finish(res) {
  assignIds(res.rows)
  const dates = res.rows.map(r => r.date).sort()
  const sum = pred => Math.round(res.rows.filter(pred).reduce((s, r) => s + r.amount, 0) * 100) / 100
  return {
    needsMapping: false,
    ...res,
    summary: {
      count: res.rows.length,
      from: dates[0] || null,
      to: dates[dates.length - 1] || null,
      moneyIn: sum(r => r.amount > 0),
      moneyOut: sum(r => r.amount < 0),
    },
  }
}
