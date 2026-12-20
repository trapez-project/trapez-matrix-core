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
const session = {
  homeserver: 'https://example.org',
  userId: '@alice:example.org',
  accessToken: 'token',
  deviceId: 'DEVICE',
}
core.saveSession(store, session)
assert.deepEqual(core.loadSession(store), session)
core.clearSession(store)
assert.equal(core.loadSession(store), null)

// Search and notifications decide things without a server and without a
// screen, which is exactly what the archivar will need of them.
assert.equal(
  core.buildSearchRequest({ term: 'quarterly' }).search_categories.room_events.search_term,
  'quarterly',
)
assert.deepEqual(core.describeNotification({ roomName: 'general', senderName: 'Anna' }), {
  title: 'general',
  body: 'New message from Anna',
})

console.log('Node check passed: the library imports and works with no DOM in sight.')
