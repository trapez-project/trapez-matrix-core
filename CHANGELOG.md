# Changelog

All notable changes to `@trapez-project/matrix-core` are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the major version is 0, the minor version is raised for new features *and*
for breaking changes. Versioned releases start at Trapez M3; until then
consumers track `main`.

Entries describe what is different **for whoever uses this library** — the chat
client, the archivar — not which files moved.

## [Unreleased]

### Added

- **The library itself**, extracted from `trapez-chat-client` where it grew up
  inside a 1025-line React context. Nine modules: `ids`, `rooms`, `members`,
  `profile`, `channels`, `membership`, `dms`, `session`, `client`, with the
  types they hand back. 111 tests came with them.

- **The boundary is checked three ways**, because a rule that is only written
  down is a rule that erodes: the compiler has no DOM library configured, ESLint
  refuses imports of React and uses of `window`, `document` and `localStorage`,
  and `npm run node-check` imports the built package in plain Node and calls
  into it.

### Changed

- **Dependabot leaves TypeScript on 6**, as the client repository does:
  TypeScript 7 is the rewritten compiler and `typescript-eslint` cannot read
  its API yet, so taking it would mean giving up linting. It also no longer
  has to write changelog entries it cannot write — whoever takes a bump writes
  that sentence.

### Known gaps

- **Rendering messages is not here yet.** `toHtml` and `sanitizeHtml` need a
  DOM for DOMPurify, so they and the two modules that use them — `timeline` and
  `messages` — are still in the client. The archivar needs them as much as the
  client does; see [doc/architecture.md](doc/architecture.md).
