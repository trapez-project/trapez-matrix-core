import type { MatrixClient, MatrixEvent, Room } from 'matrix-js-sdk'

/**
 * Just enough of matrix-js-sdk to test against.
 *
 * Not a mock of the SDK — a stand-in for the handful of methods `src/matrix/`
 * actually calls. That is the point of the split: the code under test takes a
 * `Room` or a `MatrixClient` and reads from it, so a plain object with the
 * right shape is a complete substitute, and the tests run in Node in
 * milliseconds with no server and no browser.
 *
 * The casts are deliberate and the honest way to say what this is. The SDK's
 * types describe hundreds of members; writing them all out would not make
 * these fakes any more faithful, it would only make them longer. If a test
 * fails because something here returns `undefined`, the fake is missing a
 * method the real code now calls — add it.
 */

export interface FakeEventOptions {
  id?: string
  type?: string
  sender?: string
  ts?: number
  content?: Record<string, unknown>
  /** Whether a redaction has taken this event's content away. */
  redacted?: boolean
}

let nextEventId = 0

export function fakeEvent(options: FakeEventOptions = {}): MatrixEvent {
  const {
    id = `$event${++nextEventId}`,
    type = 'm.room.message',
    sender = '@alice:example.org',
    ts = 1_700_000_000_000,
    content = { msgtype: 'm.text', body: 'hello' },
    redacted = false,
  } = options

  return {
    getId: () => id,
    getType: () => type,
    getSender: () => sender,
    getTs: () => ts,
    getContent: () => content,
    // Present on every real event, and asked of every event by anything that
    // has to tell "deleted" apart from "encrypted and not opened here" —
    // which look identical by type and content alike.
    isRedacted: () => redacted,
  } as unknown as MatrixEvent
}

/** A message, which is what nearly every test wants. */
export function fakeMessage(body: string, options: FakeEventOptions = {}): MatrixEvent {
  return fakeEvent({
    ...options,
    content: { msgtype: 'm.text', body, ...(options.content ?? {}) },
  })
}

/** An `m.replace` event: an edit of `targetId`. */
export function fakeEdit(
  targetId: string,
  newBody: string,
  options: FakeEventOptions = {},
): MatrixEvent {
  return fakeEvent({
    ...options,
    content: {
      msgtype: 'm.text',
      body: `* ${newBody}`,
      'm.new_content': { msgtype: 'm.text', body: newBody },
      'm.relates_to': { rel_type: 'm.replace', event_id: targetId },
    },
  })
}

/**
 * A thread reply.
 *
 * `alsoInChannel` adds the `m.in_reply_to` fallback, which is the only thing
 * that decides whether the reply reaches the channel timeline as well.
 */
export function fakeThreadReply(
  rootId: string,
  body: string,
  { alsoInChannel = false, ...options }: FakeEventOptions & { alsoInChannel?: boolean } = {},
): MatrixEvent {
  return fakeEvent({
    ...options,
    content: {
      msgtype: 'm.text',
      body,
      'm.relates_to': {
        rel_type: 'm.thread',
        event_id: rootId,
        is_falling_back: false,
        ...(alsoInChannel ? { 'm.in_reply_to': { event_id: rootId } } : {}),
      },
    },
  })
}

export interface FakeRoomOptions {
  roomId?: string
  name?: string
  topic?: string
  joinRule?: string
  /** Whether the room carries an `m.room.encryption` state event. */
  encrypted?: boolean
  /** The `m.room.history_visibility` value, or none at all. */
  historyVisibility?: string
  /** State event types this user may send; all of them when absent. */
  maySend?: string[]
  isSpace?: boolean
  memberCount?: number
  events?: MatrixEvent[]
  /** Display name per user id; anyone absent is known only by their id. */
  members?: Record<string, string>
  /** Avatar mxc url per user id. */
  avatars?: Record<string, string>
}

