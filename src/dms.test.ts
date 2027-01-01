import { describe, expect, it } from 'vitest'
import {
  addToGroupDm,
  nameGroupDm,
  openOrCreateDm,
  openOrCreateGroupDm,
  openOrCreateSelfRoom,
} from './dms.js'
import { fakeClient, fakeListedRoom } from './test/fakes.js'

const ME = '@alice:example.org'
const BOB = '@bob:example.org'
const CAROL = '@carol:example.org'

describe('openOrCreateDm', () => {
  it('starts a conversation when there is none', async () => {
    const fake = fakeClient({ createdRoomId: '!new:example.org' })

    expect(await openOrCreateDm(fake.client, ME, 'bob')).toBe('!new:example.org')
    expect(fake.created[0]).toMatchObject({ invite: [BOB], is_direct: true })
    // Recorded on this side as well, or the room would come back after a
    // reload as a nameless channel.
    expect(fake.accountData['m.direct']).toEqual({ [BOB]: ['!new:example.org'] })
  })

  it('reopens the existing conversation instead of starting a second one', async () => {
    // Two rooms with the same person would split the history in half, and
    // neither half would look wrong on its own.
    const fake = fakeClient({
      direct: { [BOB]: ['!existing:example.org'] },
      rooms: { '!existing:example.org': fakeListedRoom({ roomId: '!existing:example.org' }) },
    })

    expect(await openOrCreateDm(fake.client, ME, 'bob')).toBe('!existing:example.org')
    expect(fake.created).toEqual([])
  })

  it('brings a hidden conversation back rather than making a new one', async () => {
    const fake = fakeClient({
      direct: { [BOB]: ['!hidden:example.org'] },
      rooms: {
        '!hidden:example.org': fakeListedRoom({ roomId: '!hidden:example.org', archived: true }),
      },
    })

    expect(await openOrCreateDm(fake.client, ME, 'bob')).toBe('!hidden:example.org')
    expect(fake.actions).toEqual(['untag !hidden:example.org chat.trapez.archived'])
  })

  it('takes the most recent when several have accumulated', async () => {
    const fake = fakeClient({
      direct: { [BOB]: ['!old:example.org', '!recent:example.org'] },
      rooms: { '!recent:example.org': fakeListedRoom({ roomId: '!recent:example.org' }) },
    })

    expect(await openOrCreateDm(fake.client, ME, 'bob')).toBe('!recent:example.org')
  })

  it('clears a left room out of m.direct and starts afresh', async () => {
    // Older accounts carry these, from before leaving was replaced by hiding.
    // Left alone, a dead room would be reopened for ever.
    const fake = fakeClient({
      direct: { [BOB]: ['!left:example.org'], [CAROL]: ['!hers:example.org'] },
      rooms: { '!left:example.org': fakeListedRoom({ roomId: '!left:example.org', membership: 'leave' }) },
      createdRoomId: '!fresh:example.org',
    })

    expect(await openOrCreateDm(fake.client, ME, 'bob')).toBe('!fresh:example.org')
    expect(fake.accountData['m.direct']).toEqual({
      [BOB]: ['!fresh:example.org'],
      [CAROL]: ['!hers:example.org'],
    })
  })

  it('encrypts a new conversation without being asked', async () => {
    // The default, not a setting: a conversation between two people is the
    // case where somebody would be most surprised to learn the server could
    // read along.
    const fake = fakeClient()
    await openOrCreateDm(fake.client, ME, 'bob')

    expect(fake.created[0].initial_state).toEqual([
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    ])
  })

  it('leaves a conversation readable only when told to', async () => {
    const fake = fakeClient()
    await openOrCreateDm(fake.client, ME, 'bob', { encrypted: false })

    expect(fake.created[0].initial_state).toEqual([])
  })

  it('understands a bare name and a full id alike', async () => {
    const bare = fakeClient()
    await openOrCreateDm(bare.client, ME, 'Bob')
    expect(bare.created[0].invite).toEqual([BOB])

    const full = fakeClient()
    await openOrCreateDm(full.client, ME, '@zoe:other.org')
    expect(full.created[0].invite).toEqual(['@zoe:other.org'])
  })
})

