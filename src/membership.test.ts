import { describe, expect, it } from 'vitest'
import { acceptInvite, describeInvite, inviteToRoom, leaveOrArchive } from './membership.js'
import { fakeClient, fakeListedRoom, fakeRoom } from './test/fakes.js'

describe('inviteToRoom', () => {
  it('invites a bare name on the user\'s own server', async () => {
    const fake = fakeClient()
    await inviteToRoom(fake.client, '!a:example.org', 'Bob', 'example.org')
    expect(fake.actions).toEqual(['invite @bob:example.org to !a:example.org'])
  })

  it('invites a full id on another server unchanged', async () => {
    const fake = fakeClient()
    await inviteToRoom(fake.client, '!a:example.org', '@carol:other.org', 'example.org')
    expect(fake.actions).toEqual(['invite @carol:other.org to !a:example.org'])
  })

  it('leaves the room\'s own rule alone when no choice is made', async () => {
    const fake = fakeClient({ rooms: { '!a:example.org': fakeRoom({ historyVisibility: 'shared' }) } })

    await inviteToRoom(fake.client, '!a:example.org', 'Bob', 'example.org')
    expect(fake.state).toEqual([])
  })

  it('sets the history rule before it invites anybody', async () => {
    // The order is the point. `client.invite` reads the rule as it stands at
    // that moment to decide whether the newcomer is sent the keys to what
    // was said before them. Setting it afterwards decides nothing.
    const fake = fakeClient({ rooms: { '!a:example.org': fakeRoom({ historyVisibility: 'shared' }) } })

    await inviteToRoom(fake.client, '!a:example.org', 'Bob', 'example.org', 'from-join')

    expect(fake.actions).toEqual([
      'state !a:example.org m.room.history_visibility',
      'invite @bob:example.org to !a:example.org',
    ])
  })

  it('invites nobody when the rule cannot be written', async () => {
    // Inviting anyway would hand over the past to somebody the person was
    // trying to keep it from, and that cannot be taken back.
    const fake = fakeClient({ rooms: { '!a:example.org': fakeRoom({ historyVisibility: 'shared' }) } })
    const refuse = new Error('M_FORBIDDEN')
    ;(fake.client as unknown as { sendStateEvent: () => Promise<never> }).sendStateEvent =
      () => Promise.reject(refuse)

    await expect(inviteToRoom(fake.client, '!a:example.org', 'Bob', 'example.org', 'from-join'))
      .rejects.toThrow('M_FORBIDDEN')
    expect(fake.actions).toEqual([])
  })

  it('still invites when the room already has the chosen rule', async () => {
    const fake = fakeClient({ rooms: { '!a:example.org': fakeRoom({ historyVisibility: 'shared' }) } })

    await inviteToRoom(fake.client, '!a:example.org', 'Bob', 'example.org', 'everything')
    expect(fake.actions).toEqual(['invite @bob:example.org to !a:example.org'])
  })
})

describe('leaveOrArchive', () => {
  it('leaves a channel', async () => {
    const fake = fakeClient({ rooms: { '!c:example.org': fakeListedRoom({ roomId: '!c:example.org' }) } })

    expect(await leaveOrArchive(fake.client, '!c:example.org')).toBe('left')
    expect(fake.actions).toEqual(['leave !c:example.org'])
  })

  it('hides a conversation instead of leaving it', async () => {
    // Leaving a one-to-one room cannot be undone without a new invitation,
    // and takes the history with it. Hiding keeps both.
    const fake = fakeClient({
      direct: { '@bob:example.org': ['!dm:example.org'] },
      rooms: { '!dm:example.org': fakeListedRoom({ roomId: '!dm:example.org' }) },
    })

    expect(await leaveOrArchive(fake.client, '!dm:example.org')).toBe('archived')
    expect(fake.actions).toEqual(['tag !dm:example.org chat.trapez.archived'])
  })

  it('hides a group conversation too, so the same group can be found again', async () => {
    const fake = fakeClient({ rooms: {
      '!g:example.org': fakeListedRoom({ roomId: '!g:example.org', isGroupDm: true }),
    } })

    expect(await leaveOrArchive(fake.client, '!g:example.org')).toBe('archived')
    expect(fake.actions).toEqual(['tag !g:example.org chat.trapez.archived'])
  })

  it('does nothing at all for a room this client does not have', async () => {
    const fake = fakeClient()
    expect(await leaveOrArchive(fake.client, '!gone:example.org')).toBe('unknown-room')
    expect(fake.actions).toEqual([])
  })
})

