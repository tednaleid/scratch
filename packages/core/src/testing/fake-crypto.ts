import type { CryptoKeyHandle, CryptoProvider } from '../ports/crypto.js'

// Identity crypto for tests. Real cipher is validated separately with WebCrypto.
export class FakeCryptoProvider implements CryptoProvider {
  private seed = 1

  async generateKey(): Promise<{ handle: CryptoKeyHandle; rawBytes: Uint8Array }> {
    const rawBytes = this.randomBytes(32)
    return { handle: { kind: 'crypto-key' }, rawBytes }
  }

  async importKey(_rawBytes: Uint8Array): Promise<CryptoKeyHandle> {
    return { kind: 'crypto-key' }
  }

  async encrypt(_handle: CryptoKeyHandle, _iv: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
    return new Uint8Array(plaintext)
  }

  async decrypt(_handle: CryptoKeyHandle, _iv: Uint8Array, ciphertext: Uint8Array): Promise<Uint8Array> {
    return new Uint8Array(ciphertext)
  }

  randomBytes(length: number): Uint8Array {
    const out = new Uint8Array(length)
    for (let i = 0; i < length; i++) {
      this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff
      out[i] = this.seed & 0xff
    }
    return out
  }
}
