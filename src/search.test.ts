import { describe, expect, it } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import {
  buildSearchRequest,
  isEncryptedRoom,
  localSearch,
  matchesSearchTerm,
  searchMessages,
  serverSearch,
  toSearchHits,
} from './search.js'
import { fakeEvent, fakeMessage, fakeRoom } from './test/fakes.js'

/** A room event as the `/search` endpoint hands it back. */
function hit(options: {
  id?: string
  roomId?: string
  sender?: string
  body?: string
  ts?: number
  rank?: number
  type?: string
  content?: Record<string, unknown>
} = {}) {
  const {
    id = '$one:example.org',
    roomId = '!general:example.org',
    sender = '@alice:example.org',
    body = 'the quarterly report',
    ts = 1_700_000_000_000,
    rank = 0.5,
    type = 'm.room.message',
    content,
  } = options
  return {
    rank,
    result: {
      event_id: id,
      room_id: roomId,
      sender,
      origin_server_ts: ts,
      type,
      content: content ?? { msgtype: 'm.text', body },
    },
  }
}

function searchResponse(hits: Record<string, unknown>[], count = hits.length) {
  return { search_categories: { room_events: { count, results: hits } } }
}

/** A client that answers `/search` with whatever it was given. */
function searchingClient(
  answer: unknown,
  options: { rooms?: Room[] } = {},
): { client: MatrixClient; requests: unknown[] } {
  const requests: unknown[] = []
  const client = {
    search: async (params: { body: unknown }) => {
      requests.push(params.body)
      if (answer instanceof Error) throw answer
      return answer
    },
    getRooms: () => options.rooms ?? [],
    getRoom: (roomId: string) =>
      (options.rooms ?? []).find((r) => r.roomId === roomId) ?? null,
  } as unknown as MatrixClient
  return { client, requests }
}

describe('buildSearchRequest', () => {
  it('asks the server for message bodies, newest first', () => {
    const body = buildSearchRequest({ term: 'quarterly' })
    const events = body.search_categories.room_events

    expect(events.search_term).toBe('quarterly')
    expect(events.keys).toEqual(['content.body'])
    expect(events.order_by).toBe('recent')
  })

  it('carries a room filter only when one was asked for', () => {
    const unfiltered = buildSearchRequest({ term: 'x' })
    expect(unfiltered.search_categories.room_events.filter?.rooms).toBeUndefined()

    const filtered = buildSearchRequest({ term: 'x', roomIds: ['!a:example.org'] })
    expect(filtered.search_categories.room_events.filter?.rooms).toEqual(['!a:example.org'])
  })

  it('carries a sender filter only when one was asked for', () => {
    const unfiltered = buildSearchRequest({ term: 'x' })
    expect(unfiltered.search_categories.room_events.filter?.senders).toBeUndefined()

    const filtered = buildSearchRequest({ term: 'x', senders: ['@bob:example.org'] })
    expect(filtered.search_categories.room_events.filter?.senders).toEqual([
      '@bob:example.org',
    ])
  })

  it('asks for the sender profiles, so a hit can name who wrote it', () => {
    // Without this the result carries a user id and nothing else, and a list
    // of `@u7:example.org` is not a list anybody can read.
    const body = buildSearchRequest({ term: 'x' })
    expect(body.search_categories.room_events.event_context?.include_profile).toBe(true)
  })

  it('caps how much comes back', () => {
    expect(buildSearchRequest({ term: 'x' }).search_categories.room_events.filter?.limit)
      .toBe(20)
    expect(
      buildSearchRequest({ term: 'x', limit: 5 }).search_categories.room_events.filter
        ?.limit,
    ).toBe(5)
  })
})