describe('acceptInvite', () => {
  it('joins the room', async () => {
    const fake = fakeClient()
    await acceptInvite(fake.client, '!a:example.org')
    expect(fake.actions).toEqual(['join !a:example.org'])
  })

  it('records a direct invitation as a conversation', async () => {
    // Without this the room arrives as a nameless channel: nothing on the
    // server remembers that it was meant to be a conversation, only the
    // invitation said so, and the invitation is gone once accepted.
    const fake = fakeClient()
    await acceptInvite(fake.client, '!dm:example.org', {
      isDirect: true,
      inviterId: '@bob:example.org',
    })

    expect(fake.accountData['m.direct'])
      .toEqual({ '@bob:example.org': ['!dm:example.org'] })
  })

  it('adds to an existing conversation list rather than replacing it', async () => {
    const fake = fakeClient({ direct: {
      '@bob:example.org': ['!old:example.org'],
      '@carol:example.org': ['!hers:example.org'],
    } })
    await acceptInvite(fake.client, '!new:example.org', {
      isDirect: true,
      inviterId: '@bob:example.org',
    })

    expect(fake.accountData['m.direct']).toEqual({
      '@bob:example.org': ['!old:example.org', '!new:example.org'],
      '@carol:example.org': ['!hers:example.org'],
    })
  })

  it('leaves m.direct alone for an ordinary channel invitation', async () => {
    const fake = fakeClient({ direct: { '@bob:example.org': ['!dm:example.org'] } })
    await acceptInvite(fake.client, '!channel:example.org')

    expect(fake.accountData['m.direct'])
      .toEqual({ '@bob:example.org': ['!dm:example.org'] })
  })
})

describe('describeInvite', () => {
  /** A room this user has been invited to. */
  function invited({
    roomId = '!i:example.org',
    name = 'a channel',
    inviterId = '@bob:example.org',
    isDirect = false,
  } = {}) {
    return {
      roomId,
      name,
      getMember: () => ({
        events: {
          member: {
            getSender: () => inviterId,
            getContent: () => ({ is_direct: isDirect }),
          },
        },
      }),
    } as never
  }

  const me = '@alice:example.org'

  it('reports who invited, and to what', () => {
    expect(describeInvite(invited({ name: 'planning' }), me)).toMatchObject({
      roomId: '!i:example.org',
      roomName: 'planning',
      inviterId: '@bob:example.org',
      isDirect: false,
    })
  })

  it('tells an invitation from this server apart from one from another', () => {
    // The distinction that decides whether the client joins on its own or
    // asks first. Joining a room on a stranger's server without being asked
    // would publish this user's presence there.
    expect(describeInvite(invited({ inviterId: '@bob:example.org' }), me).isFederated)
      .toBe(false)
    expect(describeInvite(invited({ inviterId: '@zoe:other.org' }), me).isFederated)
      .toBe(true)
  })

  it('notices an invitation that asks for a conversation', () => {
    expect(describeInvite(invited({ isDirect: true }), me).isDirect).toBe(true)
  })

  it('falls back to the room id when an invitation names no room', () => {
    expect(describeInvite(invited({ name: '' }), me).roomName).toBe('!i:example.org')
  })

  it('survives an invitation whose membership event this client cannot read', () => {
    // It happens: an invite seen before its state has synced. Throwing here
    // would take down the handler that answers every other invitation too.
    const bare = {
      roomId: '!b:example.org',
      name: 'bare',
      getMember: () => null,
    } as never

    expect(describeInvite(bare, me)).toMatchObject({
      roomId: '!b:example.org',
      inviterId: '',
      isDirect: false,
    })
  })
})
