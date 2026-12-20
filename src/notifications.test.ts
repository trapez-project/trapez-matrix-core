import { describe, expect, it } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import {
  completeMention,
  describeNotification,
  isRoomMuted,
  mentionCandidates,
  mentionQueryAt,
  mentionsUser,
  mutedRoomIds,
  roomMuteRule,
  setRoomMuted,
  shouldNotify,
} from './notifications.js'

const me = { userId: '@alice:example.org', displayName: 'Alice' }

const members = [
  { userId: '@alice:example.org', displayName: 'Alice' },
  { userId: '@bob:example.org', displayName: 'Bob Builder' },
  { userId: '@bobby:example.org', displayName: 'Roberta' },
  { userId: '@carol:example.org', displayName: 'Carol' },
]

/** A client that records what it was asked to do to the push rules. */
function pushRuleClient() {
  const calls: string[] = []
  const client = {
    addPushRule: async (scope: string, kind: string, ruleId: string, body: unknown) => {
      calls.push(`add ${scope} ${kind} ${ruleId} ${JSON.stringify(body)}`)
      return {}
    },
    deletePushRule: async (scope: string, kind: string, ruleId: string) => {
      calls.push(`delete ${scope} ${kind} ${ruleId}`)
      return {}
    },
  } as unknown as MatrixClient
  return { client, calls }
}

describe('mentionQueryAt', () => {
  it('finds the name being typed at the cursor', () => {
    expect(mentionQueryAt('hello @bo', 9)).toEqual({ query: 'bo', start: 6 })
  })

  it('finds one in the middle of a line', () => {
    expect(mentionQueryAt('hello @bo there', 9)).toEqual({ query: 'bo', start: 6 })
  })

  it('offers everyone on a bare @', () => {
    expect(mentionQueryAt('@', 1)).toEqual({ query: '', start: 0 })
  })

  it('ignores an @ that is part of a word', () => {
    // An email address is the common case, and offering a member list in the
    // middle of one is pure nuisance.
    expect(mentionQueryAt('write to alice@example.org', 26)).toBeNull()
  })

  it('stops at a space, so a finished mention is not still being typed', () => {
    expect(mentionQueryAt('hello @bob ', 11)).toBeNull()
  })

  it('ignores an @ before the cursor on another line', () => {
    expect(mentionQueryAt('@bob\nhello', 10)).toBeNull()
  })

  it('has nothing to say where there is no @ at all', () => {
    expect(mentionQueryAt('hello there', 11)).toBeNull()
  })
})

describe('mentionCandidates', () => {
  it('matches the beginning of a display name, ignoring case', () => {
    expect(mentionCandidates(members, 'Carol').map((m) => m.userId)).toEqual([
      '@carol:example.org',
    ])
    expect(mentionCandidates(members, 'carol').map((m) => m.userId)).toEqual([
      '@carol:example.org',
    ])
  })

  it('matches the beginning of the user id as well', () => {
    // Roberta's name says nothing about `bobby`, and typing a user id is
    // what somebody who knows the id will do.
    expect(mentionCandidates(members, 'bobb').map((m) => m.userId)).toEqual([
      '@bobby:example.org',
    ])
  })

  it('offers everyone the prefix fits', () => {
    expect(mentionCandidates(members, 'bo').map((m) => m.userId)).toEqual([
      '@bob:example.org',
      '@bobby:example.org',
    ])
  })

  it('offers everyone on an empty query', () => {
    expect(mentionCandidates(members, '')).toHaveLength(4)
  })

  it('leaves out the person doing the typing', () => {
    // Mentioning yourself notifies nobody and is never what was meant.
    expect(
      mentionCandidates(members, '', { exclude: me.userId }).map((m) => m.userId),
    ).not.toContain('@alice:example.org')
  })

  it('sorts by name so the list does not reshuffle between keystrokes', () => {
    expect(mentionCandidates(members, '').map((m) => m.displayName)).toEqual([
      'Alice',
      'Bob Builder',
      'Carol',
      'Roberta',
    ])
  })

  it('stops at the limit', () => {
    expect(mentionCandidates(members, '', { limit: 2 })).toHaveLength(2)
  })

  it('finds nobody when nobody matches', () => {
    expect(mentionCandidates(members, 'zz')).toEqual([])
  })
})

describe('completeMention', () => {
  it('replaces what was typed and leaves the cursor after a space', () => {
    const result = completeMention('hello @bo', 6, 9, members[1])

    expect(result.text).toBe('hello @Bob Builder ')
    expect(result.caret).toBe(result.text.length)
  })

  it('keeps what comes after the cursor', () => {
    const result = completeMention('hello @bo there', 6, 9, members[1])

    expect(result.text).toBe('hello @Bob Builder  there')
    expect(result.caret).toBe('hello @Bob Builder '.length)
  })

  it('uses the user id when somebody has no display name', () => {
    const result = completeMention('@q', 0, 2, {
      userId: '@quiet:example.org',
      displayName: '',
    })

    expect(result.text).toBe('@quiet:example.org ')
  })
})

