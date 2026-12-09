// Private helpers shared by the API domain modules. Not re-exported from
// index.js, so nothing here is part of the public `api` namespace.
import { supabase } from '../supabase'

// getSession() reads the cached session locally (no network); getUser() makes
// an HTTP round-trip to /auth/v1/user on EVERY call, which added ~100ms to
// every write. RLS revalidates the JWT server-side anyway.
//
// sessionUser() is the read-side equivalent: the signed-in user from the
// locally cached session, falling back to getUser() only when there is no
// cached session. Use it to scope queries (RLS is the real gate); keep
// getUser() where the server-verified identity itself matters.
export const sessionUser = async () => {
  try {
    const { data } = (await supabase.auth.getSession?.()) || {}
    if (data?.session?.user?.id) return data.session.user
  } catch { /* fall through to the network check */ }
  return (await supabase.auth.getUser()).data?.user ?? null
}
export const uid = async () => (await sessionUser()).id
