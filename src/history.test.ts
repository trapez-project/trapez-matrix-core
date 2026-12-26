import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HISTORY_DID_NOT_SETTLE,
  canHandOverPastKeys,
  historyOptions,
  historyReach,
  mayChooseHistory,
  roomHistoryChoice,
  setHistoryChoice,
} from './history.js'
import { fakeClient, fakeRoom } from './test/fakes.js'

const ALICE = '@alice:example.org'

describe('roomHistoryChoice', () => {
  it('reads a room that shares everything', () => {
    expect(roomHistoryChoice(fakeRoom({ historyVisibility: 'shared' }))).toBe('everything')
  })

  it('reads a room that starts at the join', () => {
    expect(roomHistoryChoice(fakeRoom({ historyVisibility: 'joined' }))).toBe('from-join')
  })

  it('counts "invited" as starting at the join', () => {
    // Trapez never writes this value, but other clients do, and the nearer
    // of the two answers is the one that does not overstate what is shared.
    expect(roomHistoryChoice(fakeRoom({ historyVisibility: 'invited' }))).toBe('from-join')
  })

  it('reads a world-readable room as sharing everything', () => {
    expect(roomHistoryChoice(fakeRoom({ historyVisibility: 'world_readable' }))).toBe('everything')
  })

  it('assumes everything when the room says nothing', () => {
    // What the specification tells a server to assume. Guessing the closed
    // answer here would show a reassurance the room has not earned.
    expect(roomHistoryChoice(fakeRoom())).toBe('everything')
  })

  it('assumes everything when the room says something nobody knows', () => {
    expect(roomHistoryChoice(fakeRoom({ historyVisibility: 'tomorrow' }))).toBe('everything')
  })
})

describe('mayChooseHistory', () => {
  it('lets somebody who may set the state change it', () => {
    expect(mayChooseHistory(fakeRoom(), ALICE)).toBe(true)
  })

  it('does not, when the room does not let them', () => {
    // The ordinary case: inviting a colleague needs no standing in a room,
    // changing its rules does.
    expect(mayChooseHistory(fakeRoom({ maySend: [] }), ALICE)).toBe(false)
  })
})

describe('historyReach', () => {
  it('reaches into the past in an encrypted room, where the keys decide', () => {
    expect(historyReach(fakeRoom({ encrypted: true }))).toBe('past-and-future')
  })

  it('only reaches forward in a clear room, where the server already decided', () => {
    expect(historyReach(fakeRoom())).toBe('future-only')
  })
})

describe('canHandOverPastKeys', () => {
  it('says yes for a device its owner vouches for', async () => {
    expect(await canHandOverPastKeys(fakeClient().client)).toBe(true)
  })

  it('says no for a device that is not cross-signed', async () => {
    expect(await canHandOverPastKeys(fakeClient({ verified: false }).client)).toBe(false)
  })

  it('says no when there is no engine at all', async () => {
    expect(await canHandOverPastKeys(fakeClient({ verified: 'no-crypto' }).client)).toBe(false)
  })
})

describe('setHistoryChoice', () => {
  afterEach(() => { vi.useRealTimers() })

  /**
   * A client whose room takes on what is written to it, as a sync would.
   *
   * `takes` is how many turns pass before it does: the real gap between the
   * server accepting a state event and this client seeing it.
   */
  function clientThatSettles(initial: string, takes = 0) {
    let visibility = initial
    let pending: string | null = null
    let turns = 0
    const fake = fakeClient()
    Object.assign(fake.client, {
      getRoom: () => {
        if (pending !== null && turns++ >= takes) { visibility = pending; pending = null }
        return fakeRoom({ historyVisibility: visibility })
      },
      sendStateEvent: async (roomId: string, type: string, content: Record<string, unknown>) => {
        fake.state.push({ roomId, type, content })
        pending = content.history_visibility as string
        return { event_id: '$state' }
      },
    })
    return fake
  }

  it('writes the Matrix value for "everything"', async () => {
    const fake = clientThatSettles('joined')

    expect(await setHistoryChoice(fake.client, '!r:example.org', 'everything')).toBe(true)
    expect(fake.state).toEqual([{
      roomId: '!r:example.org',
      type: 'm.room.history_visibility',
      content: { history_visibility: 'shared' },
    }])
  })

  it('writes the Matrix value for "from-join"', async () => {
    const fake = clientThatSettles('shared')

    expect(await setHistoryChoice(fake.client, '!r:example.org', 'from-join')).toBe(true)
    expect(fake.state[0].content).toEqual({ history_visibility: 'joined' })
  })

  it('writes nothing when the room already says that', async () => {
    // Writing it again puts a line in everybody's timeline announcing a
    // change that did not happen.
    const fake = fakeClient({ rooms: { '!r:example.org': fakeRoom({ historyVisibility: 'shared' }) } })

    expect(await setHistoryChoice(fake.client, '!r:example.org', 'everything')).toBe(false)
    expect(fake.state).toEqual([])
  })

  it('does not return until this client can see the new rule', async () => {
    // Writing returns as soon as the server has it; the local room follows
    // only when the event comes back down the sync. Returning inside that
    // gap is what let an invitation read the old rule and hand over a past
    // somebody had just chosen to hold back.
    const fake = clientThatSettles('shared', 3)
    let settled = false

    const promise = setHistoryChoice(fake.client, '!r:example.org', 'from-join')
      .then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)

    await promise
    expect(roomHistoryChoice(fake.client.getRoom('!r:example.org')!)).toBe('from-join')
  })

  it('gives up rather than reporting a rule it cannot confirm', async () => {
    // The caller must not invite anybody on an unconfirmed rule, so this
    // has to fail loudly rather than return and let the invitation proceed.
    vi.useFakeTimers()
    const fake = fakeClient({ rooms: { '!r:example.org': fakeRoom({ historyVisibility: 'shared' }) } })

    const rejects = expect(setHistoryChoice(fake.client, '!r:example.org', 'from-join'))
      .rejects.toThrow(HISTORY_DID_NOT_SETTLE)
    await vi.advanceTimersByTimeAsync(10_000)
    await rejects
  })
})

describe('historyOptions', () => {
  it('describes an encrypted room on a verified device', async () => {
    const fake = fakeClient({
      rooms: { '!r:example.org': fakeRoom({ encrypted: true, historyVisibility: 'shared' }) },
    })

    expect(await historyOptions(fake.client, '!r:example.org', ALICE)).toEqual({
      choice: 'everything',
      mayChange: true,
      reach: 'past-and-future',
      blocker: null,
    })
  })

  it('reports the blocker when this device cannot hand keys over', async () => {
    const fake = fakeClient({
      verified: false,
      rooms: { '!r:example.org': fakeRoom({ encrypted: true }) },
    })

    expect((await historyOptions(fake.client, '!r:example.org', ALICE))?.blocker)
      .toBe('device-not-verified')
  })

  it('does not report a key blocker for a clear room, which has no keys', async () => {
    const fake = fakeClient({ verified: false, rooms: { '!r:example.org': fakeRoom() } })

    const options = await historyOptions(fake.client, '!r:example.org', ALICE)
    expect(options).toMatchObject({ reach: 'future-only', blocker: null })
  })

  it('passes on that this person may not change it', async () => {
    const fake = fakeClient({ rooms: { '!r:example.org': fakeRoom({ maySend: [] }) } })

    expect((await historyOptions(fake.client, '!r:example.org', ALICE))?.mayChange).toBe(false)
  })

  it('answers with nothing for a room this client does not have', async () => {
    expect(await historyOptions(fakeClient().client, '!gone:example.org', ALICE)).toBeNull()
  })
})
