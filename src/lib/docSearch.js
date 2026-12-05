// Search within a Documents tab: by file name and, where a document has been
// through OCR, by the text of its extracted fields (already loaded with the
// row, nothing extra is fetched). Pure.

// Every string / number inside extracted_fields, however nested. Keys that
// start with "_" are parser bookkeeping (_parse_error, _raw_response), not
// document content.
export function extractedText(fields) {
  const out = []
  const walk = (v, depth) => {
    if (v == null || depth > 6) return
    if (typeof v === 'string' || typeof v === 'number') { out.push(String(v)); return }
    if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return }
    if (typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!k.startsWith('_')) walk(x, depth + 1)
  }
  walk(fields, 0)
  return out.join(' ')
}

/** Every word typed must appear in the name or the extracted text. */
export function docMatchesSearch(doc, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = `${doc?.name || ''} ${extractedText(doc?.extracted_fields)}`.toLowerCase()
  return words.every(w => hay.includes(w))
}

/** Category then search: the rows a Documents tab shows. */
export function filterDocs(docs, { category = 'all', query = '' } = {}) {
  return (docs || []).filter(d => (category === 'all' || d.category === category) && docMatchesSearch(d, query))
}
