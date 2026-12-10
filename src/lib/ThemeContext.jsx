import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from './supabase'

// Colour tokens — the OwnProperly redesign palette (handoff: design/redesign-2026).
// Neutrals adopt the design spec verbatim; the few semantic colours that the
// design renders too light to use as *body text* are darkened just enough to
// clear WCAG 2.1 AA (4.5:1 normal text, 3:1 for large >=18pt). HMRC's
// production-access review audits this; failing AA delays our ITSA go-live, so
// AA is a hard floor that overrides the exact hex where the two conflict. The
// design's lighter status hues are still used verbatim in tinted pills/cells —
// see STATUS in lib/styles.js, where the tinted background restores contrast.
//
// Verified Jun 2026 (sRGB WCAG formula) against the live backgrounds:
//   LIGHT  ink   #1C2830 on #F4F3EF → 13.6:1  ✓ AAA
//   LIGHT  muted #5C6670 on #F4F3EF →  5.3:1  ✓ AA
//   LIGHT  faint #686D72 on #F4F3EF →  4.7:1  ✓ AA   (spec #8A8E92 → 2.97 fail)
//   LIGHT  red   #B8392D on #F4F3EF →  5.2:1  ✓ AA   (spec #C5483B → 4.33 large-only)
//   LIGHT  amber #8A5600 on #F4F3EF →  5.5:1  ✓ AA  (was #B5720A → 3.5:1 FAIL, incl. on its
//                                              own tints; darkened so amber-as-text passes)
//   LIGHT  blue  #2D6FA8 on #F4F3EF →  4.8:1  ✓ AA
//   LIGHT  gold  is an accent / button-fill, never body text (2.7:1 — as before)
//   LIGHT  goldText #7A5E1C on #F4F3EF → 5.5:1 ✓ AA  — use this (not `gold`) whenever
//                                              gold is the *text* colour: section
//                                              labels, active chips, badges, figures
//   LIGHT  green #167A4C on #F4F3EF →  4.8:1  ✓ AA  (was #1F9D63 → 3.1:1 FAIL as text;
//                                              white-on-green fills improve to 5.4:1)
//   DARK   text  #E8E5DD on #0E141A → 14.7:1  ✓ AAA
//   DARK   muted #9AA6B0 on #0E141A →  7.5:1  ✓ AA
//   DARK   faint #8A939E on #0E141A →  6.0:1  ✓ AA  (was #6E7681 → 4.0:1 on bg but
//                                              only 3.4:1 on card — and it is used
//                                              at 9–12px throughout, so the "large
//                                              text" 3:1 allowance never applied)
//
// Dark neutrals are quoted against the *worst* background, card #1B242D, not bg —
// bg flatters by ~0.6:1 and card is what most panels actually sit on:
//   DARK   text  #E8E5DD on #1B242D → 12.5:1  ✓ AAA
//   DARK   muted #9AA6B0 on #1B242D →  6.3:1  ✓ AA
//   DARK   faint #8A939E on #1B242D →  5.1:1  ✓ AA
//   DARK   goldText #CBA64E on #1B242D → 6.8:1  ✓ AA  (dark gold already passes)
//   DARK   purple #B98AD0 on #1B242D →  5.7:1  ✓ AA  (was #9B59B6 → 3.4:1 FAIL)
// "Townhouse" refresh (Dec 2026) — palette shared with FortaOS: warm cream
// ground, slate ink, redwood accent. The token is still called `gold` (880
// call sites); it now holds the redwood accent in light mode and a blush in
// dark mode. Text ON the accent fill is white in light mode and ink in dark
// mode: use var(--on-gold) / CV.onGold, never a hard-coded colour.
// Re-verified (sRGB WCAG) against the worst light background, card #F6F1EC:
//   LIGHT  text #2A343C 11.3:1 · muted #5A6269 5.5:1 · faint #676C71 4.7:1
//   LIGHT  goldText #9A4B3D 5.4:1 · green #3F7350 4.95:1 · white on gold #A85546 5.2:1
//   DARK   gold / goldText #EABEB0 on card #1B242D 9.3:1 · ink on the blush fill 8.9:1
export const DARK = {
  bg:'#0E141A', surface:'#151D25', card:'#1B242D', border:'#28333D',
  text:'#E8E5DD', muted:'#9AA6B0', faint:'#8A939E',
  gold:'#EABEB0', goldText:'#EABEB0', green:'#34C281', red:'#E06A5E', blue:'#5B9BD8', amber:'#E2A24A', purple:'#B98AD0',
}

