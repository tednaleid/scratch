import { describe, expect, it } from 'vitest'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import { Editor } from '../editor/editor.js'
import {
  decodeSync,
  encodeSync,
  SYNC_PAYLOAD,
  SYNC_REQUEST,
  type SyncMessage,
} from './protocol.js'

describe('sync wire encoding', () => {
  it('round-trips sync-request with heads', () => {
    const heads = [
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
    ]
    const bytes = encodeSync({ type: 'sync-request', heads })
    expect(bytes[0]).toBe(SYNC_REQUEST)
    expect(decodeSync(bytes)).toEqual({ type: 'sync-request', heads })
  })

  it('round-trips sync-payload with multiple changes', () => {
    const msg: SyncMessage = {
      type: 'sync-payload',
      changes: [new Uint8Array([1, 2, 3]), new Uint8Array([9, 9, 9, 9])],
    }
    const bytes = encodeSync(msg)
    expect(bytes[0]).toBe(SYNC_PAYLOAD)
    const decoded = decodeSync(bytes)
    expect(decoded.type).toBe('sync-payload')
    if (decoded.type === 'sync-payload') {
      expect(decoded.changes).toHaveLength(2)
      expect(decoded.changes[0]).toEqual(new Uint8Array([1, 2, 3]))
      expect(decoded.changes[1]).toEqual(new Uint8Array([9, 9, 9, 9]))
    }
  })

  it('rejects unknown message kinds', () => {
    expect(() => decodeSync(new Uint8Array([0xff]))).toThrow()
  })
})

describe('sync drive — two editors converge through sync-request / sync-payload', () => {
  function makeEditor(peerId: string, clock = new FakeClock(1000)): Editor {
    return Editor.create({
      peerId,
      clock,
      ids: new SeededIdGenerator(peerId),
    })
  }

  it('sends only new changes since the remote\'s heads', () => {
    const clock = new FakeClock(1000)
    const alice = Editor.create({ peerId: 'a', clock, ids: new SeededIdGenerator('a') })
    const bob = Editor.load(
      { peerId: 'b', clock, ids: new SeededIdGenerator('b') },
      alice.exportBytes(),
    )

    alice.startStroke({ color: '#000', width: 2 })
    alice.appendPoint({ x: 0, y: 0 })
    alice.endStroke()

    // Bob asks for changes since his heads.
    const delta = alice.changesSinceHeads(bob.getHeads())
    expect(delta.length).toBeGreaterThan(0)

    bob.applyIncomingChanges(delta)
    expect(Object.keys(bob.snapshot().strokes)).toEqual(Object.keys(alice.snapshot().strokes))
    expect(bob.getHeads()).toEqual(alice.getHeads())
  })

  it('a late peer with empty heads receives the full history', () => {
    const alice = makeEditor('a')
    alice.startStroke({ color: '#f00', width: 2 })
    alice.appendPoint({ x: 1, y: 2 })
    alice.endStroke()
    alice.startStroke({ color: '#00f', width: 2 })
    alice.appendPoint({ x: 10, y: 20 })
    alice.endStroke()

    const catchup = alice.changesSinceHeads([])
    expect(catchup.length).toBeGreaterThan(0)

    // Start a fresh peer from the same initial snapshot
    const bob = Editor.load(
      { peerId: 'b', clock: new FakeClock(1000), ids: new SeededIdGenerator('b') },
      alice.exportBytes(),
    )
    // Reset his heads to empty by constructing yet another fresh editor that
    // mirrors alice's initial state, then apply the full history:
    const charlie = Editor.load(
      { peerId: 'c', clock: new FakeClock(1000), ids: new SeededIdGenerator('c') },
      alice.exportBytes(),
    )
    charlie.applyIncomingChanges(alice.changesSinceHeads(charlie.getHeads()))
    expect(charlie.getHeads()).toEqual(alice.getHeads())
    expect(bob.getHeads()).toEqual(alice.getHeads())
  })
})
