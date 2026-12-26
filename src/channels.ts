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

/**
 * What became of asking for a channel to be listed in the server's directory —
 * the list that Browse Channels shows to everybody who is not in it yet.
 *
 * - `listed`: anybody on the server can find it now.
 * - `not-allowed`: the server said no. Synapse says no to everybody unless
 *   its administrator has allowed it in `room_list_publication_rules`: no
 *   rules at all means nothing may be listed, and an explicit `deny` means
 *   the same on purpose. Nothing the person can change.
 * - `failed`: anything else. The channel is fine; asking again may work.
 */
export type DirectoryListing = 'listed' | 'not-allowed' | 'failed'

export interface CreatedChannel {
  roomId: string
  /**
   * For a public channel, what became of listing it; `null` for a private
   * one, which is never offered to the directory.
   */
  listing: DirectoryListing | null
  /**
   * Whether anybody on the server may join it now. `false` for a channel
   * asked for public that the server would not list: see `createChannel`.
   */
  isPublic: boolean
}

function isRefusal(err: unknown): boolean {
  const e = err as { httpStatus?: unknown; errcode?: unknown } | null
  // Synapse refuses a listing with a 403 whose code is `M_UNKNOWN`, not
  // `M_FORBIDDEN`: the status is the part that can be relied on.
  return e?.httpStatus === 403 || e?.errcode === 'M_FORBIDDEN'
}

/**
 * Asks for a channel to be listed in the server's directory.
 *
 * Never throws: the channel exists and works whatever the answer, and a
 * refusal is information for the person, not an error for the code.
 */
export async function listInDirectory(
  client: MatrixClient,
  roomId: string,
): Promise<DirectoryListing> {
  try {
    await client.setRoomDirectoryVisibility(roomId, Visibility.Public)
    return 'listed'
  } catch (err) {
    return isRefusal(err) ? 'not-allowed' : 'failed'
  }
}

/**
 * What `listOrClose` answers. Unlike `CreatedChannel` it always has a
 * listing, because it is only ever asked about a public channel.
 */
export interface ListedOrClosed {
  listing: DirectoryListing
  isPublic: boolean
}

/** Makes a channel invite-only. Says whether the server agreed. */
async function closeToInvites(client: MatrixClient, roomId: string): Promise<boolean> {
  try {
    await client.sendStateEvent(roomId, 'm.room.join_rules' as never, { join_rule: 'invite' } as never, '')
    return true
  } catch {
    return false
  }
}

/**
 * Lists a public channel, or makes it invite-only when the server will not
 * list it. This is the rule `createChannel` follows, explained there. It is
 * exported for asking again after a listing that `failed`, so that a second
 * try which is refused does not leave behind the hidden channel the first
 * one avoided.
 *
 * Not for a channel that has been public for a while: closing one that
 * people already joined through its address would change it under them.
 * Use `listInDirectory` for those.
 */
export async function listOrClose(
  client: MatrixClient,
  roomId: string,
): Promise<ListedOrClosed> {
  const listing = await listInDirectory(client, roomId)
  if (listing !== 'not-allowed') return { listing, isPublic: true }

  // Should even this be refused, the channel stays as it is and says so:
  // `isPublic` is what the room is, not what was hoped for.
  return { listing, isPublic: !(await closeToInvites(client, roomId)) }
}

/**
 * Creates a channel, and says whether it could be listed.
 *
 * **A public channel nobody can find is not created.** When the server
 * refuses to list a channel asked for public, the channel is made
 * invite-only at once. The product's rule: a public channel
 * is one everybody on the server can see, and a secret one is one you need an
 * invitation for — everybody understands both. A channel anybody may join
 * but nobody can find is neither: it is a hidden channel, and nobody asked
 * for one. The person is told (`listing: 'not-allowed'`, `isPublic: false`).
 *
 * Only a refusal does this. A listing that `failed` — the network, a server
 * error — may succeed when asked again, and a passing fault is no reason to
 * change what a channel is.
 *
 * **Why the listing is reported and not just logged.** Until it was, a
 * refusal went to the console and nowhere else. On the test instance a
 * public channel was created on a laptop, listed for its creator — Browse
 * Channels also shows channels the user is in — and invisible from the
 * phone of the next person, with nothing on either screen to say why. A
 * homeserver working exactly as configured looked like a broken client.
 */
export async function createChannel(
  client: MatrixClient,
  { name, topic, isPublic, federate, encrypted }: NewChannel,
): Promise<CreatedChannel> {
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

  if (!isPublic) return { roomId, listing: null, isPublic: false }

  // Asked for separately: newer Synapse does not put a room in the directory
  // just because it was created public, and when publishing is not allowed
  // it creates the room anyway and says nothing.
  return { roomId, ...(await listOrClose(client, roomId)) }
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
    // Open to anybody, and still not in the directory: whoever is not in it
    // cannot find it. Said so, because otherwise the person who made it sees
    // it here and has no way to know that nobody else does.
    const unlisted = joinRule === 'public'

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
      ...(unlisted
        ? {
            unlisted: true,
            // Synapse's own test: could this person change the channel's
            // address? A server administrator may as well, which this cannot
            // see; the server's answer settles that case.
            canList: room.currentState.maySendStateEvent(
              'm.room.canonical_alias',
              client.getUserId() ?? '',
            ),
          }
        : {}),
    })
  }

  return rooms
}
