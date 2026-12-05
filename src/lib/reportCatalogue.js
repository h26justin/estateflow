// The report catalogue lives here (not in ReportsPage.jsx) so lightweight
// consumers — the command palette needs ids + names — can import it without
// statically pulling the whole lazy-loaded ReportsPage chunk into the main
// bundle.
// Curated to 16 reports — May 2026 (more have been added since; the list
// below is the count). Removed 4 redundancies whose data
// is now folded into the surviving reports:
//   - "expiring_certs" → top section of Compliance
//   - "best_worst"     → Yield Comparison already ranks (and best_worst
//                        crashed at runtime on row colour logic)
//   - "open_jobs"      → top section of Maintenance Cost Report
//   - "portfolio_growth" → Equity Report covers same numbers more clearly
export const REPORT_CATALOGUE = [
  { id:'pnl',          cat:'tax',         icon:'pie-chart', name:'Annual P&L',                  desc:'Collected rent vs expenses, net profit per property — HMRC-ready' },
  { id:'company_pnl',  cat:'tax',         icon:'building', name:'Company P&L & Profit Share',   desc:'Xero-style company P&L — management fees, corporation tax estimate, and each shareholder\'s cut' },
  { id:'full_pnl',     cat:'tax',         icon:'list', name:'Full Portfolio P&L',           desc:'Every company and property in one long P&L — income per unit, pre and post-tax profit, per month, with a month-by-month view' },
  { id:'income_sched', cat:'tax',         icon:'calendar', name:'Rental income schedule',       desc:'Month-by-month rent received, April to March for a tax year — ideal for SA105' },
  { id:'expense_breakdown', cat:'tax',    icon:'receipt', name:'Expense breakdown',            desc:'All expenses by category, ready for your accountant' },
  { id:'mortgage_interest', cat:'tax',    icon:'landmark', name:'Mortgage interest summary',    desc:'Total interest paid per property — Section 24 tax credit' },
  { id:'capital_gains', cat:'tax',        icon:'trending-up', name:'Capital gains summary',        desc:'Purchase cost vs current value, unrealised gain per property' },
  { id:'ownership',     cat:'performance',icon:'building', name:'Property ownership',           desc:'Every property and the company that holds it — who owns that company, your effective share, and anything held in your own name' },
  { id:'yield_compare', cat:'performance',icon:'target', name:'Yield comparison',             desc:'Gross and net yield ranked across all properties' },
  { id:'occupancy',     cat:'performance',icon:'home', name:'Occupancy rate',               desc:'Portfolio occupancy %, vacant days, void cost by property' },
  { id:'rent_collect',  cat:'performance',icon:'pound', name:'Rent collection rate',         desc:'Current rent received against collectible rent due, with outstanding and historic arrears by property' },
  { id:'agent_weekly',  cat:'performance',icon:'users', name:'Agent weekly report',          desc:'For a letting agent: every property they manage, let or not let, rent owed and the month-by-month rent tracker, as a PDF to send them' },
  { id:'rent_outstanding', cat:'performance',icon:'pound', name:'Rent outstanding breakdown', desc:'Every rent period since 1 Jan 2026: overdue, in its payment window, not yet due, pending review or needing information, with the reason' },
  { id:'rent_backfill', cat:'performance',icon:'alert-triangle', name:'Rent needing backfill',       desc:'Months marked paid without an amount since 1 Jan 2026, to work through' },
  { id:'cashflow',      cat:'finance',    icon:'wallet', name:'Monthly cash flow',            desc:'Real monthly rent in, all costs out, net cash month-by-month' },
  { id:'equity',        cat:'finance',    icon:'building', name:'Equity report',                desc:'Property values, debt, equity, LTV and unrealised gain per property' },
  { id:'mortgage_port', cat:'finance',    icon:'file-text', name:'Mortgage portfolio',           desc:'All mortgages, rates, terms, monthly payments and LTV ratios' },
  { id:'external_loans', cat:'finance',   icon:'landmark', name:'External loans',               desc:'Every private, director and bridging loan: borrowed, rate, monthly payment, paid so far, capital outstanding and what is overdue' },
  { id:'insurance_premiums', cat:'finance', icon:'shield-check', name:'Insurance premiums',        desc:'Every policy with its annual premium, what is in force today, the yearly cost by company and what expires in the next 90 days' },
  { id:'arrears',       cat:'finance',    icon:'alert-triangle', name:'Arrears report',               desc:'Overdue rent from the rent tracker plus historic arrears, by property' },
  { id:'compliance',    cat:'compliance', icon:'shield-check', name:'Compliance status',            desc:'Latest certificate per property and type — expired, expiring soon, valid (RAG)' },
  { id:'epc_upgrade',   cat:'compliance', icon:'zap', name:'EPC upgrade plan',             desc:'Builder-ready: every EPC band, the register\'s recommended works and indicative costs to reach band C' },
  { id:'tenancy_sched', cat:'compliance', icon:'clipboard-check', name:'Tenancy schedule',             desc:'All tenancies, start/end dates, notice periods, renewals' },
  { id:'maintenance_report',cat:'maintenance',icon:'wrench',name:'Maintenance overview',      desc:'Open jobs, total spend by property and trade' },
  { id:'contractor_spend',cat:'maintenance',icon:'users',name:'Contractor spend',            desc:'Total paid to each contractor, job counts, average cost' },
]


// Catalogue search: every word typed must appear in the report's name or
// description (case-insensitive). An empty query returns the whole list.
export function searchReports(catalogue, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return catalogue
  return catalogue.filter(r => {
    const hay = `${r.name} ${r.desc}`.toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

// Pinned favourites are kept on this device as a list of report ids. Anything
// that is not a known report id (a renamed or removed report, hand-edited
// storage) is dropped, as are repeats; pin order is kept.
export function cleanPinnedReports(ids, catalogue = REPORT_CATALOGUE) {
  if (!Array.isArray(ids)) return []
  const known = new Set(catalogue.map(r => r.id))
  return [...new Set(ids)].filter(id => typeof id === 'string' && known.has(id))
}

export function togglePinnedReport(ids, id) {
  return ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]
}
