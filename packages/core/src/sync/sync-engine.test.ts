import { describe, expect, it } from 'vitest'
import { Editor } from '../editor/editor.js'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from '../ports/transport.js'
import { decodeFrame, encodeFrame } from './sync-frame.js'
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

function makeEngine(peerId = 'peer-a'): {
  engine: SyncEngine
  transport: FakeTransport
  editor: Editor
} {
  const editor = Editor.create({
    peerId,
    clock: new FakeClock(),
    ids: new SeededIdGenerator(peerId),
  })
  const transport = new FakeTransport()
  const engine = new SyncEngine({ editor, transport, roomId: 'r' })
  return { engine, transport, editor }
}

describe('SyncEngine hello', () => {
  it('sends a hello frame on connect carrying our peerId and fresh bit', async () => {
    const { engine, transport } = makeEngine('peer-a')
    await engine.start()
    transport.drive('connected')

    expect(transport.sent.length).toBe(1)
    const decoded = decodeFrame(transport.sent[0]!)
    expect(decoded).toEqual({
      kind: 'hello',
      senderPeerId: 'peer-a',
      fresh: true,
    })
  })

  it('replies with a snapshot when a non-fresh engine receives hello(fresh=true)', async () => {
    const { engine, transport, editor } = makeEngine('peer-a')
    // Make ourselves non-fresh by drawing a stroke locally.
    editor.startStroke({ color: '#f00', width: 2 })
    editor.appendPoint({ x: 0, y: 0 })
    editor.endStroke()

    await engine.start()
    transport.drive('connected')
    // Clear the hello + first-local-change-snapshot broadcasts from setup.
    transport.sent.length = 0

    transport.deliver(
      encodeFrame({ kind: 'hello', senderPeerId: 'peer-b', fresh: true }),
    )

    const frames = transport.sent.map((b) => decodeFrame(b))
    const snapshots = frames.filter((f) => f.kind === 'snapshot')
    expect(snapshots.length).toBe(1)
    expect(snapshots[0]!.senderPeerId).toBe('peer-a')
  })
})

describe('SyncEngine freshness', () => {
  it('adopts a snapshot when our only changes are peer-identity (no strokes)', async () => {
    // Reproduces the "Safari joins, sets its color, can't adopt firefox's
    // snapshot" bug. A peer that has only identity changes (set-user-color,
    // set-user-name) should still be treated as "fresh" for the purpose of
    // adopting a sync-snapshot — those changes are metadata, not content.
    const { engine, transport, editor } = makeEngine('peer-a')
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
    editor.setUserColor('#abc123')
    expect(editor.getChanges().length).toBeGreaterThan(1)

    await engine.start()
    transport.deliver(
      encodeFrame({
        kind: 'snapshot',
        senderPeerId: 'sender',
        savedDoc: snapshotBytes,
      }),
    )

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
