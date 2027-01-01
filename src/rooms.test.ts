import { describe, expect, it } from 'vitest'
import { getDmPeerByRoom, getDmRoomIds, mapRoom, sortRooms } from './rooms.js'
import { fakeClient, fakeListedRoom, fakeRoom } from './test/fakes.js'

describe('mapRoom', () => {
  it('carries across the things the sidebar and header need', () => {
    const room = mapRoom(fakeRoom({
      roomId: '!a:example.org',
      name: 'general',
      topic: 'anything and everything',
      memberCount: 7,
    }))

    expect(room).toMatchObject({
      roomId: '!a:example.org',
      name: 'general',
      topic: 'anything and everything',
      memberCount: 7,
    })
  })

  it('calls a room private when it can only be joined by invitation', () => {
    expect(mapRoom(fakeRoom({ joinRule: 'invite' })).isPrivate).toBe(true)
    expect(mapRoom(fakeRoom({ joinRule: 'public' })).isPrivate).toBe(false)
  })

  it('does not call a knock room private, because it is not invite-only', () => {
    // Worth pinning down: `isPrivate` drives the padlock in the sidebar, and
    // a room anyone may ask to join should not wear one.
    expect(mapRoom(fakeRoom({ joinRule: 'knock' })).isPrivate).toBe(false)
  })

  it('survives a room with no topic and no join rule', () => {
    const room = mapRoom(fakeRoom({ topic: undefined, joinRule: undefined }))
    expect(room.topic).toBeUndefined()
    expect(room.isPrivate).toBe(false)
  })

  it('marks a space as one', () => {
    expect(mapRoom(fakeRoom({ isSpace: true })).isSpace).toBe(true)
  })
})

describe('reading m.direct', () => {
  const direct = {
    '@bob:example.org': ['!one:example.org'],
    '@carol:example.org': ['!two:example.org', '!three:example.org'],
  }

  it('collects every room any conversation uses', () => {
    expect(getDmRoomIds(fakeClient({ direct }).client))
      .toEqual(new Set(['!one:example.org', '!two:example.org', '!three:example.org']))
  })

  it('says who each room is a conversation with', () => {
    expect(getDmPeerByRoom(fakeClient({ direct }).client)).toEqual({
      '!one:example.org': '@bob:example.org',
      '!two:example.org': '@carol:example.org',
      '!three:example.org': '@carol:example.org',
    })
  })

  it('finds nothing when the account data has never been written', () => {
    // A brand-new account. Throwing here would stop the first sync.
    expect(getDmRoomIds(fakeClient().client)).toEqual(new Set())
    expect(getDmPeerByRoom(fakeClient().client)).toEqual({})
  })
})

describe('sortRooms', () => {
  const ME = '@alice:example.org'
  const BOB = '@bob:example.org'
  const CAROL = '@carol:example.org'

  it('marks the room a person has with nobody but themselves', () => {
    const conversations = (memberCount: number) => sortRooms(fakeClient({
      direct: { [ME]: ['!me:example.org'], [BOB]: ['!dm:example.org'] },
      allRooms: [
        fakeListedRoom({ roomId: '!me:example.org', memberCount }),
        // Bob left: one person in it, and still not a note to oneself.
        fakeListedRoom({ roomId: '!dm:example.org', memberCount: 1 }),
      ],
    }).client).conversations.map((r) => [r.roomId, r.isSelf])

    expect(conversations(1)).toEqual([['!me:example.org', true], ['!dm:example.org', undefined]])
    // Invited or joined, a second person makes it an ordinary conversation.
    expect(conversations(2)).toEqual([['!me:example.org', undefined], ['!dm:example.org', undefined]])
  })

  it('puts spaces, channels and conversations in their own lists', () => {
    const fake = fakeClient({
      direct: { [BOB]: ['!dm:example.org'] },
      allRooms: [
        fakeListedRoom({ roomId: '!space:example.org', name: 'Workspace', isSpace: true }),
        fakeListedRoom({ roomId: '!chan:example.org', name: 'general' }),
        fakeListedRoom({ roomId: '!dm:example.org', name: 'Bob' }),
        fakeListedRoom({
          roomId: '!group:example.org',
          isGroupDm: true,
          members: { [ME]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' },
        }),
      ],
    })

    const sorted = sortRooms(fake.client)
    expect(sorted.spaces.map((r) => r.name)).toEqual(['Workspace'])
    expect(sorted.channels.map((r) => r.name)).toEqual(['general'])
    expect(sorted.conversations.map((r) => r.roomId))
      .toEqual(['!dm:example.org', '!group:example.org'])
  })

  it('leaves out rooms that have only been offered', () => {
    // An invitation not yet accepted is not a room you are in, and showing it
    // in the list beside the rest would say otherwise.
    const fake = fakeClient({ allRooms: [
      fakeListedRoom({ roomId: '!invited:example.org', membership: 'invite' }),
      fakeListedRoom({ roomId: '!joined:example.org' }),
    ] })

    expect(sortRooms(fake.client).channels.map((r) => r.roomId))
      .toEqual(['!joined:example.org'])
  })

  it('hides an archived conversation but keeps the person it is with', () => {
    const fake = fakeClient({
      direct: { [BOB]: ['!hidden:example.org'], [CAROL]: ['!shown:example.org'] },
      allRooms: [
        fakeListedRoom({ roomId: '!hidden:example.org', archived: true }),
        fakeListedRoom({ roomId: '!shown:example.org' }),
      ],
    })

    const sorted = sortRooms(fake.client)
    expect(sorted.conversations.map((r) => r.roomId)).toEqual(['!shown:example.org'])
    // Which person each conversation is with, so the sidebar can show their
    // presence rather than the room's.
    expect(sorted.conversations[0].dmPeerUserId).toBe(CAROL)
  })

  it('names a group conversation after the people in it, in a fixed order', () => {
    // Fixed, so that the same group reads the same way for everybody in it.
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!group:example.org',
      isGroupDm: true,
      members: { [ME]: 'Alice', [CAROL]: 'Carol', [BOB]: 'Bob' },
    })] })

    expect(sortRooms(fake.client).conversations[0].name).toBe('Bob, Carol')
  })

  it('falls back to the room\'s own name when nobody has arrived yet', () => {
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!empty:example.org',
      name: 'Empty room',
      isGroupDm: true,
      members: { [ME]: 'Alice' },
    })] })

    expect(sortRooms(fake.client).conversations[0].name).toBe('Empty room')
  })

  it('treats a named group conversation as the channel it has become', () => {
    const fake = fakeClient({ allRooms: [fakeListedRoom({
      roomId: '!converted:example.org',
      name: 'Project Owl',
      isGroupDm: true,
      explicitName: 'Project Owl',
      members: { [ME]: 'Alice', [BOB]: 'Bob' },
    })] })

    const sorted = sortRooms(fake.client)
    expect(sorted.channels.map((r) => r.name)).toEqual(['Project Owl'])
    expect(sorted.conversations).toEqual([])
  })

  it('does not hide a channel that somehow carries the archived tag', () => {
    // Archiving is for conversations. A channel is left, not hidden, so a
    // stray tag must not make one disappear from the sidebar.
    const fake = fakeClient({ allRooms: [
      fakeListedRoom({ roomId: '!chan:example.org', name: 'general', archived: true }),
    ] })

    expect(sortRooms(fake.client).channels.map((r) => r.name)).toEqual(['general'])
  })
})
