import { describe, expect, it } from 'vitest'
import { Editor } from '../editor/editor.js'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from '../ports/transport.js'
import { encodeSync } from './protocol.js'
import { SyncEngine } from './sync-engine.js'

class FakeTransport implements NetworkTransport {
  listener: TransportListener | null = null
  sent: Uint8Array[] = []
  private stateValue: TransportState = 'closed'

  async connect(_roomId: string, listener: TransportListener): Promise<void> {
    this.listener = listener
    this.stateValue = 'connecting'
    listener.onState('connecting')
  }
  async send(frame: Uint8Array): Promise<void> {
    this.sent.push(frame)
  }
  async disconnect(): Promise<void> {
    this.stateValue = 'closed'
    this.listener?.onState('closed')
  }
  state(): TransportState {
    return this.stateValue
  }

  drive(state: TransportState): void {
    this.stateValue = state
    this.listener?.onState(state)
  }

  deliver(frame: Uint8Array): void {
    this.listener?.onFrame(frame)
  }
}

function makeEngine(): { engine: SyncEngine; transport: FakeTransport } {
  const editor = Editor.create({
    peerId: 'peer-a',
    clock: new FakeClock(),
    ids: new SeededIdGenerator('a'),
  })
  const transport = new FakeTransport()
  const engine = new SyncEngine({ editor, transport, roomId: 'r' })
  return { engine, transport }
}

describe('SyncEngine freshness', () => {
  it('adopts a snapshot when our only changes are peer-identity (no strokes)', async () => {
    // Reproduces the "Safari joins, sets its color, can't adopt firefox's
    // snapshot" bug. A peer that has only identity changes (set-user-color,
    // set-user-name) should still be treated as "fresh" for the purpose of
    // adopting a sync-snapshot — those changes are metadata, not content.
    const { engine, transport } = makeEngine()
    // Build a snapshot from a different editor that has actual stroke content.
    const sender = Editor.create({
      peerId: 'sender',
      clock: new FakeClock(),
      ids: new SeededIdGenerator('s'),
    })
    sender.startStroke({ color: '#f00', width: 3 })
    sender.appendPoint({ x: 0, y: 0 })
    sender.appendPoint({ x: 10, y: 10 })
    sender.endStroke()
    const snapshotBytes = sender.exportBytes()

    // Joining peer applies its own identity *before* sync runs.
    // (This is what packages/web/src/bootstrap.ts does for a fresh joiner.)
    const editor = engine['opts'].editor
    editor.setUserColor('#abc123')
    expect(editor.getChanges().length).toBeGreaterThan(1)

    await engine.start()
    transport.deliver(
      encodeSync({ type: 'sync-snapshot', savedDoc: snapshotBytes }),
    )

    // Snapshot adopted: the sender's stroke is now in our doc.
    expect(Object.keys(editor.snapshot().strokes).length).toBe(1)
  })
})

describe('SyncEngine.onStateChange', () => {
  it('notifies subscribers when the transport state changes', async () => {
    const { engine, transport } = makeEngine()
    const seen: TransportState[] = []
    engine.onStateChange((s) => seen.push(s))

    await engine.start()
    transport.drive('connected')
    transport.drive('offline')

    expect(seen).toEqual(['connecting', 'connected', 'offline'])
  })

  it('returned unsubscribe detaches the listener', async () => {
    const { engine, transport } = makeEngine()
    const seen: TransportState[] = []
    const off = engine.onStateChange((s) => seen.push(s))

    await engine.start()
    off()
    transport.drive('connected')

    expect(seen).toEqual(['connecting'])
  })
})
