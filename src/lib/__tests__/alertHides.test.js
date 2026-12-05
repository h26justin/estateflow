import { describe, it, expect } from 'vitest'
import { alertId, isValidHidden, isAlertHidden, dismissAlert, snoozeAlert, pruneHidden, unhideAlerts, splitAlerts, SNOOZE_DAYS } from '../alertHides'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 5)

describe('alertHides', () => {
  it('builds stable ids', () => {
    expect(alertId('arrears', 'p1')).toBe('arrears:p1')
    expect(alertId('compliance', 'p1', 'gas', 'expired')).toBe('compliance:p1:gas:expired')
    expect(alertId('vacant', null)).toBe('vacant:')
  })

  it('dismissed alerts stay hidden; snoozes run out after 7 days', () => {
    let h = dismissAlert({}, 'a')
    h = snoozeAlert(h, 'b', NOW)
    expect(h.b).toBe(NOW + SNOOZE_DAYS * DAY)
    expect(isAlertHidden(h, 'a', NOW + 365 * DAY)).toBe(true)
    expect(isAlertHidden(h, 'b', NOW + 6 * DAY)).toBe(true)
    expect(isAlertHidden(h, 'b', NOW + 7 * DAY)).toBe(false)
    expect(isAlertHidden(h, 'c', NOW)).toBe(false)
    expect(isAlertHidden(null, 'a', NOW)).toBe(false)
  })

  it('prunes expired snoozes only, and keeps identity when nothing changed', () => {
    const h = { a: 0, b: NOW + DAY, c: NOW - 1 }
    expect(pruneHidden(h, NOW)).toEqual({ a: 0, b: NOW + DAY })
    const clean = { a: 0 }
    expect(pruneHidden(clean, NOW)).toBe(clean)
  })

  it('splits alerts and brings the listed ones back', () => {
    const alerts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const h = { a: 0, b: NOW - 1, other: 0 }
    const s = splitAlerts(alerts, h, NOW)
    expect(s.visible.map(x => x.id)).toEqual(['b', 'c'])
    expect(s.hidden.map(x => x.id)).toEqual(['a'])
    expect(unhideAlerts(h, s.hidden.map(x => x.id))).toEqual({ b: NOW - 1, other: 0 })
  })

  it('validates stored values', () => {
    expect(isValidHidden({ a: 0, b: 5 })).toBe(true)
    expect(isValidHidden({})).toBe(true)
    expect(isValidHidden([])).toBe(false)
    expect(isValidHidden(null)).toBe(false)
    expect(isValidHidden({ a: 'x' })).toBe(false)
    expect(isValidHidden({ a: -1 })).toBe(false)
  })
})
