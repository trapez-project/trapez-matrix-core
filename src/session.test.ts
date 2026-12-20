import { describe, expect, it, vi } from 'vitest'
import {
  SESSION_KEYS,
  clearSession,
  endSession,
  loadSession,
  saveSession,
  type SessionStore,
} from './session.js'
import { fakeClient } from './test/fakes.js'

/**
 * `signIn` and `signUp` are not tested here. They do one thing each — hand a
 * homeserver a password and reshape what comes back — and testing them would
 * mean mocking `createClient`, which proves only that the mock was called.
 * The browser suite signs in and registers against a real Synapse, which is
 * where that behaviour is actually worth checking. What *is* here is the
 * part with decisions in it: what counts as a stored session, and what
 * signing out does.
 */

/** A store in memory, which is all the interface asks for. */
function memoryStore(initial: Record<string, string> = {}): SessionStore & {
  contents: Record<string, string>
} {
  const contents = { ...initial }
  return {
    contents,
    get: (key) => contents[key] ?? null,
    set: (key, value) => { contents[key] = value },
    remove: (key) => { delete contents[key] },
  }
}

const SESSION = {
  homeserver: 'https://matrix.example.org',
  userId: '@alice:example.org',
  accessToken: 'secret',
  deviceId: 'DEVICE1',
}

describe('loadSession', () => {
  it('reads back what was saved', () => {
    const store = memoryStore()
    saveSession(store, SESSION)
    expect(loadSession(store)).toEqual(SESSION)
  })

  it('finds nothing in an empty store', () => {
    expect(loadSession(memoryStore())).toBeNull()
  })

  it.each(Object.entries(SESSION_KEYS))(
    'refuses a session missing its %s',
    (_field, key) => {
      // Three parts out of four is not a session anybody can use. Acting on
      // one produces a client that fails on its first call, which looks like
      // a server problem rather than a stored-credentials problem.
      const store = memoryStore()
      saveSession(store, SESSION)
      store.remove(key)
      expect(loadSession(store)).toBeNull()
    },
  )

  it('treats an empty string as missing', () => {
    const store = memoryStore()
    saveSession(store, SESSION)
    store.set(SESSION_KEYS.token, '')
    expect(loadSession(store)).toBeNull()
  })
})

describe('clearSession', () => {
  it('removes every key it put there', () => {
    const store = memoryStore()
    saveSession(store, SESSION)
    clearSession(store)
    expect(store.contents).toEqual({})
  })

  it('leaves anything else in the store alone', () => {
    const store = memoryStore({ 'someone-elses-key': 'keep me' })
    saveSession(store, SESSION)
    clearSession(store)
    expect(store.contents).toEqual({ 'someone-elses-key': 'keep me' })
  })
})

describe('endSession', () => {
  it('says offline, stops syncing, logs out and forgets the session', () => {
    const store = memoryStore()
    saveSession(store, SESSION)

    const fake = fakeClient()
    const calls: string[] = []
    Object.assign(fake.client, {
      setPresence: (p: { presence: string }) => {
        calls.push(`presence ${p.presence}`)
        return Promise.resolve()
      },
      stopClient: () => { calls.push('stop') },
      logout: () => { calls.push('logout'); return Promise.resolve() },
    })

    endSession(fake.client, store)

    // Order matters for the first one: telling the server "offline" before
    // stopping is what makes everyone else see it at once instead of after a
    // timeout.
    expect(calls).toEqual(['presence offline', 'stop', 'logout'])
    expect(store.contents).toEqual({})
  })

  it('still forgets the session when there is no client', () => {
    // The case that matters: signing out after the client has already failed.
    // Leaving the credentials behind would sign the user back in on reload.
    const store = memoryStore()
    saveSession(store, SESSION)
    endSession(null, store)
    expect(store.contents).toEqual({})
  })

  it('does not let a failing logout stop it', () => {
    // The token may already be invalid — that is often why someone is
    // signing out. It must not leave the client half-stopped.
    const store = memoryStore()
    saveSession(store, SESSION)

    const fake = fakeClient()
    const stop = vi.fn()
    Object.assign(fake.client, {
      setPresence: () => Promise.reject(new Error('offline')),
      stopClient: stop,
      logout: () => Promise.reject(new Error('M_UNKNOWN_TOKEN')),
    })

    expect(() => endSession(fake.client, store)).not.toThrow()
    expect(stop).toHaveBeenCalled()
    expect(store.contents).toEqual({})
  })
})
