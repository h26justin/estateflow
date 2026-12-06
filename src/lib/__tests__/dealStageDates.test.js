import { describe, it, expect } from 'vitest'
import { stageDatesToAsk, reachesExchange, initialStageDates, stageDateErrors, trackerDate } from '../dealStageDates'

const fields = list => list.map(a => a.field)

describe('dealStageDates', () => {
  it('asks for each of exchange and completion the move reaches going forward', () => {
    expect(fields(stageDatesToAsk('ready_to_exchange', 'exchanged'))).toEqual(['exchanged_date'])
    expect(fields(stageDatesToAsk('exchanged', 'completed'))).toEqual(['actual_completion_date'])
    expect(fields(stageDatesToAsk('ready_to_exchange', 'completed'))).toEqual(['exchanged_date', 'actual_completion_date'])
    expect(fields(stageDatesToAsk('conveyancing', 'refurbishment'))).toEqual(['exchanged_date', 'actual_completion_date'])
  })

  it('asks nothing moving backwards, past both already, earlier stages or to Fallen through', () => {
    expect(stageDatesToAsk('completed', 'exchanged')).toEqual([])
    expect(stageDatesToAsk('completed', 'refurbishment')).toEqual([])
    expect(stageDatesToAsk('analysing', 'offer_made')).toEqual([])
    expect(stageDatesToAsk('ready_to_exchange', 'dead')).toEqual([])
    expect(stageDatesToAsk('exchanged', 'exchanged')).toEqual([])
  })

  it('reminds about insurance only on the move that reaches exchange', () => {
    expect(reachesExchange('ready_to_exchange', 'exchanged')).toBe(true)
    expect(reachesExchange('ready_to_exchange', 'completed')).toBe(true)
    expect(reachesExchange('exchanged', 'completed')).toBe(false)
  })

  it('starts from the date on the deal, else today', () => {
    const asks = stageDatesToAsk('ready_to_exchange', 'completed')
    expect(initialStageDates(asks, { exchanged_date: '2026-11-27' }, '2026-12-07'))
      .toEqual({ exchanged_date: '2026-11-27', actual_completion_date: '2026-12-07' })
  })

  it('requires a past date and completion on or after exchange', () => {
    const today = '2026-12-07'
    expect(stageDateErrors({ actual_completion_date: '2026-12-04' }, today)).toEqual({})
    expect(stageDateErrors({ actual_completion_date: '' }, today).actual_completion_date).toMatch(/Enter the date/)
    expect(stageDateErrors({ exchanged_date: '2026-12-08' }, today).exchanged_date).toMatch(/future/)
    expect(stageDateErrors({ exchanged_date: '2026-12-04', actual_completion_date: '2026-12-03' }, today).actual_completion_date).toMatch(/before exchange/)
    expect(stageDateErrors({ exchanged_date: '2026-12-04', actual_completion_date: '2026-12-04' }, today)).toEqual({})
    // The exchange date already on the deal counts when only completion is asked.
    expect(stageDateErrors({ actual_completion_date: '2026-11-01' }, today, { exchanged_date: '2026-11-27' }).actual_completion_date).toMatch(/before exchange/)
  })

  it('shows the real date on the tracker when set, else when the stage was reached', () => {
    expect(trackerDate('completed', { actual_completion_date: '2026-12-04' }, '2026-12-06T00:10:27Z')).toEqual({ date: '2026-12-04', real: true })
    expect(trackerDate('completed', {}, '2026-12-06T00:10:27Z')).toEqual({ date: '2026-12-06T00:10:27Z', real: false })
    expect(trackerDate('offer_made', { actual_completion_date: '2026-12-04' }, '2026-11-01T09:00:00Z')).toEqual({ date: '2026-11-01T09:00:00Z', real: false })
    expect(trackerDate('exchanged', {}, null)).toBeNull()
  })
})
