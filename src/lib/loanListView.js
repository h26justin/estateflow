// Pure helpers behind the External Loans list: company grouping with
// subtotals, the totals row and the CSV. Every figure comes from
// loanStatus() in externalLoans.js (the same numbers the PDF prints);
// nothing is recalculated here.
//
// `items` is [{ loan, s }] where s = loanStatus(loan).

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round(n * 100) / 100

// Column totals for a set of rows. Like the PDF's totals line: borrowed is
// the principal of every row; outstanding is capital still owed (0 once
// repaid); monthly counts running, non-rolled-up loans only.
export function loanTotals(items) {
  const t = { count: 0, borrowed: 0, outstanding: 0, monthly: 0 }
  for (const { loan, s } of items || []) {
    t.count++
    t.borrowed += num(loan.principal)
    t.outstanding += num(s.outstanding)
    if (s.status !== 'repaid' && loan.repayment_type !== 'rolled_up') t.monthly += num(s.regularPayment)
  }
  t.borrowed = round2(t.borrowed); t.outstanding = round2(t.outstanding); t.monthly = round2(t.monthly)
  return t
}

// Groups in the order of `companies`, each with its subtotal; loans whose
// company is not in the list go last under company: null. Row order inside a
// group is kept.
export function groupLoansByCompany(items, companies) {
  const byCo = new Map()
  for (const it of items || []) {
    const k = it.loan.company_id ?? null
    if (!byCo.has(k)) byCo.set(k, [])
    byCo.get(k).push(it)
  }
  const groups = []
  for (const c of companies || []) {
    if (byCo.has(c.id)) { groups.push({ company: c, items: byCo.get(c.id), totals: loanTotals(byCo.get(c.id)) }); byCo.delete(c.id) }
  }
  const rest = [...byCo.values()].flat()
  if (rest.length) groups.push({ company: null, items: rest, totals: loanTotals(rest) })
  return groups
}

// rows for downloadCsv: header, one line per loan, then a Total line.
export function buildLoanCsvRows(items, { companyName = () => '', propertyName = () => '', lenderTypeLabel = v => v, repaymentLabel = v => v } = {}) {
  const header = ['Lender', 'Lender type', 'Company', 'Property', 'Reference', 'Borrowed', 'Received', 'Rate %', 'Term (months)',
    'Repayment', 'Monthly payment', 'Payments made', 'Paid so far', 'Capital outstanding', 'Next due', 'Status']
  const statusLabel = { active: 'Running', overdue: 'Overdue', repaid: 'Repaid' }
  const lines = (items || []).map(({ loan, s }) => [
    loan.lender_name || '', lenderTypeLabel(loan.lender_type) || '', companyName(loan.company_id) || '',
    loan.property_id ? (propertyName(loan.property_id) || '') : '', loan.reference || '',
    round2(num(loan.principal)), String(loan.received_date || '').slice(0, 10), num(loan.annual_rate), num(loan.term_months),
    repaymentLabel(loan.repayment_type) || '',
    loan.repayment_type === 'rolled_up' ? '' : round2(num(s.regularPayment)),
    // "3 of 72", as the report CSV writes it: Excel reads "3/72" as a date.
    `${s.paidCount} of ${s.periods}`, round2(num(s.paidToDate)), round2(num(s.outstanding)),
    s.nextDue?.due_date || '', statusLabel[s.status] || s.status || '',
  ])
  const t = loanTotals(items)
  const total = ['Total', '', '', '', '', t.borrowed, '', '', '', '', t.monthly, '', round2((items || []).reduce((a, x) => a + num(x.s.paidToDate), 0)), t.outstanding, '', '']
  return [header, ...lines, total]
}
