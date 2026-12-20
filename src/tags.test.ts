import { describe, expect, it } from 'vitest'
import { ARCHIVED_TAG, GROUP_DM_MARKER } from './tags.js'

/**
 * These are not implementation details: they are written into the account
 * data of every Trapez user and read by every other Trapez client and by the
 * archivar. Changing one silently reclassifies every room that carries it —
 * conversations stop hiding, group conversations turn into channels — and no
 * test of the surrounding behaviour would notice, because "not in that
 * category" is an ordinary state for a room.
 *
 * So the value itself is pinned here, spelled out, rather than compared
 * against the constant it comes from.
 */
describe('the identifiers Trapez writes into account data', () => {
  it('spells the archived tag the way every client already stored it', () => {
    expect(ARCHIVED_TAG).toBe('chat.trapez.archived')
  })

  it('spells the group-conversation marker the way every client already stored it', () => {
    expect(GROUP_DM_MARKER).toBe('chat.trapez.group_dm')
  })
})
