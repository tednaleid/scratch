export type TransportState = 'connecting' | 'connected' | 'offline' | 'closed'

export interface TransportListener {
  onFrame(frame: Uint8Array): void
  onState(state: TransportState): void
}

export interface NetworkTransport {
  connect(roomId: string, listener: TransportListener): Promise<void>
  send(frame: Uint8Array): Promise<void>
  disconnect(): Promise<void>
  state(): TransportState
}
