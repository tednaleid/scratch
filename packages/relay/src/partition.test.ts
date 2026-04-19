// Partition / reconnect / divergence scenarios. The selling point of CRDTs
// is that any partition heals when peers re-establish contact — losing none
// of the offline edits. The tests here pin down which of those scenarios our
// SyncEngine handles today and which are gaps for Phase 5.
//
// Test markers:
//   it(...)        — works today; behaviour is locked in.
//   it.todo(...)   — known gap. Phase 5 work item. Vitest reports these as
//                    TODO so they stay visible without polluting the green
//                    bar. When implementing, replace with a real it() body
//                    and watch it pass — the prose in ARCHITECTURE.md (the
//                    "Sync protocol — current shape and known gaps" section)
//                    spells out the desired behaviour for each.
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

type TestPeer = {
  peerId: string
  editor: Editor
  transport: EncryptedWebSocketTransport
  engine: SyncEngine
}

describe('partition / reconnect scenarios', () => {
  let relay: Relay

  beforeEach(async () => {
    relay = await startRelay({ port: 0, host: '127.0.0.1' })
  })

  afterEach(async () => {
    await relay.stop()
  })

  // Tight reconnect timings keep the test suite snappy — production defaults
  // (500 ms → 30 s) would make the relay-restart test take seconds per attempt.
  const fastReconnect = { minDelayMs: 30, maxDelayMs: 100, jitter: 0.1 }

  async function connect(
    peerId: string,
    roomId: string,
    keyBytes: Uint8Array,
  ): Promise<TestPeer> {
    const cryptoP = new WebCryptoProvider()
    const keyHandle = await cryptoP.importKey(keyBytes)
    const ed = Editor.create({
      peerId,
      clock: systemClock,
      ids: new UuidIdGen(),
    })
    const transport = new EncryptedWebSocketTransport({
      serverUrl: relay.url,
      roomId,
      keyHandle,
      crypto: cryptoP,
      webSocketFactory: wsFactory,
      reconnect: fastReconnect,
    })
    const engine = new SyncEngine({ editor: ed, transport, roomId })
    await engine.start()
    await waitFor(() => transport.state() === 'connected')
    return { peerId, editor: ed, transport, engine }
  }

  async function disconnect(peer: TestPeer): Promise<void> {
    await peer.engine.stop()
  }

  // Rebuild transport + engine on the same editor so the doc (actor id, history,
  // offline-drawn strokes) is preserved across a disconnect.
  async function reconnect(
    peer: TestPeer,
    roomId: string,
    keyBytes: Uint8Array,
  ): Promise<TestPeer> {
    const cryptoP = new WebCryptoProvider()
    const keyHandle = await cryptoP.importKey(keyBytes)
    const transport = new EncryptedWebSocketTransport({
      serverUrl: relay.url,
      roomId,
      keyHandle,
      crypto: cryptoP,
      webSocketFactory: wsFactory,
      reconnect: fastReconnect,
    })
    const engine = new SyncEngine({ editor: peer.editor, transport, roomId })
    await engine.start()
    await waitFor(() => transport.state() === 'connected')
    return { peerId: peer.peerId, editor: peer.editor, transport, engine }
  }

  function strokeIds(peer: TestPeer): string[] {
    return Object.keys(peer.editor.snapshot().strokes)
  }

  function drawStroke(peer: TestPeer, color: string): string {
    const id = peer.editor.startStroke({ color, width: 3 })
    peer.editor.appendPoint({ x: 0, y: 0 })
    peer.editor.appendPoint({ x: 10, y: 10 })
    peer.editor.endStroke()
    return id
  }

  // ─── Scenarios that work today ─────────────────────────────────────────

  it('two peers converge on edits made while both online', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    // Settle the initial sync-request handshake.
    await new Promise((r) => setTimeout(r, 100))

    drawStroke(alice, '#ff0000')
    await waitFor(() => strokeIds(bob).length === 1)

    drawStroke(bob, '#00ff00')
    await waitFor(() => strokeIds(alice).length === 2)

    expect(strokeIds(alice).sort()).toEqual(strokeIds(bob).sort())

    await disconnect(alice)
    await disconnect(bob)
  })

  it('a peer that was never connected joins late and adopts the snapshot', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    drawStroke(alice, '#0000ff')

    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    await waitFor(() => strokeIds(bob).length === 1)

    expect(strokeIds(bob)).toEqual(strokeIds(alice))

    await disconnect(alice)
    await disconnect(bob)
  })

  // ─── Phase 5 gaps — see ARCHITECTURE.md "Sync protocol — current shape
  //     and known gaps" for the desired behaviour of each. ─────────────────

  it('two peers reconcile divergent edits made during a partition', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    await new Promise((r) => setTimeout(r, 100))

    // Establish shared lineage before partitioning: alice draws one stroke,
    // bob catches up through the fresh-joiner snapshot path.
    drawStroke(alice, '#aa0000')
    await waitFor(() => strokeIds(bob).length === 1)

    // Partition: both sides drop the relay.
    await disconnect(alice)
    await disconnect(bob)

    // Each side keeps drawing while offline.
    drawStroke(alice, '#aa0001')
    drawStroke(alice, '#aa0002')
    drawStroke(bob, '#00bb01')
    drawStroke(bob, '#00bb02')

    // Reconnect both.
    const alice2 = await reconnect(alice, cap.roomId, cap.keyBytes)
    const bob2 = await reconnect(bob, cap.roomId, cap.keyBytes)

    await waitFor(
      () => strokeIds(alice2).length === 5 && strokeIds(bob2).length === 5,
    )
    expect(strokeIds(alice2).sort()).toEqual(strokeIds(bob2).sort())

    await disconnect(alice2)
    await disconnect(bob2)
  })

  it('three peers reconcile after a partition isolates one of them', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    const carol = await connect('carol', cap.roomId, cap.keyBytes)
    await new Promise((r) => setTimeout(r, 100))

    // Establish shared lineage across all three peers.
    drawStroke(alice, '#aa0000')
    await waitFor(
      () => strokeIds(bob).length === 1 && strokeIds(carol).length === 1,
    )

    // Isolate carol.
    await disconnect(carol)

    // alice and bob keep collaborating.
    drawStroke(alice, '#aa0001')
    drawStroke(bob, '#00bb01')
    await waitFor(
      () => strokeIds(alice).length === 3 && strokeIds(bob).length === 3,
    )

    // carol draws alone.
    drawStroke(carol, '#cc0001')
    drawStroke(carol, '#cc0002')

    // carol rejoins.
    const carol2 = await reconnect(carol, cap.roomId, cap.keyBytes)

    await waitFor(
      () =>
        strokeIds(alice).length === 5 &&
        strokeIds(bob).length === 5 &&
        strokeIds(carol2).length === 5,
    )
    expect(strokeIds(alice).sort()).toEqual(strokeIds(bob).sort())
    expect(strokeIds(alice).sort()).toEqual(strokeIds(carol2).sort())

    await disconnect(alice)
    await disconnect(bob)
    await disconnect(carol2)
  })

  it('a peer that drew offline propagates its work after reconnect', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    await new Promise((r) => setTimeout(r, 100))

    // Shared lineage so alice and bob can bloom-sync later.
    drawStroke(alice, '#aa0000')
    await waitFor(() => strokeIds(bob).length === 1)

    // alice goes offline and draws a new stroke locally.
    await disconnect(alice)
    const offlineId = drawStroke(alice, '#aa0001')

    // alice reconnects; the offline stroke should reach bob.
    const alice2 = await reconnect(alice, cap.roomId, cap.keyBytes)
    await waitFor(() => strokeIds(bob).length === 2)
    expect(strokeIds(bob)).toContain(offlineId)

    await disconnect(alice2)
    await disconnect(bob)
  })

  it('transport auto-reconnects after a brief network blip', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    await new Promise((r) => setTimeout(r, 100))

    drawStroke(alice, '#aa0000')
    await waitFor(() => strokeIds(bob).length === 1)

    // Simulate a network blip by terminating every socket in the room from
    // the relay side. The relay keeps running; both transports should see
    // 'close' → schedule reconnect → re-establish on their own.
    relay.dropPeersIn(cap.roomId)
    await waitFor(
      () => alice.transport.state() !== 'connected' && bob.transport.state() !== 'connected',
    )
    await waitFor(
      () => alice.transport.state() === 'connected' && bob.transport.state() === 'connected',
    )

    // Sync still works after the blip.
    drawStroke(alice, '#aa0001')
    await waitFor(() => strokeIds(bob).length === 2)
    expect(strokeIds(alice).sort()).toEqual(strokeIds(bob).sort())

    await disconnect(alice)
    await disconnect(bob)
  })

  it('relay restart drops peers to offline; they reconnect cleanly', async () => {
    const cap = generateRoomCapability()
    const alice = await connect('alice', cap.roomId, cap.keyBytes)
    const bob = await connect('bob', cap.roomId, cap.keyBytes)
    await new Promise((r) => setTimeout(r, 100))

    // Establish shared lineage before bouncing the relay.
    drawStroke(alice, '#aa0000')
    await waitFor(() => strokeIds(bob).length === 1)

    const port = relay.port
    await relay.stop()
    await waitFor(
      () => alice.transport.state() === 'offline' && bob.transport.state() === 'offline',
    )

    // Each peer keeps drawing while the relay is unreachable.
    drawStroke(alice, '#aa0001')
    drawStroke(bob, '#bb0001')

    // Bring the relay back on the same port. Peers should reconnect by
    // themselves and reconcile the offline divergence.
    relay = await startRelay({ port, host: '127.0.0.1' })
    await waitFor(
      () => alice.transport.state() === 'connected' && bob.transport.state() === 'connected',
      { timeoutMs: 5000 },
    )
    // Convergence can take a few extra round-trips: the peer that reconnects
    // first sends its hello before the second is in the room (the relay's
    // hello fanout has nobody to send to), so only the second peer's hello is
    // received. The bloom exchange still converges, just with one stale
    // peerState on one side.
    await waitFor(
      () => strokeIds(alice).length === 3 && strokeIds(bob).length === 3,
      { timeoutMs: 5000 },
    )
    expect(strokeIds(alice).sort()).toEqual(strokeIds(bob).sort())

    await disconnect(alice)
    await disconnect(bob)
  })

  it.todo(
    'when relay rejoins a room with no live peers, a returning peer rebuilds its history from local IndexedDB',
  )
})
