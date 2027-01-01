import { EventType, Preset, Visibility } from 'matrix-js-sdk'
import type { MatrixClient } from 'matrix-js-sdk'
import { encryptedInitialState } from './encryption.js'
import { normalizeUserId, serverOf } from './ids.js'
import { isSelfRoom } from './rooms.js'
import { ARCHIVED_TAG, GROUP_DM_MARKER } from './tags.js'

/**
 * Conversations: one to one, and in groups.
 *
 * Matrix has neither. A one-to-one conversation is a private room that both
 * sides have listed in their own `m.direct` account data; a group conversation
 * is a private room this client marks with a state event of its own,
 * `chat.trapez.group_dm`. Both conventions are the client's, which is why all
 * of this lives here rather than being asked of the server.
 *
 * All three ways of starting one encrypt unless told not to. The default is
 * the safe direction: forgetting the option gives a conversation the server
 * cannot read, and leaving it readable has to be written down.
 */

/** Whether a new conversation is end-to-end encrypted. Defaults to yes. */
export interface ConversationOptions {
  encrypted?: boolean
}

function conversationState({ encrypted = true }: ConversationOptions = {}) {
  return encrypted ? [encryptedInitialState()] : []
}



function directData(client: MatrixClient): Record<string, string[]> {
  return (client.getAccountData(EventType.Direct)?.getContent() ?? {}) as Record<
    string,
    string[]
  >
}

/**
 * Opens the conversation with somebody, starting it if there is none.
 *
 * Starting a second conversation with the same person would split the history
 * in two, so an existing one is reused — including one that has been put out
 * of sight, which is brought back rather than replaced. Returns the room.
 */
export async function openOrCreateDm(
  client: MatrixClient,
  myUserId: string,
  userInput: string,
  options: ConversationOptions = {},
): Promise<string> {
  const targetUserId = normalizeUserId(userInput, serverOf(myUserId))
  if (targetUserId === myUserId) return openOrCreateSelfRoom(client, myUserId, options)
  const direct = directData(client)
  const existing = direct[targetUserId]

  if (existing?.length) {
    // The most recent, if several have accumulated: older ones are history
    // that is still reachable, not the conversation to continue in.
    const roomId = existing[existing.length - 1]
    const room = client.getRoom(roomId)

    if (room?.getMyMembership() === 'join') {
      if (room.tags?.[ARCHIVED_TAG]) {
        await client.deleteRoomTag(roomId, ARCHIVED_TAG)
      }
      return roomId
    }

    if (room?.getMyMembership() === 'leave') {
      // Should not happen now that hiding replaced leaving, but an account
      // that predates that still carries such entries. Clearing it here keeps
      // a dead room from being reopened for ever.
      const cleaned = existing.filter((id) => id !== roomId)
      await client.setAccountData(EventType.Direct, {
        ...direct,
        ...(cleaned.length ? { [targetUserId]: cleaned } : {}),
      })
    }
  }

  const { room_id: roomId } = await client.createRoom({
    invite: [targetUserId],
    is_direct: true,
    preset: Preset.TrustedPrivateChat,
    visibility: Visibility.Private,
    initial_state: conversationState(options),
  })

  await client.setAccountData(EventType.Direct, { ...direct, [targetUserId]: [roomId] })
  return roomId
}

/**
 * Opens the conversation a person has with nobody but themselves, starting it
 * if there is none. Returns the room.
 *
 * It is listed in `m.direct` under their own ID, which is how Element records
 * the same thing, so either client finds the other's. A room somebody else
 * has got into is passed over: see `isSelfRoom`.
 *
 * Nobody is invited. The homeserver refuses an invitation to somebody who is
 * already in the room, which is what `openOrCreateDm` would have sent.
 */
