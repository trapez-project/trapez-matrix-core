import { describe, expect, it } from 'vitest'
import { getRoomMembers } from './members.js'
import { fakeClient, fakeJoinedRoom } from './test/fakes.js'

describe('getRoomMembers', () => {
  it('lists everyone who has joined', () => {
    const fake = fakeClient({ rooms: {
      '!a:example.org': fakeJoinedRoom({
        '@alice:example.org': 'Alice',
        '@bob:example.org': 'Bob',
      }),
    } })

    expect(getRoomMembers(fake.client, '!a:example.org')).toEqual([
      { userId: '@alice:example.org', displayName: 'Alice' },
      { userId: '@bob:example.org', displayName: 'Bob' },
    ])
  })

  it('falls back to the user id when someone has set no name', () => {
    const fake = fakeClient({ rooms: {
      '!a:example.org': fakeJoinedRoom({ '@quiet:example.org': '' }),
    } })

    expect(getRoomMembers(fake.client, '!a:example.org'))
      .toEqual([{ userId: '@quiet:example.org', displayName: '@quiet:example.org' }])
  })

  it('returns nothing for a room this client does not have', () => {
    // Happens for real: a room id from a stale link, or one left in another
    // tab. Throwing here would take the member list down with it.
    expect(getRoomMembers(fakeClient().client, '!gone:example.org')).toEqual([])
  })
})
