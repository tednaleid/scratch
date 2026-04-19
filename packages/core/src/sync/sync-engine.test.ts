import { describe, expect, it } from 'vitest'
import { Editor } from '../editor/editor.js'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from '../ports/transport.js'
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
