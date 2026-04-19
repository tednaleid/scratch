import type { Editor } from '../editor/editor.js'
import type { NetworkTransport, TransportState } from '../ports/transport.js'
import { decodeSync, encodeSync } from './protocol.js'

export type SyncEngineOptions = {
  editor: Editor
  transport: NetworkTransport
  roomId: string
}

// Two-peer sync protocol:
//   - On connect, send a sync-request with our current heads.
//   - On receiving a sync-request, if we have non-fresh state and the
//     remote's heads aren't in our history, reply with a sync-snapshot.
//     If we share history, reply with the incremental changes since their
//     heads. If we're fresh, stay silent.
//   - On a local edit: the FIRST broadcast from an otherwise-fresh peer is
//     always a sync-snapshot (so the remote can adopt our init chain);
//     subsequent broadcasts are incremental sync-payload frames.
//   - On receiving a sync-snapshot, only adopt it if our doc is still fresh
//     (hasn't begun local editing); otherwise ignore.
//
// "Fresh" means we only have our init change (changes.length === 1).
export class SyncEngine {
  private unsubscribeEditor: (() => void) | null = null
  private stateValue: TransportState = 'closed'
  private hasAnnouncedSnapshot = false
  private stateListeners = new Set<(s: TransportState) => void>()

  constructor(private readonly opts: SyncEngineOptions) {}

  async start(): Promise<void> {
    const { editor, transport, roomId } = this.opts
    await transport.connect(roomId, {
      onState: (s) => {
        this.stateValue = s
        for (const cb of this.stateListeners) cb(s)
        if (s === 'connected') this.sendSyncRequest()
      },
      onFrame: (frame) => { void this.onFrame(frame) },
    })

    this.unsubscribeEditor = editor.onChange(({ source }) => {
      if (source !== 'local') return
      this.broadcastLocalChange()
    })
  }

  private broadcastLocalChange(): void {
    const editor = this.opts.editor
    const all = editor.getChanges()
    if (this.isFresh()) return // identity-only or empty doc — nothing worth sharing

    // First time we go beyond fresh: announce our whole doc as a snapshot
    // so any peer that hasn't seen us yet can adopt it.
    if (!this.hasAnnouncedSnapshot) {
      this.hasAnnouncedSnapshot = true
      void this.transport().send(
        encodeSync({ type: 'sync-snapshot', savedDoc: editor.exportBytes() }),
      )
      return
    }

    // Incremental: send the delta since the previous change.
    const prevHash = all[all.length - 2]?.hash
    const changes = editor.changesSinceHeads(prevHash ? [prevHash] : [])
    if (changes.length === 0) return
    void this.transport().send(encodeSync({ type: 'sync-payload', changes }))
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
    return () => { this.stateListeners.delete(cb) }
  }

  private transport(): NetworkTransport {
    return this.opts.transport
  }

  private sendSyncRequest(): void {
    const heads = this.opts.editor.getHeads()
    void this.transport().send(encodeSync({ type: 'sync-request', heads }))
  }

  private async onFrame(bytes: Uint8Array): Promise<void> {
    const msg = decodeSync(bytes)
    const ed = this.opts.editor

    if (msg.type === 'sync-request') {
      if (ed.knowsHeads(msg.heads)) {
        const changes = ed.changesSinceHeads(msg.heads)
        if (changes.length > 0) {
          void this.transport().send(encodeSync({ type: 'sync-payload', changes }))
        }
        return
      }
      // Remote has heads we don't know. Respond with a snapshot only if we
      // actually have state to share; otherwise two fresh peers would
      // mutually clobber each other's empty init chains.
      if (!this.isFresh()) {
        void this.transport().send(
          encodeSync({ type: 'sync-snapshot', savedDoc: ed.exportBytes() }),
        )
        this.hasAnnouncedSnapshot = true
      }
      return
    }

    if (msg.type === 'sync-snapshot') {
      // Only adopt if our doc is still fresh (no local edits yet).
      if (this.isFresh()) {
        ed.replaceFromBytes(msg.savedDoc)
        this.hasAnnouncedSnapshot = true
      }
      return
    }
    // sync-payload: incremental. If dependencies are missing, the wasm
    // Automerge throws; fall back to asking for a snapshot (and only if we
    // haven't started editing ourselves).
    try {
      ed.applyIncomingChanges(msg.changes)
    } catch {
      if (this.isFresh()) {
        void this.transport().send(
          encodeSync({ type: 'sync-request', heads: ed.getHeads() }),
        )
      }
    }
  }

  // "Fresh" = we have no drawn content yet. Peer-identity changes
  // (set-user-color, set-user-name) don't count — they're metadata that can
  // be re-applied after we adopt a remote snapshot, so losing them is fine.
  private isFresh(): boolean {
    return Object.keys(this.opts.editor.snapshot().strokes).length === 0
  }
}
