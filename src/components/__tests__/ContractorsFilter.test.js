import { describe, it, expect } from 'vitest'
import { contractorCompanyIds, filterContractors } from '../DashboardComponents'

const list = [
  { id: '1', name: 'Bob Smith', trade: 'Plumber', phone: '07000 111111', company_id: 'c1', company_ids_json: '["c1","c2"]' },
  { id: '2', name: 'Zed Roofing', trade: 'Roofer', email: 'zed@example.com', company_id: 'c2' },
  { id: '3', name: 'Ann Sparks', trade: 'Electrician', notes: 'weekends only', company_ids_json: 'not json', company_id: 'c1' },
  { id: '4', name: 'Unlinked', trade: 'Other' },
]
const ids = l => l.map(c => c.id)

describe('contractorCompanyIds', () => {
  it('reads the JSON list, else the single company, and survives bad JSON', () => {
    expect(contractorCompanyIds(list[0])).toEqual(['c1', 'c2'])
    expect(contractorCompanyIds(list[1])).toEqual(['c2'])
    expect(contractorCompanyIds(list[2])).toEqual(['c1'])
    expect(contractorCompanyIds(list[3])).toEqual([])
  })
})

describe('filterContractors', () => {
  it('returns everything with no filters', () => {
    expect(ids(filterContractors(list))).toEqual(['1', '2', '3', '4'])
  })
  it('searches name, trade, phone, email and notes', () => {
    expect(ids(filterContractors(list, { q: 'plumb' }))).toEqual(['1'])
    expect(ids(filterContractors(list, { q: '111111' }))).toEqual(['1'])
    expect(ids(filterContractors(list, { q: 'ZED@' }))).toEqual(['2'])
    expect(ids(filterContractors(list, { q: 'ann weekends' }))).toEqual(['3'])
  })
  it('filters by linked company', () => {
    expect(ids(filterContractors(list, { companyId: 'c2' }))).toEqual(['1', '2'])
    expect(ids(filterContractors(list, { companyIds: ['c2'] }))).toEqual(['1', '2'])
    expect(ids(filterContractors(list, { companyIds: [] }))).toEqual(['1', '2', '3', '4'])
    // Several companies: anyone who works for at least one of them.
    expect(ids(filterContractors(list, { companyIds: ['c1', 'c2'] }))).toEqual(['1', '2', '3'])
    expect(ids(filterContractors(list, { companyIds: ['c1', 'c9'] }))).toEqual(['1', '3'])
    expect(ids(filterContractors(list, { companyId: 'c1', q: 'spark' }))).toEqual(['3'])
  })
})
