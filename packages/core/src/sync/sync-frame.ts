// Wire format for sender-tagged sync frames. Sits inside the AES-GCM envelope
// under the existing FRAME_KIND_SYNC kind byte — the relay never sees any of
// this; each peer decrypts and decodes locally.
//
// Layout (all big-endian):
//   [1-byte subkind] [1-byte idLen] [idLen bytes senderPeerId UTF-8] [body]
//     SUB_HELLO    = 0x01  body = [1-byte flags; bit0 = fresh]
//     SUB_SYNC     = 0x02  body = raw Automerge SyncMessage bytes
//     SUB_SNAPSHOT = 0x03  body = Automerge.save(doc) bytes
//
// peerId is length-prefixed as one byte, so it must fit in 255 UTF-8 bytes.
// UUIDs are 36 chars; we stay well under the limit.
import type { PeerId } from '../document/schema.js'

export const SUB_HELLO = 0x01
export const SUB_SYNC = 0x02
export const SUB_SNAPSHOT = 0x03

const FLAG_FRESH = 0x01

export type HelloFrame = { kind: 'hello'; senderPeerId: PeerId; fresh: boolean }
export type SyncFrame = { kind: 'sync'; senderPeerId: PeerId; message: Uint8Array }
export type SnapshotFrame = {
  kind: 'snapshot'
  senderPeerId: PeerId
  savedDoc: Uint8Array
}
export type Frame = HelloFrame | SyncFrame | SnapshotFrame

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function encodeFrame(frame: Frame): Uint8Array {
  const idBytes = encoder.encode(frame.senderPeerId)
  if (idBytes.length > 0xff) {
    throw new Error(`peerId too long: ${idBytes.length} bytes (max 255)`)
  }
  switch (frame.kind) {
    case 'hello': {
      const flags = frame.fresh ? FLAG_FRESH : 0
      return concat([u8(SUB_HELLO), u8(idBytes.length), idBytes, u8(flags)])
    }
    case 'sync':
      return concat([u8(SUB_SYNC), u8(idBytes.length), idBytes, frame.message])
    case 'snapshot':
      return concat([
        u8(SUB_SNAPSHOT),
        u8(idBytes.length),
        idBytes,
        frame.savedDoc,
      ])
  }
}

export function decodeFrame(bytes: Uint8Array): Frame {
  if (bytes.length < 2) throw new Error('truncated frame: missing header')
  const subkind = bytes[0]!
  const idLen = bytes[1]!
  const idStart = 2
  const idEnd = idStart + idLen
  if (idEnd > bytes.length) throw new Error('truncated frame: peerId')
  const senderPeerId = decoder.decode(bytes.subarray(idStart, idEnd))
  const body = bytes.subarray(idEnd)

  switch (subkind) {
    case SUB_HELLO: {
      if (body.length < 1) throw new Error('truncated hello: missing flags')
      const fresh = (body[0]! & FLAG_FRESH) !== 0
      return { kind: 'hello', senderPeerId, fresh }
    }
    case SUB_SYNC:
      return { kind: 'sync', senderPeerId, message: body }
    case SUB_SNAPSHOT:
      return { kind: 'snapshot', senderPeerId, savedDoc: body }
    default:
      throw new Error(`unknown sync subkind: ${subkind}`)
  }
}

function u8(n: number): Uint8Array {
  return new Uint8Array([n & 0xff])
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}
