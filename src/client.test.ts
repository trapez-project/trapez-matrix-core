import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MatrixEventEvent } from 'matrix-js-sdk'
import type { MatrixEvent, Room } from 'matrix-js-sdk'
import { fakeEdit, fakeMessage } from './test/fakes.js'

/**
 * `createClient` is the one thing here that has to be stood in for: it opens a
 * connection. Everything around it — which events are listened for, what each
 * handler decides — is the point of this module, so the stand-in is a real
 * emitter and the tests push events through it.
 */
const emitted = vi.hoisted(() => ({ handlers: new Map<string, ((...args: never[]) => unknown)[]>() }))

vi.mock('matrix-js-sdk', async (importActual) => {
  const actual = await importActual<typeof import('matrix-js-sdk')>()
  return {
    ...actual,
    createClient: vi.fn(() => fake),
  }
})

const calls: string[] = []
const pollTimeouts: Array<number | undefined> = []
let joinFails = false

const fake = {
  on(event: string, handler: (...args: never[]) => unknown) {
    const list = emitted.handlers.get(event) ?? []
    list.push(handler)
    emitted.handlers.set(event, list)
    return fake
  },
  startClient: vi.fn(async (opts: { initialSyncLimit: number; pollTimeout?: number }) => {
    calls.push(`start ${opts.initialSyncLimit}`)
    pollTimeouts.push(opts.pollTimeout)
  }),
  deleteRoomTag: vi.fn(async (roomId: string, tag: string) => {
    calls.push(`untag ${roomId} ${tag}`)
  }),
  joinRoom: vi.fn(async (roomId: string) => {
    if (joinFails) throw new Error('no such room')
    calls.push(`join ${roomId}`)
  }),
  // Only the hidden one is tagged, which is all any test here asks about.
  getRoom: (roomId: string) => room(roomId, roomId.includes('hidden')),
  getAccountData: () => undefined,
  setAccountData: vi.fn(async () => {}),
  getProfileInfo: vi.fn(async () => ({ displayname: 'Alice', avatar_url: 'mxc://x/y' })),
}

/** Pushes an event at every handler registered for it. */
async function emit(event: string, ...args: unknown[]) {
  for (const handler of emitted.handlers.get(event) ?? []) {
    await (handler as (...a: unknown[]) => unknown)(...args)
  }
}

const { ClientEvent, RoomEvent, SyncState, createClient } = await import('matrix-js-sdk')
const { SYNC_POLL_TIMEOUT_MS, getOwnProfile, shouldUnarchive, startSession } = await import('./client.js')

const SESSION = {
  homeserver: 'https://example.org',
  userId: '@alice:example.org',
  accessToken: 'token',
  deviceId: 'DEVICE',
}

/** A room carrying the archived tag, or not. */
function room(roomId: string, archived: boolean): Room {
  return {
    roomId,
    tags: archived ? { 'chat.trapez.archived': {} } : {},
  } as unknown as Room
}

/** A room this user has been invited to. */
function invitation(roomId: string, inviterId: string, isDirect = false): Room {
  return {
    roomId,
    name: 'Incident 42',
    getMember: () => ({
      events: {
        member: {
          getSender: () => inviterId,
          getContent: () => ({ is_direct: isDirect }),
        },
      },
    }),
  } as unknown as Room
}

/** Every callback, recording what it was told. */
function spyEvents() {
  const seen: string[] = []
  return {
    seen,
    synced: () => { seen.push('synced') },
    presence: (who: string, p: string) => { seen.push(`presence ${who} ${p}`) },
    roomActivity: (roomId: string) => { seen.push(`activity ${roomId}`) },
    federatedInvite: (i: { roomId: string }) => { seen.push(`federated ${i.roomId}`) },
    invitationAccepted: (roomId: string) => { seen.push(`accepted ${roomId}`) },
    invitationFailed: (roomId: string) => { seen.push(`failed ${roomId}`) },
  }
}

beforeEach(() => {
  emitted.handlers.clear()
  calls.length = 0
  pollTimeouts.length = 0
  joinFails = false
})

