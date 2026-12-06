import { describe, it, expect, vi, beforeEach } from 'vitest'
import { cachedSignedUrl, clearPhotoUrlCache, photoCacheKey, PHOTO_URL_TTL_SECONDS } from '../photoUrlCache'

describe('photoUrlCache', () => {
  beforeEach(() => clearPhotoUrlCache())

  it('re-uses a live URL instead of signing again', async () => {
    const sign = vi.fn(async () => 'https://signed/1')
    expect(await cachedSignedUrl('a', sign)).toBe('https://signed/1')
    expect(await cachedSignedUrl('a', sign)).toBe('https://signed/1')
    expect(sign).toHaveBeenCalledTimes(1)
    expect(sign).toHaveBeenCalledWith(PHOTO_URL_TTL_SECONDS)
  })

  it('signs again once the URL is within five minutes of expiry', async () => {
    let t = 0
    const now = () => t
    const sign = vi.fn(async () => `https://signed/${t}`)
    await cachedSignedUrl('a', sign, now)
    t = (PHOTO_URL_TTL_SECONDS - 6 * 60) * 1000
    expect(await cachedSignedUrl('a', sign, now)).toBe('https://signed/0')
    t = (PHOTO_URL_TTL_SECONDS - 4 * 60) * 1000
    expect(await cachedSignedUrl('a', sign, now)).toBe(`https://signed/${t}`)
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failure', async () => {
    const sign = vi.fn().mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce('https://signed/ok')
    await expect(cachedSignedUrl('a', sign)).rejects.toThrow('nope')
    expect(await cachedSignedUrl('a', sign)).toBe('https://signed/ok')
  })

  it('clearing forgets every URL (sign-out)', async () => {
    const sign = vi.fn(async () => 'u')
    await cachedSignedUrl('a', sign)
    clearPhotoUrlCache()
    await cachedSignedUrl('a', sign)
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('keys resized copies apart from the original', () => {
    expect(photoCacheKey('a.jpg')).toBe('a.jpg')
    expect(photoCacheKey('a.jpg', { width: 160, height: 160 })).not.toBe(photoCacheKey('a.jpg', { width: 560, height: 420 }))
  })
})
