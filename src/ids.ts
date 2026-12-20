/**
 * Matrix identifiers.
 *
 * React-free on purpose: everything under `src/matrix/` is the part of this
 * client that is meant to leave for `trapez-matrix-core`, where the archivar
 * will use it from Node with no DOM in sight. See ROADMAP.md, W0-B2.
 */

/**
 * Whatever the user typed, as a Matrix user id.
 *
 * Localparts are case-insensitive and canonically lowercase; server names are
 * not, so `@Alice:Example.COM` becomes `@alice:Example.COM`. A bare name is
 * taken to be on the given server.
 */
export function normalizeUserId(input: string, serverName: string): string {
  const raw = input.trim()
  if (raw.startsWith('@') && raw.includes(':')) {
    const localpart = raw.slice(1, raw.indexOf(':')).toLowerCase()
    const server = raw.slice(raw.indexOf(':') + 1)
    return `@${localpart}:${server}`
  }
  return `@${raw.toLowerCase()}:${serverName}`
}

/**
 * The name part of a Matrix identifier: `@alice:example.org` → `alice`.
 *
 * Works for any sigil, so a room alias gives its name the same way. The first
 * colon ends the localpart — a server name may carry a port, and that colon
 * belongs to the server.
 *
 * Something that is not an identifier comes back unchanged rather than
 * throwing: this is used to put a name on screen when the display name is
 * missing, and a label is a poor place to fail.
 */
export function localpartOf(id: string): string {
  const withoutSigil = /^[@#!$+]/.test(id) ? id.slice(1) : id
  const colon = withoutSigil.indexOf(':')
  return colon === -1 ? withoutSigil : withoutSigil.slice(0, colon)
}

/**
 * The server part of a user id, which a bare name is assumed to be on.
 *
 * Everything after the first colon, so a port stays with the server.
 */
export function serverOf(userId: string): string {
  const colon = userId.indexOf(':')
  return colon === -1 ? '' : userId.slice(colon + 1)
}
