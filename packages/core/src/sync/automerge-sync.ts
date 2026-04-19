// Thin wrapper around Automerge's per-peer bloom-filter sync. Keeps the
// `SyncEngine` free of direct Automerge sync API calls and gives us one place
// to fake out for future tests.
import * as Automerge from '@automerge/automerge'

export type AmSyncState = Automerge.SyncState

export function initPeerState(): AmSyncState {
  return Automerge.initSyncState()
}

export function produce<T>(
  doc: Automerge.Doc<T>,
  state: AmSyncState,
): { state: AmSyncState; message: Uint8Array | null } {
  const [next, message] = Automerge.generateSyncMessage(doc, state)
  return { state: next, message }
}

export function consume<T>(
  doc: Automerge.Doc<T>,
  state: AmSyncState,
  message: Uint8Array,
): { doc: Automerge.Doc<T>; state: AmSyncState } {
  const [nextDoc, nextState] = Automerge.receiveSyncMessage(doc, state, message)
  return { doc: nextDoc, state: nextState }
}
