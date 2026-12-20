/**
 * The conventions Trapez itself invented.
 *
 * Matrix has no notion of a hidden conversation and no notion of a group
 * direct message, so this client marks both with its own identifiers under
 * `chat.trapez.`. Nothing on the server knows what they mean: they are an
 * agreement between Trapez clients, and the archivar, and nobody else.
 *
 * That is exactly why they belong in one file. They were written out as bare
 * strings in eight places across five modules, and a mistyped one fails
 * silently — a hidden conversation that will not hide, a group conversation
 * that is filed as a channel. Nothing throws and no test for the surrounding
 * behaviour notices, because the behaviour is "this room is not in that
 * category", which is a perfectly ordinary thing for a room to be.
 */

/** The tag a conversation is hidden under instead of being left. */
export const ARCHIVED_TAG = 'chat.trapez.archived'

/**
 * The state event that marks a room as a conversation between several people
 * rather than a channel. `m.direct` covers only one-to-one.
 */
export const GROUP_DM_MARKER = 'chat.trapez.group_dm'
