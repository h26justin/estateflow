// Pure helpers for moving a property from one company to another. The move
// itself is the database function move_property_to_company (see
// supabase-migrations/2026-12-05_move_property_to_company.sql): it checks the
// caller administers both companies, refuses when records tie the property to
// its current company, and otherwise moves the property with every dependent
// row. No React, no network.
import { plural } from './format'

export const MOVE_NOT_AVAILABLE_MESSAGE =
  'Moving a property to another company is not available yet. Nothing was changed.'

// What the confirm dialog says: what goes with the property, and what stops it.
export const MOVE_WHAT_MOVES =
  'Moves with the property: tenancies, rent and receipts, expenses, payment plans, compliance, documents, maintenance, refurb projects, HMO and EPC records, lettings and the tenant portal. Its rent and expense history is reported under the new company from then on, and people who can only see the current company lose access to it.'
export const MOVE_WHAT_BLOCKS =
  'A property is left where it is, with the reason shown, if it has: Xero-synced rent or expenses, rent, receipts, expenses or mortgage interest in a quarter already submitted to HMRC (when the move changes whose personal tax return it counts toward), bank-feed matches or bank receipts from an account that is not the new company\'s, an external loan, an insurance policy or refurb invoice of the current company, a linked deal, an active rent collection mandate, a document out for e-signature, a referencing check in progress, a bookkeeping rule, a short-term-let manager, a Hostaway / Lodgify listing, or more than one Renters\' Rights record.'
// The Edit property form saves the other fields first and then moves, so a
// blocked move never leaves a moved property with unsaved edits.
export const MOVE_IF_BLOCKED =
  'If the move is blocked, your other changes are still saved and the property stays where it is.'

// True when the error says the database function isn't there yet (the app
// was deployed before the migration was applied): PostgREST PGRST202 "Could
// not find the function public.move_property_to_company(...) in the schema
// cache", or Postgres 42883 "function public.move_property_to_company(uuid,
// uuid) does not exist". The error must NAME this function: a 42883 raised
// inside it (a helper or operator it calls is missing) is a real fault, not
// "not available yet", and must not be reported as "nothing was changed"
// by guesswork.
export function isMoveUnavailableError(err) {
  if (!err) return false
  const msg = [err.message, err.details, err.hint].filter(Boolean).join(' ')
  const missing = /could not find the function\s+(public\.)?move_property_to_company\b/i.test(msg)
    || /function\s+(public\.)?move_property_to_company\s*\([^)]*\)\s+does not exist/i.test(msg)
  if (err.code === 'PGRST202' || err.code === '42883') return missing
  return !err.code && missing
}

// The function's "already in that company" answer. Current SQL returns a
// no-op success instead; an older copy raised this, and either way the
// property is where the user wanted it.
export function isAlreadyInCompanyError(err) {
  return /already in that company/i.test(err?.message || '')
}

// Turn whatever supabase.rpc() returned as `error` into an Error the UI can
// show as it is: `unavailable` (function missing), `refused` (the function
// said no, with its reason as the message) or neither (something else broke).
export function toMoveError(err) {
  if (isMoveUnavailableError(err)) {
    return Object.assign(new Error(MOVE_NOT_AVAILABLE_MESSAGE), { unavailable: true, refused: false, code: err.code })
  }
  const refused = err?.code === 'P0001' || err?.code === '42501' || err?.code === '22023'
  const message = (err?.message || '').trim() || 'The property could not be moved'
  return Object.assign(new Error(message), {
    unavailable: false,
    refused,
    code: err?.code,
    // Machine-readable reasons from the function's DETAIL, e.g. ['xero','esign'].
    blockers: err?.code === 'P0001' && typeof err?.details === 'string' ? err.details.split(',').filter(Boolean) : [],
  })
}

// "Cannot move this property: a; b" -> "a; b", for a per-property line.
export function moveRefusalReason(err) {
  return (err?.message || 'could not be moved').replace(/^Cannot move this property:\s*/i, '')
}

// Edit property form: the other fields were saved, then the move failed.
// Says exactly what was and was not saved.
export function moveAfterSaveMessage(err) {
  const why = err?.unavailable
    ? 'moving a property to another company is not available yet'
    : moveRefusalReason(err)
  return `Your other changes were saved, but the property was not moved and is still in its current company: ${why}`
}

// The note under the Company picker in the Edit property form, or null when
// saving will not change the company. A property with no company yet is
// "assigned" rather than moved, and the server lets only the person who
// added it do that.
export function moveNoteFor({ isEdit = false, originalCompanyId = '', nextCompanyId = '' } = {}) {
  const from = originalCompanyId || '', to = nextCompanyId || ''
  if (!isEdit || !to || to === from) return null
  return from
    ? { kind: 'move', heading: 'Saving moves this property to another company.', who: 'You need to be an owner or admin of both companies.' }
    : { kind: 'assign', heading: 'Saving puts this property into a company.', who: 'Only the person who added the property can do this, and they need to be an owner or admin of that company.' }
}

// Split the chosen properties into those to send to the database and those
// left alone up front. `canAdmin(companyId)` mirrors the server rule: owner
// or admin of the property's CURRENT company (the target is checked by the
// picker, which only lists companies the user administers).
export function planBulkMove(props, targetCompanyId, canAdmin = () => true) {
  const apply = [], skip = []
  for (const p of props || []) {
    if ((p.company_id || null) === (targetCompanyId || null)) skip.push({ p, why: 'already' })
    else if (p.company_id && !canAdmin(p.company_id)) skip.push({ p, why: 'not_admin' })
    else apply.push(p)
  }
  return { apply, skip }
}

export function moveSkipReason(skip) {
  const same = (skip || []).filter(s => s.why === 'already').length
  const noAdmin = (skip || []).length - same
  return [
    same ? `${plural(same, 'property is', 'properties are')} already in that company.` : '',
    noAdmin ? `${plural(noAdmin, 'property', 'properties')} will be left: only an owner or admin of the current company can move a property out of it.` : '',
  ].filter(Boolean).join(' ')
}

export function moveConfirmBody(skip = []) {
  return [moveSkipReason(skip), MOVE_WHAT_MOVES, MOVE_WHAT_BLOCKS, 'Each property is moved in turn.'].filter(Boolean).join('\n\n')
}

// The toast after a run. `refused` is [{ name, reason }]; the first two
// reasons are spelled out so the user knows what to fix.
export function moveResultMessage({ moved = 0, refused = [], skipped = 0, targetName = 'the company', stoppedUnavailable = false } = {}) {
  const parts = [`${moved} moved to ${targetName}`]
  if (skipped) parts.push(`${skipped} skipped`)
  if (refused.length) parts.push(`${refused.length} refused`)
  let msg = parts.join(', ')
  if (refused.length) {
    const shown = refused.slice(0, 2).map(r => `${r.name}: ${r.reason}`).join('. ')
    msg += `. ${shown}${refused.length > 2 ? `. And ${refused.length - 2} more.` : ''}`
  }
  if (stoppedUnavailable) msg += `. ${MOVE_NOT_AVAILABLE_MESSAGE}`
  return msg
}

// Companies a property may be moved to: ones the user owns or administers,
// never a holding company (those own companies, not properties).
export function moveTargetCompanies(companies, canAdmin = () => false) {
  return (companies || []).filter(c => (c?.company_type || 'operating') !== 'holding' && canAdmin(c.id))
}
