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
