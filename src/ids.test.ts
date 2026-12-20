import { describe, expect, it } from 'vitest'
import { normalizeUserId } from './ids.js'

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
