import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  AttachmentError,
  decryptAttachment,
  encryptAttachment,
  encryptedFileOf,
  type EncryptedFileKeys,
} from './attachments.js'

const text = new TextEncoder().encode('A quarterly report nobody outside the room should read.\n'.repeat(40))

function unpadded(buffer: Buffer, url = false): string {
  const base64 = buffer.toString(url ? 'base64url' : 'base64')
  return base64.replace(/=+$/, '')
}

/**
 * Attachments in encrypted rooms. The scheme is the specification's, so the
 * tests check it against Node's own AES — an implementation this module does
 * not use — in both directions: what we send, another client can open, and
 * what another client sends, we can open.
 */
describe('encrypted attachments', () => {
  it('sends what any client can open with AES-256-CTR and the key and counter in the event', async () => {
    const { data, file } = await encryptAttachment(text)

    expect(Buffer.from(data).equals(Buffer.from(text))).toBe(false)
    const key = Buffer.from(file.key.k, 'base64url')
    const iv = Buffer.from(file.iv, 'base64')
    expect(key).toHaveLength(32)
    expect(iv).toHaveLength(16)
    const decipher = createDecipheriv('aes-256-ctr', key, iv)
    const opened = Buffer.concat([decipher.update(data), decipher.final()])
    expect(opened.equals(Buffer.from(text))).toBe(true)

    expect(file.hashes.sha256).toBe(unpadded(createHash('sha256').update(data).digest()))
  })

  it('writes the key and counter block the way the specification spells them', async () => {
    const { file } = await encryptAttachment(text)

    expect(file).toMatchObject({
      key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', ext: true },
      v: 'v2',
    })
    // Unpadded, both of them, and the counter half of the block at zero.
    expect(file.iv).not.toMatch(/=/)
    expect(file.hashes.sha256).not.toMatch(/=/)
    expect([...Buffer.from(file.iv, 'base64').subarray(8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('never uses the same key or counter twice', async () => {
    const first = await encryptAttachment(text)
    const second = await encryptAttachment(text)

    expect(first.file.key.k).not.toBe(second.file.key.k)
    expect(first.file.iv).not.toBe(second.file.iv)
    expect(Buffer.from(first.data).equals(Buffer.from(second.data))).toBe(false)
  })

  it('opens what another client encrypted', async () => {
    const key = randomBytes(32)
    const iv = Buffer.concat([randomBytes(8), Buffer.alloc(8)])
    const cipher = createCipheriv('aes-256-ctr', key, iv)
    const data = Buffer.concat([cipher.update(text), cipher.final()])
    const file: EncryptedFileKeys = {
      key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: unpadded(key, true), ext: true },
      iv: unpadded(iv),
      hashes: { sha256: unpadded(createHash('sha256').update(data).digest()) },
      v: 'v2',
    }

    const opened = await decryptAttachment(data, file)

    expect(Buffer.from(opened).equals(Buffer.from(text))).toBe(true)
  })

  it('opens a file whose hash and counter block came with padding', async () => {
    const { data, file } = await encryptAttachment(text)
    const padded = {
      ...file,
      iv: Buffer.from(file.iv, 'base64').toString('base64'),
      hashes: { sha256: Buffer.from(file.hashes.sha256, 'base64').toString('base64') },
    }

    const opened = await decryptAttachment(data, padded)

    expect(Buffer.from(opened).equals(Buffer.from(text))).toBe(true)
  })

  it('refuses bytes that are not the ones that were sent, rather than opening them into something else', async () => {
    const { data, file } = await encryptAttachment(text)
    const altered = new Uint8Array(data)
    altered[10] ^= 0xff

    await expect(decryptAttachment(altered, file)).rejects.toMatchObject({
      name: 'AttachmentError',
      reason: 'altered',
    })
  })

  it('refuses a key in an algorithm it does not know', async () => {
    const { data, file } = await encryptAttachment(text)
    const other = { ...file, key: { ...file.key, alg: 'A128GCM' } } as unknown as EncryptedFileKeys

    const refusal = decryptAttachment(data, other)

    await expect(refusal).rejects.toBeInstanceOf(AttachmentError)
    await expect(refusal).rejects.toMatchObject({ reason: 'unsupported' })
  })

  it('opens an empty file', async () => {
    const { data, file } = await encryptAttachment(new Uint8Array())

    expect(await decryptAttachment(data, file)).toHaveLength(0)
  })
})

describe('encryptedFileOf', () => {
  const file = {
    url: 'mxc://example.org/abc',
    key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: 'a2V5', ext: true },
    iv: 'aXY',
    hashes: { sha256: 'aGFzaA' },
    v: 'v2',
  }

  it('reads the file out of a message', () => {
    expect(encryptedFileOf({ msgtype: 'm.image', body: 'x.png', file })).toEqual(file)
  })

  it('finds nothing in a message with a plain address, or none', () => {
    expect(encryptedFileOf({ msgtype: 'm.image', url: 'mxc://example.org/abc' })).toBeUndefined()
    expect(encryptedFileOf({ msgtype: 'm.text', body: 'hi' })).toBeUndefined()
    expect(encryptedFileOf(undefined)).toBeUndefined()
    expect(encryptedFileOf(null)).toBeUndefined()
  })

  it('does not trust a file it could not open, or one that points anywhere but the media repository', () => {
    expect(encryptedFileOf({ file: { ...file, url: 'https://example.org/abc' } })).toBeUndefined()
    expect(encryptedFileOf({ file: { ...file, iv: undefined } })).toBeUndefined()
    expect(encryptedFileOf({ file: { ...file, hashes: {} } })).toBeUndefined()
    expect(encryptedFileOf({ file: { ...file, key: { ...file.key, alg: 'A128GCM' } } })).toBeUndefined()
    expect(encryptedFileOf({ file: { ...file, key: { ...file.key, k: 7 } } })).toBeUndefined()
    expect(encryptedFileOf({ file: 'mxc://example.org/abc' })).toBeUndefined()
  })
})
