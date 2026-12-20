# Contributing to trapez-matrix-core

This is one of three repositories. [The client](https://github.com/trapez-project/trapez-chat-client)
holds the rules that apply to all of them, including the roadmap and the
agent instructions; what follows is what is specific to this one.

## What belongs here

A function belongs in this library when it is **about Matrix** and **needs
nothing but a client or a room** to answer. Sorting rooms, reading a pending
invitation, signing in: those.

A function does not belong here when it needs a browser, a React state, or a
screen. If it needs a DOM, it belongs in the client — or it needs to be
rewritten until it does not, which is the open question for message rendering
(see [doc/architecture.md](doc/architecture.md)).

The rule is checked, not trusted: `npm run typecheck` compiles without a DOM
library, `npm run lint` bans the imports and globals, and `npm run node-check`
runs the built package in plain Node.

## Definition of Done

No change is finished until all five hold:

1. **Tests come with it.** Every exported function has unit tests, written
   first. This library is pure functions; there is no excuse here.
2. **CI is green.**
3. **Documentation is updated in the same change** — README, `doc/`. What is
   not built yet is described as not built.
4. **`CHANGELOG.md` has an entry** under `[Unreleased]`, saying what is
   different for whoever uses the library.
5. **Nothing is described that the code does not do.** `npm run docs-check`
   enforces the part of this a script can see: every module the README names
   must exist.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
`docs:`, `refactor:`, `test:`, `chore:`. The subject line says what changed for
a reader, not which file was touched.

## Running things

No npm on the host — containers only, as everywhere in Trapez:

```bash
docker run --rm -v "$PWD":/core -w /core node:22-alpine sh -c "npm install && npm test"
```

## Changing the API while the client depends on it

Until Trapez reaches M3 this library is not published to a registry: consumers
install it from git and pin a commit. A breaking change here is therefore not
breaking anything until someone bumps that pin — which means **the bump belongs
in the same piece of work as the change**, not in a follow-up nobody gets to.
The client's CI also builds against this repository's `main` on every run, so a
break shows up there within the hour rather than at the next release.
