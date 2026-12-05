import { describe, it, expect } from 'vitest'
import { parseClosedGroups, toggleClosedGroup } from '../navGroups'

describe('collapsible menu sections', () => {
  it('reads a saved list and ignores anything malformed', () => {
    expect(parseClosedGroups('["Money","System"]')).toEqual(['Money', 'System'])
    expect(parseClosedGroups(null)).toEqual([])
    expect(parseClosedGroups('not json')).toEqual([])
    expect(parseClosedGroups('{"a":1}')).toEqual([])
    expect(parseClosedGroups('["Money",3,null]')).toEqual(['Money'])
  })
  it('folds a section, then opens it again', () => {
    const once = toggleClosedGroup([], 'Money')
    expect(once).toEqual(['Money'])
    expect(toggleClosedGroup(once, 'Money')).toEqual([])
    expect(toggleClosedGroup(once, 'System')).toEqual(['Money', 'System'])
  })
})
