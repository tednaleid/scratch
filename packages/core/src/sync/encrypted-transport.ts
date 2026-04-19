import type { CryptoKeyHandle, CryptoProvider } from '../ports/crypto.js'
import type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from '../ports/transport.js'

// Kind byte inside the AES-GCM envelope that multiplexes sync frames (handled
// by SyncEngine via listener.onFrame) from presence frames (cursor updates;
// handled by opts.onPresenceFrame).
const FRAME_KIND_SYNC = 0x01
const FRAME_KIND_PRESENCE = 0x02

// Browser-shaped WebSocket. The `ws` package client in Node implements a
// similar surface but its addEventListener wrappers don't always fire for
// 'open' / 'close' / 'error' events, so we also accept node's `on`.
export type WebSocketLike = {
  readyState: number
  addEventListener?(type: string, listener: (ev: unknown) => void): void
  on?(type: string, listener: (...args: unknown[]) => void): void
  send(data: Uint8Array | ArrayBuffer): void
  close(code?: number, reason?: string): void
  binaryType?: unknown
}

export type WebSocketFactory = (url: string) => WebSocketLike

export type EncryptedTransportOptions = {
  serverUrl: string      // e.g. "ws://localhost:8787"
  roomId: string
  keyHandle: CryptoKeyHandle
  crypto: CryptoProvider
  webSocketFactory: WebSocketFactory
  onPresenceFrame?: (plaintext: Uint8Array) => void
}

const OPEN = 1

export class EncryptedWebSocketTransport implements NetworkTransport {
  private ws: WebSocketLike | null = null
  private listener: TransportListener | null = null
  private stateValue: TransportState = 'closed'
  private onPresenceFrame: ((pt: Uint8Array) => void) | null

  constructor(private readonly opts: EncryptedTransportOptions) {
    this.onPresenceFrame = opts.onPresenceFrame ?? null
  }

  async connect(_roomId: string, listener: TransportListener): Promise<void> {
    this.listener = listener
    this.setState('connecting')
    const url = `${this.opts.serverUrl.replace(/\/$/, '')}/${this.opts.roomId}`
    const ws = this.opts.webSocketFactory(url)
    this.ws = ws
    try {
      if ('binaryType' in ws) {
        ;(ws as { binaryType: string }).binaryType = 'arraybuffer'
      }
    } catch {
      // node ws throws on this assignment when a newer binaryType is set post-open
    }
    const listen = (event: string, handler: (...args: unknown[]) => void) => {
      if (typeof ws.on === 'function') {
        ws.on(event, handler)
      } else if (typeof ws.addEventListener === 'function') {
        ws.addEventListener(event, handler as (ev: unknown) => void)
      }
    }

    listen('open', () => this.setState('connected'))
    listen('close', () => this.setState('closed'))
    listen('error', () => this.setState('offline'))
    listen('message', (...args: unknown[]) => {
      void (async () => {
        try {
          const bytes = readMessageBytes(args)
          await this.handleIncoming(bytes)
        } catch (err) {
          console.warn('encrypted-transport decode error:', (err as Error).message)
        }
      })()
    })
  }

  async send(frame: Uint8Array): Promise<void> {
    await this.sendKind(FRAME_KIND_SYNC, frame)
  }

  async sendPresence(plaintext: Uint8Array): Promise<void> {
    await this.sendKind(FRAME_KIND_PRESENCE, plaintext)
  }

  private async sendKind(kind: number, plaintext: Uint8Array): Promise<void> {
    if (!this.ws || this.ws.readyState !== OPEN) return
    const iv = this.opts.crypto.randomBytes(12)
    const framed = new Uint8Array(plaintext.length + 1)
    framed[0] = kind
    framed.set(plaintext, 1)
    const ciphertext = await this.opts.crypto.encrypt(this.opts.keyHandle, iv, framed)
    // Re-check after the await — disconnect() may have closed the socket
    // while encrypt was in flight. Dropping the frame is the right behaviour
    // (we're closed), but we must not throw on `this.ws.send` with null.
    const ws = this.ws
    if (!ws || ws.readyState !== OPEN) return
    const out = new Uint8Array(iv.length + ciphertext.length)
    out.set(iv, 0)
    out.set(ciphertext, iv.length)
    ws.send(out)
  }

  private async handleIncoming(bytes: Uint8Array): Promise<void> {
    if (bytes.length < 12 + 16 + 1) return // IV + tag + kind minimum
    const iv = bytes.subarray(0, 12)
    const ct = bytes.subarray(12)
    let plaintext: Uint8Array
    try {
      plaintext = await this.opts.crypto.decrypt(this.opts.keyHandle, iv, ct)
    } catch {
      // Wrong key or tampered frame. Drop silently.
      return
    }
    if (plaintext.length < 1) return
    const kind = plaintext[0]
    const payload = plaintext.subarray(1)
    if (kind === FRAME_KIND_SYNC) {
      this.listener?.onFrame(payload)
    } else if (kind === FRAME_KIND_PRESENCE) {
      this.onPresenceFrame?.(payload)
    }
  }

  async disconnect(): Promise<void> {
    this.ws?.close()
    this.ws = null
    this.setState('closed')
  }

  state(): TransportState {
    return this.stateValue
  }

  private setState(state: TransportState): void {
    if (state === this.stateValue) return
    this.stateValue = state
    this.listener?.onState(state)
  }
}

function readMessageBytes(args: unknown[]): Uint8Array {
  // Browser-style addEventListener('message', ev => ev.data)
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && 'data' in args[0]) {
    const data = (args[0] as { data: unknown }).data
    return coerceBytes(data)
  }
  // node `ws` emits `on('message', data, isBinary)` with data as Buffer / ArrayBuffer
  return coerceBytes(args[0])
}

function coerceBytes(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (data instanceof Uint8Array) return new Uint8Array(data)
  if (data && typeof data === 'object' && 'byteLength' in data) {
    const view = data as ArrayBufferView
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  throw new Error('unexpected message payload')
}
