import { describe, expect, it, vi } from 'vitest'
import {
  ABANDONED_TOKEN_KEY,
  IDENTITY_KEYS,
  clearIdentity,
  endSession,
  forgetAbandonedToken,
  loadIdentity,
  saveIdentity,
  type SessionStore,
} from './session.js'
import { fakeClient } from './test/fakes.js'

/**
 * `signIn` and `signUp` are not tested here. They do one thing each — hand a
 * homeserver a password and reshape what comes back — and testing them would
 * mean mocking `createClient`, which proves only that the mock was called.
 * The browser suite signs in and registers against a real Synapse, which is
 * where that behaviour is actually worth checking. What *is* here is the
 * part with decisions in it: what counts as a stored identity, what signing
 * out does, and that no access token is written anywhere.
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

const IDENTITY = {
  homeserver: 'https://matrix.example.org',
  userId: '@alice:example.org',
  deviceId: 'DEVICE1',
}

describe('loadIdentity', () => {
  it('reads back what was saved', () => {
    const store = memoryStore()
    saveIdentity(store, IDENTITY)
    expect(loadIdentity(store)).toEqual(IDENTITY)
  })

  it('finds nothing in an empty store', () => {
    expect(loadIdentity(memoryStore())).toBeNull()
  })

  it.each(Object.entries(IDENTITY_KEYS))(
    'refuses an identity missing its %s',
    (_field, key) => {
      // Two parts out of three is not an identity anybody can use. Acting on
      // one produces a client that fails on its first call, which looks like
      // a server problem rather than a stored-credentials problem.
      const store = memoryStore()
      saveIdentity(store, IDENTITY)
      store.remove(key)
      expect(loadIdentity(store)).toBeNull()
    },
  )

  it('treats an empty string as missing', () => {
    const store = memoryStore()
    saveIdentity(store, IDENTITY)
    store.set(IDENTITY_KEYS.userId, '')
    expect(loadIdentity(store)).toBeNull()
  })
})

describe('saveIdentity', () => {
  it('writes no access token, whatever it is given', () => {
    // The point of the whole arrangement, pinned: there is no argument to
    // this function that could put a credential in a browser's storage, and
    // no key here that a later change could quietly start filling.
    const store = memoryStore()
    saveIdentity(store, { ...IDENTITY, accessToken: 'secret' } as never)
    expect(Object.values(store.contents)).not.toContain('secret')
    expect(Object.keys(store.contents).sort()).toEqual(
      Object.values(IDENTITY_KEYS).sort(),
    )
  })
})

describe('forgetAbandonedToken', () => {
  it('removes a token left behind by an older version', () => {
    // Somebody who was signed in before the upgrade has a working credential
    // sitting in localStorage. Leaving it there would mean the change did
    // nothing at all for the people who were already using Trapez.
    const store = memoryStore({ [ABANDONED_TOKEN_KEY]: 'syt_old_token' })
    forgetAbandonedToken(store)
    expect(store.contents).toEqual({})
  })

  it('does nothing when there is none', () => {
    const store = memoryStore({ 'someone-elses-key': 'keep me' })
    forgetAbandonedToken(store)
    expect(store.contents).toEqual({ 'someone-elses-key': 'keep me' })
  })
})

describe('clearIdentity', () => {
  it('removes every key it put there, and the abandoned token too', () => {
    const store = memoryStore({ [ABANDONED_TOKEN_KEY]: 'syt_old_token' })
    saveIdentity(store, IDENTITY)
    clearIdentity(store)
    expect(store.contents).toEqual({})
  })

  it('leaves anything else in the store alone', () => {
    const store = memoryStore({ 'someone-elses-key': 'keep me' })
    saveIdentity(store, IDENTITY)
    clearIdentity(store)
    expect(store.contents).toEqual({ 'someone-elses-key': 'keep me' })
  })
})

describe('endSession', () => {
  it('says offline, stops syncing, logs out and forgets the identity', () => {
    const store = memoryStore()
    saveIdentity(store, IDENTITY)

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

  it('still forgets the identity when there is no client', () => {
    // The case that matters: signing out after the client has already failed.
    // Leaving it behind would sign the user back in on reload.
    const store = memoryStore()
    saveIdentity(store, IDENTITY)
    endSession(null, store)
    expect(store.contents).toEqual({})
  })

  it('does not let a failing logout stop it', () => {
    // The token may already be invalid — that is often why someone is
    // signing out. It must not leave the client half-stopped.
    const store = memoryStore()
    saveIdentity(store, IDENTITY)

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
