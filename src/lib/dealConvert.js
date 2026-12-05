// Convert a completed deal into a property: the pre-fill for PropertyModal.
//
// When the deal has itemised completion costs (deal_cost_lines, typically
// approved from the solicitor's completion statement), those are the real
// figures and win over the deal's estimates:
//   - purchase price  = the purchase price line(s);
//   - stamp duty      = the SDLT line(s);
//   - legal fees      = every other completion cost: legal fees, the VAT on
//     them, disbursements, Land Registry, searches, indemnity, survey,
//     broker, auction and other purchase costs.
// A property has no column for the other costs, so they are carried in
// legal_fees and itemised in the notes. VAT is included: a company that is
// not VAT registered cannot reclaim it, so it is part of what the property
// cost. Pass vatRecoverable for one that can.
// Credits (paid on account, deposit already paid) are payments towards the
// total, not costs, and are left out.
//
// Without cost lines the deal's own figures are used, as before: the price,
// the SDLT calculator (or the override) and the flat legal fees field.
//
// Pure: no React, no DB.
import { stampDuty, depositPercent, num } from './dealMetrics'
import { costCategoryGroup, COST_CATEGORY_LABEL, gbp } from './dealFinance'

const pence = v => Math.round(num(v) * 100)
const sum = lines => lines.reduce((s, l) => s + pence(l.amount), 0) / 100

/**
 * Purchase figures from completion cost lines, or null when there are none.
 * Returns { purchasePrice, stampDuty, otherCosts, vat, breakdown:[{key,label,amount}] }
 * where a figure is null when no line of that kind exists.
 */
export function completionFigures(lines = [], { vatRecoverable = false } = {}) {
  const live = (lines || []).filter(l => l && !l.deleted_at && costCategoryGroup(l.category) === 'completion')
  if (!live.length) return null
  const of = key => live.filter(l => l.category === key)
  const price = of('purchase_price')
  const sdlt = of('sdlt')
  const vatLines = of('legal_vat')
  const others = live.filter(l => l.category !== 'purchase_price' && l.category !== 'sdlt'
    && !(vatRecoverable && l.category === 'legal_vat'))
  const byCat = new Map()
  for (const l of others) byCat.set(l.category, [...(byCat.get(l.category) || []), l])
  return {
    purchasePrice: price.length ? sum(price) : null,
    stampDuty: sdlt.length ? sum(sdlt) : null,
    otherCosts: others.length ? sum(others) : null,
    vat: vatLines.length ? sum(vatLines) : null,
    breakdown: [...byCat.entries()].map(([key, ls]) => ({ key, label: COST_CATEGORY_LABEL[key] || key, amount: sum(ls) })),
  }
}

/** First real ISO date among the deal's completion dates, actual first. */
export function completionDateOf(deal = {}) {
  for (const k of ['actual_completion_date', 'expected_completion_date', 'target_completion_date']) {
    const v = deal?.[k]
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
  }
  return ''
}

/**
 * The PropertyModal pre-fill for a deal. `lines` are its cost lines (may be
 * empty). Returns { prefill, fromStatement } where fromStatement says the
 * money came from cost lines rather than the deal's estimates.
 */
export function propertyPrefillFromDeal(deal = {}, lines = [], { vatRecoverable = false } = {}) {
  const figures = completionFigures(lines, { vatRecoverable })
  const price = figures?.purchasePrice ?? num(deal.purchase_price)
  const sd = figures?.stampDuty ?? stampDuty(deal)
  const legal = figures?.otherCosts ?? num(deal.legal_fees)
  const depPct = depositPercent(deal)
  const isCash = deal.purchase_type === 'cash'
  // mortgage = price × (1 − deposit%), deposit = price × deposit%. Cash
  // deals: no mortgage, deposit = the full price.
  const mortgageAmount = isCash ? 0 : Math.round(price * (1 - depPct / 100))
  const depositAmount = isCash ? price : Math.round(price * depPct / 100)

  let notes = deal.notes || ''
  if (figures?.breakdown?.length) {
    const items = figures.breakdown.map(b => `${b.label} ${gbp(b.amount)}`).join('; ')
    const vatNote = vatRecoverable && figures.vat ? ` VAT of ${gbp(figures.vat)} left out: the company is VAT registered and can reclaim it.` : ''
    const line = `Purchase costs in legal fees (from the completion statement): ${items}.${vatNote}`
    notes = notes ? `${notes}\n\n${line}` : line
  }

  return {
    fromStatement: !!figures,
    prefill: {
      // UI hint: PropertyModal starts with the mortgage block hidden for a
      // cash deal. Stripped before save (no column).
      is_cash: isCash,
      name: deal.name || deal.address || '',
      address: deal.address || '',
      company_id: deal.company_id || '',
      purchase_price: price || '',
      purchase_date: completionDateOf(deal),
      stamp_duty: sd || '',
      legal_fees: legal || '',
      mortgage_amount: mortgageAmount || '',
      deposit: depositAmount || '',
      mortgage_rate: num(deal.mortgage_rate) || '',
      mortgage_term: num(deal.mortgage_term) || 25,
      // A freshly converted deal is 'purchased'; the user moves it on to
      // refurb or rented when that starts.
      status: 'purchased',
      notes,
    },
  }
}
