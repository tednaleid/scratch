import * as Automerge from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import {
  decodeFrame,
  encodeFrame,
  SUB_HELLO,
  SUB_SNAPSHOT,
  SUB_SYNC,
} from './sync-frame.js'

describe('sync-frame codec', () => {
  it('round-trips a hello frame with fresh=true', () => {
    const encoded = encodeFrame({
      kind: 'hello',
      senderPeerId: 'alice',
      fresh: true,
    })
    expect(encoded[0]).toBe(SUB_HELLO)
    expect(decodeFrame(encoded)).toEqual({
      kind: 'hello',
      senderPeerId: 'alice',
      fresh: true,
    })
  })

  it('round-trips a hello frame with fresh=false', () => {
    const encoded = encodeFrame({
      kind: 'hello',
      senderPeerId: 'bob',
      fresh: false,
    })
    expect(decodeFrame(encoded)).toEqual({
      kind: 'hello',
      senderPeerId: 'bob',
      fresh: false,
    })
  })

  it('round-trips a sync frame carrying a real Automerge sync message', () => {
    const doc = Automerge.change(
      Automerge.init<{ n: number }>(),
      { message: 'init' },
      (d) => {
        d.n = 1
      },
    )
    const [, message] = Automerge.generateSyncMessage(doc, Automerge.initSyncState())
    if (!message) throw new Error('expected a sync message')

    const encoded = encodeFrame({
      kind: 'sync',
      senderPeerId: 'alice',
      message,
    })
    expect(encoded[0]).toBe(SUB_SYNC)
    const decoded = decodeFrame(encoded)
    expect(decoded.kind).toBe('sync')
    if (decoded.kind === 'sync') {
      expect(decoded.senderPeerId).toBe('alice')
      expect(decoded.message).toEqual(message)
    }
  })

  it('round-trips a snapshot frame', () => {
    const savedDoc = new Uint8Array([0x85, 0x6f, 0x4a, 0x83, 0x01, 0x02, 0x03])
    const encoded = encodeFrame({
      kind: 'snapshot',
      senderPeerId: 'alice',
      savedDoc,
    })
    expect(encoded[0]).toBe(SUB_SNAPSHOT)
    const decoded = decodeFrame(encoded)
    expect(decoded.kind).toBe('snapshot')
    if (decoded.kind === 'snapshot') {
      expect(decoded.senderPeerId).toBe('alice')
      expect(decoded.savedDoc).toEqual(savedDoc)
    }
  })

  it('rejects an unknown subkind', () => {
    expect(() => decodeFrame(new Uint8Array([0xff, 0x00]))).toThrow(/unknown/i)
  })

  it('rejects a truncated peerId', () => {
    // subkind=hello, idLen=5, but only 3 bytes of peerId follow.
    const bad = new Uint8Array([SUB_HELLO, 5, 0x61, 0x62, 0x63])
    expect(() => decodeFrame(bad)).toThrow(/truncated/i)
  })

  it('rejects a truncated hello body (missing flags byte)', () => {
    // subkind=hello, idLen=1, peerId "a", but no flags byte.
    const bad = new Uint8Array([SUB_HELLO, 1, 0x61])
    expect(() => decodeFrame(bad)).toThrow(/truncated/i)
  })

  it('rejects an empty frame', () => {
    expect(() => decodeFrame(new Uint8Array(0))).toThrow()
  })

  it('rejects a peerId longer than 255 bytes on encode', () => {
    const tooLong = 'x'.repeat(256)
    expect(() =>
      encodeFrame({ kind: 'hello', senderPeerId: tooLong, fresh: false }),
    ).toThrow(/peerId/i)
  })
})
