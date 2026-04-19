import type { CryptoKeyHandle, CryptoProvider } from '../ports/crypto.js'

// Opaque — we don't import DOM lib into core, but globalThis.crypto.subtle
// provides the runtime regardless of browser vs. Node.
type WebCryptoKeyHandle = CryptoKeyHandle & { readonly key: unknown }

// AES-GCM, 256-bit keys, 96-bit random IV per frame.
// Works identically under browser WebCrypto and Node's globalThis.crypto.subtle
// (Node 20+).
export class WebCryptoProvider implements CryptoProvider {
  async generateKey(): Promise<{ handle: CryptoKeyHandle; rawBytes: Uint8Array }> {
    const rawBytes = this.randomBytes(32)
    const handle = await this.importKey(rawBytes)
    return { handle, rawBytes }
  }

  async importKey(rawBytes: Uint8Array): Promise<CryptoKeyHandle> {
    if (rawBytes.length !== 32) throw new Error('AES-GCM key must be 32 bytes')
    const copy = new Uint8Array(rawBytes)
    const subtle = crypto.subtle as unknown as SubtleLike
    const key = await subtle.importKey(
      'raw',
      copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    const handle: WebCryptoKeyHandle = { kind: 'crypto-key', key }
    return handle
  }

  async encrypt(
    handle: CryptoKeyHandle,
    iv: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<Uint8Array> {
    if (iv.length !== 12) throw new Error('AES-GCM IV must be 12 bytes')
    const { key } = handle as WebCryptoKeyHandle
    const subtle = crypto.subtle as unknown as SubtleLike
    const ct = await subtle.encrypt(
      { name: 'AES-GCM', iv: asArrayBuffer(iv) },
      key,
      asArrayBuffer(plaintext),
    )
    return new Uint8Array(ct)
  }

  async decrypt(
    handle: CryptoKeyHandle,
    iv: Uint8Array,
    ciphertext: Uint8Array,
  ): Promise<Uint8Array> {
    if (iv.length !== 12) throw new Error('AES-GCM IV must be 12 bytes')
    const { key } = handle as WebCryptoKeyHandle
    const subtle = crypto.subtle as unknown as SubtleLike
    const pt = await subtle.decrypt(
      { name: 'AES-GCM', iv: asArrayBuffer(iv) },
      key,
      asArrayBuffer(ciphertext),
    )
    return new Uint8Array(pt)
  }

  randomBytes(length: number): Uint8Array {
    const out = new Uint8Array(length)
    crypto.getRandomValues(out)
    return out
  }
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

type SubtleLike = {
  importKey(
    format: 'raw',
    keyData: ArrayBuffer,
    algorithm: { name: 'AES-GCM'; length: 256 },
    extractable: boolean,
    usages: readonly ('encrypt' | 'decrypt')[],
  ): Promise<unknown>
  encrypt(
    algorithm: { name: 'AES-GCM'; iv: ArrayBuffer },
    key: unknown,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer>
  decrypt(
    algorithm: { name: 'AES-GCM'; iv: ArrayBuffer },
    key: unknown,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer>
}