describe('shouldUnarchive', () => {
  const me = '@alice:example.org'

  it('brings a hidden conversation back when the other person writes', () => {
    const event = fakeMessage('are you there?', { sender: '@bob:example.org' })
    expect(shouldUnarchive(event, room('!r:example.org', true), me)).toBe(true)
  })

  it('leaves a conversation that was not hidden alone', () => {
    const event = fakeMessage('hello', { sender: '@bob:example.org' })
    expect(shouldUnarchive(event, room('!r:example.org', false), me)).toBe(false)
  })

  it('does not unhide on our own message', () => {
    // Hiding a conversation here and then writing in it from the phone should
    // not undo the hiding.
    const event = fakeMessage('note to self', { sender: me })
    expect(shouldUnarchive(event, room('!r:example.org', true), me)).toBe(false)
  })

  it('does not unhide on an edit of an older message', () => {
    const event = fakeEdit('$old', 'typo fixed', { sender: '@bob:example.org' })
    expect(shouldUnarchive(event, room('!r:example.org', true), me)).toBe(false)
  })

  it('does not unhide on something that is not a message', () => {
    const event = { getType: () => 'm.room.topic', getContent: () => ({}), getSender: () => '@bob:example.org' } as unknown as MatrixEvent
    expect(shouldUnarchive(event, room('!r:example.org', true), me)).toBe(false)
  })
})

