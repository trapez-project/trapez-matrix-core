import { SearchOrderBy } from 'matrix-js-sdk'
import type { ISearchRequestBody, MatrixClient } from 'matrix-js-sdk'
import { isRoomEncrypted } from './encryption.js'

/**
 * Finding something that was said.
 *
 * Matrix has a server-side search endpoint, and using it is the only way to
 * reach messages that are not in memory — which, with an initial sync limit of
 * thirty events a room, is nearly all of them.
 *
 * **It is not the whole answer.** Rooms can be encrypted, and a homeserver
 * cannot index ciphertext: a server-side search through an encrypted room
 * returns nothing and says nothing about why. So the search is written as a
 * *strategy* rather than a single function. `serverSearch` asks the
 * homeserver; `localSearch` looks through what the client already holds, which
 * is all an encrypted room has. Callers ask `searchMessages` and do not care
 * which answered.
 *
 * `unsearchableRoomIds` is how an incomplete answer says so out loud. A caller
 * that drops it shows "no results" for a conversation that is full of them.
 */

/** What somebody is looking for. */
export interface SearchQuery {
  /** The words. Every one of them has to appear. */
  term: string
  /** Limit the search to these rooms. */
  roomIds?: string[]
  /** Limit the search to what these people wrote. */
  senders?: string[]
  /** How many results to ask for. */
  limit?: number
}

/** One message the search found. */
export interface SearchHit {
  eventId: string
  roomId: string
  sender: string
  senderDisplayName: string
  body: string
  timestamp: number
  /** How well the server thought it matched; 0 for a local search. */
  rank: number
}

export interface SearchOutcome {
  hits: SearchHit[]
  /** How many matched in all, which can exceed what came back. */
  count: number
  /** Which of the two answered. */
  source: 'server' | 'local'
  /**
   * Rooms this search could not look inside, because they are encrypted.
   * A caller that ignores it shows "no results" for a conversation that is
   * full of them.
   */
  unsearchableRoomIds: string[]
}

/** How a search is carried out. The seam the encrypted-room fallback fits. */
export type SearchStrategy = (
  client: MatrixClient,
  query: SearchQuery,
) => Promise<SearchOutcome>

const DEFAULT_LIMIT = 20

/** The request body for Matrix's `/search`, as this client asks it. */
export function buildSearchRequest(query: SearchQuery): ISearchRequestBody {
  const { term, roomIds, senders, limit = DEFAULT_LIMIT } = query
  return {
    search_categories: {
      room_events: {
        search_term: term,
        // Only what was said. `content.name` and `content.topic` would make a
        // search for a word turn up every channel whose title contains it,
        // mixed in among the messages with no way to tell them apart.
        keys: ['content.body'],
        order_by: SearchOrderBy.Recent,
        filter: {
          limit,
          ...(roomIds?.length ? { rooms: roomIds } : {}),
          ...(senders?.length ? { senders } : {}),
        },
        // Without the profiles a result carries a user id and nothing else,
        // and a list of `@u7:example.org` is not a list anybody can read.
        event_context: { before_limit: 0, after_limit: 0, include_profile: true },
      },
    },
  }
}

interface RawResult {
  rank?: number
  result?: {
    event_id?: string
    room_id?: string
    sender?: string
    origin_server_ts?: number
    type?: string
    content?: Record<string, unknown>
  }
  context?: { profile_info?: Record<string, { displayname?: string }> }
}

/** What a `/search` response says, in this library's shapes. */
export function toSearchHits(response: unknown): SearchHit[] {
  const results = (response as { search_categories?: { room_events?: { results?: RawResult[] } } })
    ?.search_categories?.room_events?.results
  if (!Array.isArray(results)) return []

  const hits: SearchHit[] = []
  for (const entry of results) {
    const event = entry?.result
    // A search for "report" matches an image called report.png as readily as
    // a sentence. Listing it among the messages would be a lie about what
    // was said; so would a topic change.
    if (!event?.event_id || event.type !== 'm.room.message') continue
    if (event.content?.msgtype !== 'm.text') continue

    const sender = event.sender ?? ''
    hits.push({
      eventId: event.event_id,
      roomId: event.room_id ?? '',
      sender,
      senderDisplayName: entry.context?.profile_info?.[sender]?.displayname || sender,
      body: String(event.content?.body ?? ''),
      timestamp: event.origin_server_ts ?? 0,
      rank: entry.rank ?? 0,
    })
  }
  return hits
}