describe('openOrCreateSelfRoom', () => {
  it('makes an encrypted room with nobody else in it, and records it', async () => {
    const fake = fakeClient({
      direct: { [BOB]: ['!his:example.org'] },
      createdRoomId: '!me:example.org',
    })

    expect(await openOrCreateSelfRoom(fake.client, ME)).toBe('!me:example.org')
    expect(fake.created).toHaveLength(1)
    // The server refuses an invitation to somebody who is already there.
    expect(fake.created[0]).not.toHaveProperty('invite')
    expect(fake.created[0].preset).toBe('private_chat')
    expect(fake.created[0].initial_state).toEqual([
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    ])
    expect(fake.accountData['m.direct']).toEqual({
      [BOB]: ['!his:example.org'],
      [ME]: ['!me:example.org'],
    })
  })

  it('comes back to the one there is, hidden or not', async () => {
    const fake = fakeClient({
      direct: { [ME]: ['!me:example.org'] },
      rooms: { '!me:example.org': fakeListedRoom({ roomId: '!me:example.org', memberCount: 1, archived: true }) },
    })

    expect(await openOrCreateSelfRoom(fake.client, ME)).toBe('!me:example.org')
    expect(fake.created).toEqual([])
    expect(fake.actions).toEqual(['untag !me:example.org chat.trapez.archived'])
  })

  it('does not come back to one that somebody else is in, or has left', async () => {
    // Another client may have invited somebody into it. Notes meant for
    // nobody else must not land there.
    const fake = fakeClient({
      direct: { [ME]: ['!left:example.org', '!shared:example.org'] },
      rooms: {
        '!left:example.org': fakeListedRoom({ roomId: '!left:example.org', memberCount: 1, membership: 'leave' }),
        '!shared:example.org': fakeListedRoom({ roomId: '!shared:example.org', memberCount: 2 }),
      },
      createdRoomId: '!fresh:example.org',
    })

    expect(await openOrCreateSelfRoom(fake.client, ME)).toBe('!fresh:example.org')
    expect(fake.accountData['m.direct']).toEqual({
      [ME]: ['!left:example.org', '!shared:example.org', '!fresh:example.org'],
    })
  })

  it('is where a direct message to oneself goes', async () => {
    const fake = fakeClient({ createdRoomId: '!me:example.org' })

    expect(await openOrCreateDm(fake.client, ME, 'alice')).toBe('!me:example.org')
    expect(fake.created[0]).not.toHaveProperty('invite')
  })
})

