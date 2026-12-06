import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { logError } from './logError'
import { getStoredDevice, clearStoredDevice, setTrustedDeviceUser } from './trustedDevice'
import { lazyPanel } from './lazyPages'
import { clearPhotoUrlCache } from './photoUrlCache'

// Loaded only when a sign-in actually needs an MFA challenge or a password
// reset. A static import pulled LoginPage, and through it the whole api
// layer, into the entry chunk every marketing visitor downloads.
const loginPage = () => import('../components/LoginPage')
const MfaChallengeScreen = lazyPanel(loginPage, { pick: 'MfaChallengeScreen' })
const SetNewPasswordScreen = lazyPanel(loginPage, { pick: 'SetNewPasswordScreen' })

// AuthContext — three-state auth model.
//
// `session` (raw value) can be one of:
//   • undefined → still loading. We haven't yet heard back from
//                 supabase.auth.getSession(). Components should render a
//                 spinner/skeleton, not "logged out" UI.
//   • null      → loading complete, user is signed out.
//   • <object>  → loading complete, user is signed in.
//
// The context value also exposes a derived `loading` boolean and `user`
// shortcut so most consumers never need to know about `undefined`:
//
//   const { user, loading } = useAuth()
//   if (loading) return <Spinner/>
//   if (!user) return <LoggedOutView/>
//   return <App user={user}/>
//
// `user` is `null` while loading OR while signed out — that's a deliberate
// safety choice. Components that fetch user-scoped data should always also
// check `loading` to avoid kicking off requests with `null` user.
//
// Two gates sit between "has a session" and "sees the app":
//   • MFA (AAL2): signInWithPassword returns a usable AAL1 session even
//     when the user has a verified TOTP factor — Supabase leaves the
//     step-up to the app. We check getAuthenticatorAssuranceLevel() and
//     hold the app behind a TOTP challenge until the session reaches AAL2.
//   • PASSWORD_RECOVERY: clicking a reset-password email link signs the
//     user in and fires this event — we show a set-new-password screen
//     so the reset flow actually completes.

const AuthContext = createContext({ session: undefined, user: null, loading: true })

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined)
  // AAL verdict, keyed to the user it was computed for. Keying on userId
  // makes the gate synchronous: a freshly-arrived session whose verdict
  // hasn't landed yet (aal.userId mismatch) holds the app instead of
  // flashing it for a frame before the MFA challenge appears.
  const [aal, setAal] = useState({ userId: null, status: 'ok' })
  const [recovery, setRecovery] = useState(false)

  useEffect(() => {
    supabase.auth.getSession()
      .then(({ data }) => setSession(data.session))
      .catch(e => {
        logError('AuthContext:getSession', e)
        // Treat a failed initial fetch as "logged out" rather than leaving
        // the app in a permanent loading state.
        setSession(null)
      })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      if (event === 'SIGNED_OUT') {
        // Per-tab state that must not outlive the user it was set for: an
        // admin's impersonation target, and an invite token stashed at signup
        // (it would otherwise be redeemed by the next account to sign in here).
        try { sessionStorage.removeItem('ownproperly_impersonate') } catch { /* non-fatal */ }
        try { localStorage.removeItem('pending_invite_token') } catch { /* non-fatal */ }
        // Signed photo links are bearer links to private files.
        clearPhotoUrlCache()
      }
      // Bail out when nothing meaningful changed — Supabase fires events on
      // every tab refocus with a fresh session object reference, and
      // publishing it unconditionally re-renders the whole app tree.
      setSession(prev => (
        prev && s &&
        prev.access_token === s.access_token &&
        prev.user?.id === s.user?.id
      ) ? prev : s)
    })
    return () => subscription.unsubscribe()
  }, [])

  // AAL check — runs once per sign-in (keyed on user id, NOT on the session
  // object, so routine token refreshes don't re-trigger it).
  const userId = session?.user?.id ?? null
  // Trusted-device tokens are stored per user (see trustedDevice.js).
  setTrustedDeviceUser(userId)
  useEffect(() => {
    if (!userId) { setAal({ userId: null, status: 'ok' }); return }
    let cancelled = false
    ;(async () => {
      try {
        const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
        if (cancelled) return
        if (error) throw error
        const challenge = data?.currentLevel === 'aal1' && data?.nextLevel === 'aal2'
        if (!challenge) { setAal({ userId, status: 'ok' }); return }

        // MFA is due — but this browser may hold a live "remember this device"
        // token. The check is SERVER-SIDE (is_device_trusted validates the
        // token's hash against an unexpired row); a forged localStorage value
        // simply fails it and falls through to the challenge.
        const stored = getStoredDevice(userId)
        if (stored?.token) {
          try {
            const { data: trusted, error: tErr } = await supabase.rpc('is_device_trusted', { p_token: stored.token })
            if (cancelled) return
            if (!tErr && trusted === true) { setAal({ userId, status: 'ok' }); return }
            // Expired / revoked / unrecognised — forget it so we stop asking.
            clearStoredDevice(userId)
          } catch (e) {
            // On any RPC error, fail to the SAFE side: show the challenge.
            logError('AuthContext:isDeviceTrusted', e)
          }
        }
        if (cancelled) return
        setAal({ userId, status: 'challenge' })
      } catch (e) {
        if (cancelled) return
        logError('AuthContext:aalCheck', e)
        // Fail open on the AAL probe itself — a broken check must not lock
        // every user out. (The trusted-device branch above fails CLOSED.)
        setAal({ userId, status: 'ok' })
      }
    })()
    return () => { cancelled = true }
  }, [userId])

  const loading = session === undefined
  const user    = session?.user ?? null
  const value   = useMemo(() => ({ session, user, loading }), [session, user, loading])

  let content = children
  if (session && aal.userId !== userId) {
    // Verdict for this sign-in hasn't landed yet — hold the app (and its
    // data fetches). The check is local-only so this lasts a frame at most.
    content = null
  } else if (session && aal.status === 'challenge') {
    content = <MfaChallengeScreen
      onVerified={() => setAal({ userId, status: 'ok' })}
      onSignOut={() => supabase.auth.signOut()} />
  } else if (session && recovery) {
    content = <SetNewPasswordScreen onDone={() => setRecovery(false)} />
  }

  return (
    <AuthContext.Provider value={value}>
      {content}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
