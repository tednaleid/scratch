import type { PeerId } from '../document/schema.js'
import type { Editor } from '../editor/editor.js'
import type { NetworkTransport, TransportState } from '../ports/transport.js'
import {
  consume,
  initPeerState,
  produce,
  type AmSyncState,
} from './automerge-sync.js'
import {
  decodeFrame,
  encodeFrame,
  type Frame,
  type HelloFrame,
  type SnapshotFrame,
  type SyncFrame,
} from './sync-frame.js'

export type SyncEngineOptions = {
  editor: Editor
  transport: NetworkTransport
  roomId: string
}

// Sync state machine driven by Automerge's per-peer bloom-filter sync, with a
// snapshot handoff as the fresh-joiner bootstrap (the "two independently-init'd
// docs can't merge losslessly" invariant in CLAUDE.md means bloom sync alone
// isn't enough — a truly-fresh peer must adopt the room's init chain before
// running bloom exchange).
//
// Lifecycle:
//   - Transport reaches 'connected' → broadcast a hello frame carrying our
//     peerId and whether we're fresh.
//   - Receive hello(remote, fresh=true) and we're non-fresh → broadcast a
//     snapshot. The fresh peer will adoptFromBytes and continue with bloom.
//   - Receive hello(remote, fresh=false) and we're non-fresh → kick off a
//     bloom sync round with that peer.
//   - Receive a sync frame → consume, adopt the resulting doc, then kick off
//     another round with the sender in case we have more to share.
//   - Receive a snapshot and we're fresh → replaceFromBytes, mark that we've
//     announced content (so the first-local-change branch doesn't re-broadcast
//     the same snapshot), reset every peer state, kick off every peer so the
//     bloom exchange picks up from the newly-adopted heads.
//   - On local change (fresh → non-fresh) → broadcast a snapshot (one-shot) so
//     any fresh peer can adopt. After that, kick off bloom for each peer.
//   - Self-echo guard: drop any frame whose senderPeerId matches our own.
//
// peerStates grows unbounded over a session — there's no presence signal from
// the content-blind relay to prune on. Acceptable for the spike; revisit when
// presence-based eviction lands alongside item #2 of the Phase 5 backlog.
export class SyncEngine {
  private unsubscribeEditor: (() => void) | null = null
  private stateValue: TransportState = 'closed'
  private hasAnnouncedContent = false
  private readonly peerStates = new Map<PeerId, AmSyncState>()
  private readonly stateListeners = new Set<(s: TransportState) => void>()

  constructor(private readonly opts: SyncEngineOptions) {}

  async start(): Promise<void> {
    const { editor, transport, roomId } = this.opts
    await transport.connect(roomId, {
      onState: (s) => {
        this.stateValue = s
        for (const cb of this.stateListeners) cb(s)
        if (s === 'connected') this.sendHello()
      },
      onFrame: (frame) => {
        void this.onFrame(frame)
      },
    })

    this.unsubscribeEditor = editor.onChange(({ source }) => {
      if (source !== 'local') return
      this.broadcastLocalChange()
    })
  }

  async stop(): Promise<void> {
    this.unsubscribeEditor?.()
    this.unsubscribeEditor = null
    await this.opts.transport.disconnect()
  }

  state(): TransportState {
    return this.stateValue
  }

  onStateChange(cb: (s: TransportState) => void): () => void {
    this.stateListeners.add(cb)
    return () => {
      this.stateListeners.delete(cb)
    }
  }

  // ─── Frame dispatch ──────────────────────────────────────────────────────

  private async onFrame(bytes: Uint8Array): Promise<void> {
    let frame: Frame
    try {
      frame = decodeFrame(bytes)
    } catch {
      return
    }
    if (frame.senderPeerId === this.opts.editor.peerId) return
    switch (frame.kind) {
      case 'hello':
        this.onHello(frame)
        return
      case 'sync':
        this.onSync(frame)
        return
      case 'snapshot':
        this.onSnapshot(frame)
        return
    }
  }

