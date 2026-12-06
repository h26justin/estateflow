import { useState } from 'react'
import { SignedPhoto, THUMB_CARD, THUMB_GRID } from '../../lib/SignedPhoto'
import { Icon } from '../../lib/icons'
import { propTypeMeta } from '../../lib/propertyCalcs'
import { streetViewUrl } from '../../lib/streetView'

// Property cover photo for the Portfolio page's optional photo view.
// `size` (px) draws a square thumbnail for list rows; `banner` fills the top
// of a grid card. With no photo uploaded it shows live Google Street View of
// the address (when a Maps key is configured); failing that, a tinted tile
// with the property-type icon keeps the rows and cards lined up.
export function PropertyPhoto({ p, path, size = 44, banner = false, T }) {
  const [svFailed, setSvFailed] = useState(false)
  const accent = p.company?.color || T.gold
  const shape = banner
    ? { width: '100%', aspectRatio: '16 / 9', borderRadius: 6, display: 'block' }
    : { width: size, height: size, borderRadius: 6, flexShrink: 0, display: 'block' }
  if (path) {
    return (
      <SignedPhoto path={path} alt="" wrapAnchor={false} thumb={banner ? THUMB_GRID : THUMB_CARD}
        style={{ ...shape, objectFit: 'cover', border: `1px solid ${T.border}` }}/>
    )
  }
  const sv = svFailed ? null
    : banner ? streetViewUrl(p.address, 640, 360) : streetViewUrl(p.address, size * 2, size * 2)
  if (sv) {
    return (
      <img src={sv} alt="" loading="lazy" title="Google Street View (no photo uploaded yet)"
        onError={() => setSvFailed(true)}
        style={{ ...shape, objectFit: 'cover', border: `1px solid ${T.border}` }}/>
    )
  }
  return (
    <div aria-hidden="true" title="No photo yet: add one in the property's Documents tab, category Photos"
      style={{ ...shape, background: accent + '14', border: `1px solid ${accent}2E`, color: accent,
        display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.85 }}>
      <Icon name={propTypeMeta(p.prop_type).icon} size={banner ? 30 : Math.round(size * 0.42)} color={accent}/>
    </div>
  )
}
