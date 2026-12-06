import { evaluateProperty, groupByMonth, STATE_LABEL } from './rentEngine'
import { PROPERTY_STATUS_LABELS } from './propertyStatus'

// CSV export of the Rent tracker overview, as currently filtered.
//
// One row per property, in the order the page lists them (company, then
// property). With a year selected each month gets a status and a received
// column; with "All years" the row carries the summary counts the page shows
// (paid / due / missed / not collectible). Every row ends with expected,
// received and arrears. Short-term lets are left out, as they are on the page.
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
// States that count as rent expected so far (not future, not grey, not legacy).
const EXPECTED_STATES = ['paid', 'due', 'part_paid', 'missed', 'pending_review']
const round2 = n => Math.round((Number(n) || 0) * 100) / 100
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '')

function monthStatus(m) {
  if (m.state === 'legacy') { const ls = m.evals?.[0]?.legacyStatus; return ls ? `${cap(ls)} (legacy)` : 'Legacy' }
  return STATE_LABEL[m.state] || m.state || ''
}
function monthReceived(m) {
  if (m.state === 'legacy') return round2((m.evals || []).reduce((t, e) => t + (e.legacyAmount || 0), 0))
  return round2(m.received)
}
function tally(acc, m) {
  if (m.state === 'future') return
  if (m.state === 'legacy') {
    const ls = m.evals?.[0]?.legacyStatus
    if (ls === 'paid') acc.paid++
    else if (ls === 'overdue' || ls === 'missed') acc.missed++
    else if (ls === 'late' || ls === 'partial') acc.due++
  } else if (m.state === 'paid') acc.paid++
  else if (m.state === 'due' || m.state === 'part_paid') acc.due++
  else if (m.state === 'missed') acc.missed++
  else if (m.state === 'not_collectible') acc.nc++
  if (EXPECTED_STATES.includes(m.state)) acc.expected += Number(m.expected) || 0
  acc.received += monthReceived(m)
}

// Default month source: the rent engine, the same one the page draws from.
export const engineMonths = p => groupByMonth(evaluateProperty(p))

// companies: the companies shown (already narrowed by the company pills).
// properties: the properties shown (already narrowed by search / status / arrears).
// year: the selected year, or null for all years.
// arrearsFor(p): arrears owed. monthsFor(p): [{ year, month, state, expected, received, evals }].
export function rentTrackerCsvRows({ companies, properties, year, arrearsFor = () => 0, monthsFor = engineMonths }) {
  const header = ['Company', 'Property', 'Status', 'Rent pcm',
    ...(year ? MONTHS.flatMap(m => [`${m} ${year} status`, `${m} ${year} received`]) : ['Months paid', 'Months due', 'Months missed', 'Months not collectible']),
    year ? `Expected ${year} to date` : 'Expected to date', year ? `Received ${year}` : 'Received', 'Arrears']
  const rows = [header]
  for (const c of companies) {
    for (const p of properties) {
      if (p.company_id !== c.id || p.status === 'short_term_let') continue
      const months = (monthsFor(p) || []).filter(m => !year || m.year === year)
      const acc = { paid: 0, due: 0, missed: 0, nc: 0, expected: 0, received: 0 }
      months.forEach(m => tally(acc, m))
      const cells = year
        ? MONTHS.flatMap((_, i) => {
            const m = months.find(x => x.month === i + 1)
            return m ? [monthStatus(m), m.state === 'future' ? '' : monthReceived(m)] : ['', '']
          })
        : [acc.paid, acc.due, acc.missed, acc.nc]
      // Readable status ("Rented"), as the Portfolio CSV writes it.
      rows.push([c.name || '', p.name || '', PROPERTY_STATUS_LABELS[p.status] || p.status || '', Number(p.rent_pcm) || 0,
        ...cells, round2(acc.expected), round2(acc.received), round2(arrearsFor(p))])
    }
  }
  return rows
}

export function rentTrackerCsvFilename(year) {
  return `rent-tracker-${year || 'all-years'}.csv`
}
