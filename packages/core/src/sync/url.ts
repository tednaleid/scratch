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
  return `${baseUrl}/#roomId=${cap.roomId}&key=${base64UrlEncode(cap.keyBytes)}`
}

export function parseShareUrl(url: string): RoomCapability | null {
  const hash = extractFragment(url)
  return hash ? parseFragment(hash) : null
}

export function parseFragment(fragment: string): RoomCapability | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment
  if (!raw) return null
  const params = new URLSearchParams(raw)
  const roomId = params.get('roomId')
  const key = params.get('key')
  if (!roomId || !key) return null
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(roomId)) return null
  let keyBytes: Uint8Array
  try {
    keyBytes = base64UrlDecode(key)
  } catch {
    return null
  }
  if (keyBytes.length !== ROOM_KEY_BYTES) return null
  return { roomId, keyBytes }
}

// Optional `&name=…` companion to the room capability. Lives in the same URL
// fragment so it stays client-side (the relay never sees it). Used by
// `just run-demo` to pre-seed Alice/Bob/Carol identities; could also be
// hand-typed for a one-off "join as <name>" link.
export const MAX_FRAGMENT_USER_NAME_LEN = 32

// C0 controls (NUL..US) and DEL — never legal in a display name, and a regex
// character class with literal control bytes won't even parse, so use \x
// escapes to keep the source ASCII-clean.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

export function parseFragmentUserName(fragment: string): string | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment
  if (!raw) return null
  const name = new URLSearchParams(raw).get('name')
  if (name === null) return null
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > MAX_FRAGMENT_USER_NAME_LEN) return null
  if (CONTROL_CHAR_RE.test(trimmed)) return null
  return trimmed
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
