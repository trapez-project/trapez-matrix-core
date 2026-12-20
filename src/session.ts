import { createClient } from 'matrix-js-sdk'
import type { MatrixClient } from 'matrix-js-sdk'

/**
 * Signing in, signing out, and remembering who you are between visits.
 *
 * Storage is handed in rather than reached for. `src/matrix/` has to run
 * outside a browser — the archivar signs in from Node and keeps its
 * credentials somewhere else entirely — and a module that calls
 * `localStorage` directly cannot. A lint rule enforces it.
 */

/** Somewhere to keep four strings between visits. */
export interface SessionStore {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

/**
 * The keys a session is stored under.
 *
 * Still prefixed `sc_`, from when this was called SovChat. Renaming them would
 * sign everybody out once; see TODO.md.
 */
export const SESSION_KEYS = {
  userId: 'sc_user_id',
  token: 'sc_access_token',
  device: 'sc_device_id',
  homeserver: 'sc_homeserver',
} as const

export interface Session {
  homeserver: string
  userId: string
  accessToken: string
  deviceId: string
}

/** The stored session, or nothing if any part of it is missing. */
export function loadSession(store: SessionStore): Session | null {
  const homeserver = store.get(SESSION_KEYS.homeserver)
  const userId = store.get(SESSION_KEYS.userId)
  const accessToken = store.get(SESSION_KEYS.token)
  const deviceId = store.get(SESSION_KEYS.device)

  // All four or none: three out of four is not a session you can use, and
  // acting on a partial one produces a client that fails on its first call.
  if (!homeserver || !userId || !accessToken || !deviceId) return null
  return { homeserver, userId, accessToken, deviceId }
}

export function saveSession(store: SessionStore, session: Session): void {
  store.set(SESSION_KEYS.homeserver, session.homeserver)
  store.set(SESSION_KEYS.userId, session.userId)
  store.set(SESSION_KEYS.token, session.accessToken)
  store.set(SESSION_KEYS.device, session.deviceId)
}

export function clearSession(store: SessionStore): void {
  for (const key of Object.values(SESSION_KEYS)) store.remove(key)
}

/** Signs in with a password and returns the session it produced. */
export async function signIn(
  homeserver: string,
  user: string,
  password: string,
): Promise<Session> {
  const client = createClient({ baseUrl: homeserver })
  const result = await client.login('m.login.password', {
    identifier: { type: 'm.id.user', user },
    password,
  })
  return {
    homeserver,
    userId: result.user_id,
    accessToken: result.access_token,
    deviceId: result.device_id,
  }
}

/**
 * Creates an account and returns the session it produced.
 *
 * Registration is an interactive-auth flow even when there is nothing to prove.
 * Synapse answers the first attempt with a 401 carrying a session id and the
 * stages it wants, so the first call here is expected to fail: the second
 * repeats it with that session id. Servers that ask for anything beyond the
 * dummy stage — a captcha, an email, terms to accept — are not handled, and
 * the error is passed on rather than guessed at.
 */
export async function signUp(
  homeserver: string,
  user: string,
  password: string,
): Promise<Session> {
  const client = createClient({ baseUrl: homeserver })
  type Registered = { user_id: string; access_token: string; device_id: string }

  let result: Registered
  try {
    result = (await client.register(user, password, null, {
      type: 'm.login.dummy',
    })) as Registered
  } catch (err: unknown) {
    const session = (err as { data?: { session?: string } })?.data?.session
    if (!session) throw err
    result = (await client.register(user, password, session, {
      type: 'm.login.dummy',
      session,
    })) as Registered
  }

  return {
    homeserver,
    userId: result.user_id,
    accessToken: result.access_token,
    deviceId: result.device_id,
  }
}

/**
 * Ends a session: offline, stopped, logged out.
 *
 * The presence update goes first and is not waited for. Telling the server
 * "offline" is what makes the user's other devices and everyone else see the
 * change at once rather than after a timeout — and `stopClient` cancels
 * whatever is in flight, so awaiting it would only delay signing out.
 */
export function endSession(client: MatrixClient | null, store: SessionStore): void {
  if (client) {
    client.setPresence({ presence: 'offline' } as never).catch(() => {})
    client.stopClient()
    client.logout().catch(() => {})
  }
  clearSession(store)
}
