// Deals list: text search and the bulk-action runner. Pure, so both are unit
// tested; the page supplies the per-deal update / trash functions it already
// uses for a single deal.

/** Every word typed must appear in the deal's name, address or postcode. */
export function dealMatchesSearch(deal, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = [deal?.name, deal?.address, deal?.postcode].map(v => String(v || '').toLowerCase()).join(' ')
  return words.every(w => hay.includes(w))
}

/**
 * Run `fn(item)` for each item, one at a time, carrying on past failures.
 * Returns { done: [item], failed: [{ item, error }] } so the caller can patch
 * state for the ones that landed and report the rest.
 */
export async function runBulk(items, fn) {
  const done = [], failed = []
  for (const item of items || []) {
    try { await fn(item); done.push(item) }
    catch (error) { failed.push({ item, error }) }
  }
  return { done, failed }
}

/** "3 deals moved to Exchanged" / "2 deals moved to Exchanged, 1 failed". */
export function bulkResultText(result, what) {
  const n = result.done.length, f = result.failed.length
  const deals = c => `${c} deal${c === 1 ? '' : 's'}`
  if (!f) return `${deals(n)} ${what}`
  if (!n) return `No deals ${what}: ${f} failed${result.failed[0]?.error?.message ? ` (${result.failed[0].error.message})` : ''}`
  return `${deals(n)} ${what}, ${f} failed`
}
