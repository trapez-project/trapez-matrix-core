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

- **A conversation with oneself.** `openOrCreateSelfRoom` opens an encrypted room
  nobody else is in, or makes one, and `sortRooms` marks it `isSelf`. It is recorded in
  `m.direct` under the person's own ID. The mark goes as soon as somebody else joins or
  is invited. `openOrCreateDm` with one's own name leads there too; before, it asked
  the homeserver to invite somebody who was already in the room.

- **Link previews that travel with the message.** A new `previews` module reads and
  writes `com.beeper.linkpreviews`, the field Beeper's bridges and clients use: a
  preview fetched once by its sender and sent inside the message, encrypted with it in
  an encrypted room, picture included (`beeper:image:encryption`). `bundledPreviewsOf`
  tells a message that says nothing about previews (`undefined`) from one whose sender
  removed them (`[]`), and leaves out what is not well formed — no web address to belong
  to, a picture outside the media repository. `previewFor` finds the preview of one link
  of the message and no other, so a card cannot sit under a link it does not belong to.
  `MatrixMessage` gains `linkPreviews`.

  A bundled preview says what its sender says the page is. A consumer should show one
  only under its own link, take the site's name from that link rather than from the
  card, and say whose preview it is.

- **Files for encrypted rooms are encrypted themselves.** A new `attachments` module:
  `encryptAttachment` turns a file into ciphertext for the media repository plus the
  key and counter block that go into the event; `decryptAttachment` checks the
  ciphertext's hash and opens it; `encryptedFileOf` reads, and checks, the `file` an
  event's content describes. The scheme is the specification's (AES-256-CTR, the key as
  a JSON Web Key, a SHA-256 hash of the ciphertext), so what one client sends any other
  can open — the tests check it against Node's own AES in both directions.

  `MatrixMessage` gains `fileEncryption`, set when an attachment came encrypted; its
  `fileUrl` is then the address of the ciphertext. The archivar needs both to open an
  attachment rather than archive bytes nobody can read.

- **Rooms can be created encrypted, and report whether they are.** A new
  `encryption` module: `isRoomEncrypted`, `encryptedInitialState`, and `roomMode`,
  which names the combination of who may join and whether the server can read along
  — `open`, `closed` or `confidential`.

  `mapRoom` now carries `encrypted`, so a consumer does not have to go back to the
  room for it. The archivar needs it as much as the client does: without it, an empty
  record cannot be told apart from a record of something unreadable.

  Encryption is set when the room is created and never afterwards. A room switched on
  later keeps everything said before the switch in plaintext on the server, for good.

- **`startSession` takes the encryption engine's callbacks.** `cryptoCallbacks` on the
  third argument, passed straight to `createClient`.

  They cannot be set afterwards, which is not obvious: `createClient` hands them into the
  secret storage object it builds, so a client created without them holds an empty set
  that later assignments to `client.cryptoCallbacks` never reach. The failure surfaces
  far away, as `No getSecretStorageKey callback supplied` thrown from a call that looks
  unrelated — which is exactly how it was found.
- **How much of a channel's past a newcomer is given.** A new `history` module:
  `roomHistoryChoice` reads the room's rule, `mayChooseHistory` says whether this
  person may change it, `setHistoryChoice` writes it, and `historyOptions` gathers
  what an invitation screen needs in order to ask the question honestly.
  `historyReach` carries the part that is easy to get wrong. Matrix applies
  `m.room.history_visibility` at the point an event is *sent*, so changing it
  cannot take an existing backlog away from anyone — the specification says so
  outright. In an *encrypted* room it comes out the other way round: the server
  only ever had ciphertext, the keys are what make it readable, and the keys are
  sent at the inviter's discretion. So the choice is real there, and reaches
  backwards. Offer it where it means something; say what is true where it does not.
- `canHandOverPastKeys`, which answers whether this device is vouched for by its
  owner's cross-signing identity. That is the undocumented condition for the key
  bundle an invitation carries: without it the engine declines in a log line, the
  invitation succeeds, and the newcomer finds a wall of messages they cannot open
  with nothing to say why.

### Changed