export function fakeRoom(options: FakeRoomOptions = {}): Room {
  const {
    roomId = '!room:example.org',
    name = 'general',
    topic,
    joinRule = 'public',
    encrypted = false,
    historyVisibility,
    maySend,
    isSpace = false,
    memberCount = 2,
    events = [],
    members = {},
    avatars = {},
  } = options

  const state: Record<string, Record<string, unknown> | undefined> = {
    'm.room.join_rules': { join_rule: joinRule },
    'm.room.topic': topic === undefined ? undefined : { topic },
    'm.room.encryption': encrypted ? { algorithm: 'm.megolm.v1.aes-sha2' } : undefined,
    'm.room.history_visibility':
      historyVisibility === undefined ? undefined : { history_visibility: historyVisibility },
  }

  return {
    roomId,
    name,
    isSpaceRoom: () => isSpace,
    getJoinedMemberCount: () => memberCount,
    getLiveTimeline: () => ({ getEvents: () => events }),
    currentState: {
      getStateEvents: (type: string) => {
        const content = state[type]
        return content === undefined ? null : { getContent: () => content }
      },
      maySendStateEvent: (type: string) => maySend === undefined || maySend.includes(type),
    },
    getMember: (userId: string) =>
      members[userId] === undefined && avatars[userId] === undefined
        ? null
        : {
            name: members[userId] ?? userId,
            events: {
              member: {
                getContent: () => ({ avatar_url: avatars[userId] }),
              },
            },
          },
  } as unknown as Room
}

/** What a fake client was asked to send. */
export interface SentEvent {
  roomId: string
  type: string
  content: Record<string, unknown>
}

export interface FakeClientOptions {
  direct?: Record<string, string[]>
  rooms?: Record<string, Room>
  /** What `getRooms()` answers with; defaults to the values of `rooms`. */
  allRooms?: Room[]
  /** What `publicRooms()` answers with. */
  directory?: Record<string, unknown>[]
  /** The room id `createRoom` should hand back. */
  createdRoomId?: string
  /** What `uploadContent` should answer with. */
  uploadUri?: string
  /** What `getUrlPreview` should answer with, or an error to throw. */
  preview?: Record<string, unknown> | Error
  /**
   * Whether this device's own identity is cross-signing verified, or
   * `'no-crypto'` for a client with the engine switched off.
   */
  verified?: boolean | 'no-crypto'
}

export interface FakeClient {
  client: MatrixClient
  /** Everything `sendEvent` was called with, in order. */
  sent: SentEvent[]
  /** Everything `sendStateEvent` was called with, in order. */
  state: SentEvent[]
  /** Every file handed to `uploadContent`. */
  uploaded: File[]
  /** Display name and avatar as the client last set them. */
  profile: { displayName?: string; avatarUrl?: string }
  /** What the client was asked to do to rooms, in order. */
  actions: string[]
  /** The options `createRoom` was called with. */
  created: Record<string, unknown>[]
  /** Account data as the client last wrote it. */
  accountData: Record<string, unknown>
}

export function fakeClient(options: FakeClientOptions = {}): FakeClient {
  const {
    direct = {},
    rooms = {},
    allRooms,
    directory = [],
    createdRoomId = '!created:example.org',
    uploadUri = 'mxc://example.org/upload',
    preview,
    verified = true,
  } = options
  const sent: SentEvent[] = []
  const state: SentEvent[] = []
  const uploaded: File[] = []
  const profile: { displayName?: string; avatarUrl?: string } = {}
  const actions: string[] = []
  const created: Record<string, unknown>[] = []
  const accountData: Record<string, unknown> = { 'm.direct': direct }

  const client = {
    getAccountData: (type: string) =>
      accountData[type] === undefined
        ? undefined
        : { getContent: () => accountData[type] },
    setAccountData: async (type: string, content: Record<string, unknown>) => {
      accountData[type] = content
    },
    getRooms: () => allRooms ?? Object.values(rooms),
    createRoom: async (options: Record<string, unknown>) => {
      created.push(options)
      return { room_id: createdRoomId }
    },
    publicRooms: async () => ({ chunk: directory }),
    setRoomDirectoryVisibility: async () => { actions.push('publish') },
    joinRoom: async (roomId: string) => { actions.push(`join ${roomId}`) },
    leave: async (roomId: string) => { actions.push(`leave ${roomId}`) },
    setRoomTag: async (roomId: string, tag: string) => {
      actions.push(`tag ${roomId} ${tag}`)
    },
    deleteRoomTag: async (roomId: string, tag: string) => {
      actions.push(`untag ${roomId} ${tag}`)
    },
    setRoomName: async (roomId: string, name: string) => {
      actions.push(`name ${roomId} ${name}`)
    },
    getUserId: () => '@alice:example.org',
    invite: async (roomId: string, userId: string) => {
      actions.push(`invite ${userId} to ${roomId}`)
    },
    getRoom: (roomId: string) => rooms[roomId] ?? null,
    sendEvent: async (roomId: string, type: string, content: Record<string, unknown>) => {
      sent.push({ roomId, type, content })
      return { event_id: `$sent${sent.length}` }
    },
    sendStateEvent: async (roomId: string, type: string, content: Record<string, unknown>) => {
      state.push({ roomId, type, content })
      // Also in `actions`, so a test can pin the order of a state change
      // against an invitation that has to come after it.
      actions.push(`state ${roomId} ${type}`)
      return { event_id: `$state${state.length}` }
    },
    getCrypto: () =>
      verified === 'no-crypto'
        ? undefined
        : { getUserVerificationStatus: async () => ({ isCrossSigningVerified: () => verified }) },
    uploadContent: async (file: File) => {
      uploaded.push(file)
      return { content_uri: uploadUri }
    },
    getUrlPreview: async () => {
      if (preview instanceof Error) throw preview
      return preview ?? {}
    },
    setDisplayName: async (name: string) => { profile.displayName = name },
    setAvatarUrl: async (url: string) => { profile.avatarUrl = url },
    mxcUrlToHttp: (
      mxc: string,
      width?: number,
      height?: number,
      method?: string,
      _allowDirect?: boolean,
      _allowRedirects?: boolean,
      useAuthentication?: boolean,
    ) => {
      const base = useAuthentication ? '/_matrix/client/v1/media' : '/_matrix/media/v3'
      const query = [
        width ? `w=${width}` : '',
        height ? `h=${height}` : '',
        method ? `method=${method}` : '',
      ].filter(Boolean).join('&')
      return `${base}/download/${mxc.replace('mxc://', '')}${query ? `?${query}` : ''}`
    },
  } as unknown as MatrixClient

  return { client, sent, state, uploaded, profile, actions, created, accountData }
}

