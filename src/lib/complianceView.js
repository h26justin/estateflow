// Pure helpers behind the Compliance page's search, problem filter and the
// Matrix CSV export. No React, no theme: tested in __tests__/complianceView.

// Case-insensitive match on a property's name or address. Empty query = all.
export function propertyMatchesSearch(property, query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return true
  return [property?.name, property?.address].some(v => String(v || '').toLowerCase().includes(q))
}

export const PROBLEM_FILTERS = ['expired', 'expiring', 'missing']

// Which problems a property has, from propertyComplianceSummary's result.
// "missing" is the legal kind only (tier 1 and 2), matching the Missing
// (legal) tile; advisory gaps are not a problem to filter on.
export function propertyProblems(summary) {
  const rows = summary?.rows || []
  return {
    expired: (summary?.expired || 0) > 0,
    expiring: (summary?.expiring || 0) > 0,
    missing: rows.some(r => r.status?.state === 'missing' && r.req?.tier <= 2),
  }
}

export function hasProblem(summary, problem) {
  if (!problem || problem === 'all') return true
  return !!propertyProblems(summary)[problem]
}

// One matrix cell as plain text for the CSV.
export function matrixCellText(cell) {
  switch (cell?.state) {
    case 'na': return 'n/a'
    case 'off': return 'Off'
    case 'missing': return 'Missing'
    case 'expired': return 'Expired'
    case 'expiring': return `Expiring (${cell.days}d)`
    case 'valid': return 'Valid'
    default: return ''
  }
}

// rows for downloadCsv: header + one line per property, one column per
// requirement. `cellFor(property, req)` is the same function the grid uses,
// so the file can never disagree with the screen.
export function buildMatrixCsvRows(properties, cols, cellFor, companyName = () => '') {
  const header = ['Property', 'Address', 'Company', 'Type', ...cols.map(c => c.short || c.label)]
  const lines = (properties || []).map(p => [
    p.name || '', p.address || '', companyName(p.company_id) || '', p.prop_type || '',
    ...cols.map(req => matrixCellText(cellFor(p, req))),
  ])
  return [header, ...lines]
}
