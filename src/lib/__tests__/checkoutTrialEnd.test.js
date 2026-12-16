import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkoutTrialEnd, MIN_TRIAL_END_LEAD_MS } from '../../../supabase-functions/create-checkout/trial.ts'

const NOW = Date.parse('2026-12-06T12:00:00Z')
const DAY = 86400 * 1000

describe('checkoutTrialEnd (card added mid-trial)', () => {
  it('holds billing until the trial ends when plenty of trial is left', () => {
    const end = new Date(NOW + 55 * DAY).toISOString()
    expect(checkoutTrialEnd(end, NOW)).toBe(Math.floor((NOW + 55 * DAY) / 1000))
  })

  it('bills now inside the last 49 hours (Stripe needs 48h lead)', () => {
    expect(checkoutTrialEnd(new Date(NOW + MIN_TRIAL_END_LEAD_MS - 60000).toISOString(), NOW)).toBeNull()
    expect(checkoutTrialEnd(new Date(NOW + MIN_TRIAL_END_LEAD_MS).toISOString(), NOW)).not.toBeNull()
    expect(MIN_TRIAL_END_LEAD_MS).toBeGreaterThan(48 * 3600 * 1000)
  })

  it('bills now with no trial, an ended trial or a bad date', () => {
    expect(checkoutTrialEnd(null, NOW)).toBeNull()
    expect(checkoutTrialEnd(undefined, NOW)).toBeNull()
    expect(checkoutTrialEnd(new Date(NOW - DAY).toISOString(), NOW)).toBeNull()
    expect(checkoutTrialEnd('not a date', NOW)).toBeNull()
  })

  it('create-checkout passes it to Stripe and skips free-tier companies', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../supabase-functions/create-checkout/index.ts'), 'utf8')
    expect(src).toContain("import { checkoutTrialEnd } from './trial.ts'")
    expect(src).toMatch(/company\.is_free_tier \? null : checkoutTrialEnd\(company\.trial_ends_at, Date\.now\(\)\)/)
    expect(src).toMatch(/\.\.\.\(trialEnd \? \{ trial_end: trialEnd \} : \{\}\)/)
  })
})
