import { describe, expect, it } from 'vitest'
import type { Room } from 'matrix-js-sdk'
import {
  ENCRYPTION_EVENT,
  MEGOLM_ALGORITHM,
  encryptedInitialState,
  isRoomEncrypted,
  roomMode,
} from './encryption.js'
import { fakeRoom } from './test/fakes.js'

/** A room whose encryption event says something other than the usual. */
function roomWithAlgorithm(algorithm: unknown): Room {
  return {
    currentState: {
      getStateEvents: (type: string) =>
        type === ENCRYPTION_EVENT ? { getContent: () => ({ algorithm }) } : null,
    },
  } as unknown as Room
}

describe('isRoomEncrypted', () => {
  it('says so when the room carries an encryption event', () => {
    expect(isRoomEncrypted(fakeRoom({ encrypted: true }))).toBe(true)
  })

  it('says no when it does not', () => {
    expect(isRoomEncrypted(fakeRoom())).toBe(false)
  })

  it('counts an algorithm it has never heard of', () => {
    // The question is whether the server is holding ciphertext, and it is.
    // Answering "no" would put a lock on nothing in front of a reader who
    // cannot read the room either.
    expect(isRoomEncrypted(roomWithAlgorithm('m.something.else'))).toBe(true)
  })

  it('does not count an event with no algorithm in it', () => {
    expect(isRoomEncrypted(roomWithAlgorithm(''))).toBe(false)
    expect(isRoomEncrypted(roomWithAlgorithm(undefined))).toBe(false)
    expect(isRoomEncrypted(roomWithAlgorithm(42))).toBe(false)
  })
})

describe('encryptedInitialState', () => {
  it('is the Megolm event, at the empty state key', () => {
    expect(encryptedInitialState()).toEqual({
      type: 'm.room.encryption',
      state_key: '',
      content: { algorithm: MEGOLM_ALGORITHM },
    })
  })

  it('makes a room that reads back as encrypted', () => {
    // The two halves of this module have to agree: what creation writes is
    // what the indicator later reads.
    const written = encryptedInitialState()
    const room = roomWithAlgorithm(written.content.algorithm)
    expect(isRoomEncrypted(room)).toBe(true)
  })
})

describe('roomMode', () => {
  it('calls an encrypted room confidential, whoever may join', () => {
    expect(roomMode({ encrypted: true, isPrivate: true })).toBe('confidential')
    expect(roomMode({ encrypted: true, isPrivate: false })).toBe('confidential')
  })

  it('calls an invite-only room closed when it is not encrypted', () => {
    expect(roomMode({ encrypted: false, isPrivate: true })).toBe('closed')
  })

  it('calls everything else open', () => {
    expect(roomMode({ encrypted: false, isPrivate: false })).toBe('open')
    expect(roomMode({})).toBe('open')
  })
})
