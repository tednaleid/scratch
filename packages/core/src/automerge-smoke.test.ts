import { describe, it, expect } from 'vitest'
import * as Automerge from '@automerge/automerge'

// De-risking Phase 0: Automerge's wasm loads under the test runtime
// and basic change/merge operations work. Phase 1 replaces this with
// real document/editor tests.
describe('automerge wasm smoke', () => {
  it('creates an empty document', () => {
    const doc = Automerge.init<{ hello?: string }>()
    expect(doc).toBeDefined()
  })

  it('applies a change', () => {
    const doc = Automerge.change(Automerge.init<{ hello?: string }>(), (d) => {
      d.hello = 'world'
    })
    expect(doc.hello).toBe('world')
  })

  it('merges concurrent changes deterministically', () => {
    const base = Automerge.change(Automerge.init<{ count?: number; label?: string }>(), (d) => {
      d.count = 0
      d.label = 'start'
    })
    const alice = Automerge.change(Automerge.clone(base), (d) => { d.count = 10 })
    const bob = Automerge.change(Automerge.clone(base), (d) => { d.label = 'end' })
    const merged = Automerge.merge(alice, bob)
    expect(merged.count).toBe(10)
    expect(merged.label).toBe('end')
  })
})
