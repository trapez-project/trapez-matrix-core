import { PushRuleKind } from 'matrix-js-sdk'
import type { MatrixClient } from 'matrix-js-sdk'
import type { RoomMember } from './types.js'

/**
 * Being told about something: mentions, what is worth announcing, and muting.
 *
 * None of this draws anything. Deciding *whether* to announce a message, and
 * *what* the announcement says, is a question about a Matrix event, so it is
 * answered here; putting the words on the screen is the client's job and the
 * archivar's non-job.
 *
 * **Built for encryption before there is any.** From M3 a room can be
 * encrypted, and then nothing on the push path — not the homeserver, not a
 * push gateway — ever sees the message text. A notification that needs the
 * text to exist would simply stop working. So `describeNotification` treats a
 * missing body as ordinary and says "New message from Anna", and
 * `shouldNotify` can decide about an `m.room.encrypted` event it cannot read.
 * Mentions are unaffected either way: `m.mentions` travels outside the
 * ciphertext.
 */

/** How much somebody wants to hear. */
export type NotificationMode = 'all' | 'mentions' | 'none'

/** Who the decision is being made for. */
export interface NotificationRecipient {
  userId: string
  displayName?: string
}

/** The part of an event the decision turns on. */
export interface NotifiableEvent {
  type: string
  roomId: string
  sender: string
  content: Record<string, unknown>
}

export interface NotificationContext {
  me: NotificationRecipient
  /** The room on screen, if any. */
  openRoomId?: string | null
  /** Whether the window has the user's attention. Assumed yes. */
  focused?: boolean
  /** Rooms the user has muted — see `isRoomMuted`. */
  mutedRoomIds?: string[]
  /** What the user asked for. Default: everything. */
  mode?: NotificationMode
}

// ---------------------------------------------------------------------------
// Mentions
// ---------------------------------------------------------------------------

/** Where the cursor is, if it is inside a name being typed after an `@`. */
export function mentionQueryAt(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  for (let i = caret - 1; i >= 0; i--) {
    const char = text[i]
    // A mention is one unbroken run. Once there is a space or a line break
    // between the `@` and the cursor, whatever was being typed is finished.
    if (/\s/.test(char)) return null
    if (char !== '@') continue
    // An `@` in the middle of a word is an email address, not a mention,
    // and offering a member list inside one is pure nuisance.
    if (i > 0 && !/\s/.test(text[i - 1])) return null
    return { query: text.slice(i + 1, caret), start: i }
  }
  return null
}

/** The people whose names start with what is being typed. */
export function mentionCandidates(
  members: RoomMember[],
  query: string,
  { limit = 8, exclude }: { limit?: number; exclude?: string } = {},
): RoomMember[] {
  const needle = query.trim().toLowerCase()
  return members
    .filter((member) => member.userId !== exclude)
    .filter((member) => {
      if (!needle) return true
      const localpart = member.userId.replace(/^@/, '').split(':')[0]
      return (
        member.displayName.toLowerCase().startsWith(needle) ||
        localpart.toLowerCase().startsWith(needle)
      )
    })
    // By name, always. A list that reorders itself between keystrokes moves
    // the entry somebody was about to pick.
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .slice(0, limit)
}

