// Pure helpers for the portfolio-wide Maintenance page: filtering, ordering,
// grouping and the CSV export. No React, no network.
import { naturalCompare } from './addressUtils'

export const JOB_FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'urgent', label: 'Urgent' },
  { key: 'all', label: 'All' },
]
export const JOB_SORTS = [
  { key: 'property', label: 'Property' },
  { key: 'priority', label: 'Priority' },
  { key: 'raised', label: 'Date raised' },
  { key: 'cost', label: 'Cost' },
]
export const STATUS_LABELS = { open: 'Open', 'in-progress': 'In progress', complete: 'Complete' }

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 }

// Anything not marked complete still needs doing (matches the property tab).
export const isOpenJob = j => j?.status !== 'complete'
// Urgent = an open job at high or urgent priority.
export const isUrgentJob = j => isOpenJob(j) && (j?.priority === 'urgent' || j?.priority === 'high')
// Cost = actual cost, else the quote (same rule as the reports).
export const jobCost = j => Number(j?.actual_cost) || Number(j?.quoted_cost) || 0
// The date a job was raised; tenant-reported jobs may only have created_at.
export const jobRaised = j => j?.date_raised || (j?.created_at ? String(j.created_at).slice(0, 10) : '')

// Attach each job's property (from the caller's own property list, which is
// what the user is allowed to see); jobs on properties not in it are dropped.
export function attachProperties(jobs, properties) {
  const byId = new Map((properties || []).map(p => [p.id, p]))
  return (jobs || []).filter(j => byId.has(j.property_id)).map(j => ({ ...j, property: byId.get(j.property_id) }))
}

// filter: 'open' | 'urgent' | 'all'; companyId: 'all' or a company id;
// q: every whitespace-separated word must appear somewhere in the job's
// title, description, contractor, category or its property's name / address.
export function filterJobs(jobs, { filter = 'open', companyId = 'all', companyIds = [], q = '' } = {}) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean)
  // The selected companies ([] = all). `companyId` is the one-company form.
  const wanted = companyId !== 'all' ? [companyId] : (companyIds || [])
  return (jobs || []).filter(j => {
    if (filter === 'open' && !isOpenJob(j)) return false
    if (filter === 'urgent' && !isUrgentJob(j)) return false
    if (wanted.length && !wanted.includes(j.property?.company_id)) return false
    if (!words.length) return true
    const hay = [j.title, j.description, j.contractor, j.category, j.property?.name, j.property?.address]
      .filter(Boolean).join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

const byPropertyName = (a, b) => naturalCompare(a.property?.name || '', b.property?.name || '')
const byPriority = (a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
// Newest first; undated jobs last.
const byRaisedDesc = (a, b) => String(jobRaised(b)).localeCompare(String(jobRaised(a)))

export function sortJobs(jobs, sort = 'property') {
  const openFirst = (a, b) => Number(!isOpenJob(a)) - Number(!isOpenJob(b))
  const cmp = {
    property: (a, b) => byPropertyName(a, b) || openFirst(a, b) || byPriority(a, b) || byRaisedDesc(a, b),
    priority: (a, b) => openFirst(a, b) || byPriority(a, b) || byRaisedDesc(a, b) || byPropertyName(a, b),
    raised:   (a, b) => byRaisedDesc(a, b) || byPropertyName(a, b),
    cost:     (a, b) => (jobCost(b) - jobCost(a)) || byPropertyName(a, b),
  }[sort] || (() => 0)
  return [...(jobs || [])].sort(cmp)
}

// Consecutive-run grouping by property, preserving the order given; call
// with jobs sorted by property to get one group per property.
export function groupJobsByProperty(jobs) {
  const groups = []
  const index = new Map()
  for (const j of jobs || []) {
    let g = index.get(j.property_id)
    if (!g) { g = { property: j.property, jobs: [] }; index.set(j.property_id, g); groups.push(g) }
    g.jobs.push(j)
  }
  return groups
}

export function summariseJobs(jobs) {
  const list = jobs || []
  return {
    total: list.length,
    open: list.filter(isOpenJob).length,
    urgent: list.filter(isUrgentJob).length,
    openCost: list.filter(isOpenJob).reduce((s, j) => s + jobCost(j), 0),
  }
}

// Header row + one row per job, for downloadCsv. Costs stay numeric.
export function maintenanceCsvRows(jobs) {
  const head = ['Property', 'Company', 'Job', 'Category', 'Priority', 'Status', 'Contractor', 'Contractor phone',
    'Date raised', 'Date resolved', 'Quoted cost', 'Actual cost', 'Reported by tenant', 'Description']
  const rows = (jobs || []).map(j => [
    j.property?.name || '', j.property?.company?.name || '', j.title || '', j.category || '', j.priority || '',
    STATUS_LABELS[j.status] || j.status || '', j.contractor || '', j.contractor_phone || '',
    jobRaised(j), j.date_resolved || '', j.quoted_cost ?? '', j.actual_cost ?? '',
    j.reported_by_tenant ? 'Yes' : 'No', j.description || '',
  ])
  return [head, ...rows]
}

// ── Contractor suggestions for the job form ─────────────────────────────────
// Directory contractors as unique, name-sorted suggestions.
export function contractorOptions(directory) {
  const seen = new Set()
  return (directory || [])
    .filter(c => { const k = (c?.name || '').trim().toLowerCase(); if (!k || seen.has(k)) return false; seen.add(k); return true })
    .map(c => ({ name: c.name.trim(), trade: c.trade || '', phone: c.phone || '' }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
// The directory contact whose name is exactly what was typed (case-insensitive).
export function directoryMatch(directory, name) {
  const k = String(name || '').trim().toLowerCase()
  if (!k) return null
  return (directory || []).find(c => (c?.name || '').trim().toLowerCase() === k) || null
}
