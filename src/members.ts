import type { MatrixClient } from 'matrix-js-sdk'
import type { RoomMember } from './types.js'

/** Everyone who has joined a room, by the name the room knows them under. */
export function getRoomMembers(client: MatrixClient, roomId: string): RoomMember[] {
  const room = client.getRoom(roomId)
  if (!room) return []
  return room.getJoinedMembers().map((member) => ({
    userId: member.userId,
    // A member with no display name set is known by their id, which is at
    // least something a person can recognise.
    displayName: member.name || member.userId,
  }))
}
