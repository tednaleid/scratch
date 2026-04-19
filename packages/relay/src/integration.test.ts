import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket as WsClient } from 'ws'
import {
  Editor,
  EncryptedWebSocketTransport,
  SyncEngine,
  WebCryptoProvider,
  systemClock,
  generateRoomCapability,
  type IdGenerator,
  type WebSocketLike,
} from '@scratch/core'
import { startRelay } from './server.js'

class UuidIdGen implements IdGenerator {
  newStrokeId(): string { return crypto.randomUUID() }
  newPeerId(): string { return crypto.randomUUID() }
}

type Relay = Awaited<ReturnType<typeof startRelay>>

function wsFactory(url: string): WebSocketLike {
  return new WsClient(url) as unknown as WebSocketLike
}

async function waitFor(
  predicate: () => boolean,
  { timeoutMs = 3000, intervalMs = 10 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

describe('end-to-end encrypted sync through the relay', () => {
  let relay: Relay

  beforeEach(async () => {
    relay = await startRelay({ port: 0, host: '127.0.0.1' })
  })

  afterEach(async () => {
    await relay.stop()
  })

  async function makePeer(peerId: string, roomId: string, keyBytes: Uint8Array) {
    const crypto = new WebCryptoProvider()
    const keyHandle = await crypto.importKey(keyBytes)
    const editor = Editor.create({
      peerId,
      clock: systemClock,
      ids: new UuidIdGen(),
    })
    const transport = new EncryptedWebSocketTransport({
      serverUrl: relay.url,
      roomId,
      keyHandle,
      crypto,
      webSocketFactory: wsFactory,
    })
    const engine = new SyncEngine({ editor, transport, roomId })
    await engine.start()
    return { editor, transport, engine }
  }

  it('two peers converge on a stroke drawn by one', async () => {
    const cap = generateRoomCapability()
    const alice = await makePeer('alice', cap.roomId, cap.keyBytes)
    const bob = await makePeer('bob', cap.roomId, cap.keyBytes)

    await waitFor(() => alice.transport.state() === 'connected')
    await waitFor(() => bob.transport.state() === 'connected')
    // Let the initial sync-request handshake complete.
    await new Promise((r) => setTimeout(r, 100))

    alice.editor.startStroke({ color: '#ff0000', width: 3 })
    alice.editor.appendPoint({ x: 10, y: 10 })
    alice.editor.appendPoint({ x: 20, y: 20 })
    alice.editor.endStroke()

    // Wait for the full stroke to land — bloom sync delivers each Automerge
    // change separately, so the stroke entry can arrive a tick before the
    // appendPoint changes.
    await waitFor(() => {
      const strokes = bob.editor.snapshot().strokes
      const ids = Object.keys(strokes)
      return ids.length === 1 && (strokes[ids[0]!]?.points.length ?? 0) === 2
    })

    const aliceStrokes = bob.editor.snapshot().strokeOrder
    expect(aliceStrokes).toHaveLength(1)
    const strokeId = aliceStrokes[0]!
    expect(bob.editor.snapshot().strokes[strokeId]!.color).toBe('#ff0000')
    expect(bob.editor.snapshot().strokes[strokeId]!.points).toHaveLength(2)

    await alice.engine.stop()
    await bob.engine.stop()
  })

  it('a late peer catches up to the existing state', async () => {
    const cap = generateRoomCapability()
    const alice = await makePeer('alice', cap.roomId, cap.keyBytes)
    await waitFor(() => alice.transport.state() === 'connected')

    alice.editor.startStroke({ color: '#00ff00', width: 2 })
    alice.editor.appendPoint({ x: 5, y: 5 })
    alice.editor.endStroke()

    const bob = await makePeer('bob', cap.roomId, cap.keyBytes)
    await waitFor(() => bob.transport.state() === 'connected')
    await waitFor(() => Object.keys(bob.editor.snapshot().strokes).length === 1)

    await alice.engine.stop()
    await bob.engine.stop()
  })

  it('an erase that empties the doc still propagates to the other peer', async () => {
    // Regression: SyncEngine used to gate kickOff/broadcastLocalChange on
    // "currently have zero strokes" instead of "never had content", so erasing
    // the last stroke flipped us back to the fresh-peer branch and the erase
    // itself never reached the other side until a follow-up draw nudged it.
    const cap = generateRoomCapability()
    const alice = await makePeer('alice', cap.roomId, cap.keyBytes)
    const bob = await makePeer('bob', cap.roomId, cap.keyBytes)
    await waitFor(() => alice.transport.state() === 'connected')
    await waitFor(() => bob.transport.state() === 'connected')
    await new Promise((r) => setTimeout(r, 50))

    alice.editor.startStroke({ color: '#1a1a1a', width: 3 })
    alice.editor.appendPoint({ x: 1, y: 1 })
    alice.editor.appendPoint({ x: 2, y: 2 })
    alice.editor.endStroke()

    await waitFor(() => Object.keys(bob.editor.snapshot().strokes).length === 1)
    const strokeId = alice.editor.snapshot().strokeOrder[0]!

    alice.editor.eraseStroke(strokeId)
    expect(Object.keys(alice.editor.snapshot().strokes)).toHaveLength(0)

    await waitFor(() => Object.keys(bob.editor.snapshot().strokes).length === 0)

    await alice.engine.stop()
    await bob.engine.stop()
  })

  it('the relay only forwards ciphertext — no plaintext stroke colour leaks', async () => {
    const cap = generateRoomCapability()
    const DISTINCTIVE = '#abadca'

    // Intercept frames by wrapping the underlying WebSocket.
    const capturedFrames: Uint8Array[] = []
    const capturingFactory = (url: string): WebSocketLike => {
      const ws = new WsClient(url)
      const orig = ws.send.bind(ws)
      ws.send = ((data: Uint8Array | ArrayBuffer, ...rest: unknown[]) => {
        const bytes =
          data instanceof ArrayBuffer ? new Uint8Array(data)
          : data instanceof Uint8Array ? new Uint8Array(data)
          : new Uint8Array()
        capturedFrames.push(bytes)
        return orig(data as Buffer, ...(rest as never[]))
      }) as typeof ws.send
      return ws as unknown as WebSocketLike
    }

    const crypto = new WebCryptoProvider()
    const keyHandle = await crypto.importKey(cap.keyBytes)
    const editor = Editor.create({
      peerId: 'p',
      clock: systemClock,
      ids: new UuidIdGen(),
    })
    const transport = new EncryptedWebSocketTransport({
      serverUrl: relay.url,
      roomId: cap.roomId,
      keyHandle,
      crypto,
      webSocketFactory: capturingFactory,
    })
    const engine = new SyncEngine({ editor, transport, roomId: cap.roomId })
    await engine.start()
    await waitFor(() => transport.state() === 'connected')

    editor.startStroke({ color: DISTINCTIVE, width: 3 })
    editor.appendPoint({ x: 0, y: 0 })
    editor.endStroke()

    await new Promise((r) => setTimeout(r, 100))

    // Every captured outbound frame must NOT contain the distinctive colour string
    // anywhere in its bytes. (Its 16-byte auth tag + IV + AES-GCM output make this
    // probabilistically impossible for a correctly-encrypted message.)
    const needle = new TextEncoder().encode(DISTINCTIVE)
    expect(capturedFrames.length).toBeGreaterThan(0)
    for (const frame of capturedFrames) {
      expect(indexOfSubarray(frame, needle)).toBe(-1)
    }
    await engine.stop()
  })
})

function indexOfSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0) return 0
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let match = true
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) { match = false; break }
    }
    if (match) return i
  }
  return -1
}
