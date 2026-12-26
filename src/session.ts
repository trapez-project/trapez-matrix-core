import { createClient } from 'matrix-js-sdk'
import type { MatrixClient, RegisterResponse } from 'matrix-js-sdk'

/**
 * Signing in, signing out, and remembering who you are between visits.
 *
 * Storage is handed in rather than reached for. `src/` has to run outside a
 * browser — the archivar signs in from Node and keeps its credentials
 * somewhere else entirely — and a module that calls `localStorage` directly
 * cannot. A lint rule enforces it.
 *
 * What this module deliberately does *not* have is a function that writes an
 * access token into a store. It used to, and the browser kept the token in
 * `localStorage`, where any script on the page could read it. The token now
 * belongs to whoever is holding it for the session — in the client, a service
 * worker — and the only thing kept between visits is the part that is not a
 * secret: which server, which account, which device.
 *
 * See `doc/security.md` in the client for what that does and does not buy.
 */

/** Somewhere to keep three strings between visits. */
export interface SessionStore {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

/**
 * The keys an identity is stored under.
 *
 * Still prefixed `sc_`, from when this was called SovChat. Renaming them would
 * sign everybody out once; see TODO.md.
 */
export const IDENTITY_KEYS = {
  userId: 'sc_user_id',
  device: 'sc_device_id',
  homeserver: 'sc_homeserver',
} as const

/**
 * Where an access token used to be kept.
 *
 * Named here for one reason only: so that it can be deleted. A browser that
 * ran an older version still has a working token sitting in `localStorage`,
 * and an upgrade that leaves it there has changed nothing for the people who
 * were already using it.
 */
export const ABANDONED_TOKEN_KEY = 'sc_access_token'

/** Which server, which account, which device. None of it secret. */
export interface SessionIdentity {
  homeserver: string
  userId: string
  deviceId: string
}

/** An identity plus the credentials that came with it, fresh from a sign-in. */
export interface Session extends SessionIdentity {
  /**
   * May be empty.
   *
   * In the browser a service worker takes the token out of the sign-in
   * response before this code ever sees it, which is the whole point of the
   * arrangement: the page cannot leak what it was never given. An empty
   * string therefore means "somebody else is holding it", not "sign-in
   * failed" — a sign-in that failed throws.
   */
  accessToken: string
  /** Only when `refreshable` was asked for, and only outside the browser. */
  refreshToken?: string
}

/** The stored identity, or nothing if any part of it is missing. */
export function loadIdentity(store: SessionStore): SessionIdentity | null {
  const homeserver = store.get(IDENTITY_KEYS.homeserver)
  const userId = store.get(IDENTITY_KEYS.userId)
  const deviceId = store.get(IDENTITY_KEYS.device)

  // All three or none: two out of three is not an identity you can use, and
  // acting on a partial one produces a client that fails on its first call.
  if (!homeserver || !userId || !deviceId) return null
  return { homeserver, userId, deviceId }
}

export function saveIdentity(store: SessionStore, identity: SessionIdentity): void {
  store.set(IDENTITY_KEYS.homeserver, identity.homeserver)
  store.set(IDENTITY_KEYS.userId, identity.userId)
  store.set(IDENTITY_KEYS.device, identity.deviceId)
}

/** Forgets the identity, and any token an older version left behind with it. */
export function clearIdentity(store: SessionStore): void {
  for (const key of Object.values(IDENTITY_KEYS)) store.remove(key)
  forgetAbandonedToken(store)
}

/**
 * Deletes a token stored by a version that still stored tokens.
 *
 * Call it once on start. Somebody who was signed in before the upgrade is
 * signed out by this and has to sign in again — which is the point: the
 * alternative is a live credential sitting in `localStorage` for as long as
 * that browser profile exists.
 */
export function forgetAbandonedToken(store: SessionStore): void {
  store.remove(ABANDONED_TOKEN_KEY)
}

export interface SignInOptions {
  /**
   * Ask the server for a refresh token, and so for access tokens that expire.
   *
   * Only worth asking when somebody intends to keep the refresh token
   * somewhere it survives: the client asks only when the administrator has
   * turned staying-signed-in on. Without it the server issues one long-lived
   * access token, which is the simpler arrangement for a token that is never
   * written down anyway.
   */
  refreshable?: boolean
  /**
   * Sign in as a device that already exists.
   *
   * This is what makes signing in again cheap. Reusing the device id keeps
   * the device's encryption keys, its verification and its place in everyone
   * else's device list; a new device id would mean verifying again and
   * re-entering the recovery key to read what is already on this machine.
   */
  deviceId?: string
}

/** Signs in with a password and returns the session it produced. */
export async function signIn(
  homeserver: string,
  user: string,
  password: string,
  options: SignInOptions = {},
): Promise<Session> {
  const client = createClient({ baseUrl: homeserver })
  const result = await client.login('m.login.password', {
    identifier: { type: 'm.id.user', user },
    password,
    ...(options.refreshable ? { refresh_token: true } : {}),
    ...(options.deviceId ? { device_id: options.deviceId } : {}),
  })
  return {
    homeserver,
    userId: result.user_id,
    deviceId: result.device_id,
    accessToken: result.access_token ?? '',
    ...(result.refresh_token ? { refreshToken: result.refresh_token } : {}),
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
  options: SignInOptions = {},
): Promise<Session> {
  const client = createClient({ baseUrl: homeserver })
  const body = {
    username: user,
    password,
    ...(options.refreshable ? { refresh_token: true } : {}),
  }

  let result: RegisterResponse
  try {
    result = await client.registerRequest({ ...body, auth: { type: 'm.login.dummy' } })
  } catch (err: unknown) {
    const session = (err as { data?: { session?: string } })?.data?.session
    if (!session) throw err
    result = await client.registerRequest({
      ...body,
      auth: { type: 'm.login.dummy', session },
    })
  }

  return {
    homeserver,
    userId: result.user_id,
    deviceId: result.device_id ?? '',
    accessToken: result.access_token ?? '',
    ...(result.refresh_token ? { refreshToken: result.refresh_token } : {}),
  }
}

/**
 * Ends a session: offline, stopped, logged out.
 *
 * The presence update goes first and is not waited for. Telling the server
 * "offline" is what makes the user's other devices and everyone else see the
 * change at once rather than after a timeout — and `stopClient` cancels
 * whatever is in flight, so awaiting it would only delay signing out.
 *
 * Whoever is holding the access token has to be told as well. That is not
 * this function's business, because in Node there is nobody to tell; in the
 * client the service worker is told right after this returns.
 */
export function endSession(client: MatrixClient | null, store: SessionStore): void {
  if (client) {
    client.setPresence({ presence: 'offline' } as never).catch(() => {})
    client.stopClient()
    client.logout().catch(() => {})
  }
  clearIdentity(store)
}
