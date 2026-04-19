export interface CryptoKeyHandle {
  readonly kind: 'crypto-key'
}

export interface CryptoProvider {
  generateKey(): Promise<{ handle: CryptoKeyHandle; rawBytes: Uint8Array }>
  importKey(rawBytes: Uint8Array): Promise<CryptoKeyHandle>
  encrypt(handle: CryptoKeyHandle, iv: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array>
  decrypt(handle: CryptoKeyHandle, iv: Uint8Array, ciphertext: Uint8Array): Promise<Uint8Array>
  randomBytes(length: number): Uint8Array
}
