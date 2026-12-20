import type { MatrixClient } from 'matrix-js-sdk'

/**
 * Media URLs and the user's own profile.
 */

/**
 * The HTTP URL for an `mxc://` reference.
 *
 * `useAuthentication: true` picks `/_matrix/client/v1/media/`, which is the
 * only media API Synapse 1.118 and later has — the old `/_matrix/media/v3/`
 * endpoints were removed outright. The URL still needs a bearer token, which
 * is why `AuthImg` fetches it rather than putting it in an `<img src>`.
 */
export function mxcToHttp(
  client: MatrixClient,
  mxcUrl: string,
  width?: number,
  height?: number,
): string | null {
  if (!mxcUrl) return null
  return (
    client.mxcUrlToHttp(
      mxcUrl,
      width,
      height,
      width && height ? 'crop' : undefined,
      false,
      undefined,
      true,
    ) ?? null
  )
}

/**
 * Sets the display name, and the avatar if one was chosen.
 *
 * Returns the new avatar's `mxc://` URL so the caller can show it without
 * waiting for the change to come back through a sync.
 */
export async function updateProfile(
  client: MatrixClient,
  displayName: string,
  avatarFile?: File,
): Promise<{ avatarUrl?: string }> {
  await client.setDisplayName(displayName)
  if (!avatarFile) return {}

  const { content_uri: mxcUrl } = (await client.uploadContent(avatarFile)) as {
    content_uri: string
  }
  await client.setAvatarUrl(mxcUrl)
  return { avatarUrl: mxcUrl }
}