/** A room that reports these people as joined. */
export function fakeJoinedRoom(members: Record<string, string>): Room {
  return {
    getJoinedMembers: () =>
      Object.entries(members).map(([userId, name]) => ({ userId, name })),
  } as unknown as Room
}

/**
 * A room as the room list sees it: membership, state and a name.
 *
 * `fakeRoom` above is for reading a timeline; this is for the code that walks
 * `client.getRooms()` deciding what each room is.
 */
export function fakeListedRoom({
  roomId = '!room:example.org',
  name = 'general',
  membership = 'join',
  isSpace = false,
  isGroupDm = false,
  explicitName,
  joinRule,
  topic,
  memberCount = 2,
  archived = false,
  members = {},
  allMembers,
  maySend,
}: {
  roomId?: string
  name?: string
  membership?: string
  isSpace?: boolean
  isGroupDm?: boolean
  explicitName?: string
  joinRule?: string
  /** State event types the user may send; everything when left out. */
  maySend?: string[]
  topic?: string
  memberCount?: number
  /** Whether this room has been put out of sight. */
  archived?: boolean
  /** Joined members, as display name per user id. */
  members?: Record<string, string>
  /** Everyone the room knows of, as membership per user id. */
  allMembers?: Record<string, string>
} = {}): Room {
  const state: Record<string, Record<string, unknown> | undefined> = {
    'chat.trapez.group_dm': isGroupDm ? {} : undefined,
    'm.room.name': explicitName === undefined ? undefined : { name: explicitName },
    'm.room.join_rules': joinRule === undefined ? undefined : { join_rule: joinRule },
    'm.room.topic': topic === undefined ? undefined : { topic },
  }
  return {
    roomId,
    name,
    tags: archived ? { 'chat.trapez.archived': {} } : {},
    getMyMembership: () => membership,
    isSpaceRoom: () => isSpace,
    getJoinedMemberCount: () => memberCount,
    getInvitedAndJoinedMemberCount: () => memberCount,
    getJoinedMembers: () =>
      Object.entries(members).map(([userId, memberName]) => ({ userId, name: memberName })),
    getMembers: () =>
      Object.entries(allMembers ?? Object.fromEntries(
        Object.keys(members).map((id) => [id, 'join']),
      )).map(([userId, m]) => ({ userId, membership: m })),
    currentState: {
      getStateEvents: (type: string) => {
        const content = state[type]
        return content === undefined ? null : { getContent: () => content }
      },
      maySendStateEvent: (type: string) => maySend === undefined || maySend.includes(type),
    },
  } as unknown as Room
}
