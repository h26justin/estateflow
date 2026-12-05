import { describe, it, expect, vi, beforeEach } from 'vitest'

// Supabase stand-in: rpc() and table writes are recorded in order and
// answered by the handlers below.
const mock = vi.hoisted(() => {
  const m = { calls: [], rpc: () => ({ data: null, error: null }), table: () => ({ data: null, error: null }) }
  m.builder = (table) => {
    const st = { kind: 'table', table, op: 'select', payload: null, filters: [] }
    const q = {}
    q.select = () => q
    q.update = (p) => { st.op = 'update'; st.payload = p; return q }
    q.eq = (...a) => { st.filters.push(['eq', ...a]); return q }
    q.single = () => q
    q.then = (res, rej) => { m.calls.push(st); return Promise.resolve(m.table(st)).then(res, rej) }
    return q
  }
  return m
})
vi.mock('../supabase', () => ({
  supabase: {
    from: (t) => mock.builder(t),
    rpc: (fn, args) => { const st = { kind: 'rpc', fn, args }; mock.calls.push(st); return Promise.resolve(mock.rpc(st)) },
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
  },
}))
vi.mock('../pdfLibs', () => ({ loadJsPDF: vi.fn() }))
vi.mock('../api/geocoding', () => ({ geocodeProperty: vi.fn(() => Promise.resolve()) }))

import { movePropertyToCompany, updatePropertyAndCompany } from '../api/properties'
import {
  isMoveUnavailableError, toMoveError, moveRefusalReason, planBulkMove, moveSkipReason,
  moveConfirmBody, moveResultMessage, moveTargetCompanies, MOVE_NOT_AVAILABLE_MESSAGE,
} from '../propertyMove'

const missingFn = { code: 'PGRST202', message: 'Could not find the function public.move_property_to_company(p_property_id, p_target_company_id) in the schema cache' }
const refusal = { code: 'P0001', message: 'Cannot move this property: 2 document(s) are out for e-signature; it has an active or pending rent collection mandate', details: 'esign,rent_collection' }

beforeEach(() => {
  mock.calls.length = 0
  mock.rpc = () => ({ data: null, error: null })
  mock.table = () => ({ data: null, error: null })
})

describe('move error handling', () => {
  it('recognises a function that is not in the database yet', () => {
    expect(isMoveUnavailableError(missingFn)).toBe(true)
    expect(isMoveUnavailableError({ code: '42883', message: 'function does not exist' })).toBe(true)
    expect(isMoveUnavailableError({ message: 'function public.move_property_to_company(uuid, uuid) does not exist' })).toBe(true)
    expect(isMoveUnavailableError(refusal)).toBe(false)
    expect(isMoveUnavailableError({ code: '42501', message: 'permission denied for table properties' })).toBe(false)
    expect(isMoveUnavailableError(null)).toBe(false)
  })

  it('turns a missing function into a plain "not available yet" error', () => {
    const e = toMoveError(missingFn)
    expect(e).toBeInstanceOf(Error)
    expect(e.unavailable).toBe(true)
    expect(e.message).toBe(MOVE_NOT_AVAILABLE_MESSAGE)
  })

  it('keeps the reason and blocker codes of a refusal', () => {
    const e = toMoveError(refusal)
    expect(e.unavailable).toBe(false)
    expect(e.refused).toBe(true)
    expect(e.blockers).toEqual(['esign', 'rent_collection'])
    expect(moveRefusalReason(e)).toBe('2 document(s) are out for e-signature; it has an active or pending rent collection mandate')
  })

  it('treats a permission error as a refusal and anything else as a failure', () => {
    const denied = toMoveError({ code: '42501', message: 'You need to be an owner or admin of the company you are moving the property to' })
    expect(denied.refused).toBe(true)
    expect(moveRefusalReason(denied)).toMatch(/owner or admin/)
    const broken = toMoveError({ message: '' })
    expect(broken.refused).toBe(false)
    expect(broken.message).toBe('The property could not be moved')
  })
})

describe('planning a bulk move', () => {
  const props = [
    { id: '1', company_id: 'a', name: 'One' },
    { id: '2', company_id: 'b', name: 'Two' },
    { id: '3', company_id: 'c', name: 'Three' },
    { id: '4', company_id: null, name: 'Four' },
  ]

  it('skips properties already there and ones the user cannot move out', () => {
    const { apply, skip } = planBulkMove(props, 'b', id => id !== 'c')
    expect(apply.map(p => p.id)).toEqual(['1', '4'])
    expect(skip.map(s => [s.p.id, s.why])).toEqual([['2', 'already'], ['3', 'not_admin']])
    expect(moveSkipReason(skip)).toBe('1 property is already in that company. 1 property will be left: only an owner or admin of the current company can move a property out of it.')
  })

  it('says what moves and what blocks in the confirm body', () => {
    const body = moveConfirmBody([])
    expect(body).toMatch(/^Moves with the property: tenancies, rent and receipts/)
    expect(body).toMatch(/Xero-synced/)
    expect(body).toMatch(/submitted to HMRC/)
    expect(body).toMatch(/external loan/)
    expect(moveConfirmBody([{ p: props[1], why: 'already' }])).toMatch(/^1 property is already in that company\./)
  })

  it('lists only companies the user administers, never a holding company', () => {
    const cos = [{ id: 'a' }, { id: 'b', company_type: 'holding' }, { id: 'c', company_type: 'operating' }, { id: 'd' }]
    expect(moveTargetCompanies(cos, id => id !== 'd').map(c => c.id)).toEqual(['a', 'c'])
    expect(moveTargetCompanies(cos)).toEqual([])
  })
})

