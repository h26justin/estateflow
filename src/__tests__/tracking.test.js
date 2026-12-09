import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// public/js/tracking.js is a plain script (no module), shared by index.html
// and every static landing / blog page. Run it the way a browser would.
const SRC = fs.readFileSync(path.resolve('public/js/tracking.js'), 'utf8')
const run = (cfg) => {
  const src = cfg ? SRC.replace(/var OP_TRACKING = \{[\s\S]*?\};/, `var OP_TRACKING = ${JSON.stringify(cfg)};`) : SRC
  new Function(src)()
}
const googleScripts = () => [...document.head.querySelectorAll('script[src*="googletagmanager"]')]
const IDS = { ga4: 'G-TEST', googleAds: 'AW-1', adsTrialLabel: 'abc' }

beforeEach(() => {
  document.head.innerHTML = ''
  localStorage.clear()
  delete window.plausible
  delete window.opTrack
  delete window.opTrackingConsent
  window.dataLayer = []
  globalThis.gtag = vi.fn()
})

describe('tracking.js', () => {
  it('ships with no Google IDs, so nothing loads even after consent', () => {
    localStorage.setItem('op_cookie_consent', JSON.stringify({ v: 1, choice: 'accept' }))
    run()
    expect(googleScripts()).toHaveLength(0)
  })

  it('always sends the event to Plausible', () => {
    run()
    window.plausible = vi.fn()
    window.opTrack('start_trial')
    expect(window.plausible).toHaveBeenCalledWith('start_trial', { props: {} })
  })

  it('does not fetch or call Google before cookies are accepted', () => {
    run(IDS)
    window.opTrack('start_trial')
    expect(googleScripts()).toHaveLength(0)
    expect(globalThis.gtag).not.toHaveBeenCalled()
  })

  it('does not load Google when cookies were rejected', () => {
    localStorage.setItem('op_cookie_consent', JSON.stringify({ v: 1, choice: 'reject' }))
    run(IDS)
    expect(googleScripts()).toHaveLength(0)
  })

  it('loads Google once on accept and sends the Ads conversion for a trial', () => {
    run(IDS)
    window.opTrackingConsent()
    window.opTrackingConsent()
    expect(googleScripts()).toHaveLength(1)
    window.opTrack('start_trial')
    expect(globalThis.gtag).toHaveBeenCalledWith('event', 'start_trial', {})
    expect(globalThis.gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: 'AW-1/abc' })
  })

  it('tracks clicks on data-track elements with their location', () => {
    run()
    window.plausible = vi.fn()
    document.body.innerHTML = '<a href="#" data-track="signup_click" data-track-loc="hero"><b>Go</b></a>'
    document.querySelector('b').click()
    expect(window.plausible).toHaveBeenCalledWith('signup_click', { props: { location: 'hero', page: window.location.pathname } })
  })
})
