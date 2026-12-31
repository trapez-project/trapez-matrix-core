import { ClientEvent, createClient, MatrixEventEvent, RoomEvent, SyncState } from 'matrix-js-sdk'
import type { ICreateClientOpts, MatrixClient, MatrixEvent, Room } from 'matrix-js-sdk'
import { acceptInvite, describeInvite, type PendingInvite } from './membership.js'
import type { Session } from './session.js'
import { ARCHIVED_TAG } from './tags.js'

/**
 * Starting a client and answering what the server pushes at it.
 *
 * The decisions live here — when a hidden conversation comes back, which
 * invitations are joined without asking — and the React side only hears
 * about them. That is the split the archivar needs: it runs the same
 * handlers in Node and does something else with them.
 */

export { ARCHIVED_TAG } from './tags.js'

/**
 * Whether a message should bring a hidden conversation back into the list.
 *
 * Archiving is Trapez's answer to "I don't want this in my sidebar" that
 * doesn't lose the history: the room is tagged, not left. But a tag the
 * other person cannot see must not swallow what they say next, so their
 * next message unhides it. Our own messages do not — hiding a conversation
 * and then writing in it from another client should not undo the hiding —
 * and neither do edits and reactions, which carry a relation and would
 * otherwise resurrect a conversation nobody said anything new in.
 */
export function shouldUnarchive(
  event: MatrixEvent,
  room: Room,
  myUserId: string,
): boolean {
  return (
    event.getType() === 'm.room.message' &&
    !event.getContent()?.['m.relates_to']?.rel_type &&
    event.getSender() !== myUserId &&
    Boolean(room.tags?.[ARCHIVED_TAG])
  )
}

/** What the caller wants to hear about. */
export interface SessionEvents {
  /** A sync has landed: the room list is worth reading again. */
  synced: () => void
  /** Somebody's presence changed. */
  presence: (userId: string, presence: string) => void
  /** Something happened in this room. */
  roomActivity: (roomId: string) => void
  /**
   * An invitation from another homeserver, for the user to answer.
   *
   * Not joined for them: joining a room on a stranger's server publishes
   * this user's presence there, and that is their decision to make.
   */
  federatedInvite: (invite: PendingInvite) => void
  /**
   * An invitation from this homeserver, already accepted — being added to a
   * channel by a colleague is not a decision worth interrupting anyone for.
   */
  invitationAccepted: (roomId: string) => void
  /** An invitation that could not be joined. */
  invitationFailed?: (roomId: string, error: unknown) => void
}

/**
 * Where the client keeps what it already knows.
 *
 * Handed in, never reached for — the same rule the session store follows, and
 * for the same reason: this module runs in Node for the archivar, where
 * IndexedDB does not exist. Leaving it out is legal and gives the SDK's
 * in-memory default, which forgets everything when the process ends.
 */
export interface SessionOptions {
  /**
   * The sync store. Without one, every start is a fresh initial sync: the
   * client asks the server for the world again and shows nothing until it
   * arrives.
   *
   * There is deliberately no crypto store beside it. In matrix-js-sdk 45 the
   * `cryptoStore` option exists only to migrate a device off the retired
   * crypto implementation; Rust crypto opens its own IndexedDB database when
   * `initRustCrypto` runs. Trapez has never shipped the old implementation,
   * so there is nothing to migrate, and an option that looked like it
   * configured encryption while configuring nothing would be worse than none.
   */
  store?: ICreateClientOpts['store']
  /**
   * Run once the client exists and before it starts syncing.
   *
   * There is exactly one thing that has to happen in that gap, and it is why
   * this hook exists: encryption. `initRustCrypto` has to run before the first
   * sync, so that events are decrypted as they land rather than being patched
   * up afterwards — and it cannot run earlier, because it needs the client.
   *
   * A hook rather than a crypto flag, because starting encryption is the
   * consumer's business. The browser client has a WASM engine and a database;
   * the archivar has its own arrangement and its own reasons. This module
   * should not have an opinion about either.
   *
   * It must not throw: a client that cannot encrypt should still sync and show
   * what it can read.
   */
  beforeSync?: (client: MatrixClient) => Promise<void>
  /**
   * Hooks the encryption engine calls when it needs something only the
   * application can supply — above all the secret storage key.
   *
   * These have to be handed over here and cannot be set afterwards, which is
   * not obvious and cost an afternoon to find out: `createClient` passes them
   * straight into the secret storage object it builds, so a client created
   * without them holds an empty set that later assignments to
   * `client.cryptoCallbacks` never reach. The failure surfaces much later, as
   * "No getSecretStorageKey callback supplied" from a call that looks
   * unrelated.
   */
  cryptoCallbacks?: ICreateClientOpts['cryptoCallbacks']
}

