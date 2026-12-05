import { describe, it, expect } from 'vitest'
import { extractedText, docMatchesSearch, filterDocs } from '../docSearch'

const docs = [
  { id: 1, name: 'Gas cert 2026.pdf', category: 'gas', extracted_fields: { engineer: { name: 'Pat Corgi', gas_safe_no: 554321 }, appliances: ['Boiler', 'Hob'], _raw_response: 'secret raw' } },
  { id: 2, name: 'AST - Flat 3.pdf', category: 'tenancy', extracted_fields: null },
  { id: 3, name: 'Boiler manual.pdf', category: 'other' },
]

describe('document search', () => {
  it('flattens extracted fields and skips parser bookkeeping', () => {
    expect(extractedText(docs[0].extracted_fields)).toBe('Pat Corgi 554321 Boiler Hob')
    expect(extractedText(null)).toBe('')
  })
  it('matches the file name or extracted text, every word', () => {
    expect(docMatchesSearch(docs[0], 'GAS cert')).toBe(true)
    expect(docMatchesSearch(docs[0], 'corgi')).toBe(true)
    expect(docMatchesSearch(docs[0], '554321')).toBe(true)
    expect(docMatchesSearch(docs[0], 'secret')).toBe(false)
    expect(docMatchesSearch(docs[1], 'corgi')).toBe(false)
    expect(docMatchesSearch(docs[1], '')).toBe(true)
  })
  it('combines the category filter with the search', () => {
    expect(filterDocs(docs, { query: 'boiler' }).map(d => d.id)).toEqual([1, 3])
    expect(filterDocs(docs, { category: 'other', query: 'boiler' }).map(d => d.id)).toEqual([3])
    expect(filterDocs(docs, { category: 'gas' }).map(d => d.id)).toEqual([1])
    expect(filterDocs(null)).toEqual([])
  })
})