  private onHello(f: HelloFrame): void {
    // A hello is the peer's "I just (re)connected" signal. Reset our per-peer
    // state so the bloom exchange starts from scratch — otherwise a peer that
    // disconnected and drew offline won't propagate its new changes, because
    // our state still thinks we're caught up with their pre-disconnect heads.
    this.peerStates.set(f.senderPeerId, initPeerState())
    if (f.fresh && !this.isFresh()) {
      this.broadcastSnapshot()
      return
    }
    this.kickOff(f.senderPeerId)
  }

  private onSync(f: SyncFrame): void {
    const state = this.ensurePeerState(f.senderPeerId)
    const { doc, state: next } = consume(this.opts.editor.snapshot(), state, f.message)
    this.opts.editor.adoptSyncedDoc(doc)
    this.peerStates.set(f.senderPeerId, next)
    this.kickOff(f.senderPeerId)
  }

  private onSnapshot(f: SnapshotFrame): void {
    if (!this.isFresh()) return
    this.opts.editor.replaceFromBytes(f.savedDoc)
    this.hasAnnouncedContent = true
    for (const pid of this.peerStates.keys()) {
      this.peerStates.set(pid, initPeerState())
    }
    this.ensurePeerState(f.senderPeerId)
    this.kickOffAllPeers()
  }

  // ─── Local change ────────────────────────────────────────────────────────

  private broadcastLocalChange(): void {
    if (this.isFresh()) return
    if (!this.hasAnnouncedContent) {
      this.hasAnnouncedContent = true
      this.broadcastSnapshot()
      for (const pid of this.peerStates.keys()) {
        this.peerStates.set(pid, initPeerState())
      }
      return
    }
    this.kickOffAllPeers()
  }

  // ─── Senders ─────────────────────────────────────────────────────────────

  private sendHello(): void {
    // We just (re)connected. Our view of every peer's sync state is
    // potentially stale — they may have drawn things while we were offline,
    // and we haven't been receiving their kickoffs. Clear our peerStates so
    // subsequent bloom rounds start from scratch. The hello-resets-peerState
    // rule on the receiver side handles the symmetric case.
    //
    // This matters specifically when both peers reconnect after a relay
    // restart: the first reconnector's hello reaches an empty room (the
    // relay just came back; the second peer hasn't joined yet), so without
    // this clear the first reconnector's stale state would never be reset.
    this.peerStates.clear()
    void this.transport().send(
      encodeFrame({
        kind: 'hello',
        senderPeerId: this.opts.editor.peerId,
        fresh: this.isFresh(),
      }),
    )
  }

  private broadcastSnapshot(): void {
    void this.transport().send(
      encodeFrame({
        kind: 'snapshot',
        senderPeerId: this.opts.editor.peerId,
        savedDoc: this.opts.editor.exportBytes(),
      }),
    )
  }

  private kickOff(peerId: PeerId): void {
    if (this.isFresh()) return
    const state = this.ensurePeerState(peerId)
    const { state: next, message } = produce(this.opts.editor.snapshot(), state)
    this.peerStates.set(peerId, next)
    if (message) {
      void this.transport().send(
        encodeFrame({
          kind: 'sync',
          senderPeerId: this.opts.editor.peerId,
          message,
        }),
      )
    }
  }

  private kickOffAllPeers(): void {
    for (const peerId of this.peerStates.keys()) this.kickOff(peerId)
  }

  private ensurePeerState(peerId: PeerId): AmSyncState {
    let existing = this.peerStates.get(peerId)
    if (!existing) {
      existing = initPeerState()
      this.peerStates.set(peerId, existing)
    }
    return existing
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private transport(): NetworkTransport {
    return this.opts.transport
  }

  // "Fresh" = we've never had drawn content — the point at which it's still
  // safe to replace our entire doc with a remote snapshot. Sticky: once we've
  // announced content (first local draw) or adopted a remote snapshot,
  // erasing back down to zero strokes does NOT flip us fresh again, because
  // the erase itself is content that still needs to propagate. Peer-identity
  // changes (set-user-color, set-user-name) don't count as content.
  private isFresh(): boolean {
    if (this.hasAnnouncedContent) return false
    return Object.keys(this.opts.editor.snapshot().strokes).length === 0
  }
}
