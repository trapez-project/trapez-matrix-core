import type { MatrixClient, Room } from 'matrix-js-sdk'
import { isRoomEncrypted } from './encryption.js'

/**
 * How much of a channel's past a newcomer is given.
 *
 * Matrix answers this with one state event, `m.room.history_visibility`, and
 * the answer is a property of the room rather than of an invitation. That
 * distinction is the whole difficulty here, and the reason the rest of this
 * file is longer than it looks like it should be.
 */

/** The state event that says how far back a newcomer may read. */
export const HISTORY_VISIBILITY_EVENT = 'm.room.history_visibility'

/**
 * The two answers Trapez offers when somebody is invited.
 *
 * Matrix has four values. Two of them are not offered:
 *
 * - `world_readable` would let anybody read the room without joining it,
 *   which is a different decision from this one and a far larger one.
 * - `invited` sits between the two below: the newcomer reads from the moment
 *   they were *invited*. It is offered by some clients and is not offered
 *   here, because "from now on" that quietly includes everything said while
 *   an invitation sat unanswered for a week is not what the words say. It
 *   also means the keys go to a device that has not accepted anything yet.
 */
export type HistoryChoice =
  /** Everything that was ever said in the room. Matrix calls this `shared`. */
  | 'everything'
  /** Only what is said once they are in. Matrix calls this `joined`. */
  | 'from-join'

const VISIBILITY_FOR: Record<HistoryChoice, string> = {
  everything: 'shared',
  'from-join': 'joined',
}

/**
 * What the room does today.
 *
 * `shared` when the event is missing or holds something unknown, because that
 * is what the specification says a server must assume — and assuming the
 * open answer is also the honest way round for an interface: it must not
 * show a closed padlock it has not actually been given.
 */
export function roomHistoryChoice(room: Room): HistoryChoice {
  const content = room.currentState.getStateEvents(HISTORY_VISIBILITY_EVENT, '')?.getContent()
  const value = (content as { history_visibility?: unknown } | undefined)?.history_visibility
  return value === 'joined' || value === 'invited' ? 'from-join' : 'everything'
}

/**
 * Whether this person may change it at all.
 *
 * Inviting somebody needs no particular standing in a room; changing its
 * state usually does. So the ordinary member who may invite a colleague
 * frequently may not touch this, and an interface that offers them the
 * choice anyway is writing a cheque the server will bounce.
 */
export function mayChooseHistory(room: Room, userId: string): boolean {
  return room.currentState.maySendStateEvent(HISTORY_VISIBILITY_EVENT, userId)
}

/**
 * How far a choice made at this moment reaches.
 *
 * This is the part that is easy to get wrong, and getting it wrong means an
 * interface that promises something Matrix will not do.
 *
 * The specification is explicit: the rule is applied *when an event is sent*,
 * against the state of the room at that point in the graph. "This means
 * clients cannot retrospectively choose to show or hide history to new users
 * if the setting at that time was more restrictive." So switching a room to
 * `joined` and then inviting somebody does **not** take the existing backlog
 * away from them: every message sent while the room said `shared` stays
 * theirs to read the moment they join.
 *
 * In an encrypted room it comes out the other way round, because the server
 * is no longer the thing deciding. It still hands over the old ciphertext —
 * but ciphertext is all it has. What makes those messages readable is the
 * keys, and the keys are sent by the inviting client, which looks at this
 * same setting to decide whether to send them. There the choice is real, and
 * it reaches backwards as well as forwards.
 *
 * Hence: offer the choice where it means something, and say plainly what is
 * true where it does not. See `doc/encryption.md`.
 */
export type HistoryReach =
  /** Encrypted: the choice decides what the newcomer can read of the past. */
  | 'past-and-future'
  /** Not encrypted: the past is already decided; only what follows obeys. */
  | 'future-only'

export function historyReach(room: Room): HistoryReach {
  return isRoomEncrypted(room) ? 'past-and-future' : 'future-only'
}

