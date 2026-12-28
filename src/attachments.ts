/**
 * Files in encrypted rooms.
 *
 * An encrypted room encrypts its events, and an attachment is not an event:
 * it is uploaded to the media repository first, and the event only points at
 * it. Uploaded as it is, the file sits readable on the homeserver — and on
 * every server in the federation that fetches it for one of its own users —
 * next to a message that nobody but the room can read. The specification's
 * answer is to encrypt the file itself before the upload, with a key of its
 * own, and to put that key into the event, where Megolm protects it like the
 * text. The server stores bytes it cannot open.
 *
 * The scheme is fixed by the specification, so that any client can open what
 * any other sent: AES-256 in counter mode, a fresh key and counter block for
 * every file, the key as a JSON Web Key, and a SHA-256 hash of the ciphertext
 * that is checked before anything is decrypted. Counter mode has no integrity
 * of its own, which is what the hash is for: without it, a server could hand
 * back altered bytes and they would decrypt into altered content without a
 * word.
 *
 * Plain WebCrypto, which browsers and Node both have, so the archivar opens
 * attachments with the same code the client sends them with.
 */

/** What an event says about an encrypted file: where it is and how to open it. */
export interface EncryptedFile {
  /** The `mxc://` address of the ciphertext. */
  url: string
  key: {
    kty: 'oct'
    key_ops: string[]
    alg: 'A256CTR'
    /** The key, base64url without padding. */
    k: string
    ext: true
  }
  /** The initial counter block, base64 without padding. */
  iv: string
  /** At least `sha256`: the ciphertext's hash, base64 without padding. */
  hashes: { sha256: string } & Record<string, string>
  v: string
}

/** An encrypted file before it has an address: what `encryptAttachment` returns. */
export type EncryptedFileKeys = Omit<EncryptedFile, 'url'>

/** Why an attachment could not be opened. */
export class AttachmentError extends Error {
  readonly reason: 'altered' | 'unsupported'

  constructor(reason: 'altered' | 'unsupported', message: string) {
    super(message)
    this.name = 'AttachmentError'
    this.reason = reason
  }
}

function subtle() {
  return globalThis.crypto.subtle
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=+$/, '')
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const standard = text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  const binary = atob(standard + '='.repeat((4 - (standard.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesOf(data: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
  // A copy, so that WebCrypto gets a plain ArrayBuffer whatever it was handed
  // — a view into a larger buffer, or a SharedArrayBuffer.
  return new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data))
}

/**
 * Encrypts a file for an encrypted room.
 *
 * Upload `data` — the ciphertext — and put `file`, with the upload's address
 * as `url`, into the event in place of a plain `url`. The counter block's
 * lower half starts at zero, as the specification asks, so that no file is
 * long enough to wrap it.
 */
export async function encryptAttachment(
  plain: ArrayBuffer | Uint8Array,
): Promise<{ data: Uint8Array<ArrayBuffer>; file: EncryptedFileKeys }> {
  const iv = new Uint8Array(16)
  globalThis.crypto.getRandomValues(iv.subarray(0, 8))

  const key = await subtle().generateKey({ name: 'AES-CTR', length: 256 }, true, ['encrypt', 'decrypt'])
  const ciphertext = new Uint8Array(
    await subtle().encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, key, bytesOf(plain)),
  )
  const jwk = await subtle().exportKey('jwk', key)
  const hash = new Uint8Array(await subtle().digest('SHA-256', ciphertext))

  return {
    data: ciphertext,
    file: {
      key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: jwk.k as string, ext: true },
      iv: toBase64(iv),
      hashes: { sha256: toBase64(hash) },
      v: 'v2',
    },
  }
}

/**
 * Opens an encrypted file.
 *
 * The hash is checked first, and a mismatch is an error rather than a file:
 * counter mode would decrypt altered bytes into altered content and never
 * notice. Files from before version 2 of the scheme used the whole counter
 * block as the counter; they are still opened.
 */
export async function decryptAttachment(
  data: ArrayBuffer | Uint8Array,
  file: EncryptedFileKeys,
): Promise<Uint8Array<ArrayBuffer>> {
  if (file.key?.alg !== 'A256CTR' || typeof file.key.k !== 'string') {
    throw new AttachmentError('unsupported', 'The file is encrypted in a way this client does not know.')
  }
  const ciphertext = bytesOf(data)
  const hash = toBase64(new Uint8Array(await subtle().digest('SHA-256', ciphertext)))
  if (hash !== String(file.hashes?.sha256 ?? '').replace(/=+$/, '')) {
    throw new AttachmentError('altered', 'The file is not what was sent: its hash does not match.')
  }

  const key = await subtle().importKey(
    'jwk',
    { kty: 'oct', k: file.key.k, alg: 'A256CTR', ext: true },
    { name: 'AES-CTR' },
    false,
    ['decrypt'],
  )
  const counterLength = file.v === 'v1' || file.v === 'v2' ? 64 : 128
  return new Uint8Array(
    await subtle().decrypt({ name: 'AES-CTR', counter: fromBase64(file.iv), length: counterLength }, key, ciphertext),
  )
}

/**
 * The encrypted file an event's content describes, if it describes one that
 * can be opened.
 *
 * Event content comes from any client on any server, so every part is checked
 * before it is trusted with a download: an address that is not `mxc://`, or a
 * key in an algorithm other than the one Matrix defines, is no file at all.
 */
export function encryptedFileOf(content: unknown): EncryptedFile | undefined {
  const file = (content as { file?: unknown } | null | undefined)?.file as Partial<EncryptedFile> | undefined
  if (typeof file !== 'object' || file === null) return undefined
  if (typeof file.url !== 'string' || !file.url.startsWith('mxc://')) return undefined
  if (typeof file.iv !== 'string' || typeof file.hashes?.sha256 !== 'string') return undefined
  const key = file.key as Partial<EncryptedFile['key']> | undefined
  if (key?.kty !== 'oct' || key.alg !== 'A256CTR' || typeof key.k !== 'string') return undefined
  return file as EncryptedFile
}