describe('toSearchHits', () => {
  it('reads what matters out of a result', () => {
    expect(toSearchHits(searchResponse([hit()]))).toEqual([
      {
        eventId: '$one:example.org',
        roomId: '!general:example.org',
        sender: '@alice:example.org',
        senderDisplayName: '@alice:example.org',
        body: 'the quarterly report',
        timestamp: 1_700_000_000_000,
        rank: 0.5,
      },
    ])
  })

  it('uses the display name the server sent along, where it sent one', () => {
    const withProfile = searchResponse([
      {
        ...hit(),
        context: { profile_info: { '@alice:example.org': { displayname: 'Alice' } } },
      },
    ])

    expect(toSearchHits(withProfile)[0].senderDisplayName).toBe('Alice')
  })

  it('leaves out anything that is not a text message', () => {
    // A search for "report" matches the body of an image called report.png
    // as readily as a sentence. Showing it as a message would be a lie about
    // what was said.
    const hits = toSearchHits(
      searchResponse([
        hit({ id: '$text:example.org' }),
        hit({ id: '$image:example.org', content: { msgtype: 'm.image', body: 'report.png' } }),
        hit({ id: '$state:example.org', type: 'm.room.topic', content: { topic: 'report' } }),
      ]),
    )

    expect(hits.map((h) => h.eventId)).toEqual(['$text:example.org'])
  })

  it('survives a response with nothing in it', () => {
    expect(toSearchHits({})).toEqual([])
    expect(toSearchHits({ search_categories: { room_events: {} } })).toEqual([])
    expect(toSearchHits(null)).toEqual([])
  })
})

describe('matchesSearchTerm', () => {
  it('ignores case', () => {
    expect(matchesSearchTerm('The Quarterly Report', 'quarterly')).toBe(true)
  })

  it('wants every word, in any order', () => {
    expect(matchesSearchTerm('the quarterly report', 'report quarterly')).toBe(true)
    expect(matchesSearchTerm('the quarterly report', 'quarterly budget')).toBe(false)
  })

  it('matches nothing on an empty term', () => {
    expect(matchesSearchTerm('anything', '   ')).toBe(false)
  })
})

describe('isEncryptedRoom', () => {
  it('is false for a room with no encryption state', () => {
    expect(isEncryptedRoom(fakeRoom())).toBe(false)
  })

  it('is true once the room carries m.room.encryption', () => {
    // There is no encryption in Trapez yet (M3). This is what tells the
    // search, when there is, that the server cannot look inside this room.
    const room = {
      roomId: '!secret:example.org',
      currentState: {
        getStateEvents: (type: string) =>
          type === 'm.room.encryption'
            ? { getContent: () => ({ algorithm: 'm.megolm.v1.aes-sha2' }) }
            : null,
      },
    } as unknown as Room
    expect(isEncryptedRoom(room)).toBe(true)
  })
})

describe('serverSearch', () => {
  it('asks the homeserver and hands back what it found', async () => {
    const { client, requests } = searchingClient(searchResponse([hit()], 1))

    const outcome = await serverSearch(client, { term: 'quarterly' })

    expect(outcome.source).toBe('server')
    expect(outcome.count).toBe(1)
    expect(outcome.hits.map((h) => h.body)).toEqual(['the quarterly report'])
    expect(requests).toHaveLength(1)
  })

  it('counts what came back when the server gives no total', async () => {
    const { client } = searchingClient({
      search_categories: { room_events: { results: [hit()] } },
    })

    expect((await serverSearch(client, { term: 'quarterly' })).count).toBe(1)
  })

  it('does not ask at all for an empty term', async () => {
    const { client, requests } = searchingClient(searchResponse([]))

    const outcome = await serverSearch(client, { term: '  ' })

    expect(outcome.hits).toEqual([])
    expect(requests).toEqual([])
  })

  it('reports the rooms it could not look inside', async () => {
    // The whole reason this field exists: once rooms are encrypted (M3) the
    // homeserver has only ciphertext to index, so a server-side search is
    // silently incomplete. Saying which rooms were missed is the difference
    // between "no results" and "no results here".
    const encrypted = {
      roomId: '!secret:example.org',
      name: 'secrets',
      currentState: {
        getStateEvents: (type: string) =>
          type === 'm.room.encryption' ? { getContent: () => ({}) } : null,
      },
    } as unknown as Room
    const { client } = searchingClient(searchResponse([]), {
      rooms: [fakeRoom({ roomId: '!open:example.org' }), encrypted],
    })

    const outcome = await serverSearch(client, { term: 'anything' })

    expect(outcome.unsearchableRoomIds).toEqual(['!secret:example.org'])
  })
})

