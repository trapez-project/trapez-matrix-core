import { describe, expect, it } from 'vitest'
import { BUNDLED_PREVIEWS, bundledPreviewsContent, bundledPreviewsOf, previewFor } from './previews.js'

const encryption = {
  url: 'mxc://example.org/ciphertext',
  key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: 'a2V5', ext: true },
  iv: 'aXY',
  hashes: { sha256: 'aGFzaA' },
  v: 'v2',
}

/**
 * Previews that came with a message: read from what any client wrote, and
 * written the way other clients read them.
 */
describe('bundledPreviewsOf', () => {
  it('reads a preview as a bridge writes it', () => {
    const previews = bundledPreviewsOf({
      body: 'see https://github.com/trapez-project',
      [BUNDLED_PREVIEWS]: [{
        matched_url: 'https://github.com/trapez-project',
        'og:title': 'Trapez',
        'og:description': 'A chat for regulated companies',
        'og:image': 'mxc://example.org/picture',
        'og:image:type': 'image/png',
        'matrix:image:size': 4096,
      }],
    })

    expect(previews).toEqual([{
      matchedUrl: 'https://github.com/trapez-project',
      title: 'Trapez',
      description: 'A chat for regulated companies',
      imageUrl: 'mxc://example.org/picture',
      imageType: 'image/png',
      imageSize: 4096,
    }])
  })

  it('reads an encrypted picture, and prefers it to a plain address', () => {
    const [preview] = bundledPreviewsOf({
      [BUNDLED_PREVIEWS]: [{
        matched_url: 'https://example.org/',
        'og:title': 'Example',
        'og:image': 'mxc://example.org/plain',
        'beeper:image:encryption': encryption,
      }],
    })!

    expect(preview.imageEncryption).toEqual(encryption)
    expect(preview.imageUrl).toBeUndefined()
  })

  it('tells "nothing said" apart from "none, on purpose"', () => {
    expect(bundledPreviewsOf({ body: 'https://example.org' })).toBeUndefined()
    expect(bundledPreviewsOf({ body: 'https://example.org', [BUNDLED_PREVIEWS]: [] })).toEqual([])
  })

  it('leaves out what is not well formed instead of showing half of it', () => {
    const previews = bundledPreviewsOf({
      [BUNDLED_PREVIEWS]: [
        { 'og:title': 'no link to belong to' },
        { matched_url: 'javascript:alert(1)', 'og:title': 'not a web address' },
        { matched_url: 'not a url', 'og:title': 'unparseable' },
        { matched_url: 'https://example.org/a', 'og:image': 'https://tracker.example/pixel.gif' },
        { matched_url: 'https://example.org/b', 'og:title': '   ' },
        'a string',
        null,
        { matched_url: 'https://example.org/c', 'og:title': 'kept' },
      ],
    })

    expect(previews).toEqual([{ matchedUrl: 'https://example.org/c', title: 'kept' }])
  })

  it('does not take a picture from outside the media repository', () => {
    const [preview] = bundledPreviewsOf({
      [BUNDLED_PREVIEWS]: [{ matched_url: 'https://example.org/', 'og:title': 'T', 'og:image': 'https://elsewhere.example/x.png' }],
    })!
    expect(preview).toEqual({ matchedUrl: 'https://example.org/', title: 'T' })
  })

  it('keeps titles and descriptions to a size a card can show', () => {
    const [preview] = bundledPreviewsOf({
      [BUNDLED_PREVIEWS]: [{ matched_url: 'https://example.org/', 'og:title': 'x'.repeat(5000), 'og:description': 'y'.repeat(5000) }],
    })!
    expect(preview.title).toHaveLength(300)
    expect(preview.description).toHaveLength(1000)
  })

  it('reads at most ten, however many were sent', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ matched_url: `https://example.org/${i}`, 'og:title': `${i}` }))
    expect(bundledPreviewsOf({ [BUNDLED_PREVIEWS]: many })).toHaveLength(10)
  })

  it('finds nothing in a field that is not a list', () => {
    expect(bundledPreviewsOf({ [BUNDLED_PREVIEWS]: { matched_url: 'https://example.org' } })).toBeUndefined()
    expect(bundledPreviewsOf(null)).toBeUndefined()
  })
})

describe('bundledPreviewsContent', () => {
  it('writes what it reads back', () => {
    const previews = [
      { matchedUrl: 'https://example.org/', title: 'Example', imageUrl: 'mxc://example.org/p', imageType: 'image/jpeg', imageSize: 10 },
      { matchedUrl: 'https://example.org/secret', description: 'encrypted picture', imageEncryption: encryption as never },
    ]

    const content = bundledPreviewsContent(previews)

    expect(content[0]).toEqual({
      matched_url: 'https://example.org/',
      'og:title': 'Example',
      'og:image': 'mxc://example.org/p',
      'og:image:type': 'image/jpeg',
      'matrix:image:size': 10,
    })
    expect(content[1]).not.toHaveProperty('og:image')
    expect(bundledPreviewsOf({ [BUNDLED_PREVIEWS]: content })).toEqual(previews)
  })
})

describe('previewFor', () => {
  const previews = [{ matchedUrl: 'https://example.org/page', title: 'Page' }]

  it('finds the preview of a link in the message', () => {
    expect(previewFor(previews, 'https://example.org/page')?.title).toBe('Page')
  })

  it('matches the same address however it was spelled', () => {
    expect(previewFor(previews, 'https://EXAMPLE.org/page')?.title).toBe('Page')
  })

  it('finds none for another link, so a card cannot sit under a link it does not belong to', () => {
    expect(previewFor(previews, 'https://example.org/other')).toBeUndefined()
    expect(previewFor(undefined, 'https://example.org/page')).toBeUndefined()
  })
})
