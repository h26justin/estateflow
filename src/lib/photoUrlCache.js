// In-memory cache of signed photo URLs, shared by every SignedPhoto.
//
// Why: a signed URL carries a fresh token every time it is minted, so the
// browser sees a new address and downloads the photo again. Re-using one URL
// for its lifetime lets the browser's HTTP cache serve repeat views, and two
// components showing the same photo share one signing request.
//
// Kept free of the api layer on purpose: AuthContext imports this to clear it
// on sign-out, and AuthContext sits in the entry chunk. Callers pass the
// signer in.
//
// Memory only, never storage: a signed URL is a bearer link to a private file.

export const PHOTO_URL_TTL_SECONDS = 60 * 60
// Stop handing out a URL this long before it expires, so an image that starts
// loading near the end of its life still has time to finish.
const REFRESH_MARGIN_MS = 5 * 60 * 1000

const cache = new Map()   // key -> { url, expiresAt } | { promise }

export function photoCacheKey(path, transform) {
  if (!transform) return path
  return `${path}|${transform.width || ''}x${transform.height || ''}|${transform.resize || ''}|${transform.quality || ''}`
}

/**
 * Resolve a signed URL for `key`, calling `sign(ttlSeconds)` only when there
 * is no live cached URL and no request already in flight for it. Failures are
 * not cached, so the next caller tries again.
 */
export function cachedSignedUrl(key, sign, now = Date.now) {
  const hit = cache.get(key)
  if (hit?.promise) return hit.promise
  if (hit?.url && hit.expiresAt - REFRESH_MARGIN_MS > now()) return Promise.resolve(hit.url)

  const startedAt = now()
  let signed
  try { signed = Promise.resolve(sign(PHOTO_URL_TTL_SECONDS)) } catch (err) { signed = Promise.reject(err) }
  const promise = signed
    .then(url => {
      if (url) cache.set(key, { url, expiresAt: startedAt + PHOTO_URL_TTL_SECONDS * 1000 })
      else cache.delete(key)
      return url
    }, err => {
      cache.delete(key)
      throw err
    })
  cache.set(key, { promise })
  return promise
}

/** Forget one key, e.g. after the URL failed to load. */
export function forgetSignedUrl(key) {
  cache.delete(key)
}

/** Drop everything. Called on sign-out so URLs never outlive their user. */
export function clearPhotoUrlCache() {
  cache.clear()
}
