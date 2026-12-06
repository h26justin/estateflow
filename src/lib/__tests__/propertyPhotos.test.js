import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { coverPhotosByProperty, isImageDoc, readPhotosPref, writePhotosPref } from '../propertyPhotos'

describe('coverPhotosByProperty', () => {
  it('keeps the first (oldest) image per property', () => {
    const rows = [
      { property_id: 'a', file_path: 'a/1.jpg', file_type: 'image/jpeg' },
      { property_id: 'b', file_path: 'b/1.png', file_type: 'image/png' },
      { property_id: 'a', file_path: 'a/2.jpg', file_type: 'image/jpeg' },
    ]
    expect(coverPhotosByProperty(rows)).toEqual({ a: 'a/1.jpg', b: 'b/1.png' })
  })

  it('skips non-images and rows with no stored file', () => {
    const rows = [
      { property_id: 'a', file_path: 'a/plan.pdf', file_type: 'application/pdf' },
      { property_id: 'a', file_path: null, file_type: 'image/jpeg' },
      { property_id: 'a', file_path: 'a/front.webp', file_type: null },
    ]
    expect(coverPhotosByProperty(rows)).toEqual({ a: 'a/front.webp' })
  })

  it('handles no rows', () => {
    expect(coverPhotosByProperty(null)).toEqual({})
  })
})

describe('isImageDoc', () => {
  it('trusts the stored type, else the extension', () => {
    expect(isImageDoc({ file_path: 'x.jpg', file_type: 'application/pdf' })).toBe(false)
    expect(isImageDoc({ file_path: 'x.HEIC' })).toBe(true)
    expect(isImageDoc({ file_path: 'x.docx' })).toBe(false)
  })
})

describe('photos preference', () => {
  beforeEach(() => {
    const store = new Map()
    vi.stubGlobal('localStorage', { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) })
  })
  afterEach(() => vi.unstubAllGlobals())
  it('is off until switched on, and remembered', () => {
    expect(readPhotosPref()).toBe(false)
    writePhotosPref(true)
    expect(readPhotosPref()).toBe(true)
    writePhotosPref(false)
    expect(readPhotosPref()).toBe(false)
  })
})

describe('photos preference without storage', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('stays off and does not throw when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } })
    expect(readPhotosPref()).toBe(false)
    expect(() => writePhotosPref(true)).not.toThrow()
  })
})
