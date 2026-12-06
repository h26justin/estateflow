import { useEffect, useState } from 'react'
import * as api from '../../lib/api'
import { SignedPhoto, THUMB_CARD, THUMB_GRID } from '../../lib/SignedPhoto'
import { streetViewUrl } from '../../lib/streetView'
import { Icon } from '../../lib/icons'
import Modal from '../../lib/Modal'
import { Button } from '../ui'
import { MONO, FS, SANS } from '../../lib/styles'

const eyebrow = T => ({ fontFamily: MONO, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em' })
const MAX_THUMBS = 4

const arrow = side => ({
  position: 'absolute', [side]: 10, top: '50%', transform: 'translateY(-50%)', width: 36, height: 36,
  borderRadius: 18, border: 'none', background: 'rgba(0,0,0,0.55)', color: 'white', cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
})

// Property page photo card: the cover photo at a good size, a strip of the
// next few, and a viewer that opens on click with arrows / arrow keys.
// Photos are the property's Documents with category Photos, oldest first.
// With none uploaded it shows live Street View (never stored); with no
// imagery either, a prompt to add photos.
// `refreshKey` changes (e.g. the open tab) re-read the list, so photos added
// on the Documents tab appear without a reload.
export function PropertyPhotoCard({ property, T, onAddPhotos, refreshKey }) {
  const [photos, setPhotos] = useState(null)
  const [open, setOpen] = useState(null)        // index into photos, or 'sv'
  const [svFailed, setSvFailed] = useState(false)

  useEffect(() => {
    let live = true
    api.fetchPropertyPhotos(property.id)
      .then(rows => { if (live) setPhotos(rows) })
      .catch(() => { if (live) setPhotos([]) })
    return () => { live = false }
  }, [property.id, refreshKey])

  useEffect(() => { setOpen(null); setSvFailed(false) }, [property.id])

  const count = photos?.length || 0
  useEffect(() => {
    if (typeof open !== 'number') return
    const onKey = e => {
      if (e.key === 'ArrowRight') setOpen(i => Math.min(count - 1, i + 1))
      if (e.key === 'ArrowLeft') setOpen(i => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, count])

  if (photos === null) return null

  const frame = { width: '100%', aspectRatio: '4 / 3', borderRadius: 8, display: 'block', objectFit: 'cover', border: `1px solid ${T.border}` }
  const coverBtn = { padding: 0, border: 'none', background: 'none', cursor: 'zoom-in', display: 'block', width: '100%' }
  const sv = !count && !svFailed ? streetViewUrl(property.address, 560, 420) : null

  if (!count && !sv) {
    if (!onAddPhotos) return null
    return (
      <div className="card" style={{ padding: '18px 20px' }}>
        <div style={{ ...eyebrow(T), marginBottom: 10 }}>Photos</div>
        <div style={{ fontFamily: SANS, fontSize: FS.sm, color: T.muted, marginBottom: 10 }}>No photos yet.</div>
        <Button variant="secondary" size="sm" onClick={onAddPhotos}>Add photos</Button>
      </div>
    )
  }

  const current = typeof open === 'number' ? photos[open] : null
  const extra = count - 1 - MAX_THUMBS

  return (
    <div className="card" style={{ padding: '14px 14px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '2px 4px 10px' }}>
        <span style={eyebrow(T)}>{count ? 'Photos' : 'Street View'}</span>
        {count > 0 && <span style={{ fontFamily: MONO, fontSize: FS.xs, color: T.faint }}>{count}</span>}
      </div>
      {count > 0 ? (
        <>
          <button type="button" onClick={() => setOpen(0)} aria-label="View photos" style={coverBtn}>
            <SignedPhoto key={photos[0].id} path={photos[0].file_path} alt={property.name} wrapAnchor={false} thumb={THUMB_GRID} style={frame}/>
          </button>
          {count > 1 && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${MAX_THUMBS}, 1fr)`, gap: 6, marginTop: 6 }}>
              {photos.slice(1, 1 + MAX_THUMBS).map((ph, i) => {
                const last = i === MAX_THUMBS - 1 && extra > 0
                return (
                  <button key={ph.id} type="button" onClick={() => setOpen(i + 1)}
                    aria-label={last ? `View all ${count} photos` : `View photo ${i + 2}`}
                    style={{ ...coverBtn, position: 'relative' }}>
                    <SignedPhoto path={ph.file_path} alt="" wrapAnchor={false} thumb={THUMB_CARD}
                      style={{ ...frame, aspectRatio: '1 / 1', borderRadius: 6 }}/>
                    {last && (
                      <span style={{ position: 'absolute', inset: 0, borderRadius: 6, background: 'rgba(0,0,0,0.5)', color: 'white',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: MONO, fontSize: 13, fontWeight: 700 }}>
                        +{extra + 1}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </>
      ) : (
        <button type="button" onClick={() => setOpen('sv')} aria-label="Enlarge Street View" style={coverBtn}>
          <img src={sv} alt={`Street View of ${property.address}`} loading="lazy" onError={() => setSvFailed(true)} style={frame}/>
        </button>
      )}

      {current && (
        <Modal onClose={() => setOpen(null)} size="xl" ariaLabel="Photo viewer">
          <div style={{ padding: '14px 18px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{property.name}</div>
              <div style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted }}>{open + 1} of {count}</div>
            </div>
            <Button variant="ghost" size="sm" icon="x" onClick={() => setOpen(null)} aria-label="Close photo viewer"/>
          </div>
          <div style={{ position: 'relative', background: '#111', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 240 }}>
            <SignedPhoto key={current.id} path={current.file_path} alt={`${property.name}, photo ${open + 1}`} wrapAnchor={false}
              style={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain', display: 'block' }}/>
            {open > 0 && (
              <button type="button" onClick={() => setOpen(open - 1)} aria-label="Previous photo" style={arrow('left')}>
                <Icon name="chevron-left" size={18} color="white"/>
              </button>
            )}
            {open < count - 1 && (
              <button type="button" onClick={() => setOpen(open + 1)} aria-label="Next photo" style={arrow('right')}>
                <Icon name="chevron-right" size={18} color="white"/>
              </button>
            )}
          </div>
        </Modal>
      )}
      {open === 'sv' && (
        <Modal onClose={() => setOpen(null)} size="xl" ariaLabel="Street View">
          <div style={{ padding: '14px 18px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Street View · {property.address}</div>
            <Button variant="ghost" size="sm" icon="x" onClick={() => setOpen(null)} aria-label="Close Street View"/>
          </div>
          <div style={{ background: '#111', display: 'flex', justifyContent: 'center' }}>
            <img src={streetViewUrl(property.address, 640, 480)} alt={`Street View of ${property.address}`}
              style={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain', display: 'block' }}/>
          </div>
        </Modal>
      )}
    </div>
  )
}
