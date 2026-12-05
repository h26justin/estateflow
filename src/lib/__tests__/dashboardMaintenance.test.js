import { describe, it, expect } from 'vitest'
import { isOpenJob, jobsForProperties, maintenanceSummary } from '../dashboardMaintenance'

describe('dashboardMaintenance', () => {
  it('a job is open until complete, unless deleted', () => {
    expect(isOpenJob({ status: 'open' })).toBe(true)
    expect(isOpenJob({ status: 'in-progress' })).toBe(true)
    expect(isOpenJob({ status: 'complete' })).toBe(false)
    expect(isOpenJob({ status: 'open', deleted_at: '2026-01-01' })).toBe(false)
    expect(isOpenJob(null)).toBe(false)
  })

  it('summarises open jobs', () => {
    const s = maintenanceSummary([
      { property_id: 'p1', status: 'open', priority: 'urgent' },
      { property_id: 'p1', status: 'in-progress', priority: 'high' },
      { property_id: 'p2', status: 'open', priority: 'low' },
      { property_id: 'p2', status: 'complete', priority: 'urgent' },
    ])
    expect(s).toMatchObject({ open: 3, urgent: 1, high: 1, inProgress: 1, notStarted: 2, properties: 2 })
    expect(s.byProperty.get('p1')).toBe(2)
    expect(maintenanceSummary(undefined).open).toBe(0)
  })

  it('prefers jobs embedded on the properties, else scopes the loaded list', () => {
    const loaded = [{ id: 1, property_id: 'p1' }, { id: 2, property_id: 'other' }]
    expect(jobsForProperties([{ id: 'p1' }], loaded)).toEqual([{ id: 1, property_id: 'p1' }])
    expect(jobsForProperties([{ id: 'p1', maintenance_jobs: [{ id: 9 }] }, { id: 'p2' }], loaded))
      .toEqual([{ id: 9, property_id: 'p1' }])
  })
})
