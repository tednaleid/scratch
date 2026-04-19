import { describe, expect, it } from 'vitest'
import { WebCryptoProvider } from './web-crypto-provider.js'

describe('WebCryptoProvider', () => {
  it('round-trips plaintext through AES-GCM', async () => {
    const c = new WebCryptoProvider()
    const { handle } = await c.generateKey()
    const iv = c.randomBytes(12)
    const pt = new TextEncoder().encode('hello, crdt world')
    const ct = await c.encrypt(handle, iv, pt)
    expect(ct).not.toEqual(pt)
    expect(await c.decrypt(handle, iv, ct)).toEqual(pt)
  })

  it('detects tampering (wrong auth tag throws)', async () => {
    const c = new WebCryptoProvider()
    const { handle } = await c.generateKey()
    const iv = c.randomBytes(12)
    const pt = new TextEncoder().encode('authentic')
    const ct = await c.encrypt(handle, iv, pt)
    // Flip the last byte (part of the GCM tag).
    const tampered = new Uint8Array(ct)
    tampered[tampered.length - 1] ^= 0x01
    await expect(c.decrypt(handle, iv, tampered)).rejects.toBeDefined()
  })

  it('a key imported from raw bytes decrypts a message encrypted with the original', async () => {
    const a = new WebCryptoProvider()
    const b = new WebCryptoProvider()
    const { handle: ha, rawBytes } = await a.generateKey()
    const hb = await b.importKey(rawBytes)

    const iv = a.randomBytes(12)
    const pt = new TextEncoder().encode('shared secret')
    const ct = await a.encrypt(ha, iv, pt)
    expect(await b.decrypt(hb, iv, ct)).toEqual(pt)
  })

  it('rejects IVs that are not 12 bytes', async () => {
    const c = new WebCryptoProvider()
    const { handle } = await c.generateKey()
    await expect(
      c.encrypt(handle, new Uint8Array(8), new Uint8Array([1])),
    ).rejects.toThrow(/12 bytes/)
  })

  it('rejects keys that are not 32 bytes', async () => {
    const c = new WebCryptoProvider()
    await expect(c.importKey(new Uint8Array(16))).rejects.toThrow(/32 bytes/)
  })
})
