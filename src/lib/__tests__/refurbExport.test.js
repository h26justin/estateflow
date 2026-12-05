import { describe, it, expect } from 'vitest'
import { ledgerCsvRows, projectsCsvRows, groupProjectsByCompany } from '../refurbExport'
import { toCsv } from '../csv'

const c1 = { id: 'c1', name: 'Beta Lets', abbr: 'BL' }
const c2 = { id: 'c2', name: 'Alpha Homes', abbr: 'AH' }
const proj = (id, company, agreed, lines = [], extra = {}) => ({
  id, stage: 'in_progress', agreed_price: agreed, refurb_lines: lines,
  property: { name: `Prop ${id}`, address: `${id} High St`, company, company_id: company?.id }, ...extra,
})

describe('ledgerCsvRows', () => {
  it('neutralises a cell that starts with = when written through lib/csv', () => {
    const project = proj('r1', c1, 1000)
    const rows = ledgerCsvRows([
      { id: 'l1', kind: 'payment', amount: 500, date: '2026-08-01', payee: '=HYPERLINK("http://evil","x")', description: '+SUM(A1)', project },
      { id: 'l2', kind: 'credit', amount: 50, date: '2026-08-02', payee: 'GLB', description: '', project },
    ])
    const csv = toCsv(rows)
    const lines = csv.split('\n')
    expect(lines[0]).toBe('"Date","Property","Company","Type","Paid to","Note","Amount"')
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`)
    expect(lines[1]).toContain(`"'+SUM(A1)"`)
    expect(csv).not.toMatch(/,"=/)
    // A credit is a negative number and must stay numeric, not be quoted as text.
    expect(lines[2].endsWith(',"-50"')).toBe(true)
  })
})

describe('projectsCsvRows', () => {
  it('exports the figures the list shows', () => {
    const rows = projectsCsvRows([proj('r1', c1, 30000, [
      { kind: 'payment', amount: 21000 }, { kind: 'extra', amount: 1800 },
    ], { contractor_name: 'GLB', target_end_date: '2026-10-14' })])
    expect(rows[0].slice(0, 4)).toEqual(['Company', 'Property', 'Address', 'Project'])
    const r = Object.fromEntries(rows[0].map((h, i) => [h, rows[1][i]]))
    expect(r).toMatchObject({ Company: 'Beta Lets', Property: 'Prop r1', Stage: 'In progress', Contractor: 'GLB', 'Target finish': '2026-10-14',
      'Original price': 30000, Extras: 1800, Agreed: 31800, Paid: 21000, 'Left to pay': 10800, Overpaid: 0 })
  })
})

describe('groupProjectsByCompany', () => {
  it('groups by company in name order with subtotals, no-company last', () => {
    const groups = groupProjectsByCompany([
      proj('a', c1, 1000, [{ kind: 'payment', amount: 400 }]),
      proj('b', null, 500),
      proj('c', c2, 2000, [{ kind: 'payment', amount: 2000 }]),
      proj('d', c1, 3000, [{ kind: 'extra', amount: 500 }]),
    ])
    expect(groups.map(g => g.key)).toEqual(['c2', 'c1', 'none'])
    expect(groups[1].projects.map(p => p.id)).toEqual(['a', 'd'])
    expect(groups[1]).toMatchObject({ agreed: 4500, paid: 400, remaining: 4100 })
    expect(groups[0]).toMatchObject({ agreed: 2000, paid: 2000, remaining: 0 })
  })
})
