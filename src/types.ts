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