- **A public channel the server will not list is made invite-only.** `createChannel`
  now returns `isPublic` as well: what the channel is after creation. A channel asked
  for public whose listing the server refused is switched to `join_rule: invite` at
  once and reported with `listing: 'not-allowed', isPublic: false`. A public channel
  nobody can find is neither public nor secret, only hidden, and nobody asks for that.
  A listing that merely `failed` leaves the channel public, because asking again may
  work. If even the switch is refused, `isPublic` stays `true`, so the caller is not
  told something the room is not. The rule is exported as `listOrClose(client, roomId)`,
  which answers a `ListedOrClosed` (its listing is never `null`). Asking again after a
  listing that failed follows the rule too, so a refused second try does not leave the
  hidden channel behind. `listInDirectory` stays the call for a
  channel that has been public for a while, which is not closed under its members.

- **Breaking: `createChannel` returns `{ roomId, listing }` instead of the room id.**
  `listing` says what became of putting a public channel in the server's directory:
  `listed`, `not-allowed` or `failed`; `null` for a private channel, which is never
  offered. Until now a refusal went to `console.warn` and nowhere else. On the test
  instance that made a public channel visible to its creator — Browse Channels also
  shows channels you are in — and invisible to everybody else, with nothing on either
  screen to say why. The homeserver was working exactly as configured: Synapse lets
  nobody list a room unless `room_list_publication_rules` allows it, and an empty rule
  list allows nothing.

  The new `listInDirectory(client, roomId)` asks again for a channel that exists, with
  the same three answers. It never throws: the channel works whatever the answer.

  `listPublicRooms` marks a public channel you are in that the directory does not have
  as `unlisted`, with `canList` saying whether you may ask for it to be listed
  (Synapse's own test: whether you could change the channel's address).

- **`inviteToRoom` takes an optional history choice**, and writes it *before* it
  invites anybody. `client.invite` reads the room's rule as it stands at that
  moment to decide whether to hand the newcomer the keys to what was said before
  them, so setting it afterwards decides nothing. If the rule cannot be written —
  an ordinary member may invite a colleague but usually may not change a room's
  state — it invites nobody rather than handing over a past that somebody was
  deliberately holding back.
- **There is no longer a function that stores an access token.** Breaking.
  `loadSession`, `saveSession` and `clearSession` are replaced by `loadIdentity`,
  `saveIdentity` and `clearIdentity`, which keep three things between visits — which
  server, which account, which device — and no credential at all. The token belongs
  to whoever holds it for the session; in the chat client that is a service worker,
  and the page never sees it.

  The removal is the point. A store that *can* be handed a token is a store that one
  day will be, and `localStorage` is the first place any injected script looks.

  Two names come with it. `ABANDONED_TOKEN_KEY` is the key the old versions wrote to,
  exported so that `forgetAbandonedToken` can delete it: a browser that ran an earlier
  version still has a working credential sitting there, and an upgrade that leaves it
  behind has changed nothing for the people already using Trapez. Deleting it signs
  them out once.

- **`signIn` and `signUp` take options, and may return an empty access token.**
  `refreshable` asks the server for a refresh token, and so for access tokens that
  expire — worth asking only when somebody intends to keep the refresh token
  somewhere that outlives the session. `deviceId` signs in as a device that already
  exists, which keeps that device's encryption keys, its verification and its place
  in everyone else's device list; without it, signing in again means verifying again.

  `accessToken` may be an empty string. In a browser the service worker takes the
  token out of the sign-in response before this code sees it, which is the whole
  arrangement: the page cannot leak what it was never given. Empty means somebody
  else is holding it — a sign-in that failed still throws.

  `signUp` now goes through `registerRequest`, because the SDK's `register` helper
  has no way to ask for a refresh token.

- **`fakeEvent` answers `isRedacted`**, and takes a `redacted` option. Anything that
  has to tell a deleted message apart from an encrypted one it cannot open has to ask,
  because the two look identical by type and by content.

- **A hidden conversation comes back when the message that does it was encrypted.**
  `shouldUnarchive` reads an event's type, and an encrypted message calls itself
  `m.room.encrypted` until it is opened — so the question is asked again once it is.

- **A late decryption now counts as activity in the room.** The key that opens a
  message often arrives after the message: the SDK decrypts in place and reports it
  as `MatrixEventEvent.Decrypted`, and nothing else does — no timeline event follows.
  Without this the message sits on screen as one the device cannot read until
  something unrelated redraws the room, which for the last thing said in a
  conversation means for ever. Found by the browser suite the day rooms started
  being encrypted, which is what it is for.

