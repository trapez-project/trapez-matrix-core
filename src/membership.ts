import { EventType } from 'matrix-js-sdk'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import { normalizeUserId } from './ids.js'
import { ARCHIVED_TAG, GROUP_DM_MARKER } from './tags.js'

/**
 * Joining, leaving and inviting.
 */

/** Invites somebody, by whatever form of their name was typed. */
export async function inviteToRoom(
  client: MatrixClient,
  roomId: string,
  userInput: string,
  serverName: string,
): Promise<void> {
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
