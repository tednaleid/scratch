// ABOUTME: Canonical empty-room Automerge bytes shared by every peer in a room.
// ABOUTME: All peers Automerge.load these bytes (under their own actor id) instead of
// ABOUTME: independently calling Automerge.init, which would each produce a unique
// ABOUTME: ObjID for d.strokes and break later merges (CRDT LWW orphans the loser's
// ABOUTME: map). See ARCHITECTURE.md → "Canonical empty doc" for the design rationale.

import * as Automerge from '@automerge/automerge'
import { emptyDoc, type ScratchDoc } from './schema.js'

// Fixed actor for the canonical init change. Real peer actors are 32 hex chars
// derived from the peerId UUID (see actorIdFor in editor.ts), so all-zeros is a
// valid actor format and is also visually distinguishable in change logs.
const CANONICAL_INIT_ACTOR = '0'.repeat(32)

// The init change carries time=0 (epoch) so the canonical bytes are themselves
// time-independent. The doc's meta.createdAt is therefore also 0; if a real
// "doc was created at" timestamp ever matters, set it via a separate change.
const CANONICAL_INIT_TIME = 0

function buildCanonicalEmptyBytes(): Uint8Array {
  const empty = Automerge.init<ScratchDoc>({ actor: CANONICAL_INIT_ACTOR })
  const initial = emptyDoc(CANONICAL_INIT_TIME)
  const doc = Automerge.change(
    empty,
    { message: 'init', time: CANONICAL_INIT_TIME },
    (d) => {
      d.meta = initial.meta
      d.strokes = initial.strokes
      d.strokeOrder = initial.strokeOrder
      d.users = initial.users
    },
  )
  return Automerge.save(doc)
}

export const CANONICAL_EMPTY_BYTES: Uint8Array = buildCanonicalEmptyBytes()
