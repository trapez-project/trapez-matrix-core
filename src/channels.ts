import { Preset, Visibility } from 'matrix-js-sdk'
import type { MatrixClient } from 'matrix-js-sdk'
import type { PublicRoom } from './types.js'
import { encryptedInitialState } from './encryption.js'
import { getDmRoomIds } from './rooms.js'
import { GROUP_DM_MARKER } from './tags.js'

/**
 * Making channels and finding them.
 */

/**
 * A room alias derived from a channel's name.
 *
 * Aliases are the human-readable `#name:server` form, and Synapse requires
 * them to be unique on the server — which is useful rather than annoying: a
 * second channel called "general" is refused by the API rather than quietly
 * created beside the first.
 */
export function aliasFromName(name: string): string {
  const alias = name
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
  // A name of nothing but punctuation leaves hyphens and underscores behind,
  // and `#-:server` is an alias in the technical sense only: it says nothing,
  // and it is taken, so the next such channel cannot be created at all.
  return /[a-z0-9]/.test(alias) ? alias : ''
}

export interface NewChannel {
  name: string
  topic?: string
  isPublic: boolean
  /** Whether other Matrix servers may take part. Cannot be changed later. */
  federate: boolean
  /**
   * Whether the homeserver is kept out of the contents. Cannot be changed
   * later either, and has no default on purpose: whoever creates a channel
   * has been asked, and a library that guessed here would be deciding
   * something it cannot see the room for.
   */
  encrypted: boolean
}

/** Creates a channel and returns its room id. */
export async function createChannel(
  client: MatrixClient,
  { name, topic, isPublic, federate, encrypted }: NewChannel,
): Promise<string> {
  const aliasName = aliasFromName(name)
  const { room_id: roomId } = await client.createRoom({
    name,
    // A name of nothing but punctuation leaves no alias at all, which is
    // better than asking the server to create `#:server`.
    ...(aliasName ? { room_alias_name: aliasName } : {}),
    topic: topic || undefined,
    visibility: isPublic ? Visibility.Public : Visibility.Private,
    preset: isPublic ? Preset.PublicChat : Preset.PrivateChat,
    creation_content: { 'm.federate': federate },
    ...(encrypted ? { initial_state: [encryptedInitialState()] } : {}),
  })

  if (isPublic) {
    try {
      await client.setRoomDirectoryVisibility(roomId, Visibility.Public)
    } catch (err) {
      // Some servers only let an administrator publish to the directory. The
      // channel exists and works either way; it is simply not browsable.
      console.warn(
        '[createChannel] could not publish to the room directory (the server may require an admin):',
        err,
      )
    }
  }

  return roomId
}

/**
 * What the browse list should show.
 *
 * Two sources, because the server's public directory is not the whole story:
 * a private channel the user is already in belongs in this list too, or it
 * would be invisible to the person who created it.
 */
export async function listPublicRooms(client: MatrixClient): Promise<PublicRoom[]> {
  const dmIds = getDmRoomIds(client)
  const joinedIds = new Set(
    client.getRooms().filter((r) => r.getMyMembership() === 'join').map((r) => r.roomId),
  )

  const directory = await client.publicRooms()
  const fromDirectory = new Set<string>()
  const rooms: PublicRoom[] = (directory.chunk ?? []).map((r) => {
    fromDirectory.add(r.room_id)
    return {
      roomId: r.room_id,
      name: r.name ?? r.canonical_alias ?? r.room_id,
      topic: r.topic,
      memberCount: r.num_joined_members,
      alias: r.canonical_alias,
      alreadyJoined: joinedIds.has(r.room_id),
    }
  })

  for (const room of client.getRooms()) {
    const hasGroupDmMarker = !!room.currentState.getStateEvents(GROUP_DM_MARKER, '')
    const hasExplicitName = !!room.currentState
      .getStateEvents('m.room.name', '')
      ?.getContent()?.name
    // A group conversation is a private conversation, not a channel anybody
    // should browse to — unless it has been converted, which is exactly what
    // giving it a name means.
    const isUnconvertedGroupDm = hasGroupDmMarker && !hasExplicitName

    if (
      room.isSpaceRoom() ||
      dmIds.has(room.roomId) ||
      fromDirectory.has(room.roomId) ||
      isUnconvertedGroupDm
    ) continue

    const joinRule = room.currentState
      .getStateEvents('m.room.join_rules', '')
      ?.getContent()?.join_rule as string | undefined

    rooms.push({
      roomId: room.roomId,
      name: room.name || room.roomId,
      topic: room.currentState
        .getStateEvents('m.room.topic', '')
        ?.getContent()?.topic as string | undefined,
      memberCount: room.getJoinedMemberCount(),
      alias: undefined,
      alreadyJoined: true,
      isPrivate: joinRule === 'invite',
    })
  }

  return rooms
}
