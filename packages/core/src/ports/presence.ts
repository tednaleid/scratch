export interface PresenceMessage {
  peerId: string
  name?: string
  color?: string
  cursor?: { x: number; y: number }
  selectionStrokeId?: string
}

export interface PresenceListener {
  onPresence(msg: PresenceMessage): void
}

export interface Presence {
  subscribe(listener: PresenceListener): () => void
  broadcast(msg: PresenceMessage): void
}
