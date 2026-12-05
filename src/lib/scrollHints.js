// Edge fades for sideways-scrolling regions on phones.
//
// Wide tables and chip rows scroll inside their own container (overflow-x:
// auto) so they never push the page sideways. iOS hides scrollbars, so with
// nothing else a clipped table just looks cut off. This tags every such
// container that actually overflows with data-scroll-x="start|middle|end",
// and src/styles/app.css fades the edge(s) that have more content behind
// them. Installed once by AppShellStyles; ~50 call sites need no change.
//
// Phones only (≤768px): desktop has visible scrollbars and is left alone.

export const SCROLL_HINT_ATTR = 'data-scroll-x'
const SELECTOR = '[style*="overflow-x: auto"], [style*="overflow: auto"], [style*="overflow-x: scroll"], .scroll-x'
const SLACK = 4

// Which edges have more to scroll to. null = nothing to scroll.
export function scrollEdgeState({ scrollLeft = 0, clientWidth = 0, scrollWidth = 0 } = {}) {
  if (!(scrollWidth > clientWidth + SLACK)) return null
  const atStart = scrollLeft <= SLACK
  const atEnd = scrollLeft + clientWidth >= scrollWidth - SLACK
  if (atStart && atEnd) return null
  if (atStart) return 'start'
  if (atEnd) return 'end'
  return 'middle'
}

function tag(el) {
  const state = scrollEdgeState(el)
  if (state) { if (el.getAttribute(SCROLL_HINT_ATTR) !== state) el.setAttribute(SCROLL_HINT_ATTR, state) }
  else if (el.hasAttribute(SCROLL_HINT_ATTR)) el.removeAttribute(SCROLL_HINT_ATTR)
}

export function installScrollHints(root = typeof document !== 'undefined' ? document.body : null) {
  if (!root || typeof window === 'undefined' || !window.matchMedia || typeof MutationObserver === 'undefined') return () => {}
  const phone = window.matchMedia('(max-width: 768px)')
  let timer = null
  const scan = () => {
    timer = null
    if (!phone.matches) {
      root.querySelectorAll(`[${SCROLL_HINT_ATTR}]`).forEach(el => el.removeAttribute(SCROLL_HINT_ATTR))
      return
    }
    root.querySelectorAll(SELECTOR).forEach(tag)
  }
  const schedule = () => { if (timer == null) timer = window.setTimeout(scan, 150) }
  const onScroll = e => {
    const el = e.target
    if (phone.matches && el && el.nodeType === 1 && el.matches?.(SELECTOR)) tag(el)
  }
  // childList only: the attribute this sets must not re-trigger the scan.
  const mo = new MutationObserver(schedule)
  mo.observe(root, { childList: true, subtree: true })
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', schedule)
  schedule()
  return () => {
    mo.disconnect()
    document.removeEventListener('scroll', onScroll, { capture: true })
    window.removeEventListener('resize', schedule)
    if (timer != null) window.clearTimeout(timer)
  }
}
