# Why this library exists, and where its edges are

## The problem it solves

Trapez needs the same Matrix logic in two places that have nothing else in
common. The chat client runs in a browser and draws things. The
[archivar](https://github.com/trapez-project/trapez-archivar) — the logging
member that joins a room, decrypts alongside everybody else and writes an
immutable archive — runs on a server, in Node, with no screen attached.

Both need to know what a room is, who is in it, what an invitation says and how
to sign in. Written twice, the two copies drift, and the drift is invisible
until an audit disagrees with a chat window. So it is written once, here.

## The boundary

**No React, no DOM, no storage of its own.** Everything is a plain function
that takes a client or a room and returns data.

That is not a style preference. It is the only property that makes the library
usable by the archivar at all, and it is checked three ways, because a rule
that is only written down erodes:

| Check | Catches |
|---|---|
| `npm run typecheck` | The compiler has **no DOM library configured**. `document.querySelector` is not a type error somewhere — it is not a thing at all. |
| `npm run lint` | Imports of `react`, `react-dom` and `dompurify`; uses of `window`, `document`, `localStorage`. |
| `npm run node-check` | The built package, imported by plain Node and called into. No jsdom, no bundler, no pretending. |

The third exists because the first two check the source. The node check runs
what consumers actually import.

## Storage is handed in

`session.ts` never touches `localStorage`. It takes a `SessionStore` — three
methods, `get`, `set`, `remove` — and the consumer supplies one. The client
backs it with `localStorage`; the archivar will back it with a file or a
secret manager it alone can read. Neither has to persuade the other.

This is also what makes signing in testable without a browser.

## What is still missing: rendering messages

`toHtml` and `sanitizeHtml` are not here. They go through DOMPurify, which
needs a DOM, and so do the two modules that use them — `timeline`, which turns
events into messages, and `messages`, which sends them. All four are still in
the client.

That is a real gap, not a design decision. The archivar has to render a message
exactly as the client does, or an exported transcript is not evidence of what
people saw. Closing it means making sanitising work headless — a DOM-free
sanitiser, or DOMPurify over a minimal DOM supplied by the consumer the way
storage already is. Until then this library's promise holds for what is in it,
and the README says plainly what is not.

## Versions, and why there is no release dance yet

Until Trapez reaches M3 the API still moves weekly. Publishing a version for
every change would cost more than it buys, so:

- **Now (M0–M2):** consumers install from git — `npm install
  github:trapez-project/trapez-matrix-core#main`. Their lockfile pins a commit,
  so their builds are reproducible; `npm run build` happens on install. The
  client's CI additionally builds against this repository's `main` on every
  run, so a break here is visible there within the hour.
- **From M3:** semantic versioning, published as `@trapez-project/matrix-core`,
  consumers pin a version. By then the API is stable enough that the ceremony
  costs less than the drift.

## Where the roadmap lives

Once, in the [client repository](https://github.com/trapez-project/trapez-chat-client/blob/main/ROADMAP.md).
Three roadmaps would mean three different ideas of what is done.
