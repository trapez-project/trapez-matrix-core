import { EventType } from 'matrix-js-sdk'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import { normalizeUserId } from './ids.js'
import { setHistoryChoice } from './history.js'
import type { HistoryChoice } from './history.js'
import { ARCHIVED_TAG, GROUP_DM_MARKER } from './tags.js'

/**
 * Joining, leaving and inviting.
 */

/**
 * Invites somebody, by whatever form of their name was typed.
 *
 * The optional choice says how much of the room's past they are given, and
 * the order here is the whole of why it is one function rather than two
 * calls the caller makes in a row. `client.invite` reads the room's
 * `m.room.history_visibility` *as it stands at that moment* to decide whether
 * to send the newcomer a bundle of the keys to what was said before they
 * arrived. Set it afterwards and the keys have already gone, or already not
 * gone, under the old answer — and in an encrypted room those keys are the
 * entire difference between the two choices. So: state first, invitation
 * second, always.
 *
 * If the state cannot be written this throws without inviting anybody.
 * Sending the invitation anyway would mean handing over the past when
 * somebody asked for it to be held back, which is the one outcome here that
 * cannot be taken back afterwards.
 */
export async function inviteToRoom(
  client: MatrixClient,
  roomId: string,
  userInput: string,
  serverName: string,
  history?: HistoryChoice,
): Promise<void> {
  if (history) await setHistoryChoice(client, roomId, history)
  await client.invite(roomId, normalizeUserId(userInput, serverName))
}

/**
 * Leaving a channel, or putting a conversation out of sight.
 *
 * A conversation is archived rather than left. Leaving a one-to-one room
 * destroys the thread of it: rejoining is not possible without a fresh
 * invitation, and the history goes with it. Hiding it keeps both, and starting
 * the conversation again simply brings it back. For a group conversation it
 * matters twice over, because the archived room still holds the member list
 * that lets the same group be found again rather than duplicated.
 *
 * Returns what it did, so the caller can say so.
 */
export async function leaveOrArchive(
  client: MatrixClient,
  roomId: string,
): Promise<'archived' | 'left' | 'unknown-room'> {
  const room = client.getRoom(roomId)
  if (!room) return 'unknown-room'

  const direct = (client.getAccountData(EventType.Direct)?.getContent() ?? {}) as Record<
    string,
    string[]
  >
  const isGroupDm = !!room.currentState.getStateEvents(GROUP_DM_MARKER, '')
  const isOneToOneDm =
    !isGroupDm && Object.values(direct).some((ids) => ids.includes(roomId))

  if (isOneToOneDm || isGroupDm) {
    await client.setRoomTag(roomId, ARCHIVED_TAG, {})
    return 'archived'
  }

  await client.leave(roomId)
  return 'left'
}

/**
 * Waits until the client's own store knows about this room.
 *
 * The SDK announces a new invitation before it files the room away. In its
 * sync handler `room.recalculate()` emits the membership change and only the
 * *next* line calls `store.storeRoom(room)`, so a listener that joins straight
 * away reaches `client.joinRoom` while `client.getRoom(roomId)` is still null.
 *
 * That lookup is not idle curiosity on the SDK's part: it is how `joinRoom`
 * works out who invited us, and knowing that is what makes it ask the inviter's
 * client for the bundle of keys to everything said before we arrived. With
 * nobody to ask it skips the step. The invitation succeeds, nothing is logged
 * as wrong, and the newcomer lands in a channel full of messages they cannot
 * read — the precise failure that choosing "everything that was said before
 * them" is supposed to prevent.
 *
 * Yielding is enough, since the store is filled on the very next line. The
 * loop is there so this does not quietly depend on that staying true.
 */
async function waitForRoomInStore(client: MatrixClient, roomId: string): Promise<void> {
  for (let attempt = 0; attempt < 20 && !client.getRoom(roomId); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 0 : 25))
  }
}

/**
 * Accepts an invitation.
 *
 * An invitation marked `is_direct` has to be recorded in `m.direct` on the way
 * in, or the room arrives as a nameless channel: the server does not remember
 * that it was meant to be a conversation, only the invitation said so.
 */
export async function acceptInvite(
  client: MatrixClient,
  roomId: string,
  { isDirect, inviterId }: { isDirect?: boolean; inviterId?: string } = {},
): Promise<void> {
  await waitForRoomInStore(client, roomId)
  await client.joinRoom(roomId)
  if (!isDirect || !inviterId) return

  const direct = (client.getAccountData(EventType.Direct)?.getContent() ?? {}) as Record<
    string,
    string[]
  >
  await client.setAccountData(EventType.Direct, {
    ...direct,
    [inviterId]: [...(direct[inviterId] ?? []), roomId],
  })
}

/** An invitation this user has not answered yet. */
export interface PendingInvite {
  roomId: string
  roomName: string
  inviterId: string
  /** Whether the invitation asks for a conversation rather than a channel. */
  isDirect: boolean
  /** Whether it comes from another homeserver. */
  isFederated: boolean
}

/** What a single pending invitation says, read from the room's own state. */
export function describeInvite(room: Room, myUserId: string): PendingInvite {
  const me = room.getMember(myUserId)
  const inviterId = me?.events?.member?.getSender() ?? ''
  const myServer = myUserId.split(':').slice(1).join(':')
  const inviterServer = inviterId.split(':').slice(1).join(':')

  return {
    roomId: room.roomId,
    roomName: room.name || room.roomId,
    inviterId,
    isDirect: me?.events?.member?.getContent()?.is_direct === true,
    isFederated: inviterServer !== myServer,
  }
}
