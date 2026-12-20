# Testing this library

## What is tested here

Everything this repository owns, and nothing else:

- **Unit tests** for every exported function, in Vitest's Node environment.
  111 of them at the time of writing. Written first — these are pure
  functions, so there is no reason not to.
- **Types**, compiled without a DOM library.
- **Lint**, including the rules that keep React and the browser out.
- **The Node check**, which imports the built package in plain Node.

A full run takes under a minute and needs no browser and no homeserver.

## What is deliberately not tested here

**Browser tests live in the client**, against a real Synapse, where there is a
screen for them to drive. Running them here as well would double the slowest
part of the whole project to prove the same thing twice.

The same goes for the accessibility gate: this library has no interface to be
accessible.

So the split across the three repositories is:

| Repository | Checks |
|---|---|
| trapez-matrix-core | unit tests, types, lint, Node check |
| trapez-chat-client | component tests, browser suite against Synapse, axe gate, production build |
| trapez-archivar | types, lint, documentation — it has no code yet |

## Stand-ins, not mocks

`src/test/fakes.ts` builds objects that behave like the SDK's: a room whose
timeline holds events, a client that records what was sent. They are exported
as `@trapez-project/matrix-core/test`, so the client and later the archivar
test against the same stand-ins rather than inventing their own.

A stand-in records what happened and answers questions. It does not assert, and
it does not know what the test expects — that way a test says what it means
rather than describing the mock.

## Running them

```bash
docker run --rm -v "$PWD":/core -w /core node:22-alpine sh -c "npm install && npm test"
```

Coverage thresholds are 90% of lines, functions and statements and 85% of
branches, over `src/`. They are a floor, not a goal: a function with a decision
in it gets a test for each way the decision can go, whatever the percentage
says.
