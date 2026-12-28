# trapez-matrix-core

The Matrix logic behind [Trapez](https://github.com/trapez-project/trapez-chat-client):
rooms, members, invitations, sessions. Plain functions — hand one a client or a
room, get an answer back.

There is no React here and no browser. That is the entire point of the library
existing separately: the chat client runs it in a browser, and the
[archivar](https://github.com/trapez-project/trapez-archivar) will run the same
code in Node, where there is no `window` to reach for.

> **Early stage.** Version 0.1.0, extracted from the client in December 2026.
> The API changes without ceremony until Trapez reaches M3; see
> [the roadmap](https://github.com/trapez-project/trapez-chat-client/blob/main/ROADMAP.md),
> which is kept once, in the client repository, for all three.

## What is in it

| Module | What it answers |
|---|---|
| `ids` | What a user typed, as a Matrix user ID |
| `rooms` | What each room is — a space, a channel, a conversation, a group conversation |
| `members` | Who is in a room |
| `profile` | Display name, avatar, and turning an `mxc://` URL into one a browser can fetch |
| `channels` | Creating a channel, reading the room directory |
| `encryption` | Whether the homeserver can read a room, and how a room is created so that it cannot |
| `attachments` | Encrypting a file for an encrypted room, and opening one, so that the server stores only what it cannot read |
| `previews` | Link previews that travel inside the message, read and written the way other clients do, and which link of the message each one belongs to |
| `membership` | Inviting, joining, leaving or hiding, and what a pending invitation says |
| `history` | How much of a channel's past a newcomer is given, and how far that choice really reaches |
| `dms` | Starting a conversation or a group conversation, and turning one into a channel |
| `session` | Signing in, registering, signing out, and remembering who you are between visits |
| `client` | Building a client, listening to the server, and deciding what each thing means |
| `policy` | What a three-state administrator switch — on, off, the person decides — comes to for one person |
| `search` | Finding a message, through the homeserver or through what is already loaded |
| `notifications` | Mentions, what is worth announcing and what it should say, and muting a room |
| `tags` | The two room tags Trapez invented, spelled once: hidden conversations and group conversations |

Types for all of it come from the same package.

## What is deliberately not in it

- **Rendering messages.** `toHtml` and `sanitizeHtml` are still in the client,
  because DOMPurify needs a DOM. The archivar will need them too, so they are
  meant to come here — once they run headless. Until then `timeline` and
  `messages` stay in the client with them. See [doc/architecture.md](doc/architecture.md).
- **Anything that draws.** Components, hooks and state belong to whoever is
  consuming this.

## Using it

While Trapez is in its M0–M2 stage this library is not published to a registry.
Consumers install it straight from git, which pins a commit in their lockfile
and builds it on install:

```bash
npm install github:trapez-project/trapez-matrix-core#main
```

```ts
import { sortRooms, signIn, startSession } from '@trapez-project/matrix-core'
```

`matrix-js-sdk` is a peer dependency: the consumer picks the version, and there
is only ever one copy of it.

## Working on it

No npm on your own machine — everything runs in a container, as in the other
Trapez repositories:

```bash
docker run --rm -v "$PWD":/core -w /core node:22-alpine sh -c "npm install && npm test"
```

| Command | What it does |
|---|---|
| `npm run typecheck` | Types, with **no DOM library configured** — the boundary, enforced by the compiler |
| `npm run lint` | ESLint, including the rules that ban React and browser globals |
| `npm test` | Unit tests (Vitest, Node environment) |
| `npm run build` | `dist/`, which is what consumers import |
| `npm run node-check` | Imports the built library in plain Node and calls into it |

`npm run node-check` is the proof the rest only promises: no jsdom, no bundler,
`window` and `document` genuinely absent. If this library ever stops running
outside a browser, that script is what says so.

## What this repository tests, and what it does not

Each of the three repositories checks what it owns, and no more:

- **Here:** unit tests for every function, types, lint, and the Node check.
  Fast, no browser, no homeserver.
- **[trapez-chat-client](https://github.com/trapez-project/trapez-chat-client):**
  components, the browser suite against a real Synapse, the accessibility gate,
  the production build. It does not re-run these tests.
- **[trapez-archivar](https://github.com/trapez-project/trapez-archivar):**
  nothing yet — it has no code yet.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the Definition of Done. The short
version: tests come with the change, documentation comes with the change, and
nothing is described here that the code does not do.

## Licence

Apache 2.0, the same as the rest of Trapez. See [LICENSE](LICENSE).
