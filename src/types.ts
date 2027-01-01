/**
 * What Trapez calls the things Matrix talks about.
 *
 * These are the shapes a client — or the archivar — gets back from this
 * library. They are deliberately narrower than the SDK's own types: a
 * component should not have to know what an unsigned event looks like.
 */

import type { EncryptedFile } from './attachments.js'
import type { BundledPreview } from './previews.js'

export interface MatrixMessage {
  eventId: string
  roomId: string
  sender: string
  senderDisplayName: string
  senderAvatarUrl?: string
  body: string
  /** Sanitized HTML, ready to render. */
  formattedBody?: string
  msgtype: string
  timestamp: number
  threadRootEventId?: string
  replyCount: number
  // Attachments: m.image / m.file / m.video / m.audio
  /**
   * The `mxc://` address of what the server stores. In an encrypted room that
   * is ciphertext, and `fileEncryption` says how to open it.
   */
  fileUrl?: string
  /**
   * How to open the attachment, when it was sent encrypted.
   *
   * Set for files from encrypted rooms, where the server holds only
   * ciphertext: fetch `fileUrl` whole — the server cannot make a thumbnail of
   * what it cannot read — and open it with `decryptAttachment`. See
   * `attachments.ts`.
   */
  fileEncryption?: EncryptedFile
  /**
   * Link previews that came with the message: see `previews.ts`.
   * `undefined` when it says nothing about previews; empty when its sender
   * removed them on purpose.
   */
  linkPreviews?: BundledPreview[]
  fileName?: string
  mimeType?: string
  fileSize?: number
  imageWidth?: number
  imageHeight?: number
  /**
   * Set when the message arrived encrypted and stayed that way.
   *
   * There is no body to show and no pretending otherwise. A reader is owed the
   * reason instead: this device has no key for it, usually because the message
   * was sent before the device existed or to a set of devices it is not in.
   *
   * Optional, so every existing consumer is unaffected — and present at all
   * because the archivar meets the same events and must record that it could
   * not read them, rather than quietly writing a gap into an audit trail.
   */
  unreadable?: 'no-key'
}

export interface UrlPreviewResult {
  title?: string
  description?: string
  /** An `mxc://` URL stored by the homeserver, not a foreign one. */
  imageUrl?: string
  canonicalUrl?: string
}

export interface MatrixRoom {
  roomId: string
  name: string
  topic?: string
  isSpace: boolean
  memberCount: number
  dmPeerUserId?: string
  isGroupDm?: boolean
  /**
   * The conversation a person has with nobody but themselves. Set only while
   * nobody else is in it or invited to it.
   */
  isSelf?: boolean
  isPrivate?: boolean
  /**
   * Whether the homeserver holds this room's messages as ciphertext.
   *
   * Here rather than left to the caller because every consumer needs it for a
   * different reason: the client has to say so on screen, and the archivar has
   * to know whether an empty record means "nothing was said" or "nothing could
   * be read".
   */
  encrypted?: boolean
}

export type PresenceStatus = 'online' | 'offline' | 'unavailable'

export interface PublicRoom {
  roomId: string
  name: string
  topic?: string
  memberCount: number
  alias?: string
  alreadyJoined: boolean
  isPrivate?: boolean
  /**
   * A channel anybody may join that is missing from the server's directory,
   * so nobody who is not in it already can find it. Only ever set for a
   * channel the user is in: those are the only rooms the client can see
   * without the directory.
   */
  unlisted?: boolean
  /**
   * For an unlisted channel: whether this person may ask for it to be listed.
   * Synapse lets anybody do it who could change the channel's address, which
   * is a moderator by default.
   */
  canList?: boolean
}

export interface RoomMember {
  userId: string
  displayName: string
}