describe('the result toast', () => {
  it('counts moved, skipped and refused, and gives the reasons', () => {
    expect(moveResultMessage({ moved: 3, targetName: 'Beta Ltd' })).toBe('3 moved to Beta Ltd')
    expect(moveResultMessage({
      moved: 1, skipped: 1, targetName: 'Beta Ltd',
      refused: [{ name: 'Elm House', reason: 'it has an active or pending rent collection mandate' }],
    })).toBe('1 moved to Beta Ltd, 1 skipped, 1 refused. Elm House: it has an active or pending rent collection mandate')
  })

  it('spells out two reasons and counts the rest', () => {
    const refused = ['A', 'B', 'C', 'D'].map(name => ({ name, reason: 'blocked' }))
    expect(moveResultMessage({ moved: 0, refused, targetName: 'Beta Ltd' }))
      .toBe('0 moved to Beta Ltd, 4 refused. A: blocked. B: blocked. And 2 more.')
  })

  it('says when the run stopped because the feature went missing', () => {
    expect(moveResultMessage({ moved: 1, targetName: 'Beta Ltd', stoppedUnavailable: true }))
      .toBe(`1 moved to Beta Ltd. ${MOVE_NOT_AVAILABLE_MESSAGE}`)
  })
})

describe('api.movePropertyToCompany', () => {
  it('calls the database function with both ids and returns its summary', async () => {
    mock.rpc = () => ({ data: { property_id: 'p1', to_company_id: 'c2', rows_moved: { tenancies: 2 } }, error: null })
    const out = await movePropertyToCompany('p1', 'c2')
    expect(mock.calls).toEqual([{ kind: 'rpc', fn: 'move_property_to_company', args: { p_property_id: 'p1', p_target_company_id: 'c2' } }])
    expect(out.rows_moved).toEqual({ tenancies: 2 })
  })

  it('throws "not available yet" when the function does not exist', async () => {
    mock.rpc = () => ({ data: null, error: missingFn })
    await expect(movePropertyToCompany('p1', 'c2')).rejects.toMatchObject({ unavailable: true, message: MOVE_NOT_AVAILABLE_MESSAGE })
  })

  it('throws the refusal reason', async () => {
    mock.rpc = () => ({ data: null, error: refusal })
    await expect(movePropertyToCompany('p1', 'c2')).rejects.toMatchObject({ refused: true, blockers: ['esign', 'rent_collection'] })
  })
})

describe('api.updatePropertyAndCompany (Edit property form)', () => {
  it('is a plain update when the company is unchanged', async () => {
    mock.table = () => ({ data: { id: 'p1', name: 'New' }, error: null })
    await updatePropertyAndCompany('p1', { name: 'New', company_id: 'c1' }, 'c1')
    expect(mock.calls).toHaveLength(1)
    expect(mock.calls[0]).toMatchObject({ kind: 'table', table: 'properties', op: 'update', payload: { name: 'New', company_id: 'c1' } })
  })

  it('moves first, then saves the other fields without company_id', async () => {
    mock.rpc = () => ({ data: { property_id: 'p1' }, error: null })
    mock.table = () => ({ data: { id: 'p1', name: 'New', company_id: 'c2' }, error: null })
    const out = await updatePropertyAndCompany('p1', { name: 'New', company_id: 'c2' }, 'c1')
    expect(mock.calls.map(c => c.kind)).toEqual(['rpc', 'table'])
    expect(mock.calls[0].args).toEqual({ p_property_id: 'p1', p_target_company_id: 'c2' })
    expect(mock.calls[1].payload).toEqual({ name: 'New' })
    expect(out.company_id).toBe('c2')
  })

  it('writes nothing when the move is refused or not available', async () => {
    mock.rpc = () => ({ data: null, error: refusal })
    await expect(updatePropertyAndCompany('p1', { name: 'New', company_id: 'c2' }, 'c1')).rejects.toMatchObject({ refused: true })
    expect(mock.calls.map(c => c.kind)).toEqual(['rpc'])
    mock.calls.length = 0
    mock.rpc = () => ({ data: null, error: missingFn })
    await expect(updatePropertyAndCompany('p1', { name: 'New', company_id: 'c2' }, 'c1')).rejects.toMatchObject({ unavailable: true })
    expect(mock.calls.map(c => c.kind)).toEqual(['rpc'])
  })

  it('will not clear the company', async () => {
    await expect(updatePropertyAndCompany('p1', { name: 'New', company_id: '' }, 'c1')).rejects.toThrow('Choose a company')
    expect(mock.calls).toHaveLength(0)
  })
})
