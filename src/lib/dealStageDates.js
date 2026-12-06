// The real dates of exchange and completion, asked for when a deal moves to
// those stages.
//
// A stage change is logged with the moment someone made it
// (deal_stage_events.changed_at), which is often days after the event: a
// purchase that completes late on a Friday may not be updated until Monday.
// So moving a deal to (or past) Exchanged or Completed asks for the date it
// actually happened, saved on the deal as exchanged_date /
// actual_completion_date. The stage history keeps the click time; the
// tracker shows the real date where one is set.
//
// Pure: no React, no DB.
import { lifecycleIndex } from './dealStages'

export const STAGE_DATE_FIELDS = Object.freeze([
  { stage: 'exchanged', field: 'exchanged_date', label: 'Exchanged on' },
  { stage: 'completed', field: 'actual_completion_date', label: 'Completed on' },
])

/** The stage whose real date a field holds, by stage key. */
export const STAGE_DATE_FIELD = Object.freeze(Object.fromEntries(STAGE_DATE_FIELDS.map(d => [d.stage, d.field])))

const isISODate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, 10))

/**
 * The dates a move from `from` to `to` should ask for: each of exchange and
 * completion that the move reaches or passes for the first time going
 * forward. Moving backwards, sideways, to "Fallen through", or within stages
 * already past both asks for nothing.
 * Returns [{ stage, field, label }].
 */
export function stageDatesToAsk(from, to) {
  const a = lifecycleIndex(from)
  const b = lifecycleIndex(to)
  if (b < 0 || b <= a) return []
  return STAGE_DATE_FIELDS.filter(d => {
    const i = lifecycleIndex(d.stage)
    return i > a && i <= b
  })
}

/** Whether the move is the one that makes the buyer responsible for the property. */
export const reachesExchange = (from, to) => stageDatesToAsk(from, to).some(d => d.stage === 'exchanged')

/**
 * Starting values for the date inputs: the date already on the deal, else
 * today. `today` is an ISO date.
 */
export function initialStageDates(asks, deal = {}, today) {
  const out = {}
  for (const d of asks) out[d.field] = isISODate(deal?.[d.field]) ? deal[d.field].slice(0, 10) : today
  return out
}

/**
 * Problems with the entered dates, as { field: message }; empty when they
 * can be saved. A date is required, cannot be in the future, and completion
 * cannot come before exchange (the same day is allowed). The exchange date
 * checked against is the entered one, else the one already on the deal.
 */
export function stageDateErrors(values = {}, today, deal = {}) {
  const errors = {}
  for (const { field, label } of STAGE_DATE_FIELDS) {
    if (!(field in values)) continue
    const v = values[field]
    if (!isISODate(v)) errors[field] = `Enter the date (${label.toLowerCase()})`
    else if (today && v > today) errors[field] = 'That date is in the future'
  }
  const exch = 'exchanged_date' in values ? values.exchanged_date : deal?.exchanged_date
  const comp = values.actual_completion_date
  if (!errors.actual_completion_date && isISODate(exch) && isISODate(comp) && comp < exch.slice(0, 10)) {
    errors.actual_completion_date = 'Completion cannot be before exchange'
  }
  return errors
}

/**
 * The date to show under a stage on the tracker: the real date on the deal
 * for Exchanged / Completed when set, otherwise when the stage was reached
 * in the app (from the stage history). Returns { date, real } or null.
 */
export function trackerDate(stage, deal = {}, reachedAt = null) {
  const field = STAGE_DATE_FIELD[stage]
  if (field && isISODate(deal?.[field])) return { date: deal[field].slice(0, 10), real: true }
  return reachedAt ? { date: reachedAt, real: false } : null
}