describe('mentionsUser', () => {
  it('reads m.mentions, which is what the spec intends', () => {
    expect(
      mentionsUser({ body: 'nothing by name', 'm.mentions': { user_ids: [me.userId] } }, me),
    ).toBe(true)
  })

  it('is false when m.mentions names somebody else', () => {
    // An explicit mention list is explicit: once a sender says who they
    // meant, guessing from the text would contradict them.
    expect(
      mentionsUser({ body: 'Alice, look', 'm.mentions': { user_ids: ['@bob:example.org'] } }, me),
    ).toBe(false)
  })

  it('falls back to the written form, as Matrix own push rules do', () => {
    // Nothing in Trapez sends `m.mentions` yet, and other clients federated
    // in may never. A plain `@alice` is still a mention to the person
    // reading it, and the homeserver treats it as one too.
    expect(mentionsUser({ body: '@alice have you seen this' }, me)).toBe(true)
    expect(mentionsUser({ body: 'Alice, have you seen this' }, me)).toBe(true)
    expect(mentionsUser({ body: '@alice:example.org has' }, me)).toBe(true)
  })

  it('does not match a name inside another word', () => {
    expect(mentionsUser({ body: 'palices are nice' }, me)).toBe(false)
    expect(mentionsUser({ body: 'alicey' }, me)).toBe(false)
  })

  it('does not match somebody whose name merely starts the same', () => {
    expect(mentionsUser({ body: '@bobby hello' }, { userId: '@bob:example.org' })).toBe(false)
  })

  it('has nothing to match on an empty body', () => {
    expect(mentionsUser({}, me)).toBe(false)
  })
})

describe('shouldNotify', () => {
  const incoming = {
    type: 'm.room.message',
    roomId: '!general:example.org',
    sender: '@bob:example.org',
    content: { msgtype: 'm.text', body: 'hello everyone' },
  }

  it('announces a message from somebody else', () => {
    expect(shouldNotify(incoming, { me })).toBe(true)
  })

  it('never announces your own message', () => {
    // Which is not hypothetical: every message you send comes back down the
    // sync stream like anybody else's.
    expect(shouldNotify({ ...incoming, sender: me.userId }, { me })).toBe(false)
  })

  it('stays quiet about the room that is on screen', () => {
    expect(
      shouldNotify(incoming, { me, openRoomId: '!general:example.org', focused: true }),
    ).toBe(false)
  })

  it('still announces the open room when the window is in the background', () => {
    expect(
      shouldNotify(incoming, { me, openRoomId: '!general:example.org', focused: false }),
    ).toBe(true)
  })

  it('stays quiet about a muted room', () => {
    expect(shouldNotify(incoming, { me, mutedRoomIds: ['!general:example.org'] })).toBe(false)
  })

  it('ignores anything that is not a message', () => {
    expect(shouldNotify({ ...incoming, type: 'm.room.member' }, { me })).toBe(false)
  })

  it('ignores an edit', () => {
    // An edit arrives as a whole new message event. Announcing one would
    // notify a second time about something already read.
    expect(
      shouldNotify(
        {
          ...incoming,
          content: {
            ...incoming.content,
            'm.relates_to': { rel_type: 'm.replace', event_id: '$x:example.org' },
          },
        },
        { me },
      ),
    ).toBe(false)
  })

  it('announces a thread reply, which is a new thing somebody said', () => {
    expect(
      shouldNotify(
        {
          ...incoming,
          content: {
            ...incoming.content,
            'm.relates_to': { rel_type: 'm.thread', event_id: '$x:example.org' },
          },
        },
        { me },
      ),
    ).toBe(true)
  })

  it('says nothing at all when notifications are off', () => {
    expect(shouldNotify(incoming, { me, mode: 'none' })).toBe(false)
  })

  it('in mentions-only mode, keeps quiet about an ordinary message', () => {
    expect(shouldNotify(incoming, { me, mode: 'mentions' })).toBe(false)
  })

  it('in mentions-only mode, announces one that names you', () => {
    expect(
      shouldNotify(
        { ...incoming, content: { msgtype: 'm.text', body: '@alice can you look' } },
        { me, mode: 'mentions' },
      ),
    ).toBe(true)
  })

  it('announces an encrypted message, which it cannot read', () => {
    // M3. The push path never sees the text in an encrypted room, so the
    // decision has to be possible without it — otherwise encryption would
    // silently turn notifications off.
    expect(shouldNotify({ ...incoming, type: 'm.room.encrypted', content: {} }, { me }))
      .toBe(true)
  })

  it('in mentions-only mode, keeps quiet about one it cannot read', () => {
    // It cannot tell, and inventing a mention would be worse than missing one.
    expect(
      shouldNotify(
        { ...incoming, type: 'm.room.encrypted', content: {} },
        { me, mode: 'mentions' },
      ),
    ).toBe(false)
  })
})