- **`isEncryptedRoom` is gone; `isRoomEncrypted` answers that question now.** The
  search had its own copy, written before there was an encryption module, and the two
  had started to disagree about a room whose encryption event does not name an
  algorithm. One predicate, defined as the specification defines it: the event's
  presence is the answer. `serverSearch` now really does report encrypted rooms in
  `unsearchableRoomIds`, which was empty for as long as nothing was encrypted.

- **`createChannel` requires `encrypted`.** No default: whoever creates a channel has
  been asked the question, and a library that guessed would be deciding for a room it
  cannot see.

- **`openOrCreateDm`, `openOrCreateGroupDm` and `addToGroupDm` encrypt unless told not
  to.** An optional `{ encrypted }` as a new last argument, defaulting to `true`.

  The two defaults differ on purpose. A channel has a dialogue behind it; a conversation
  does not, so the safe direction is the one that happens when nobody says anything —
  forgetting the option encrypts, and leaving a conversation readable has to be written
  down.

- **`SessionStores` is now `SessionOptions`.** It carries a sync store, a `beforeSync`
  hook and the crypto callbacks; it stopped being only about stores two changes ago and
  the name had not caught up.

- **`startSession` can run something in the gap before the first sync.** A `beforeSync`
  hook on the third argument, called once the client exists and before it starts syncing.

  There is exactly one thing that has to happen in that gap, and it is why the hook
  exists: `initRustCrypto` must run before the first sync, or a batch of messages lands
  that nothing can read and has to be patched up afterwards. It cannot run earlier,
  because it needs the client.

  A hook rather than a `crypto: true` flag, because starting encryption is the consumer's
  business — the browser client has a WASM engine and a database, the archivar will have
  its own arrangement. This library should not have an opinion about either.

- **A message can say that it could not be read.** `MatrixMessage` gains an optional
  `unreadable`, set when an event arrived encrypted and stayed that way.

  Optional, so nothing existing changes. In the type at all because the archivar meets
  the same events and has to record that it could not read them — a gap written silently
  into an audit trail is worse than one that is marked.

- **`startSession` takes the store the client should sync into.** A third argument,
  `SessionStores`, carries an optional `store`. Left out, nothing changes: the SDK's
  in-memory default applies, which is what the archivar wants and what every caller
  got until now.

  The point of the option is the consumer that *can* persist. A browser client without
  a sync store asks the homeserver for the world on every page load and shows nothing
  until it answers — and Rust crypto refuses to start at all without somewhere durable
  to live. Both are M3 work in the chat client, and both needed this door opened here.

  Deliberately **not** added beside it: a `cryptoStore`. In matrix-js-sdk 45 that option
  exists only to migrate a device off the retired crypto implementation, and Rust crypto
  opens its own database when `initRustCrypto` runs. Trapez never shipped the old
  implementation, so an option named for encryption that configured none would mislead
  the next reader.

### Removed

- **`describeNotification`, and its type `NotificationText`.** The words of a
  notification belong to the client, which has the reader's language; this
  library has none, and every notification it wrote was English. It also read
  any message type other than `m.text` as an attachment, so `/me waves` came
  out as "Anna sent a file: waves", and a message the SDK could not decrypt as
  "Anna sent a file: \*\* Unable to decrypt … \*\*". The chat client writes
  its own since trapez-chat-client#106. `shouldNotify` and `mentionsUser` stay:
  whether to announce something is a question about the event.

  The module's description said `m.mentions` travels outside the ciphertext. It
  does not: in an encrypted room it is encrypted with the rest of the content.

### Fixed

- **A sync that sits idle is answered after twenty seconds, not thirty.**
  `startSession` asks the server to answer a sync with nothing new after 20
  seconds (`SYNC_POLL_TIMEOUT_MS`) instead of the SDK's 30. On the test instance
  Synapse answered every idle poll after 30.003 seconds, the answer never
  arrived, and the client retried from the same point for as long as nobody
  wrote anything; polls answered sooner came through. What ended those, over
  HTTP/2, is not established. Over HTTP/3 one cause is: QUIC's idle timeout in
  Caddy is also 30 seconds, and a 30-second poll races it. About one in five
  lost on the test instance; no 20-second poll came near it.
- **The note on stores says what is true.** `startSession`'s description said
  `startClient` opens a store handed in. It does not; the caller opens it,
  after the client is built and before `beforeSync` returns.
