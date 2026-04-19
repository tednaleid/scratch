import { base64UrlDecode, base64UrlEncode } from './base64url.js'

export type RoomCapability = {
  roomId: string      // base64url, 12 chars (9 bytes of entropy)
  keyBytes: Uint8Array // 32 bytes (AES-GCM 256)
}

export const ROOM_ID_BYTES = 9
export const ROOM_KEY_BYTES = 32

export function generateRoomCapability(
  random: (n: number) => Uint8Array = browserRandom,
): RoomCapability {
  return {
    roomId: base64UrlEncode(random(ROOM_ID_BYTES)),
    keyBytes: random(ROOM_KEY_BYTES),
  }
}

export function buildShareUrl(base: string, cap: RoomCapability): string {
  const baseUrl = base.replace(/\/$/, '')
  return `${baseUrl}/#id=${cap.roomId}&key=${base64UrlEncode(cap.keyBytes)}`
}

export function parseShareUrl(url: string): RoomCapability | null {
  const hash = extractFragment(url)
  return hash ? parseFragment(hash) : null
}

export function parseFragment(fragment: string): RoomCapability | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment
  if (!raw) return null
  const params = new URLSearchParams(raw)
  const id = params.get('id')
  const key = params.get('key')
  if (!id || !key) return null
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null
  let keyBytes: Uint8Array
  try {
    keyBytes = base64UrlDecode(key)
  } catch {
    return null
  }
  if (keyBytes.length !== ROOM_KEY_BYTES) return null
  return { roomId: id, keyBytes }
}

function extractFragment(url: string): string | null {
  const i = url.indexOf('#')
  if (i < 0) return null
  return url.slice(i)
}

function browserRandom(n: number): Uint8Array {
  const bytes = new Uint8Array(n)
  crypto.getRandomValues(bytes)
  return bytes
}
