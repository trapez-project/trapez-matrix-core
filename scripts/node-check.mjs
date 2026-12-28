/**
 * The proof that this library runs outside a browser.
 *
 * Not a type check: plain Node, no jsdom, no bundler, importing the built
 * package and calling into it. If anything in the chain touches `window` or
 * `document` at import time, this fails — which is the whole point, because
 * the archivar will import it exactly like this.
 */
import assert from 'node:assert/strict'

assert.equal(typeof globalThis.window, 'undefined', 'a DOM leaked into the test environment')
assert.equal(typeof globalThis.document, 'undefined', 'a DOM leaked into the test environment')

const core = await import('../dist/index.js')

// One function from each module that has something to decide, called for
// real. Importing alone would not catch a DOM reference inside a function.
assert.equal(core.normalizeUserId('Alice', 'example.org'), '@alice:example.org')
assert.equal(core.aliasFromName('Allgemein 2'), 'allgemein-2')
assert.equal(core.serverOf('@bob:matrix.example.org'), 'matrix.example.org')
assert.equal(core.mxcToHttp({ mxcUrlToHttp: () => '/media/x' }, 'mxc://example.org/x'), '/media/x')

// The session store is the place the boundary is easiest to break: storage
// is handed in, so a library that reached for localStorage would die here.
const memory = new Map()
const store = {
  get: (k) => memory.get(k) ?? null,
  set: (k, v) => memory.set(k, v),
  remove: (k) => memory.delete(k),
}
const identity = {
  homeserver: 'https://example.org',
  userId: '@alice:example.org',
  deviceId: 'DEVICE',
}
core.saveIdentity(store, identity)
assert.deepEqual(core.loadIdentity(store), identity)

// Nothing a caller passes can put a credential in the store. Checked here as
// well as in the unit tests, because this is the file that runs the published
// package rather than the source.
core.saveIdentity(store, { ...identity, accessToken: 'token' })
assert.ok(![...memory.values()].includes('token'))

// And whatever an older version left in there is taken out.
memory.set(core.ABANDONED_TOKEN_KEY, 'syt_old_token')
core.clearIdentity(store)
assert.equal(core.loadIdentity(store), null)
assert.equal(memory.size, 0)

// Search and notifications decide things without a server and without a
// screen, which is exactly what the archivar will need of them.
assert.equal(
  core.buildSearchRequest({ term: 'quarterly' }).search_categories.room_events.search_term,
  'quarterly',
)
assert.equal(
  core.shouldNotify(
    { type: 'm.room.message', roomId: '!r:example.org', sender: '@anna:example.org', content: {} },
    { me: { userId: '@bob:example.org' } },
  ),
  true,
)

// How much of a room's past a newcomer gets is read from room state alone,
// with no browser and no crypto engine — the archivar has to be able to tell
// what a room was handing out at any point without being a member's browser.
const sharedRoom = {
  currentState: {
    getStateEvents: (type) =>
      type === 'm.room.history_visibility'
        ? { getContent: () => ({ history_visibility: 'shared' }) }
        : null,
    maySendStateEvent: () => false,
  },
}
assert.equal(core.roomHistoryChoice(sharedRoom), 'everything')
assert.equal(core.historyReach(sharedRoom), 'future-only')
assert.equal(core.mayChooseHistory(sharedRoom, '@alice:example.org'), false)

console.log('Node check passed: the library imports and works with no DOM in sight.')
