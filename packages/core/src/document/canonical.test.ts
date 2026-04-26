import * as Automerge from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import { CANONICAL_EMPTY_BYTES } from './canonical.js'
import type { ScratchDoc } from './schema.js'

describe('CANONICAL_EMPTY_BYTES', () => {
  it('produces a non-empty byte array', () => {
    expect(CANONICAL_EMPTY_BYTES.length).toBeGreaterThan(0)
  })

  it('byte length is stable — drift indicates Automerge serialization changed', () => {
    // A change here means an Automerge upgrade or schema tweak shifted the
    // canonical bytes. Bumping the expected length is fine; just be sure to
    // also reset any IndexedDB content from the previous canonical-init era,
    // since old peers' bytes will no longer share root with new peers'.
    expect(CANONICAL_EMPTY_BYTES.length).toBe(199)
  })

  it('loads as a valid empty ScratchDoc under any actor', () => {
    const doc = Automerge.load<ScratchDoc>(CANONICAL_EMPTY_BYTES, {
      actor: 'aa'.repeat(16),
    })
    expect(doc.meta.title).toBe('')
    expect(doc.meta.createdAt).toBe(0)
    expect(doc.strokes).toEqual({})
    expect(doc.strokeOrder).toEqual([])
    expect(doc.users).toEqual({})
  })

  it('two peers loading it share the same heads (shared root)', () => {
    const a = Automerge.load<ScratchDoc>(CANONICAL_EMPTY_BYTES, {
      actor: 'aa'.repeat(16),
    })
    const b = Automerge.load<ScratchDoc>(CANONICAL_EMPTY_BYTES, {
      actor: 'bb'.repeat(16),
    })
    expect(Automerge.getHeads(a)).toEqual(Automerge.getHeads(b))
  })
})