describe('openOrCreateGroupDm', () => {
  it('starts one, marked as a group conversation', async () => {
    const fake = fakeClient({ createdRoomId: '!group:example.org' })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob', 'carol']))
      .toBe('!group:example.org')
    expect(fake.created[0].invite).toEqual([BOB, CAROL])
    // Nothing on the server says "group conversation"; this marker is the
    // whole of the distinction.
    expect(fake.created[0].initial_state)
      .toContainEqual({ type: 'chat.trapez.group_dm', state_key: '', content: {} })
  })

  it('reuses the room with exactly these people in it', async () => {
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!same:example.org',
      isGroupDm: true,
      members: { [ME]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' },
    })] })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob', 'carol']))
      .toBe('!same:example.org')
    expect(fake.created).toEqual([])
  })

  it('starts a new one when the group is not the same', async () => {
    // A group of four is not the group of three it grew from, and what is
    // said to one is not for the other.
    const fake = fakeClient({
      allRooms: [fakeListedRoom({
        roomId: '!three:example.org',
        isGroupDm: true,
        members: { [ME]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' },
      })],
      createdRoomId: '!four:example.org',
    })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob', 'carol', 'dave']))
      .toBe('!four:example.org')
  })

  it('counts people who were invited or have left as part of the group', async () => {
    // Otherwise the same group would be recreated every time somebody had
    // not yet accepted, or had hidden it.
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!pending:example.org',
      isGroupDm: true,
      members: { [ME]: 'Alice' },
      allMembers: { [ME]: 'join', [BOB]: 'invite', [CAROL]: 'leave' },
    })] })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob', 'carol']))
      .toBe('!pending:example.org')
  })

  it('brings a hidden group conversation back', async () => {
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!hidden:example.org',
      isGroupDm: true,
      archived: true,
      members: { [ME]: 'Alice', [BOB]: 'Bob' },
    })] })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob'])).toBe('!hidden:example.org')
    expect(fake.actions).toContain('untag !hidden:example.org chat.trapez.archived')
  })

  it('rejoins one that was actually left', async () => {
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!gone:example.org',
      isGroupDm: true,
      membership: 'leave',
      members: { [ME]: 'Alice', [BOB]: 'Bob' },
      allMembers: { [ME]: 'leave', [BOB]: 'join' },
    })] })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob'])).toBe('!gone:example.org')
    expect(fake.actions).toContain('join !gone:example.org')
  })

  it('ignores one that has been converted into a channel', async () => {
    // Giving it a name is what converting means. It is a channel now, and
    // offering it as "the conversation with Bob" would be wrong.
    const fake = fakeClient({
      allRooms: [fakeListedRoom({
        roomId: '!converted:example.org',
        isGroupDm: true,
        explicitName: 'Project Owl',
        members: { [ME]: 'Alice', [BOB]: 'Bob' },
      })],
      createdRoomId: '!new:example.org',
    })

    expect(await openOrCreateGroupDm(fake.client, ME, ['bob'])).toBe('!new:example.org')
  })

  it('encrypts a group conversation and keeps its marker', async () => {
    // Both state events, in that order. Losing the marker would turn the
    // conversation into an ordinary channel in the room list.
    const fake = fakeClient()
    await openOrCreateGroupDm(fake.client, ME, ['bob', 'carol'])

    expect(fake.created[0].initial_state).toEqual([
      { type: 'chat.trapez.group_dm', state_key: '', content: {} },
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    ])
  })

  it('ignores blank entries in the list of names', async () => {
    // "bob, , carol" is what a trailing comma produces, and it must not mean
    // a fourth person called nothing.
    const fake = fakeClient()
    await openOrCreateGroupDm(fake.client, ME, ['bob', '  ', 'carol', ''])
    expect(fake.created[0].invite).toEqual([BOB, CAROL])
  })
})

describe('addToGroupDm', () => {
  it('starts a new conversation with everyone rather than inviting into this one', async () => {
    // Inviting would either hand the newcomer everything said before they
    // arrived, or leave them looking at a conversation they cannot read.
    const fake = fakeClient({
      rooms: { '!old:example.org': fakeListedRoom({
        roomId: '!old:example.org',
        members: { [ME]: 'Alice', [BOB]: 'Bob' },
      }) },
      createdRoomId: '!wider:example.org',
    })

    expect(await addToGroupDm(fake.client, ME, '!old:example.org', 'carol'))
      .toBe('!wider:example.org')
    expect(fake.created[0].invite).toEqual([BOB, CAROL])
    // The old room is untouched, so nobody loses what was said in it.
    expect(fake.actions).toEqual([])
  })

  it('encrypts the wider conversation it starts', async () => {
    const fake = fakeClient({
      rooms: { '!old:example.org': fakeListedRoom({
        roomId: '!old:example.org',
        members: { [ME]: 'Alice', [BOB]: 'Bob' },
      }) },
    })
    await addToGroupDm(fake.client, ME, '!old:example.org', 'carol')

    expect(fake.created[0].initial_state).toEqual([
      { type: 'chat.trapez.group_dm', state_key: '', content: {} },
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    ])
  })

  it('does nothing for a room this client does not have', async () => {
    const fake = fakeClient()
    expect(await addToGroupDm(fake.client, ME, '!gone:example.org', 'carol')).toBeNull()
    expect(fake.created).toEqual([])
  })
})

describe('nameGroupDm', () => {
  it('sets the name, which is what turns it into a channel', async () => {
    const fake = fakeClient()
    await nameGroupDm(fake.client, '!g:example.org', 'Project Owl')
    expect(fake.actions).toEqual(['name !g:example.org Project Owl'])
  })
})
