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
    })
    const engine = new SyncEngine({ editor: ed, transport, roomId })
    await engine.start()
    await waitFor(() => transport.state() === 'connected')
    return { peerId, editor: ed, transport, engine }
  }

  async function disconnect(peer: TestPeer): Promise<void> {
    await peer.engine.stop()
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

  it.todo('two peers reconcile divergent edits made during a partition')

  it.todo('three peers reconcile after a partition isolates one of them')

  it.todo('a peer that drew offline propagates its work after reconnect')

  it.todo('transport auto-reconnects after a brief network blip')

  it.todo('relay restart drops peers to offline; they reconnect cleanly')

  it.todo(
    'when relay rejoins a room with no live peers, a returning peer rebuilds its history from local IndexedDB',
  )
})
