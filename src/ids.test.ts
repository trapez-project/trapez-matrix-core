import { describe, expect, it } from 'vitest'
import { localpartOf, normalizeUserId, serverOf } from './ids.js'

describe('normalizeUserId', () => {
  it('turns a bare name into a user id on the given server', () => {
    expect(normalizeUserId('alice', 'example.org')).toBe('@alice:example.org')
  })

  it('lowercases the localpart, which Matrix requires', () => {
    expect(normalizeUserId('Alice', 'example.org')).toBe('@alice:example.org')
    expect(normalizeUserId('@ALICE:example.org', 'other.org')).toBe('@alice:example.org')
  })

  it('leaves the server name alone, which Matrix does not require to be lowercase', () => {
    expect(normalizeUserId('@alice:Example.ORG', 'other.org')).toBe('@alice:Example.ORG')
  })

  it('keeps a port on the server name', () => {
    // A homeserver on a non-standard port is ordinary in a test or an
    // intranet, and the colon in `:8448` must not be mistaken for the one
    // that separates localpart from server.
    expect(normalizeUserId('@bob:example.org:8448', 'other.org'))
      .toBe('@bob:example.org:8448')
  })

  it('ignores surrounding whitespace, which pasting always brings', () => {
    expect(normalizeUserId('  alice  ', 'example.org')).toBe('@alice:example.org')
    expect(normalizeUserId(' @alice:example.org ', 'other.org')).toBe('@alice:example.org')
  })

  it('treats a leading @ without a colon as a local name', () => {
    // "@alice" typed in a hurry. Reading it as a full id would produce
    // "@alice" with no server at all.
    expect(normalizeUserId('@alice', 'example.org')).toBe('@@alice:example.org')
  })
})

describe('localpartOf', () => {
  it('gives the name without the sigil or the server', () => {
    expect(localpartOf('@alice:example.org')).toBe('alice')
  })

  it('works for a room alias, which carries a different sigil', () => {
    expect(localpartOf('#general:example.org')).toBe('general')
  })

  it('keeps a colon in the server name out of it', () => {
    // A homeserver on a port: the first colon ends the localpart, the rest
    // belongs to the server.
    expect(localpartOf('@alice:example.org:8448')).toBe('alice')
  })

  it('is unbothered by something that is not an id at all', () => {
    // It is handed display names and half-typed input, and a name on screen
    // is not the place to throw.
    expect(localpartOf('alice')).toBe('alice')
    expect(localpartOf('')).toBe('')
  })
})

describe('serverOf', () => {
  it('gives the server a user is on', () => {
    expect(serverOf('@alice:example.org')).toBe('example.org')
  })

  it('keeps the port with the server', () => {
    expect(serverOf('@alice:example.org:8448')).toBe('example.org:8448')
  })

  it('answers with nothing when there is no server to name', () => {
    expect(serverOf('alice')).toBe('')
  })
})
