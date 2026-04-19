import type {
  Presence,
  PresenceListener,
  PresenceMessage,
} from '@scratch/core'

// Minimal interface we need from EncryptedWebSocketTransport. Kept narrow
// so unit tests can substitute a stub without instantiating real crypto/WS.
export type PresenceTransport = {
  sendPresence(plaintext: Uint8Array): Promise<void>
}

export class WebSocketPresence implements Presence {
  private transport: PresenceTransport | null = null
  private readonly listeners = new Set<PresenceListener>()
  private readonly encoder = new TextEncoder()
  private readonly decoder = new TextDecoder()

  setTransport(transport: PresenceTransport): void {
    this.transport = transport
  }

  broadcast(msg: PresenceMessage): void {
    const t = this.transport
    if (!t) return
    void t.sendPresence(this.encoder.encode(JSON.stringify(msg)))
  }

  subscribe(listener: PresenceListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  // Wired as the transport's onPresenceFrame at construction time. Decodes
  // the JSON payload and fans out to subscribers; ignores frames that don't
  // parse (a peer running an incompatible version, garbled bytes, etc).
  handleFrame(bytes: Uint8Array): void {
    let msg: PresenceMessage
    try {
      msg = JSON.parse(this.decoder.decode(bytes)) as PresenceMessage
    } catch {
      return
    }
    if (typeof msg !== 'object' || msg === null || typeof msg.peerId !== 'string') return
    for (const l of this.listeners) l.onPresence(msg)
  }
}
