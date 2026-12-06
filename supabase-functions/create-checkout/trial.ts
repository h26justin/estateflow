// When a company still has in-app trial left, the Stripe subscription should
// start billing on the day that trial ends, not the day the card is added.
// Otherwise adding a card on day 5 of a 60-day trial charges straight away
// and throws away the other 55 free days.
//
// Stripe Checkout only accepts subscription_data.trial_end at least 48 hours
// in the future, so inside the last 48 hours (or with no trial, or an ended
// one) we return null and billing starts at checkout, as it always did.
// A small margin keeps a session opened at 48h 0m from being rejected by the
// time Stripe sees it.

export const MIN_TRIAL_END_LEAD_MS = 49 * 3600 * 1000

// Unix seconds for subscription_data.trial_end, or null for "bill now".
export function checkoutTrialEnd(trialEndsAt: string | null | undefined, nowMs: number): number | null {
  if (!trialEndsAt) return null
  const endMs = new Date(trialEndsAt).getTime()
  if (!Number.isFinite(endMs)) return null
  if (endMs - nowMs < MIN_TRIAL_END_LEAD_MS) return null
  return Math.floor(endMs / 1000)
}
