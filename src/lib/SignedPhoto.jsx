// Renders an image stored in the private property-documents bucket by fetching
// a signed URL from its durable storage path. Falls back to a legacy `url`
// (older public URL) if no path is set, then to an error placeholder if
// neither resolves.
//
// Pass `thumb={{ width, height }}` wherever the photo is shown small (cards,
// gallery grids). Supabase Storage then serves a resized copy, tens of KB
// instead of the multi-MB original. If the resized copy fails to load, the
// original is used instead. Clicking an anchored thumbnail opens the original.
//
// Signed URLs are kept in memory for their lifetime (lib/photoUrlCache.js) so
// the browser can cache the image and repeat views are instant.
//
// Wraps in an anchor so click opens full-size in a new tab. Caller controls
// the visual style via the `style` prop.

import { useState, useEffect } from 'react'
import * as api from './api'
import { CV, FS } from './styles'
import { cachedSignedUrl, forgetSignedUrl, photoCacheKey } from './photoUrlCache'

// 2x the largest size each thumbnail is drawn at, for sharp retina screens.
export const THUMB_CARD = { width: 160, height: 160, resize: 'cover', quality: 70 }
export const THUMB_GRID = { width: 560, height: 420, resize: 'cover', quality: 70 }

export function signedPhotoUrl(path, transform) {
  return cachedSignedUrl(photoCacheKey(path, transform),
    ttl => api.getDocumentSignedUrl(path, ttl, transform ? { transform } : undefined))
}

export function SignedPhoto({ path, url, alt = '', style, wrapAnchor = true, thumb = null }) {
  const [signedUrl, setSignedUrl] = useState(null)
  const [error, setError] = useState(false)
  // Set when the resized copy would not load: show the original instead.
  const [useOriginal, setUseOriginal] = useState(false)
  const transform = thumb && !useOriginal ? thumb : null
  const tKey = transform ? photoCacheKey('', transform) : ''

  useEffect(() => { setUseOriginal(false) }, [path])

  useEffect(() => {
    let cancelled = false
    // Clear the previous path's URL so a reused instance never shows the
    // old photo while (or instead of, on error) the new one resolves.
    setSignedUrl(null)
    setError(false)
    if (path) {
      signedPhotoUrl(path, transform)
        .then(u => { if (!cancelled) setSignedUrl(u) })
        .catch(() => {
          if (cancelled) return
          if (transform) setUseOriginal(true)
          else setError(true)
        })
    }
    return () => { cancelled = true }
    // tKey stands in for the transform object, which is a new literal each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tKey])

  // Resolution priority: signed URL (preferred) → legacy public url → error placeholder
  const src = signedUrl || (path ? null : url)

  if (error || !src) {
    return (
      <div style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center', background: CV.surface, color: CV.muted, fontSize: FS.xs }}>
        {error ? '✕' : '…'}
      </div>
    )
  }

  function onImgError() {
    if (!path) return
    // A cached URL may have been revoked or expired early: drop it, and fall
    // back from the resized copy to the original.
    forgetSignedUrl(photoCacheKey(path, transform))
    if (transform) setUseOriginal(true)
    else setError(true)
  }

  const img = <img src={src} alt={alt} style={style} loading="lazy" decoding="async" onError={onImgError}/>
  if (!wrapAnchor) return img
  if (!transform) return <a href={src} target="_blank" rel="noreferrer">{img}</a>
  // Thumbnail shown: the link must open the full-size original, signed on
  // click. The tab is opened synchronously so popup blockers allow it.
  return (
    <a href={src} target="_blank" rel="noreferrer" onClick={e => {
      e.preventDefault()
      const w = window.open('', '_blank')
      signedPhotoUrl(path, null)
        .then(full => { if (w) { w.opener = null; w.location.href = full || src } })
        .catch(() => { if (w) w.location.href = src })
    }}>{img}</a>
  )
}