/**
 * How long the server may hold a sync request open when there is nothing new.
 *
 * Below thirty seconds on purpose, and not by a little. A long-poll that sits
 * idle sends no byte until the server answers, so anything on the way with an
 * idle limit of thirty seconds catches exactly the polls that wait the full
 * thirty — the SDK's default.
 *
 * One such limit is known: HTTP/3. quic-go, the QUIC library in Caddy, closes
 * a connection after 30 seconds in which no packet passed, and we found no
 * setting that keeps a quiet one alive. On the test instance, of the
 * 30-second polls over HTTP/3 that ran that long, about one in five lost the
 * race: the proxy answered 504 at 30.000 seconds, logging "no recent network
 * activity", and the browser saw a failed fetch. Not one 20-second poll came
 * near it.
 *
 * Earlier, over HTTP/2, the same instance lost every idle poll Synapse
 * answered after 30.003 seconds, while polls answered sooner arrived. What cut
 * those is still not established; the twenty seconds avoid it as well.
 *
 * Do not raise this towards thirty. Twenty seconds costs one extra empty
 * request a minute per device.
 */
export const SYNC_POLL_TIMEOUT_MS = 20_000

/**
 * Builds a client for a session, wires it up, and starts it syncing.
 *
 * Resolves once the first sync request is away, not once it has come back:
 * `synced` says when there is something to show.
 *
 * A store handed in here has to be opened (`IndexedDBStore.startup`) by the
 * caller after the client is built and before `beforeSync` returns:
 * `startClient` does not open it, and the store cannot be opened before it
 * belongs to a client. See `beforeSync`.
 */
export async function startSession(
  session: Session,
  events: SessionEvents,
  options: SessionOptions = {},
): Promise<MatrixClient> {
  const { homeserver, userId, accessToken, deviceId } = session
  const client = createClient({
    baseUrl: homeserver,
    userId,
    accessToken,
    deviceId,
    store: options.store,
    cryptoCallbacks: options.cryptoCallbacks,
  })

  client.on(ClientEvent.Sync, (state) => {
    if (state === SyncState.Prepared || state === SyncState.Syncing) events.synced()
  })

  // matrix-js-sdk re-emits UserEvent.Presence on the client, but its TypeScript
  // event map does not include it — cast to reach it without losing the rest.
  type PresenceHandler = (
    event: unknown,
    user: { userId: string; presence?: string },
  ) => void
  ;(client as unknown as { on: (e: string, fn: PresenceHandler) => void }).on(
    'User.presence',
    (_event, user) => {
      if (!user?.userId || !user.presence) return
      events.presence(user.userId, user.presence)
    },
  )

  client.on(
    RoomEvent.Timeline,
    (event: MatrixEvent, room: Room | undefined, toStart: boolean | undefined) => {
      if (toStart || !room) return
      if (shouldUnarchive(event, room, userId)) {
        client.deleteRoomTag(room.roomId, ARCHIVED_TAG).catch(() => {})
      }
      events.roomActivity(room.roomId)
    },
  )

  // A message can arrive before the key that opens it, and often does: the
  // key travels as its own to-device message. The SDK decrypts in place when
  // the key turns up and says so here — and nowhere else. No timeline event
  // follows, so without this the message sits on screen as one this device
  // cannot read until something unrelated redraws the room, which in the
  // common case of the last thing said means for ever.
  client.on(MatrixEventEvent.Decrypted, (event: MatrixEvent) => {
    const roomId = event.getRoomId()
    if (!roomId) return

    // The same question the timeline handler asks, asked again now that the
    // answer can be known. `shouldUnarchive` reads the event's type and who
    // sent it, and an encrypted event calls itself `m.room.encrypted` until
    // it is opened — so a conversation somebody had put out of sight stayed
    // out of sight when the other person wrote in it.
    const room = client.getRoom(roomId)
    if (room && shouldUnarchive(event, room, userId)) {
      client.deleteRoomTag(roomId, ARCHIVED_TAG).catch(() => {})
    }

    events.roomActivity(roomId)
  })

  client.on(RoomEvent.MyMembership, async (room, membership) => {
    if (membership !== 'invite') return
    const invite = describeInvite(room, userId)

    if (invite.isFederated) {
      events.federatedInvite(invite)
      return
    }

    try {
      await acceptInvite(client, invite.roomId, invite)
      events.invitationAccepted(invite.roomId)
    } catch (err) {
      events.invitationFailed?.(invite.roomId, err)
    }
  })

  await options.beforeSync?.(client)

  await client.startClient({ initialSyncLimit: 30, pollTimeout: SYNC_POLL_TIMEOUT_MS })
  return client
}

/** The user's own display name and avatar, or nulls if the server has none. */
export async function getOwnProfile(
  client: MatrixClient,
  userId: string,
): Promise<{ displayName: string | null; avatarUrl: string | null }> {
  try {
    const profile = (await client.getProfileInfo(userId)) as {
      displayname?: string
      avatar_url?: string
    }
    return {
      displayName: profile.displayname ?? null,
      avatarUrl: profile.avatar_url ?? null,
    }
  } catch {
    // A user who has never set one has no profile at all, and the server says
    // so with a 404. That is not an error worth showing anybody.
    return { displayName: null, avatarUrl: null }
  }
}