describe('localSearch', () => {
  it('looks through the messages already loaded', async () => {
    const rooms = [
      fakeRoom({
        roomId: '!a:example.org',
        events: [
          fakeMessage('the quarterly report is late', { id: '$a1:example.org' }),
          fakeMessage('lunch?', { id: '$a2:example.org' }),
        ],
      }),
      fakeRoom({
        roomId: '!b:example.org',
        events: [fakeMessage('quarterly numbers', { id: '$b1:example.org' })],
      }),
    ]
    const { client } = searchingClient(searchResponse([]), { rooms })

    const outcome = await localSearch(client, { term: 'quarterly' })

    expect(outcome.source).toBe('local')
    expect(outcome.hits.map((h) => h.eventId).sort()).toEqual([
      '$a1:example.org',
      '$b1:example.org',
    ])
  })

  it('honours the room and sender filters', async () => {
    const rooms = [
      fakeRoom({
        roomId: '!a:example.org',
        events: [
          fakeMessage('quarterly', { id: '$mine:example.org', sender: '@alice:example.org' }),
          fakeMessage('quarterly', { id: '$theirs:example.org', sender: '@bob:example.org' }),
        ],
      }),
      fakeRoom({
        roomId: '!b:example.org',
        events: [fakeMessage('quarterly', { id: '$elsewhere:example.org' })],
      }),
    ]
    const { client } = searchingClient(searchResponse([]), { rooms })

    const outcome = await localSearch(client, {
      term: 'quarterly',
      roomIds: ['!a:example.org'],
      senders: ['@bob:example.org'],
    })

    expect(outcome.hits.map((h) => h.eventId)).toEqual(['$theirs:example.org'])
  })

  it('names the sender the way the room does', async () => {
    const rooms = [
      fakeRoom({
        roomId: '!a:example.org',
        members: { '@alice:example.org': 'Alice' },
        events: [fakeMessage('quarterly', { sender: '@alice:example.org' })],
      }),
      fakeRoom({
        roomId: '!b:example.org',
        events: [fakeMessage('quarterly', { sender: '@stranger:example.org' })],
      }),
    ]
    const { client } = searchingClient(searchResponse([]), { rooms })

    const outcome = await localSearch(client, { term: 'quarterly' })

    expect(outcome.hits.map((h) => h.senderDisplayName).sort()).toEqual([
      '@stranger:example.org',
      'Alice',
    ])
  })

  it('leaves out anything that is not a text message', async () => {
    const rooms = [
      fakeRoom({
        roomId: '!a:example.org',
        events: [
          fakeMessage('quarterly', { id: '$said:example.org' }),
          fakeEvent({
            id: '$sent:example.org',
            content: { msgtype: 'm.file', body: 'quarterly.pdf' },
          }),
          fakeEvent({
            id: '$topic:example.org',
            type: 'm.room.topic',
            content: { topic: 'quarterly' },
          }),
        ],
      }),
    ]
    const { client } = searchingClient(searchResponse([]), { rooms })

    expect((await localSearch(client, { term: 'quarterly' })).hits.map((h) => h.eventId))
      .toEqual(['$said:example.org'])
  })

  it('does not go looking for an empty term', async () => {
    const rooms = [fakeRoom({ events: [fakeMessage('anything')] })]
    const { client } = searchingClient(searchResponse([]), { rooms })

    expect(await localSearch(client, { term: '  ' })).toEqual({
      hits: [],
      count: 0,
      source: 'local',
      unsearchableRoomIds: [],
    })
  })

  it('shows the newest first and stops at the limit', async () => {
    const rooms = [
      fakeRoom({
        roomId: '!a:example.org',
        events: [
          fakeMessage('quarterly one', { id: '$old:example.org', ts: 1 }),
          fakeMessage('quarterly two', { id: '$mid:example.org', ts: 2 }),
          fakeMessage('quarterly three', { id: '$new:example.org', ts: 3 }),
        ],
      }),
    ]
    const { client } = searchingClient(searchResponse([]), { rooms })

    const outcome = await localSearch(client, { term: 'quarterly', limit: 2 })

    expect(outcome.hits.map((h) => h.eventId)).toEqual(['$new:example.org', '$mid:example.org'])
    expect(outcome.count).toBe(3)
  })
})

describe('searchMessages', () => {
  it('asks the homeserver unless told otherwise', async () => {
    const { client, requests } = searchingClient(searchResponse([hit()]))

    await searchMessages(client, { term: 'quarterly' })

    expect(requests).toHaveLength(1)
  })

  it('takes another way of searching without any of its callers changing', async () => {
    // This is the seam the encrypted-room fallback goes into at M3: the
    // caller asks for a search, and what answers it is replaceable.
    const { client, requests } = searchingClient(searchResponse([hit()]))

    const outcome = await searchMessages(client, { term: 'quarterly' }, localSearch)

    expect(requests).toEqual([])
    expect(outcome.source).toBe('local')
  })
})
