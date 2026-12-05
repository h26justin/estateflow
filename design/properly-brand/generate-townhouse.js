// Properly brand assets, Townhouse identity (2026-12): solid seal + "Properly"
// in Playfair Display 700. Type is outlined to paths so no webfont is needed
// wherever the logo is shown (img tags, emails, favicons).
//
// Run from a folder with: npm i opentype.js sharp @fontsource/playfair-display @fontsource/lato
//   node generate-townhouse.js <out-dir>
const opentype = require('opentype.js')
const sharp = require('sharp')
const fs = require('fs')
const path = require('path')
const OUT = process.argv[2] || 'out'
const font = f => { const b = fs.readFileSync(require.resolve(f)); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) }
const PF = font('@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff')
const PFI = font('@fontsource/playfair-display/files/playfair-display-latin-700-italic.woff')
const LATO = font('@fontsource/lato/files/lato-latin-400-normal.woff')
const LATOB = font('@fontsource/lato/files/lato-latin-700-normal.woff')
const SLATE = '#333F48', INK = '#2A343C', CREAM = '#FAF7F4', REDWOOD = '#A85546', MUTED = '#5A6269'
const n = v => (Math.round(v * 100) / 100).toString()
// Outlined text. Returns path data and metrics; (x, y) is the baseline start.
function text(f, str, size, x = 0, y = 0, tracking = 0) {
  let d = '', cx = x, x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity
  for (const ch of str) {
    const g = f.charToGlyph(ch), p = g.getPath(cx, y, size), b = p.getBoundingBox()
    if (ch !== ' ') { x1 = Math.min(x1, b.x1); x2 = Math.max(x2, b.x2); y1 = Math.min(y1, b.y1); y2 = Math.max(y2, b.y2) }
    d += p.commands.map(c => c.type === 'M' ? `M${n(c.x)} ${n(c.y)}` : c.type === 'L' ? `L${n(c.x)} ${n(c.y)}` : c.type === 'C' ? `C${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)}` : c.type === 'Q' ? `Q${n(c.x1)} ${n(c.y1)} ${n(c.x)} ${n(c.y)}` : 'Z').join('')
    cx += g.advanceWidth * size / f.unitsPerEm + tracking * size
  }
  return { d, x1, x2, y1, y2, end: cx - tracking * size }
}
// The seal, drawn in a box of side s at (ox, oy).
function seal(s, ox, oy, { bg = SLATE, fg = CREAM } = {}) {
  const k = s / 64, c = s / 2
  const m = text(PF, 'P', 32 * k)
  const px = ox + c - (m.x1 + m.x2) / 2 + 0.5 * k, py = oy + c - (m.y1 + m.y2) / 2
  return `<circle cx="${n(ox + c)}" cy="${n(oy + c)}" r="${n(30.5 * k)}" fill="${bg}"/><circle cx="${n(ox + c)}" cy="${n(oy + c)}" r="${n(25 * k)}" fill="none" stroke="${fg}" stroke-width="${n(Math.max(1 * k, 0.6))}"/><path fill="${fg}" d="${text(PF, 'P', 32 * k, px, py).d}"/>`
}
const svg = (w, h, inner, bg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}" role="img" aria-label="Properly">${bg ? `<rect width="${n(w)}" height="${n(h)}" fill="${bg}"/>` : ''}${inner}</svg>`
const icon = (s, o) => svg(s, s, seal(s, 0, 0, o))
// Seal + wordmark on one line. h = seal diameter.
function lockup(h, { reversed = false, mono = false } = {}) {
  const size = h * 0.56, gap = h * 0.26
  const cap = text(PF, 'P', size), base = h / 2 + (cap.y2 - cap.y1) / 2
  const w = text(PF, 'Properly', size, h + gap, base)
  const word = reversed ? CREAM : INK
  const so = reversed ? { bg: CREAM, fg: SLATE } : mono ? { bg: INK, fg: '#FFFFFF' } : {}
  return svg(w.x2 + 1, h, seal(h, 0, 0, so) + `<path fill="${word}" d="${w.d}"/>`)
}
function stacked(s, { reversed = false } = {}) {
  const size = s * 0.42, m = text(PF, 'Properly', size), W = Math.max(s, m.x2 - m.x1) + 4
  const cap = text(PF, 'P', size), by = s + s * 0.2 + (cap.y2 - cap.y1)
  const w = text(PF, 'Properly', size, (W - (m.x2 - m.x1)) / 2 - m.x1, by)
  return svg(W, w.y2 + 2, seal(s, (W - s) / 2, 0, reversed ? { bg: CREAM, fg: SLATE } : {}) + `<path fill="${reversed ? CREAM : INK}" d="${w.d}"/>`)
}
// Square app icon: seal on a cream ground (opaque, safe for maskable crops).
const appIcon = (s, pad = 0.14) => svg(s, s, seal(s * (1 - 2 * pad), s * pad, s * pad), CREAM)
function og() {
  const W = 1200, H = 630
  const l1 = text(PF, 'Own your rental portfolio,', 76, 90, 330)
  const l2 = text(PFI, 'properly.', 76, 90, 425)
  const sub = text(LATO, 'Property software for UK landlords: rent, compliance, tax and reports in one place.', 28, 90, 500)
  const url = text(LATOB, 'OWNPROPERLY.COM', 20, 90, 565, 0.16)
  const cap = text(PF, 'P', 45), base = 90 + 40 + (cap.y2 - cap.y1) / 2
  const word = text(PF, 'Properly', 45, 90 + 80 + 20, base)
  return svg(W, H, `<rect x="0" y="0" width="12" height="${H}" fill="${REDWOOD}"/>` + seal(80, 90, 90) + `<path fill="${INK}" d="${word.d}"/><path fill="${INK}" d="${l1.d}"/><path fill="${REDWOOD}" d="${l2.d}"/><path fill="${MUTED}" d="${sub.d}"/><path fill="${MUTED}" d="${url.d}"/>`, CREAM)
}
function ico(pngs) { // ICO container holding PNG images
  const head = Buffer.alloc(6 + 16 * pngs.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  let off = head.length
  pngs.forEach(({ size, buf }, i) => { const e = 6 + 16 * i; head[e] = size; head[e + 1] = size; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(off, e + 12); off += buf.length })
  return Buffer.concat([head, ...pngs.map(p => p.buf)])
}
;(async () => {
  fs.mkdirSync(path.join(OUT, 'brand'), { recursive: true })
  const w = (f, s) => fs.writeFileSync(path.join(OUT, f), s)
  const png = (s, size) => sharp(Buffer.from(s), { density: 72 * Math.max(1, size / 64) }).resize(size ? { width: size } : undefined).png().toBuffer()
  w('logo.svg', lockup(40)); w('wordmark-light.svg', lockup(40)); w('wordmark-dark.svg', lockup(40, { reversed: true }))
  w('stacked-light.svg', stacked(64)); w('stacked-dark.svg', stacked(64, { reversed: true }))
  w('monogram-dark.svg', icon(32)); w('monogram-light.svg', icon(32)); w('favicon.svg', icon(32))
  w('brand/lockup-short.svg', lockup(34)); w('brand/app-sidebar.svg', lockup(26, { reversed: true }))
  w('brand/lockup-mono.svg', lockup(40, { mono: true })); w('brand/icon-signal.svg', icon(32, { bg: CREAM, fg: SLATE }))
  const fav = []
  for (const s of [16, 32, 48]) { const buf = await png(icon(64), s); w(`favicon-${s}.png`, buf); fav.push({ size: s, buf }) }
  w('favicon.ico', ico(fav))
  w('apple-touch-icon.png', await png(appIcon(180, 0.1), 180))
  w('icon-192.png', await png(appIcon(192), 192)); w('icon-512.png', await png(appIcon(512), 512))
  w('brand/avatar-512.png', await png(appIcon(512, 0.1), 512))
  w('brand/email-lockup.png', await sharp(Buffer.from(lockup(135))).png().toBuffer())
  w('og-image.png', await sharp(Buffer.from(og())).png().toBuffer())
  w('og-preview.svg', og())
})()
