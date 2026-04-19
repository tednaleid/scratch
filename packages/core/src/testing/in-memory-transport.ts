import type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from '../ports/transport.js'

export function createInMemoryTransportPair(): [NetworkTransport, NetworkTransport] {
  const a = new InMemoryTransport()
  const b = new InMemoryTransport()
  a.peer = b
  b.peer = a
  return [a, b]
}

class InMemoryTransport implements NetworkTransport {
  peer?: InMemoryTransport
  private listener: TransportListener | null = null
  private current: TransportState = 'closed'

  async connect(_roomId: string, listener: TransportListener): Promise<void> {
    this.listener = listener
    this.setState('connected')
  }

  async send(frame: Uint8Array): Promise<void> {
    const copy = new Uint8Array(frame)
    queueMicrotask(() => this.peer?.listener?.onFrame(copy))
  }

  async disconnect(): Promise<void> {
    this.setState('closed')
    this.listener = null
  }

  state(): TransportState {
    return this.current
  }

  private setState(state: TransportState): void {
    this.current = state
    this.listener?.onState(state)
  }
}