describe('startSession', () => {
  it('starts syncing with a bounded first sync', async () => {
    await startSession(SESSION, spyEvents())
    expect(calls).toContain('start 30')
  })

  it('asks the server to answer an idle sync well inside thirty seconds', async () => {
    // Firewalls drop an idle stream at about thirty seconds, and the SDK's
    // default poll is exactly that: every idle answer was lost on the way.
    await startSession(SESSION, spyEvents())
    expect(pollTimeouts).toEqual([SYNC_POLL_TIMEOUT_MS])
    expect(SYNC_POLL_TIMEOUT_MS).toBeLessThanOrEqual(20_000)
  })

  it('hands the store it was given to the client', async () => {
    const store = { name: 'sync' } as never

    await startSession(SESSION, spyEvents(), { store })

    expect(vi.mocked(createClient).mock.calls.at(-1)?.[0]).toMatchObject({ store })
  })

  it('hands the crypto callbacks to the client, where they can still be read', async () => {
    // Not settable afterwards: `createClient` passes them into the secret
    // storage it builds, so a client made without them holds an empty set
    // that a later assignment never reaches. Found the hard way.
    const cryptoCallbacks = { getSecretStorageKey: vi.fn() }

    await startSession(SESSION, spyEvents(), { cryptoCallbacks })

    expect(vi.mocked(createClient).mock.calls.at(-1)?.[0]).toMatchObject({
      cryptoCallbacks,
    })
  })

  it('runs what was handed to it before the first sync, not after', async () => {
    const order: string[] = []
    const startClient = vi.mocked(fake.startClient)
    startClient.mockImplementationOnce(async () => {
      order.push('sync')
    })

    await startSession(SESSION, spyEvents(), {
      beforeSync: async () => {
        order.push('prepare')
      },
    })

    // Encryption has to be up before events arrive, or the first sync lands a
    // batch of messages nothing can read.
    expect(order).toEqual(['prepare', 'sync'])
  })

  it('starts without a store, because the archivar has none to give', async () => {
    await startSession(SESSION, spyEvents())

    expect(vi.mocked(createClient).mock.calls.at(-1)?.[0]?.store).toBeUndefined()
    expect(calls).toContain('start 30')
  })

  it('reports a sync that has landed, and ignores one that has not', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(ClientEvent.Sync, SyncState.Prepared)
    await emit(ClientEvent.Sync, SyncState.Syncing)
    await emit(ClientEvent.Sync, SyncState.Error)
    await emit(ClientEvent.Sync, SyncState.Reconnecting)

    expect(events.seen).toEqual(['synced', 'synced'])
  })

  it('passes presence on, and ignores a user without one', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit('User.presence', null, { userId: '@bob:example.org', presence: 'online' })
    await emit('User.presence', null, { userId: '@bob:example.org' })
    await emit('User.presence', null, {})

    expect(events.seen).toEqual(['presence @bob:example.org online'])
  })

  it('reports activity in a room, and unhides it when it was archived', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)
    const message = fakeMessage('hello', { sender: '@bob:example.org' })

    await emit(RoomEvent.Timeline, message, room('!hidden:example.org', true), false)

    expect(calls).toContain('untag !hidden:example.org chat.trapez.archived')
    expect(events.seen).toEqual(['activity !hidden:example.org'])
  })

  it('redraws the room when a message is decrypted later', async () => {
    // The key often arrives after the message it opens. Nothing else reports
    // it: no timeline event follows a decryption, so without this the message
    // stays on screen as one this device cannot read.
    const events = spyEvents()
    await startSession(SESSION, events)

    const decrypted = fakeMessage('now readable', { sender: '@bob:example.org' })
    ;(decrypted as unknown as { getRoomId: () => string }).getRoomId =
      () => '!late:example.org'
    await emit(MatrixEventEvent.Decrypted, decrypted)

    expect(events.seen).toEqual(['activity !late:example.org'])
  })

  it('brings a hidden conversation back when the message that does it was encrypted',
    async () => {
      // An encrypted message calls itself `m.room.encrypted` while it is in
      // flight, so the timeline handler cannot tell it is a message at all.
      // Asked again here, it can.
      const events = spyEvents()
      await startSession(SESSION, events)

      const message = fakeMessage('are you there?', { sender: '@bob:example.org' })
      ;(message as unknown as { getRoomId: () => string }).getRoomId =
        () => '!hidden:example.org'
      await emit(MatrixEventEvent.Decrypted, message)

      expect(calls).toContain('untag !hidden:example.org chat.trapez.archived')
    })

  it('ignores a decryption it cannot place in a room', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)

    const nowhere = fakeMessage('from nowhere')
    ;(nowhere as unknown as { getRoomId: () => undefined }).getRoomId = () => undefined
    await emit(MatrixEventEvent.Decrypted, nowhere)

    expect(events.seen).toEqual([])
  })

  it('ignores back-pagination', async () => {
    // Older messages arriving are not news; reacting to them would redraw the
    // room for every page of history.
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(RoomEvent.Timeline, fakeMessage('old'), room('!r:example.org', false), true)

    expect(events.seen).toEqual([])
  })

  it('joins an invitation from this server without asking', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(RoomEvent.MyMembership, invitation('!r:example.org', '@bob:example.org'), 'invite')

    expect(calls).toContain('join !r:example.org')
    expect(events.seen).toEqual(['accepted !r:example.org'])
  })

  it('leaves an invitation from another server for the user to answer', async () => {
    // Joining publishes this user's presence on a stranger's server.
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(RoomEvent.MyMembership, invitation('!r:other.org', '@eve:other.org'), 'invite')

    expect(calls).not.toContain('join !r:other.org')
    expect(events.seen).toEqual(['federated !r:other.org'])
  })

  it('says so when an invitation cannot be joined', async () => {
    joinFails = true
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(RoomEvent.MyMembership, invitation('!gone:example.org', '@bob:example.org'), 'invite')

    expect(events.seen).toEqual(['failed !gone:example.org'])
  })

  it('ignores a membership change that is not an invitation', async () => {
    const events = spyEvents()
    await startSession(SESSION, events)

    await emit(RoomEvent.MyMembership, invitation('!r:example.org', '@bob:example.org'), 'join')
    await emit(RoomEvent.MyMembership, invitation('!r:example.org', '@bob:example.org'), 'leave')

    expect(events.seen).toEqual([])
  })
})

describe('getOwnProfile', () => {
  it('reads the name and the avatar', async () => {
    const profile = await getOwnProfile(fake as never, '@alice:example.org')
    expect(profile).toEqual({ displayName: 'Alice', avatarUrl: 'mxc://x/y' })
  })

  it('returns nulls for a user who has never set one', async () => {
    // Synapse answers 404, not an empty profile. Treating that as an error
    // would put a failure on screen for a perfectly normal new account.
    const empty = { getProfileInfo: async () => { throw new Error('404') } }
    expect(await getOwnProfile(empty as never, '@new:example.org')).toEqual({
      displayName: null,
      avatarUrl: null,
    })
  })
})