- **An accepted invitation no longer loses the keys to the past.** `acceptInvite`
  waits until the client's own store knows the room before it joins. The SDK
  announces a new invitation one line before it files the room away, and it works
  out who invited you by looking that room up — which is what makes it ask the
  inviter for the bundle of keys to everything said before you arrived. Joining
  straight out of the event found nobody to ask, so the step was skipped in
  silence: the join succeeded, nothing was logged as wrong, and the newcomer
  landed in a channel full of messages they could not read.

### Changed

- **The two identifiers Trapez invented now live in one file.** `chat.trapez.archived`
  and `chat.trapez.group_dm` were written out as bare strings in eight places across
  five modules, with `ARCHIVED_TAG` declared twice — once exported, once privately
  rebuilt. They are `src/tags.ts` now, and a test pins their spelling rather than
  comparing a constant with itself.

  Worth saying why this is more than tidiness: nothing on a Matrix server knows what
  these mean. A mistyped one does not throw and does not fail a test of the behaviour
  around it — it produces a conversation that will not hide, or a group conversation
  filed as a channel, which is an entirely ordinary thing for a room to be.

- **The two ways to take a Matrix identifier apart are now one.** `localpartOf` is new
  and `serverOf` has moved in beside it in `ids.ts`, where identifier handling belongs.
  Both were being written out by hand at the call site — in the chat client, in six
  places and four spellings, for the name shown next to an avatar. They agree today —
  that was measured, not assumed. What they do not have is one place to be changed, and
  one of the six was the body of this library's `serverOf` written out again.

### Fixed

- **The lockfile claimed the wrong licence.** `package-lock.json` recorded this package
  as `AGPL-3.0-or-later` while `package.json` and `LICENSE` say `Apache-2.0`. A lockfile
  is a machine-readable licence statement — bills of materials and licence scanners read
  it — and the two licences carry very different obligations, so a consumer could have
  been told something untrue about what they were taking on. Two agents reported the
  drift independently before anybody fixed it.


### Added

- **`search`: finding a message.** `searchMessages` goes through the
  homeserver's own `/search`, filtered by room and by sender, and hands back
  plain hits with the sender's display name already filled in. Which search
  runs is an argument rather than a decision baked in: `serverSearch` today,
  `localSearch` — the same search over the messages the client already holds —
  for the rooms a server will not be able to read once there is encryption
  (M3). Every outcome carries `unsearchableRoomIds`, so an answer that is
  incomplete can say so instead of looking like "nothing found". It is empty
  today, because nothing is encrypted yet.

- **`notifications`: being told about something.** `shouldNotify` decides
  whether an event is worth interrupting somebody for — not your own messages,
  not an edit, not a muted room, not the room you are already looking at. It
  decides on the content the client hands it, so in an encrypted room it
  decides about the message the client decrypted. (A `describeNotification`
  that wrote the words was here too, and has been removed again; see
  *Removed*.)

  The same module answers mentions: `mentionQueryAt` and `mentionCandidates`
  for an autocomplete, `completeMention` for picking one, and `mentionsUser`
  for the receiving side. `mentionsUser` believes `m.mentions` where a sender
  wrote one and otherwise reads the written form, exactly as the homeserver's
  own `.m.rule.contains_display_name` does — so a mention notifies today, and
  keeps notifying once senders start writing `m.mentions`.

  Muting is a room-scoped push rule that does nothing: `isRoomMuted`,
  `mutedRoomIds`, `roomMuteRule` and `setRoomMuted`.

- **The library itself**, extracted from `trapez-chat-client` where it grew up
  inside a 1025-line React context. Nine modules: `ids`, `rooms`, `members`,
  `profile`, `channels`, `membership`, `dms`, `session`, `client`, with the
  types they hand back. 111 tests came with them.

- **`policy`: three-state administrator switches, resolved.** Settings that
  record when somebody read a message or was at their desk are
  *Verhaltenskontrolle* under German works-council law, so an operator needs
  three answers rather than two: on for everyone, off for everyone, or each
  person decides. `resolvePolicy` turns such a switch plus that person's own
  stored choice into three plain facts — is it on, may they change it, is it
  shown at all. An unrecognised mode resolves to off and hidden: a typo in a
  hand-edited `config.json` must not leave a deployment sending receipts it
  believes it switched off. The client uses it for read receipts and presence;
  the archivar will face the same question, and one implementation of a
  compliance rule is one chance to get it wrong rather than two.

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
