import { encryptedFileOf, type EncryptedFile } from './attachments.js'

/**
 * Link previews that travel with the message.
 *
 * The usual Matrix preview is fetched by each reader's homeserver, once per
 * server and again after an hour, for every link anybody reads — and in an
 * encrypted room each of those servers has to be told the link to do it. A
 * bundled preview is fetched once, by the person who chose to send it, on
 * their own server, and goes along inside the message: in an encrypted room
 * encrypted with it, image included. Readers fetch nothing.
 *
 * The field is the one Beeper's bridges and clients write
 * (`com.beeper.linkpreviews`), so previews from them show here and previews
 * from here show there.
 *
 * What a reader must not forget: a bundled preview says what its *sender*
 * says the page is. A server-fetched preview cannot claim another site's
 * title; a bundled one can. So a consumer shows one only under a link that
 * is really in the message (`previewFor`), takes the site's name from that
 * link and not from the card, and says whose preview it is.
 */

/** The content field, as Beeper spelled it. */
export const BUNDLED_PREVIEWS = 'com.beeper.linkpreviews'

export interface BundledPreview {
  /** The link in the message that this preview belongs to. */
  matchedUrl: string
  title?: string
  description?: string
  /** A picture stored as it is: an `mxc://` address. */
  imageUrl?: string
  /** A picture stored encrypted, and how to open it. */
  imageEncryption?: EncryptedFile
  imageType?: string
  imageSize?: number
}

const MAX_PREVIEWS = 10
const MAX_TITLE = 300
const MAX_DESCRIPTION = 1000

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

function webAddress(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * The previews a message carries.
 *
 * `undefined` when it says nothing about previews, and readers may fetch
 * their own as before. An empty list when its sender said "none": they
 * removed the preview, and a reader should not go and fetch one anyway.
 *
 * Anything that is not well formed is left out rather than half shown: an
 * entry with no web address to belong to, a picture that is not on a media
 * repository, an encryption that could not be opened.
 */
export function bundledPreviewsOf(content: unknown): BundledPreview[] | undefined {
  const raw = (content as Record<string, unknown> | null | undefined)?.[BUNDLED_PREVIEWS]
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) return undefined

  const previews: BundledPreview[] = []
  for (const entry of raw.slice(0, MAX_PREVIEWS)) {
    if (typeof entry !== 'object' || entry === null) continue
    const fields = entry as Record<string, unknown>
    const matchedUrl = webAddress(fields.matched_url)
    if (!matchedUrl) continue

    const preview: BundledPreview = { matchedUrl }
    const title = text(fields['og:title'], MAX_TITLE)
    const description = text(fields['og:description'], MAX_DESCRIPTION)
    if (title) preview.title = title
    if (description) preview.description = description

    const encrypted = encryptedFileOf({ file: fields['beeper:image:encryption'] })
    const image = fields['og:image']
    if (encrypted) preview.imageEncryption = encrypted
    else if (typeof image === 'string' && image.startsWith('mxc://')) preview.imageUrl = image
    if (preview.imageEncryption || preview.imageUrl) {
      if (typeof fields['og:image:type'] === 'string') preview.imageType = fields['og:image:type']
      if (typeof fields['matrix:image:size'] === 'number') preview.imageSize = fields['matrix:image:size']
    }

    // A card with neither words nor a picture is a grey box under a link.
    if (preview.title || preview.description || preview.imageUrl || preview.imageEncryption) {
      previews.push(preview)
    }
  }
  return previews
}

/** The content field for these previews, as other clients read it. */
export function bundledPreviewsContent(previews: BundledPreview[]): Record<string, unknown>[] {
  return previews.map((preview) => ({
    matched_url: preview.matchedUrl,
    ...(preview.title ? { 'og:title': preview.title } : {}),
    ...(preview.description ? { 'og:description': preview.description } : {}),
    ...(preview.imageEncryption
      ? { 'beeper:image:encryption': preview.imageEncryption }
      : preview.imageUrl ? { 'og:image': preview.imageUrl } : {}),
    ...(preview.imageType ? { 'og:image:type': preview.imageType } : {}),
    ...(preview.imageSize !== undefined ? { 'matrix:image:size': preview.imageSize } : {}),
  }))
}

function sameAddress(a: string, b: string): boolean {
  if (a === b) return true
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return false
  }
}

/**
 * The preview that belongs to this link of the message, if one came with it.
 *
 * Only by the link itself: a preview whose `matched_url` is not in the text
 * is a card under somebody else's link, and is not shown.
 */
export function previewFor(previews: BundledPreview[] | undefined, url: string): BundledPreview | undefined {
  return previews?.find((preview) => sameAddress(preview.matchedUrl, url))
}