export const LIGHT = {
  bg:'#FAF7F4', surface:'#FFFFFF', card:'#F6F1EC', border:'#E6DFD8',
  text:'#2A343C', muted:'#5A6269', faint:'#676C71',
  gold:'#A85546', goldText:'#9A4B3D', green:'#3F7350', red:'#B8392D', blue:'#2D6FA8', amber:'#8A5600', purple:'#7B3FA0',
}

export const ThemeContext = createContext({ T: LIGHT, darkMode: false, setDarkMode: () => {}, loadUserTheme: () => {}, applyUserTheme: () => {} })

// Theme resolution:
//   1. An explicit choice (the Settings toggle, the command palette, or the
//      user_profiles.dark_mode value loaded after sign-in) is stored under
//      STORAGE_KEY and always wins.
//   2. Otherwise the theme follows the OS `prefers-color-scheme`, live.
// The resolved theme is mirrored to <html data-theme>, which switches the CSS
// custom properties in src/styles/app.css. public/js/theme-init.js applies the
// same rule before React loads so the first paint is already correct.
export const STORAGE_KEY = 'ef_dark_mode'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function readStoredChoice() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'true' ? true : stored === 'false' ? false : null
  } catch { return null }
}

function writeStoredChoice(val) {
  try { localStorage.setItem(STORAGE_KEY, String(val)) } catch { /* storage blocked */ }
}

function systemPrefersDark() {
  try { return !!window.matchMedia?.(DARK_QUERY).matches } catch { return false }
}

export function ThemeProvider({ children }) {
  const [explicit, setExplicit] = useState(readStoredChoice)
  const [systemDark, setSystemDark] = useState(systemPrefersDark)
  const darkMode = explicit ?? systemDark

  // Follow OS changes live (only matters while there is no explicit choice).
  useEffect(() => {
    let mq
    try { mq = window.matchMedia?.(DARK_QUERY) } catch { mq = null }
    if (!mq) return
    const onChange = (e) => setSystemDark(e.matches)
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else mq.addListener?.(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else mq.removeListener?.(onChange)
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
  }, [darkMode])

  // Apply the user_profiles.dark_mode value (null/undefined = no saved
  // choice, keep the local one). App's boot reads it with the rest of the
  // profile row, so it no longer costs its own request.
  const applyUserTheme = useCallback((value) => {
    if (value === null || value === undefined) return
    setExplicit(!!value)
    writeStoredChoice(!!value)
  }, [])

  // Load saved preference from Supabase after login — uses shared client, no new instance
  const loadUserTheme = useCallback(async (userId) => {
    try {
      const { data } = await supabase
        .from('user_profiles')
        .select('dark_mode')
        .eq('user_id', userId)
        .single()
      applyUserTheme(data?.dark_mode)
    } catch { /* keep the local choice */ }
  }, [applyUserTheme])

  // An explicit toggle: overrides the OS preference and persists.
  const setDarkMode = useCallback((val) => {
    setExplicit(!!val)
    writeStoredChoice(!!val)
  }, [])

  const T = darkMode ? DARK : LIGHT
  // Stable value: a fresh object every render re-rendered every useTheme()
  // consumer whenever anything above the provider rendered.
  const value = useMemo(() => ({ T, darkMode, setDarkMode, loadUserTheme, applyUserTheme }), [T, darkMode, setDarkMode, loadUserTheme, applyUserTheme])

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  return useContext(ThemeContext)
}
