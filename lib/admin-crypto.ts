import { gcm } from "@noble/ciphers/aes.js"
import { chacha20poly1305 } from "@noble/ciphers/chacha.js"
import { argon2idAsync } from "@noble/hashes/argon2.js"

const SIO_BUFFER_SIZE = 16384
const AEAD_TAG_SIZE = 16
const SALT_SIZE = 32
const NONCE_SIZE = 8
const PREFIX_SIZE = SALT_SIZE + 1 + NONCE_SIZE
const AES_GCM_ID = 0x00
const CHACHA20_POLY1305_ID = 0x01

type Aead = {
  encrypt(plaintext: Uint8Array): Uint8Array
  decrypt(ciphertext: Uint8Array): Uint8Array
}

function createAead(id: number, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array): Aead {
  if (nonce.length !== 12) throw new Error("Invalid admin encryption nonce")
  if (id === AES_GCM_ID) return gcm(key, nonce, aad)
  if (id === CHACHA20_POLY1305_ID) return chacha20poly1305(key, nonce, aad)
  throw new Error("Invalid admin encryption algorithm")
}

function sequenceNonce(baseNonce: Uint8Array, sequence: number): Uint8Array {
  const nonce = new Uint8Array(12)
  nonce.set(baseNonce, 0)
  new DataView(nonce.buffer).setUint32(8, sequence, true)
  return nonce
}

async function deriveKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  // Mirrors the server's Argon2id parameters (1 iteration, 64 MiB, 4 lanes, 32-byte key).
  return new Uint8Array(
    await argon2idAsync(new TextEncoder().encode(password), salt, {
      t: 1,
      m: 64 * 1024,
      p: 4,
      dkLen: 32,
    }),
  )
}

function authenticationTag(id: number, key: Uint8Array, baseNonce: Uint8Array): Uint8Array {
  const nonce = sequenceNonce(baseNonce, 0)
  const cipher = createAead(id, key, nonce, new Uint8Array(0))
  return cipher.encrypt(new Uint8Array(0))
}

/**
 * Encrypt bytes using the OpenStor Admin v3 streaming envelope used by
 * pkg/admin.EncryptData: salt | AEAD id | nonce | chunked AEAD stream.
 */
export async function adminEncryptData(password: string, plaintext: Uint8Array): Promise<Uint8Array> {
  const salt = new Uint8Array(SALT_SIZE)
  const baseNonce = new Uint8Array(NONCE_SIZE)
  globalThis.crypto.getRandomValues(salt)
  globalThis.crypto.getRandomValues(baseNonce)
  const key = await deriveKey(password, salt)
  const id = AES_GCM_ID
  const tag = authenticationTag(id, key, baseNonce)
  const normalAad = new Uint8Array(1 + AEAD_TAG_SIZE)
  normalAad.set(tag, 1)
  const finalAad = new Uint8Array(1 + AEAD_TAG_SIZE)
  finalAad[0] = 0x80
  finalAad.set(tag, 1)

  const chunks: Uint8Array[] = []
  const totalChunks = Math.max(1, Math.ceil(plaintext.length / SIO_BUFFER_SIZE))
  for (let index = 0; index < totalChunks; index++) {
    const start = index * SIO_BUFFER_SIZE
    const end = Math.min(plaintext.length, start + SIO_BUFFER_SIZE)
    const chunk = plaintext.subarray(start, end)
    const finalChunk = index === totalChunks - 1
    const aad = finalChunk ? finalAad : normalAad
    const cipher = createAead(id, key, sequenceNonce(baseNonce, index + 1), aad)
    chunks.push(cipher.encrypt(chunk))
  }

  const output = new Uint8Array(PREFIX_SIZE + chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  output.set(salt, 0)
  output[SALT_SIZE] = id
  output.set(baseNonce, SALT_SIZE + 1)
  let offset = PREFIX_SIZE
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

/** Decrypt bytes produced by pkg/admin.EncryptData. */
export async function adminDecryptData(password: string, ciphertext: Uint8Array): Promise<Uint8Array> {
  if (ciphertext.length < PREFIX_SIZE + AEAD_TAG_SIZE) throw new Error("Invalid encrypted admin payload")
  const salt = ciphertext.subarray(0, SALT_SIZE)
  const id = ciphertext[SALT_SIZE]
  const baseNonce = ciphertext.subarray(SALT_SIZE + 1, PREFIX_SIZE)
  const key = await deriveKey(password, salt)
  const tag = authenticationTag(id, key, baseNonce)
  const normalAad = new Uint8Array(1 + AEAD_TAG_SIZE)
  normalAad.set(tag, 1)
  const finalAad = new Uint8Array(1 + AEAD_TAG_SIZE)
  finalAad[0] = 0x80
  finalAad.set(tag, 1)

  const parts: Uint8Array[] = []
  let offset = PREFIX_SIZE
  let sequence = 1
  while (offset < ciphertext.length) {
    const remaining = ciphertext.length - offset
    const finalChunk = remaining <= SIO_BUFFER_SIZE + AEAD_TAG_SIZE
    const length = finalChunk ? remaining : SIO_BUFFER_SIZE + AEAD_TAG_SIZE
    if (length < AEAD_TAG_SIZE) throw new Error("Invalid encrypted admin payload")
    const encryptedChunk = ciphertext.subarray(offset, offset + length)
    const cipher = createAead(id, key, sequenceNonce(baseNonce, sequence), finalChunk ? finalAad : normalAad)
    parts.push(cipher.decrypt(encryptedChunk))
    offset += length
    sequence += 1
    if (finalChunk) break
  }
  if (offset !== ciphertext.length) throw new Error("Invalid encrypted admin payload")
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const plaintext = new Uint8Array(total)
  let written = 0
  for (const part of parts) {
    plaintext.set(part, written)
    written += part.length
  }
  return plaintext
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function textToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

export function bytesToText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
}