export async function openOrCreateSelfRoom(
  client: MatrixClient,
  myUserId: string,
  options: ConversationOptions = {},
): Promise<string> {
  const direct = directData(client)
  const existing = direct[myUserId] ?? []

  for (const roomId of [...existing].reverse()) {
    const room = client.getRoom(roomId)
    if (!room || !isSelfRoom(room)) continue
    if (room.tags?.[ARCHIVED_TAG]) await client.deleteRoomTag(roomId, ARCHIVED_TAG)
    return roomId
  }

  const { room_id: roomId } = await client.createRoom({
    preset: Preset.PrivateChat,
    visibility: Visibility.Private,
    initial_state: conversationState(options),
  })
  await client.setAccountData(EventType.Direct, { ...direct, [myUserId]: [...existing, roomId] })
  return roomId
}

/**
 * Opens the conversation with exactly this group of people, starting it if
 * there is none.
 *
 * "Exactly" is the point: a group of four is not the group of three it grew
 * from, and messages said to one are not for the other. An existing room is
 * reused only when its members are the same set, archived ones included —
 * which is why leaving a group conversation hides it instead, keeping the
 * member list that makes it findable.
 */
export async function openOrCreateGroupDm(
  client: MatrixClient,
  myUserId: string,
  userInputs: string[],
  options: ConversationOptions = {},
): Promise<string> {
  const serverName = serverOf(myUserId)
  const targetIds = userInputs
    .map((u) => u.trim())
    .filter(Boolean)
    .map((u) => normalizeUserId(u, serverName))
  const wanted = new Set([myUserId, ...targetIds])

  for (const room of client.getRooms()) {
    const isMarked = !!room.currentState.getStateEvents(GROUP_DM_MARKER, '')
    const hasName = !!room.currentState.getStateEvents('m.room.name', '')?.getContent()?.name
    // A named one has been converted into an ordinary channel and is no
    // longer a conversation to come back to.
    if (!isMarked || hasName) continue

    const members = new Set(
      room
        .getMembers()
        .filter((m) => m.membership === 'join' || m.membership === 'invite' || m.membership === 'leave')
        .map((m) => m.userId),
    )
    const sameGroup =
      members.size === wanted.size && [...wanted].every((id) => members.has(id))
    if (!sameGroup) continue

    if (room.getMyMembership() === 'leave') await client.joinRoom(room.roomId)
    if (room.tags?.[ARCHIVED_TAG]) await client.deleteRoomTag(room.roomId, ARCHIVED_TAG)
    return room.roomId
  }

  const { room_id: roomId } = await client.createRoom({
    invite: targetIds,
    preset: Preset.TrustedPrivateChat,
    visibility: Visibility.Private,
    initial_state: [
      { type: GROUP_DM_MARKER, state_key: '', content: {} },
      ...conversationState(options),
    ],
  } as never)
  return roomId
}

/**
 * Adds somebody to a group conversation by starting a new one.
 *
 * Deliberately not an invitation into the existing room. Inviting would either
 * hand the newcomer everything said before they arrived, or leave them staring
 * at a conversation they cannot read. A new room with everyone in it keeps the
 * old one intact for the people who were there, and starts the newcomer level
 * with it.
 */
export async function addToGroupDm(
  client: MatrixClient,
  myUserId: string,
  roomId: string,
  userInput: string,
  options: ConversationOptions = {},
): Promise<string | null> {
  const room = client.getRoom(roomId)
  if (!room) return null

  const newUserId = normalizeUserId(userInput, serverOf(myUserId))
  const peers = room
    .getJoinedMembers()
    .map((m) => m.userId)
    .filter((id) => id !== myUserId)

  const { room_id: newRoomId } = await client.createRoom({
    invite: [...peers, newUserId],
    preset: Preset.TrustedPrivateChat,
    visibility: Visibility.Private,
    initial_state: [
      { type: GROUP_DM_MARKER, state_key: '', content: {} },
      ...conversationState(options),
    ],
  } as never)
  return newRoomId
}

/**
 * Gives a group conversation a name, which turns it into a channel.
 *
 * Nothing else changes: the marker stays. Having a name is what the room list
 * reads as "this is a channel now", and it is also what stops the room being
 * offered again as the conversation with those people.
 */
export async function nameGroupDm(
  client: MatrixClient,
  roomId: string,
  name: string,
): Promise<void> {
  await client.setRoomName(roomId, name)
}
