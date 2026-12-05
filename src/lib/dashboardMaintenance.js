// Open repair jobs for the dashboard's Maintenance card. A job is open until
// its status is 'complete' (the same rule as the property Maintenance tab and
// the health score); soft-deleted jobs are ignored. Statuses are 'open',
// 'in-progress', 'complete'; priorities 'low', 'medium', 'high', 'urgent'.
export function isOpenJob(job) {
  return !!job && !job.deleted_at && job.status !== 'complete'
}

// Jobs for the given properties: the jobs embedded on each property
// (p.maintenance_jobs) when the property list carries them, otherwise the
// separately loaded portfolio list, scoped to those properties.
export function jobsForProperties(properties, loadedJobs = []) {
  const embedded = properties.some(p => Array.isArray(p.maintenance_jobs))
  if (embedded) return properties.flatMap(p => (p.maintenance_jobs || []).map(j => ({ ...j, property_id: j.property_id || p.id })))
  const ids = new Set(properties.map(p => p.id))
  return (loadedJobs || []).filter(j => ids.has(j.property_id))
}

export function maintenanceSummary(jobs) {
  const open = (jobs || []).filter(isOpenJob)
  const count = pr => open.filter(j => j.priority === pr).length
  const byProperty = new Map()
  for (const j of open) byProperty.set(j.property_id, (byProperty.get(j.property_id) || 0) + 1)
  return {
    open: open.length,
    urgent: count('urgent'),
    high: count('high'),
    inProgress: open.filter(j => j.status === 'in-progress').length,
    notStarted: open.filter(j => j.status !== 'in-progress').length,
    properties: byProperty.size,
    byProperty,
  }
}
