import { describe, expect, it } from 'vitest'
import { aliasFromName, createChannel, listPublicRooms } from './channels.js'
import { fakeClient, fakeListedRoom } from './test/fakes.js'

describe('aliasFromName', () => {
  it('lowercases and hyphenates', () => {
    expect(aliasFromName('General Chat')).toBe('general-chat')
  })

  it('drops what an alias may not contain', () => {
    expect(aliasFromName('Q3 Planning! (2026)')).toBe('q3-planning-2026')
  })

  it('collapses a run of spaces into one hyphen', () => {
    expect(aliasFromName('too   many   spaces')).toBe('too-many-spaces')
  })

  it('keeps hyphens and underscores, which aliases allow', () => {
    expect(aliasFromName('build_and-test')).toBe('build_and-test')
  })

  it('gives nothing back for a name made only of punctuation', () => {
    // The caller leaves the alias out entirely in that case, rather than
    // asking the server to create `#:server`.
    expect(aliasFromName('!!! ???')).toBe('')
  })

  it('strips non-Latin letters rather than passing them through', () => {
    // Worth pinning down because it is a real limitation, not a nicety: a
    // channel called "Übersicht" gets the alias "bersicht". Matrix aliases
    // allow more than this, so narrowing it here is a choice — and one that
    // deserves revisiting when the client is used in anger in German.
    expect(aliasFromName('Übersicht')).toBe('bersicht')
  })
})

describe('createChannel', () => {
  it('makes a public channel public, and publishes it', async () => {
    const fake = fakeClient()
    await createChannel(fake.client, { name: 'general', isPublic: true, federate: true, encrypted: false })

    expect(fake.created[0]).toMatchObject({
      name: 'general',
      room_alias_name: 'general',
      visibility: 'public',
      preset: 'public_chat',
    })
    // Newer Synapse does not put a room in the directory just because it is
    // public; it has to be asked.
    expect(fake.actions).toContain('publish')
  })

  it('makes a private channel invite-only, and does not publish it', async () => {
    const fake = fakeClient()
    await createChannel(fake.client, { name: 'secret', isPublic: false, federate: true, encrypted: true })

    expect(fake.created[0]).toMatchObject({
      visibility: 'private',
      preset: 'private_chat',
    })
    expect(fake.actions).not.toContain('publish')
  })

  it('records whether other servers may take part', async () => {
    // `m.federate` is in the creation content because it cannot be changed
    // afterwards — the room would have to be recreated.
    const fake = fakeClient()
    await createChannel(fake.client, { name: 'local', isPublic: false, federate: false, encrypted: true })

    expect(fake.created[0].creation_content).toEqual({ 'm.federate': false })
  })

  it('leaves the alias out when the name yields none', async () => {
    const fake = fakeClient()
    await createChannel(fake.client, { name: '???', isPublic: false, federate: true, encrypted: true })

    expect(fake.created[0]).not.toHaveProperty('room_alias_name')
  })

  it('creates an encrypted channel encrypted from its first message', async () => {
    const fake = fakeClient()
    await createChannel(fake.client, { name: 'secret', isPublic: false, federate: true, encrypted: true })

    expect(fake.created[0].initial_state).toEqual([
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    ])
  })

  it('leaves the encryption event out of a channel that is not encrypted', async () => {
    // Not an empty list: a room created with an empty `initial_state` is the
    // same room, but the absence says plainly that nothing was intended.
    const fake = fakeClient()
    await createChannel(fake.client, { name: 'general', isPublic: true, federate: true, encrypted: false })

    expect(fake.created[0]).not.toHaveProperty('initial_state')
  })

  it('still returns the new room when publishing is refused', async () => {
    // Plenty of servers only let an administrator publish. The channel works;
    // it is just not browsable, and that must not look like a failure.
    const fake = fakeClient()
    ;(fake.client as unknown as { setRoomDirectoryVisibility: () => Promise<void> })
      .setRoomDirectoryVisibility = () => Promise.reject(new Error('M_FORBIDDEN'))

    await expect(
      createChannel(fake.client, { name: 'open', isPublic: true, federate: true, encrypted: false }),
    ).resolves.toBe('!created:example.org')
  })
})

describe('listPublicRooms', () => {
  it('lists what the server directory offers', async () => {
    const fake = fakeClient({ directory: [
      { room_id: '!a:example.org', name: 'general', topic: 'all things', num_joined_members: 12 },
    ] })

    expect(await listPublicRooms(fake.client)).toEqual([{
      roomId: '!a:example.org',
      name: 'general',
      topic: 'all things',
      memberCount: 12,
      alias: undefined,
      alreadyJoined: false,
    }])
  })

  it('says which of them the user is already in', async () => {
    const fake = fakeClient({
      directory: [{ room_id: '!a:example.org', num_joined_members: 1 }],
      allRooms: [fakeListedRoom({ roomId: '!a:example.org' })],
    })

    expect((await listPublicRooms(fake.client))[0].alreadyJoined).toBe(true)
  })

  it('falls back to the alias, then the room id, when a room has no name', async () => {
    const fake = fakeClient({ directory: [
      { room_id: '!a:example.org', canonical_alias: '#named:example.org', num_joined_members: 1 },
      { room_id: '!b:example.org', num_joined_members: 1 },
    ] })

    const rooms = await listPublicRooms(fake.client)
    expect(rooms.map((r) => r.name)).toEqual(['#named:example.org', '!b:example.org'])
  })

  it('adds private channels the user is in, which no directory lists', async () => {
    // Without this, whoever created a private channel could not find it in
    // the list they just used to create it.
    const fake = fakeClient({
      allRooms: [fakeListedRoom({ roomId: '!p:example.org', name: 'secret', joinRule: 'invite' })],
    })

    expect(await listPublicRooms(fake.client)).toEqual([{
      roomId: '!p:example.org',
      name: 'secret',
      topic: undefined,
      memberCount: 2,
      alias: undefined,
      alreadyJoined: true,
      isPrivate: true,
    }])
  })

  it('leaves out spaces, conversations and unconverted group conversations', async () => {
    const fake = fakeClient({
      direct: { '@bob:example.org': ['!dm:example.org'] },
      allRooms: [
        fakeListedRoom({ roomId: '!space:example.org', isSpace: true }),
        fakeListedRoom({ roomId: '!dm:example.org' }),
        fakeListedRoom({ roomId: '!group:example.org', isGroupDm: true }),
        fakeListedRoom({ roomId: '!real:example.org', name: 'a real channel' }),
      ],
    })

    expect((await listPublicRooms(fake.client)).map((r) => r.roomId))
      .toEqual(['!real:example.org'])
  })

  it('does list a group conversation that has been given a name', async () => {
    // Naming one is what converting it means: from that point it is an
    // ordinary private channel and belongs in the list.
    const fake = fakeClient({ allRooms: [
      fakeListedRoom({
        roomId: '!converted:example.org',
        name: 'Project Owl',
        isGroupDm: true,
        explicitName: 'Project Owl',
      }),
    ] })

    expect((await listPublicRooms(fake.client)).map((r) => r.name)).toEqual(['Project Owl'])
  })

  it('does not list a room twice when it is both joined and in the directory', async () => {
    const fake = fakeClient({
      directory: [{ room_id: '!a:example.org', name: 'general', num_joined_members: 3 }],
      allRooms: [fakeListedRoom({ roomId: '!a:example.org', name: 'general' })],
    })

    expect(await listPublicRooms(fake.client)).toHaveLength(1)
  })
})