describe('describeNotification', () => {
  it('names the channel and quotes what was said', () => {
    expect(
      describeNotification({ roomName: 'general', senderName: 'Anna', body: 'stand-up in five' }),
    ).toEqual({ title: 'general', body: 'Anna: stand-up in five' })
  })

  it('names the person for a conversation', () => {
    expect(
      describeNotification({ roomName: 'Anna', senderName: 'Anna', body: 'hello', isDirect: true }),
    ).toEqual({ title: 'Anna', body: 'hello' })
  })

  it('still says something useful with no text at all', () => {
    // The shape M3 needs. In an encrypted room the push path never sees the
    // body, so "New message from Anna" is everything there is to say — and
    // it has to be a supported shape now rather than a scramble later.
    expect(describeNotification({ roomName: 'general', senderName: 'Anna' })).toEqual({
      title: 'general',
      body: 'New message from Anna',
    })
  })

  it('falls back to the sender when the room has no name', () => {
    expect(describeNotification({ senderName: 'Anna', body: 'hello' }).title).toBe('Anna')
  })

  it('shortens a long message rather than filling the screen', () => {
    const long = 'x'.repeat(300)
    const { body } = describeNotification({ roomName: 'general', senderName: 'Anna', body: long })

    expect(body.length).toBeLessThanOrEqual(160)
    expect(body.endsWith('…')).toBe(true)
  })

  it('puts a one-line summary in place of an attachment', () => {
    expect(
      describeNotification({
        roomName: 'general',
        senderName: 'Anna',
        body: 'report.pdf',
        msgtype: 'm.file',
      }),
    ).toEqual({ title: 'general', body: 'Anna sent a file: report.pdf' })
  })

  it('names the kind of attachment it was', () => {
    const kinds = ['m.image', 'm.video', 'm.audio', 'm.sticker'].map(
      (msgtype) =>
        describeNotification({ roomName: 'general', senderName: 'Anna', body: 'x', msgtype }).body,
    )

    expect(kinds).toEqual([
      'Anna sent an image: x',
      'Anna sent a video: x',
      'Anna sent an audio message: x',
      // Anything this client does not know a word for is still something
      // that arrived, and saying so beats saying nothing.
      'Anna sent a file: x',
    ])
  })
})

describe('muting a room', () => {
  it('reads a room as muted when its rule notifies about nothing', () => {
    const rules = {
      global: { room: [{ rule_id: '!general:example.org', actions: [], enabled: true }] },
    }
    expect(isRoomMuted(rules, '!general:example.org')).toBe(true)
    expect(isRoomMuted(rules, '!other:example.org')).toBe(false)
  })

  it('also reads the older spelling other clients still write', () => {
    const rules = {
      global: {
        room: [{ rule_id: '!general:example.org', actions: ['dont_notify'], enabled: true }],
      },
    }
    expect(isRoomMuted(rules, '!general:example.org')).toBe(true)
  })

  it('does not read a rule that is switched off as muting', () => {
    const rules = {
      global: { room: [{ rule_id: '!general:example.org', actions: [], enabled: false }] },
    }
    expect(isRoomMuted(rules, '!general:example.org')).toBe(false)
  })

  it('does not read a rule that still notifies as muting', () => {
    const rules = {
      global: { room: [{ rule_id: '!general:example.org', actions: ['notify'], enabled: true }] },
    }
    expect(isRoomMuted(rules, '!general:example.org')).toBe(false)
  })

  it('survives an account with no push rules at all', () => {
    expect(isRoomMuted(undefined, '!general:example.org')).toBe(false)
    expect(mutedRoomIds(undefined)).toEqual([])
  })

  it('lists every muted room', () => {
    const rules = {
      global: {
        room: [
          { rule_id: '!a:example.org', actions: [], enabled: true },
          { rule_id: '!b:example.org', actions: ['notify'], enabled: true },
          { rule_id: '!c:example.org', actions: ['dont_notify'], enabled: true },
        ],
      },
    }
    expect(mutedRoomIds(rules)).toEqual(['!a:example.org', '!c:example.org'])
  })

  it('mutes by writing a room rule that does nothing', () => {
    expect(roomMuteRule('!general:example.org')).toEqual({
      scope: 'global',
      kind: 'room',
      ruleId: '!general:example.org',
      body: { actions: [] },
    })
  })

  it('writes the rule when asked to mute', async () => {
    const { client, calls } = pushRuleClient()

    await setRoomMuted(client, '!general:example.org', true)

    expect(calls).toEqual(['add global room !general:example.org {"actions":[]}'])
  })

  it('removes the rule when asked to unmute', async () => {
    const { client, calls } = pushRuleClient()

    await setRoomMuted(client, '!general:example.org', false)

    expect(calls).toEqual(['delete global room !general:example.org'])
  })

  it('does not fail when unmuting a room that was never muted', async () => {
    // Which is the normal case for a first click on an "unmute" that the
    // interface offered because the rules had not loaded yet.
    const client = {
      deletePushRule: async () => {
        throw new Error('M_NOT_FOUND')
      },
    } as unknown as MatrixClient

    await expect(setRoomMuted(client, '!general:example.org', false)).resolves.toBeUndefined()
  })
})
