// Cover photos for the Portfolio page's optional photo view.
//
// A property's photos are its documents in the "Photos" category (uploaded on
// the property's Documents tab, or carried across from a converted deal). The
// cover is the OLDEST image, so the thumbnail does not change on every upload
// (the same rule the Deals list uses).
//
// Kept free of any Supabase import so it can be unit tested directly.

export const PHOTOS_PREF_KEY = 'ef_prop_photos'

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i

export function isImageDoc(row) {
  if (!row?.file_path) return false
  if (row.file_type) return String(row.file_type).toLowerCase().startsWith('image')
  return IMAGE_EXT.test(row.file_path)
}

// rows: property_documents rows ordered oldest first.
// Returns { [property_id]: file_path } with one cover per property.
export function coverPhotosByProperty(rows) {
  const out = {}
  for (const row of rows || []) {
    if (!row?.property_id || out[row.property_id] || !isImageDoc(row)) continue
    out[row.property_id] = row.file_path
  }
  return out
}

export function readPhotosPref() {
  try { return localStorage.getItem(PHOTOS_PREF_KEY) === '1' } catch { return false }
}

export function writePhotosPref(on) {
  try { localStorage.setItem(PHOTOS_PREF_KEY, on ? '1' : '0') } catch { /* private mode: not remembered */ }
}
