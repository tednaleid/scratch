import * as Automerge from '@automerge/automerge'

// Frame kinds on the encrypted wire. Each WebSocket frame is:
//   [12-byte IV] [1-byte kind] [AES-GCM ciphertext w/ 16-byte auth tag]
export const FRAME_KIND_SYNC = 0x01
export const FRAME_KIND_PRESENCE = 0x02

// Plaintext layout inside a sync frame:
//   [1-byte type]
//     0x01 sync-request:   [4-byte BE N]  [N heads as 32-byte hashes]
//     0x02 sync-payload:   [4-byte BE M]  [M Automerge changes, each
//                                          length-prefixed with 4-byte BE]
//     0x03 sync-snapshot:  [4-byte BE L]  [L bytes of Automerge.save(doc)]
export const SYNC_REQUEST = 0x01
export const SYNC_PAYLOAD = 0x02
export const SYNC_SNAPSHOT = 0x03

export type SyncRequest = { type: 'sync-request'; heads: string[] }
export type SyncPayload = { type: 'sync-payload'; changes: Uint8Array[] }
export type SyncSnapshot = { type: 'sync-snapshot'; savedDoc: Uint8Array }
export type SyncMessage = SyncRequest | SyncPayload | SyncSnapshot

export function encodeSync(msg: SyncMessage): Uint8Array {
  if (msg.type === 'sync-request') {
    const parts: Uint8Array[] = [u8(SYNC_REQUEST), u32be(msg.heads.length)]
    for (const h of msg.heads) parts.push(hexToBytes(h))
    return concat(parts)
  }
  if (msg.type === 'sync-snapshot') {
    return concat([u8(SYNC_SNAPSHOT), u32be(msg.savedDoc.length), msg.savedDoc])
  }
  const parts: Uint8Array[] = [u8(SYNC_PAYLOAD), u32be(msg.changes.length)]
  for (const c of msg.changes) {
    parts.push(u32be(c.length))
    parts.push(c)
  }
  return concat(parts)
}

export function decodeSync(bytes: Uint8Array): SyncMessage {
  if (bytes.length < 1) throw new Error('empty sync frame')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const kind = bytes[0]!
  if (kind === SYNC_REQUEST) {
    const n = view.getUint32(1, false)
    const heads: string[] = []
    let off = 5
    for (let i = 0; i < n; i++) {
      if (off + 32 > bytes.length) throw new Error('truncated sync-request')
      heads.push(bytesToHex(bytes.subarray(off, off + 32)))
      off += 32
    }
    return { type: 'sync-request', heads }
  }
  if (kind === SYNC_PAYLOAD) {
    const m = view.getUint32(1, false)
    const changes: Uint8Array[] = []
    let off = 5
    for (let i = 0; i < m; i++) {
      if (off + 4 > bytes.length) throw new Error('truncated sync-payload')
      const len = view.getUint32(off, false)
      off += 4
      if (off + len > bytes.length) throw new Error('truncated sync-payload change')
      changes.push(bytes.subarray(off, off + len))
      off += len
    }
    return { type: 'sync-payload', changes }
  }
  if (kind === SYNC_SNAPSHOT) {
    const len = view.getUint32(1, false)
    if (5 + len > bytes.length) throw new Error('truncated sync-snapshot')
    return { type: 'sync-snapshot', savedDoc: bytes.subarray(5, 5 + len) }
  }
  throw new Error(`unknown sync message kind: ${kind}`)
}

// ---- helpers ----

function u8(n: number): Uint8Array {
  return new Uint8Array([n & 0xff])
}

function u32be(n: number): Uint8Array {
  const out = new Uint8Array(4)
  const view = new DataView(out.buffer)
  view.setUint32(0, n, false)
  return out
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

function hexToBytes(hex: string): Uint8Array {
  if (hex.length !== 64) throw new Error(`expected 32-byte hex hash, got ${hex.length}`)
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

// ---- driver ----

// Produce a sync-payload containing the changes in `from` that aren't in
// `remoteHeads`. If remoteHeads is empty, returns the full change list.
export function changesSinceHeads<T>(
  doc: Automerge.Doc<T>,
  remoteHeads: Automerge.Heads,
): Uint8Array[] {
  if (remoteHeads.length === 0) return Automerge.getAllChanges(doc)
  return Automerge.getChanges(Automerge.view(doc, remoteHeads), doc)
}

// Apply an array of incoming Automerge changes to a doc; returns a new doc
// reference (Automerge is immutable). Unknown/already-applied changes are
// tolerated by loadIncremental.
export function applyIncoming<T>(
  doc: Automerge.Doc<T>,
  changes: Uint8Array[],
): Automerge.Doc<T> {
  if (changes.length === 0) return doc
  const [next] = Automerge.applyChanges(doc, changes)
  return next
}
