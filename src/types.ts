/**
 * What Trapez calls the things Matrix talks about.
 *
 * These are the shapes a client — or the archivar — gets back from this
 * library. They are deliberately narrower than the SDK's own types: a
 * component should not have to know what an unsigned event looks like.
 */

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
  fileUrl?: string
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
}

export interface RoomMember {
  userId: string
  displayName: string
}
