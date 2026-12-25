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
 * Any algorithm counts, not only the one above. What the question is really
 * asking is whether the homeserver is holding ciphertext, and a room using an
 * algorithm this client has never heard of is still a room the server cannot
 * read — the honest answer is "yes, and you may not be able to read it
 * either", never "no".
 */
export function isRoomEncrypted(room: Room): boolean {
  const content = room.currentState.getStateEvents(ENCRYPTION_EVENT, '')?.getContent()
  return typeof content?.algorithm === 'string' && content.algorithm.length > 0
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