/**
 * Why the past cannot be handed over, if it cannot.
 *
 * Only one reason so far, and it is a quiet one: a device that its owner's
 * own cross-signing identity does not vouch for will not build a key bundle.
 * The engine declines in a log line and the invitation otherwise succeeds,
 * so without this check somebody would choose "everything", be told the
 * invitation was sent, and the newcomer would find a wall of messages they
 * cannot open with no indication why.
 */
export type HistoryBlocker = 'device-not-verified'

/** Whether this device is in a position to hand over the keys it holds. */
export async function canHandOverPastKeys(client: MatrixClient): Promise<boolean> {
  const crypto = client.getCrypto()
  const userId = client.getUserId()
  if (!crypto || !userId) return false

  const status = await crypto.getUserVerificationStatus(userId)
  return status.isCrossSigningVerified()
}

/** Everything the invitation screen needs in order to ask the question well. */
export interface HistoryOptions {
  /** What the room does today. */
  choice: HistoryChoice
  /** Whether this person may change that. */
  mayChange: boolean
  /** How far a choice made now reaches. */
  reach: HistoryReach
  /** What stands in the way of handing over the past, if anything. */
  blocker: HistoryBlocker | null
}

/** Reads the four of them for one room. */
export async function historyOptions(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<HistoryOptions | null> {
  const room = client.getRoom(roomId)
  if (!room) return null

  const reach = historyReach(room)
  const blocker =
    reach === 'past-and-future' && !(await canHandOverPastKeys(client))
      ? 'device-not-verified'
      : null

  return { choice: roomHistoryChoice(room), mayChange: mayChooseHistory(room, userId), reach, blocker }
}

/** How long to wait for a written rule to come back down the sync. */
const SETTLE_ATTEMPTS = 60
const SETTLE_INTERVAL_MS = 100

export const HISTORY_DID_NOT_SETTLE =
  'This channel did not take the new rule about its past in time, so nobody was invited. Try again in a moment.'

/**
 * Waits until this client's own copy of the room agrees with what was written.
 *
 * Writing the state returns as soon as the *server* has it. The local room
 * does not know until the event comes back down the sync, and in between
 * `client.getRoom(roomId)` still answers with the old rule.
 *
 * That gap is not cosmetic, it is the whole promise. `client.invite` reads
 * exactly this local copy to decide whether to hand the newcomer the keys to
 * everything said before them. Invite inside the gap after choosing to hold
 * the past back, and the keys go anyway: the dialogue says the past was
 * withheld, the newcomer reads all of it, and nothing anywhere reports a
 * problem. That is worse than not offering the choice.
 *
 * So this waits, and gives up rather than guessing. A caller that cannot
 * confirm the rule must not invite anybody.
 */
async function waitForHistoryChoice(
  client: MatrixClient,
  roomId: string,
  choice: HistoryChoice,
): Promise<void> {
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt++) {
    const room = client.getRoom(roomId)
    if (room && roomHistoryChoice(room) === choice) return
    await new Promise((resolve) => setTimeout(resolve, SETTLE_INTERVAL_MS))
  }
  throw new Error(HISTORY_DID_NOT_SETTLE)
}

/**
 * Writes the choice into the room, if it is not already what it says, and
 * waits until this client can see that it took.
 *
 * Returns whether anything was written. Writing it again when it has not
 * changed would put a line in everybody's timeline saying the rule changed,
 * on an occasion when it did not — the kind of small lie that makes a room's
 * history worth less than it should be.
 */
export async function setHistoryChoice(
  client: MatrixClient,
  roomId: string,
  choice: HistoryChoice,
): Promise<boolean> {
  const room = client.getRoom(roomId)
  if (room && roomHistoryChoice(room) === choice) return false

  await client.sendStateEvent(roomId, HISTORY_VISIBILITY_EVENT as never, {
    history_visibility: VISIBILITY_FOR[choice],
  } as never, '')
  await waitForHistoryChoice(client, roomId, choice)
  return true
}