/** Puts the chosen name in, in place of what was typed. */
export function completeMention(
  text: string,
  start: number,
  caret: number,
  member: RoomMember,
): { text: string; caret: number } {
  const label = member.displayName || member.userId
  const mention = label.startsWith('@') ? label : `@${label}`
  const before = text.slice(0, start)
  const inserted = `${mention} `
  return { text: before + inserted + text.slice(caret), caret: before.length + inserted.length }
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whether a message names somebody.
 *
 * `m.mentions` is the spec's answer and is believed when it is there: once a
 * sender has said who they meant, guessing from the text would contradict
 * them. Nothing in Trapez writes that list yet — the client's sending path
 * still has to grow it — and a federated client may never write it, so the
 * written form counts too. That is not a shortcut: it is exactly what the
 * homeserver's own `.m.rule.contains_display_name` and
 * `.m.rule.contains_user_name` do.
 */
export function mentionsUser(
  content: Record<string, unknown>,
  user: NotificationRecipient,
): boolean {
  const explicit = (content['m.mentions'] as { user_ids?: string[] } | undefined)?.user_ids
  if (Array.isArray(explicit)) return explicit.includes(user.userId)

  const body = typeof content.body === 'string' ? content.body : ''
  if (!body) return false

  const localpart = user.userId.replace(/^@/, '').split(':')[0]
  const needles = [user.userId, `@${localpart}`]
  if (user.displayName) needles.push(user.displayName)

  return needles.some((needle) =>
    // Not preceded by a word character — `palices` is not Alice — and not by
    // an `@`, so that `@bobby` is not read as a mention of `bob`.
    new RegExp(`(^|[^\\w@])${escapeForRegExp(needle)}(?![\\w])`, 'i').test(body),
  )
}

// ---------------------------------------------------------------------------
// What is worth announcing
// ---------------------------------------------------------------------------

const ANNOUNCEABLE = new Set(['m.room.message', 'm.room.encrypted'])

/** Whether this event deserves a desktop notification. */
export function shouldNotify(
  event: NotifiableEvent,
  context: NotificationContext,
): boolean {
  const { me, openRoomId, focused = true, mutedRoomIds = [], mode = 'all' } = context

  if (mode === 'none') return false
  if (!ANNOUNCEABLE.has(event.type)) return false
  // Every message you send comes back down the sync stream like anybody
  // else's. Announcing it would notify you about yourself.
  if (event.sender === me.userId) return false
  if (mutedRoomIds.includes(event.roomId)) return false

  // An edit arrives as a whole new message event; announcing it notifies a
  // second time about something already read.
  const relation = event.content['m.relates_to'] as { rel_type?: string } | undefined
  if (relation?.rel_type === 'm.replace') return false

  // The room on screen, with the window in front: the user is looking at it.
  if (openRoomId === event.roomId && focused) return false

  if (mode === 'mentions') return mentionsUser(event.content, me)
  return true
}

const MAX_BODY = 160

const ATTACHMENTS: Record<string, string> = {
  'm.image': 'an image',
  'm.video': 'a video',
  'm.audio': 'an audio message',
  'm.file': 'a file',
}

export interface NotificationText {
  title: string
  body: string
}

/**
 * The words of a notification.
 *
 * `body` is optional on purpose. In an encrypted room — M3 — there is no text
 * to show, and "New message from Anna" is all there is to say. That has to be
 * an ordinary case here rather than a special one bolted on later.
 */
export function describeNotification({
  roomName,
  senderName,
  body,
  isDirect = false,
  msgtype = 'm.text',
}: {
  roomName?: string
  senderName: string
  body?: string
  isDirect?: boolean
  msgtype?: string
}): NotificationText {
  const title = roomName || senderName
  const text = body?.trim()

  let line: string
  if (text && msgtype !== 'm.text') {
    line = `${senderName} sent ${ATTACHMENTS[msgtype] ?? 'a file'}: ${text}`
  } else if (!text) {
    line = `New message from ${senderName}`
  } else if (isDirect) {
    line = text
  } else {
    line = `${senderName}: ${text}`
  }

  return {
    title,
    body: line.length > MAX_BODY ? `${line.slice(0, MAX_BODY - 1)}…` : line,
  }
}

// ---------------------------------------------------------------------------
// Muting a room
// ---------------------------------------------------------------------------

/** As much of the push rules as muting cares about. */
export interface MuteRules {
  global?: {
    room?: { rule_id?: string; actions?: unknown[]; enabled?: boolean }[]
  }
}

function isMutingRule(rule: { actions?: unknown[]; enabled?: boolean }): boolean {
  if (rule.enabled === false) return false
  const actions = rule.actions ?? []
  // The spec's current spelling of "do nothing" is an empty action list;
  // `dont_notify` is the older one, and clients still write it.
  return actions.length === 0 || (actions.length === 1 && actions[0] === 'dont_notify')
}

/** Whether a room has been muted. */
export function isRoomMuted(rules: MuteRules | undefined, roomId: string): boolean {
  const rule = rules?.global?.room?.find((candidate) => candidate.rule_id === roomId)
  return rule ? isMutingRule(rule) : false
}

/** Every room that has been muted. */
export function mutedRoomIds(rules: MuteRules | undefined): string[] {
  return (rules?.global?.room ?? [])
    .filter((rule) => isMutingRule(rule) && rule.rule_id)
    .map((rule) => rule.rule_id as string)
}

/**
 * The push rule that mutes a room: a room-scoped rule that does nothing.
 *
 * Separate from sending it so that it can be read, asserted on and reasoned
 * about without a server anywhere near.
 */
export function roomMuteRule(roomId: string): {
  scope: string
  kind: PushRuleKind
  ruleId: string
  body: { actions: [] }
} {
  return {
    scope: 'global',
    kind: PushRuleKind.RoomSpecific,
    ruleId: roomId,
    body: { actions: [] },
  }
}

/** Mutes a room, or lets it speak again. */
export async function setRoomMuted(
  client: MatrixClient,
  roomId: string,
  muted: boolean,
): Promise<void> {
  const { scope, kind, ruleId, body } = roomMuteRule(roomId)
  if (muted) {
    await client.addPushRule(scope, kind, ruleId, body)
    return
  }
  try {
    await client.deletePushRule(scope, kind, ruleId)
  } catch {
    // There was no rule. Which is the normal case for a first click on an
    // "unmute" the interface offered before the rules had loaded.
  }
}
