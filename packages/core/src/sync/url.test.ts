import { describe, expect, it } from 'vitest'
import { base64UrlDecode, base64UrlEncode } from './base64url.js'
import {
  buildShareUrl,
  generateRoomCapability,
  parseFragment,
  parseShareUrl,
  ROOM_KEY_BYTES,
} from './url.js'

describe('base64url', () => {
  it('round-trips arbitrary bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes)
  })

  it('omits padding and uses URL-safe characters', () => {
    const bytes = new Uint8Array([0xff, 0xff])
    const encoded = base64UrlEncode(bytes)
    expect(encoded).not.toContain('=')
    expect(encoded).not.toContain('+')
    expect(encoded).not.toContain('/')
  })
})

describe('room capability', () => {
  it('generates a room id and a 32-byte key', () => {
    let counter = 0
    const fakeRandom = (n: number) => {
      const out = new Uint8Array(n)
      for (let i = 0; i < n; i++) out[i] = (counter++) & 0xff
      return out
    }
    const cap = generateRoomCapability(fakeRandom)
    expect(cap.roomId).toHaveLength(12)
    expect(cap.keyBytes).toHaveLength(ROOM_KEY_BYTES)
  })

  it('parses a well-formed fragment', () => {
    const key = base64UrlEncode(new Uint8Array(32).fill(7))
    const cap = parseFragment(`#roomId=abcdefghij12&key=${key}`)
    expect(cap?.roomId).toBe('abcdefghij12')
    expect(cap?.keyBytes).toHaveLength(32)
  })

  it('rejects fragments with short keys', () => {
    const shortKey = base64UrlEncode(new Uint8Array(10))
    expect(parseFragment(`#roomId=abcdefgh&key=${shortKey}`)).toBeNull()
  })

  it('rejects fragments with garbage room ids', () => {
    const key = base64UrlEncode(new Uint8Array(32))
    expect(parseFragment(`#roomId=!@#$&key=${key}`)).toBeNull()
    expect(parseFragment(`#roomId=short&key=${key}`)).toBeNull()
  })

  it('rejects fragments missing roomId or key', () => {
    const key = base64UrlEncode(new Uint8Array(32))
    expect(parseFragment(`#key=${key}`)).toBeNull()
    expect(parseFragment(`#roomId=abcdefghij12`)).toBeNull()
  })

  it('rejects the legacy `#id=` spelling (no backwards compat)', () => {
    const key = base64UrlEncode(new Uint8Array(32))
    expect(parseFragment(`#id=abcdefghij12&key=${key}`)).toBeNull()
  })

  it('buildShareUrl / parseShareUrl round-trip', () => {
    const cap = generateRoomCapability()
    const url = buildShareUrl('https://scratch.example.com', cap)
    const parsed = parseShareUrl(url)
    expect(parsed?.roomId).toBe(cap.roomId)
    expect(parsed?.keyBytes).toEqual(cap.keyBytes)
  })
})
