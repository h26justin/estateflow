// Pure helpers behind the Insurance page's premium totals, search and CSV.
//
// `premium` on a policy is the ANNUAL premium, whatever the payment
// frequency: the form labels it "Annual premium" and a monthly-paid policy
// shows premium / 12 as its monthly figure. So totals add `premium` as is and
// never multiply by 12.

const isoDay = v => {
  const s = String(v || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round(n * 100) / 100

// A policy counts towards "what we pay a year" only while it is in force:
// started (or no start date) and not past its expiry (or no expiry date).
// Without this a renewal chain would count last year's policy and this
// year's, and a renewal entered early would count twice with the one it
// replaces.
export function isCurrentPolicy(policy, today) {
  const start = isoDay(policy?.start_date)
  const expiry = isoDay(policy?.expiry_date)
  if (start && start > today) return false
  if (expiry && expiry < today) return false
  return true
}

// { total, count, byCompany: { [companyId]: { total, count } } } over the
// policies currently in force.
export function annualPremiumTotals(policies, today) {
  const out = { total: 0, count: 0, byCompany: {} }
  for (const p of policies || []) {
    if (!p || p.deleted_at || !isCurrentPolicy(p, today)) continue
    const amount = num(p.premium)
    out.total += amount
    out.count++
    const key = p.company_id ?? ''
    const g = out.byCompany[key] || (out.byCompany[key] = { total: 0, count: 0 })
    g.total += amount
    g.count++
  }
  out.total = round2(out.total)
  for (const g of Object.values(out.byCompany)) g.total = round2(g.total)
  return out
}

export function policyMatchesSearch(policy, query, typeLabel = v => v) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return true
  const hay = [
    policy?.policy_name, policy?.provider, policy?.broker, policy?.policy_number,
    typeLabel(policy?.policy_type), policy?.company?.name, policy?.company?.abbr,
    ...(policy?.properties || []).flatMap(p => [p?.name, p?.address]),
  ]
  return hay.some(v => String(v || '').toLowerCase().includes(q))
}

// rows for downloadCsv. "Annual premium" is a plain number so it sums in a
// spreadsheet; "Monthly equivalent" is filled only for monthly-paid policies.
export function buildPolicyCsvRows(policies, { typeLabel = v => v, today } = {}) {
  const header = ['Policy', 'Type', 'Company', 'Provider', 'Broker', 'Policy number', 'Start', 'Expiry',
    'Status', 'Annual premium', 'Paid', 'Monthly equivalent', 'Covers']
  const lines = (policies || []).map(p => {
    const expiry = isoDay(p.expiry_date)
    const start = isoDay(p.start_date)
    const status = today && expiry && expiry < today ? 'Expired'
      : today && start && start > today ? 'Not started'
      : 'Current'
    const props = p.properties || []
    const monthly = p.payment_freq === 'monthly'
    return [
      p.policy_name || '', typeLabel(p.policy_type) || '', p.company?.name || p.company?.abbr || '',
      p.provider || '', p.broker || '', p.policy_number || '', start || '', expiry || '',
      today ? status : '', round2(num(p.premium)), monthly ? 'Monthly' : (p.payment_freq ? String(p.payment_freq).replace(/^./, c => c.toUpperCase()) : ''),
      monthly ? round2(num(p.premium) / 12) : '',
      props.length === 0 ? 'Whole company' : props.map(x => x.name || x.address || '').filter(Boolean).join('; '),
    ]
  })
  return [header, ...lines]
}
