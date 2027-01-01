import { EventType } from 'matrix-js-sdk'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import type { MatrixRoom } from './types.js'
import { isRoomEncrypted } from './encryption.js'
import { ARCHIVED_TAG, GROUP_DM_MARKER } from './tags.js'

/**
 * Rooms, and which of them are conversations.
 *
 * Matrix has no such thing as a direct message: a DM is an ordinary room that
 * the client has listed in its own `m.direct` account data. Nothing on the
 * server enforces it, so this bookkeeping is the whole of the distinction.
 */

/** Every room id that `m.direct` claims is a conversation. */
export function getDmRoomIds(client: MatrixClient): Set<string> {
  const data = directData(client)
  const ids = new Set<string>()
  for (const roomIds of Object.values(data)) {
    for (const rid of roomIds) ids.add(rid)
  }
  return ids
}

/** Which person each of those rooms is a conversation with. */
export function getDmPeerByRoom(client: MatrixClient): Record<string, string> {
  const data = directData(client)
  const map: Record<string, string> = {}
  for (const [userId, roomIds] of Object.entries(data)) {
    for (const rid of roomIds) map[rid] = userId
  }
  return map
}

function directData(client: MatrixClient): Record<string, string[]> {
  return (client.getAccountData(EventType.Direct)?.getContent() ?? {}) as Record<
    string,
    string[]
  >
}

/** An SDK room as the rest of the client wants to see it. */
export function mapRoom(room: Room): MatrixRoom {
  const joinRule = room.currentState
    .getStateEvents('m.room.join_rules', '')
    ?.getContent()?.join_rule as string | undefined
  return {
    roomId: room.roomId,
    name: room.name,
    topic: room.currentState
      .getStateEvents('m.room.topic', '')
      ?.getContent()?.topic as string | undefined,
    isSpace: room.isSpaceRoom(),
    memberCount: room.getJoinedMemberCount(),
    isPrivate: joinRule === 'invite',
    encrypted: isRoomEncrypted(room),
  }
}

/** The room list, sorted into the three places the sidebar shows. */
export interface SortedRooms {
  spaces: MatrixRoom[]
  channels: MatrixRoom[]
  conversations: MatrixRoom[]
}

/**
 * Whether a room listed in `m.direct` under this person's own ID is a note to
 * themselves: they are in it, and nobody else is or has been invited.
 *
 * `m.direct` alone is not enough. Any client may invite somebody into such a
 * room, and from then on what is written there is no longer for nobody else.
 */
export function isSelfRoom(room: Room): boolean {
  return room.getMyMembership() === 'join' && room.getInvitedAndJoinedMemberCount() === 1
}

/**
 * Every joined room, sorted into spaces, channels and conversations.
 *
 * Three rules decide where a room goes, and all three are this client's own:
 * `m.direct` names the one-to-one conversations, a `chat.trapez.group_dm`
 * state event marks the group ones, and a group one that has been given a
 * name has become a channel. Archived conversations are left out — that is
 * what archiving is for — while archived channels cannot exist, because
 * leaving a channel really leaves it.
 */
export function sortRooms(client: MatrixClient): SortedRooms {
  const myUserId = client.getUserId() ?? ''
  const dmIds = getDmRoomIds(client)
  const peerByRoom = getDmPeerByRoom(client)

  const joined = client.getRooms().filter((r) => r.getMyMembership() === 'join')

  const groupDmIds = new Set(
    joined
      .filter(
        (r) =>
          !!r.currentState.getStateEvents(GROUP_DM_MARKER, '') &&
          !r.currentState.getStateEvents('m.room.name', '')?.getContent()?.name,
      )
      .map((r) => r.roomId),
  )

  const visible = (r: Room) => !r.tags?.[ARCHIVED_TAG]

  return {
    spaces: joined.filter((r) => r.isSpaceRoom()).map(mapRoom),

    channels: joined
      .filter((r) => !r.isSpaceRoom() && !dmIds.has(r.roomId) && !groupDmIds.has(r.roomId))
      .map(mapRoom),

    conversations: [
      ...joined
        .filter((r) => dmIds.has(r.roomId) && visible(r))
        .map((r) => ({
          ...mapRoom(r),
          dmPeerUserId: peerByRoom[r.roomId],
          ...(peerByRoom[r.roomId] === myUserId && isSelfRoom(r) ? { isSelf: true } : {}),
        })),
      ...joined
        .filter((r) => groupDmIds.has(r.roomId) && visible(r))
        .map((r) => ({ ...mapRoom(r), name: groupDmName(r, myUserId), isGroupDm: true })),
    ],
  }
}

/**
 * What to call a group conversation.
 *
 * It has no name of its own — giving it one is what turns it into a channel —
 * so it is called after the people in it, sorted so that the same group reads
 * the same way for everybody. A room whose members have not arrived yet falls
 * back to whatever the SDK made of it.
 */
function groupDmName(room: Room, myUserId: string): string {
  const peers = room
    .getJoinedMembers()
    .filter((m) => m.userId !== myUserId)
    .sort((a, b) => a.name.localeCompare(b.name))
  return peers.map((m) => m.name).join(', ') || room.name
}