/**
 * Whether a message answers a search term.
 *
 * Every word, in any order, case ignored — which is what people expect of a
 * search box, and what the local fallback has to do for itself because there
 * is no server doing it.
 */
export function matchesSearchTerm(body: string, term: string): boolean {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  const haystack = body.toLowerCase()
  return words.every((word) => haystack.includes(word))
}

function unsearchable(client: MatrixClient, query: SearchQuery): string[] {
  const wanted = query.roomIds?.length ? new Set(query.roomIds) : null
  return client
    .getRooms()
    .filter((room) => (!wanted || wanted.has(room.roomId)) && isRoomEncrypted(room))
    .map((room) => room.roomId)
}

/** The search that asks the homeserver's own index. */
export const serverSearch: SearchStrategy = async (client, query) => {
  const term = query.term.trim()
  if (!term) {
    return { hits: [], count: 0, source: 'server', unsearchableRoomIds: [] }
  }

  const response = await client.search({ body: buildSearchRequest({ ...query, term }) })
  const hits = toSearchHits(response)
  const count =
    (response as { search_categories?: { room_events?: { count?: number } } })
      ?.search_categories?.room_events?.count ?? hits.length

  return { hits, count, source: 'server', unsearchableRoomIds: unsearchable(client, query) }
}

/**
 * The same search over the messages the client already holds.
 *
 * It finds only what has been synced — the last events of each room, plus
 * whatever has been read since — so it is not a replacement for the
 * homeserver's index. It is what an encrypted room has instead of one,
 * because there the client is the only party that can read anything at all.
 */
export const localSearch: SearchStrategy = async (client, query) => {
  const term = query.term.trim()
  if (!term) return { hits: [], count: 0, source: 'local', unsearchableRoomIds: [] }

  const wantedRooms = query.roomIds?.length ? new Set(query.roomIds) : null
  const wantedSenders = query.senders?.length ? new Set(query.senders) : null
  const hits: SearchHit[] = []

  for (const room of client.getRooms()) {
    if (wantedRooms && !wantedRooms.has(room.roomId)) continue
    for (const event of room.getLiveTimeline().getEvents()) {
      if (event.getType() !== 'm.room.message') continue
      const content = event.getContent() as Record<string, unknown>
      if (content.msgtype !== 'm.text') continue
      const sender = event.getSender() ?? ''
      if (wantedSenders && !wantedSenders.has(sender)) continue
      const body = String(content.body ?? '')
      if (!matchesSearchTerm(body, term)) continue

      hits.push({
        eventId: event.getId() ?? '',
        roomId: room.roomId,
        sender,
        senderDisplayName: room.getMember?.(sender)?.name || sender,
        body,
        timestamp: event.getTs(),
        rank: 0,
      })
    }
  }

  hits.sort((a, b) => b.timestamp - a.timestamp)
  return {
    hits: hits.slice(0, query.limit ?? DEFAULT_LIMIT),
    count: hits.length,
    source: 'local',
    unsearchableRoomIds: [],
  }
}

/**
 * Finds messages.
 *
 * The strategy is an argument so that the caller never has to learn which one
 * ran — which is the point: at M3 an encrypted room gets a different one, and
 * nothing above this line changes.
 */
export async function searchMessages(
  client: MatrixClient,
  query: SearchQuery,
  strategy: SearchStrategy = serverSearch,
): Promise<SearchOutcome> {
  return strategy(client, query)
}
