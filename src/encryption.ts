import type { Room } from 'matrix-js-sdk'

/**
 * Whether a room's contents are end-to-end encrypted, and what that makes it.
 *
 * Matrix answers the first question with a single state event. There is no
 * middle setting and no way back: once `m.room.encryption` is in a room's
 * state, every message after it is encrypted, and removing the event does not
 * decrypt anything — it only confuses clients. So the decision is made once,
 * when the room is created, and read everywhere after.
 */

/** The only algorithm Matrix defines for rooms, and the only one Trapez writes. */
export const MEGOLM_ALGORITHM = 'm.megolm.v1.aes-sha2'

/** The state event that says a room is encrypted. */
export const ENCRYPTION_EVENT = 'm.room.encryption'

/**
 * Whether this room is end-to-end encrypted.
 *
 * The event's presence is the whole answer, whatever it says inside — which is
 * how the specification defines an encrypted room, and the only reading under
 * which the two callers agree. They want opposite kinds of caution: the
 * indicator must not promise confidentiality that is not there, and the search
 * must not report "no results" for a room it could not look inside. A room
 * declaring an algorithm nobody here knows satisfies both as "encrypted":
 * the reader sees a padlock and messages this device cannot open, which is
 * the truth, rather than a clear room full of text it never gets.
 */
export function isRoomEncrypted(room: Room): boolean {
  return Boolean(room.currentState.getStateEvents(ENCRYPTION_EVENT, ''))
}

/**
 * The initial state that creates a room already encrypted.
 *
 * At creation rather than afterwards, because a room switched on later keeps
 * whatever was said before the switch in plaintext on the server, for good.
 * There is no migration in that direction, only a line between two halves of
 * one room that nobody can see.
 */
export function encryptedInitialState(): {
  type: string
  state_key: string
  content: { algorithm: string }
} {
  return { type: ENCRYPTION_EVENT, state_key: '', content: { algorithm: MEGOLM_ALGORITHM } }
}

/**
 * How a room runs, in the terms the interface has to explain to somebody.
 *
 * Two independent facts — who may join, and whether the server can read it —
 * and this is the combination of them that is worth a name:
 *
 * - `open`: anybody on the server may join, and the server can read it. The
 *   everyday channel, where search, link previews and bots all work.
 * - `closed`: invitation only, and the server can still read it. A promise
 *   rather than arithmetic, and the interface has to say so.
 * - `confidential`: end-to-end encrypted. The server holds ciphertext.
 *
 * A fourth combination — encrypted *and* recorded by a member that joins to
 * archive — is in the plan and does not exist yet, so it has no name here.
 */
export type RoomMode = 'open' | 'closed' | 'confidential'

export function roomMode(room: { isPrivate?: boolean; encrypted?: boolean }): RoomMode {
  if (room.encrypted) return 'confidential'
  return room.isPrivate ? 'closed' : 'open'
}
