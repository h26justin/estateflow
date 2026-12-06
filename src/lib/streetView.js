// Live Google Street View for properties with no uploaded photo.
// The image is requested straight from Google each time it is shown and is
// never saved to our storage (Google's terms allow display, not storing).
// Needs VITE_GOOGLE_MAPS_KEY: a browser key restricted to our domains and to
// the Street View Static API. With no key set, nothing is requested.
export const STREET_VIEW_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY || ''

// Google caps Street View Static images at 640px a side.
const MAX = 640

export function streetViewUrl(address, width, height, key = STREET_VIEW_KEY) {
  const location = (address || '').trim()
  if (!key || !location) return null
  const w = Math.min(MAX, Math.max(1, Math.round(width)))
  const h = Math.min(MAX, Math.max(1, Math.round(height)))
  const params = new URLSearchParams({
    size: `${w}x${h}`,
    location,
    fov: '80',
    source: 'outdoor',
    // 404 instead of a grey "no imagery" picture, so the tile can fall back.
    return_error_code: 'true',
    key,
  })
  return `https://maps.googleapis.com/maps/api/streetview?${params}`
}
