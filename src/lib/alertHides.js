// Dashboard "Needs attention" alerts can be dismissed or snoozed. The choice
// is kept on this device (localStorage) as { [alertId]: until }, where
// `until` is a timestamp in ms for a snooze and 0 for a dismissal (hidden
// until brought back with "Show hidden"). Pure helpers; the SmartAlerts panel
// owns the storage.
export const HIDDEN_ALERTS_KEY = 'properly.dashboard.hiddenAlerts'
export const SNOOZE_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

// A stable id for an alert: the same problem keeps the same id from one visit
// to the next. Compliance ids carry the state, so a certificate snoozed while
// "expiring" comes back when it actually expires.
export function alertId(type, ...parts) {
  return [type, ...parts].map(p => String(p == null ? '' : p)).join(':')
}

export function isValidHidden(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v) &&
    Object.values(v).every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)
}

export function isAlertHidden(hidden, id, now = Date.now()) {
  if (!hidden || !Object.prototype.hasOwnProperty.call(hidden, id)) return false
  const until = hidden[id]
  return until === 0 || until > now
}

export function dismissAlert(hidden, id) {
  return { ...hidden, [id]: 0 }
}

export function snoozeAlert(hidden, id, now = Date.now(), days = SNOOZE_DAYS) {
  return { ...hidden, [id]: now + days * DAY_MS }
}

// Drop snoozes that have run out, so the stored map does not grow for ever.
// Returns the same object when nothing changed.
export function pruneHidden(hidden, now = Date.now()) {
  const next = {}
  let changed = false
  for (const [id, until] of Object.entries(hidden || {})) {
    if (until === 0 || until > now) next[id] = until
    else changed = true
  }
  return changed ? next : hidden
}

// Bring back the given alerts (the "Show N hidden" link passes the ids of the
// hidden alerts currently on screen, so hides for other companies are kept).
export function unhideAlerts(hidden, ids) {
  const drop = new Set(ids)
  const next = {}
  for (const [id, until] of Object.entries(hidden || {})) if (!drop.has(id)) next[id] = until
  return next
}

// Split a list of alerts ({ id, … }) into the ones to show and the hidden ones.
export function splitAlerts(alerts, hidden, now = Date.now()) {
  const visible = [], hiddenAlerts = []
  for (const a of alerts) (isAlertHidden(hidden, a.id, now) ? hiddenAlerts : visible).push(a)
  return { visible, hidden: hiddenAlerts }
}
