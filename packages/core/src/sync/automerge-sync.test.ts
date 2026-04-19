import * as Automerge from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import {
  initPeerState,
  produce,
  consume,
  type AmSyncState,
} from './automerge-sync.js'

type TestDoc = { strokes: Record<string, { color: string }> }

function fromShared(actor: string): Automerge.Doc<TestDoc> {
  // Shared init chain: one canonical init saved, each peer loads it under
  // their own actor id. This is the invariant every pair of peers in a room
  // must satisfy (CLAUDE.md — two independently-init'd docs can't merge).
  const initial = Automerge.change(
    Automerge.init<TestDoc>({ actor: '0000000000000001' }),
    { message: 'init' },
    (d) => {
      d.strokes = {}
    },
  )
  return Automerge.load<TestDoc>(Automerge.save(initial), { actor })
}

function addStroke(
  doc: Automerge.Doc<TestDoc>,
  id: string,
  color: string,
): Automerge.Doc<TestDoc> {
  return Automerge.change(doc, (d) => {
    d.strokes[id] = { color }
  })
}

// Ping-pong produce/consume until both sides have nothing left to say. Caps
// iterations so a broken test fails quickly instead of hanging.
function pingPong(
  a0: Automerge.Doc<TestDoc>,
  b0: Automerge.Doc<TestDoc>,
): { a: Automerge.Doc<TestDoc>; b: Automerge.Doc<TestDoc> } {
  let a = a0
  let b = b0
  let sa: AmSyncState = initPeerState()
  let sb: AmSyncState = initPeerState()
  for (let i = 0; i < 50; i++) {
    const pa = produce(a, sa)
    sa = pa.state
    if (pa.message) {
      const cb = consume(b, sb, pa.message)
      b = cb.doc
      sb = cb.state
    }
    const pb = produce(b, sb)
    sb = pb.state
    if (pb.message) {
      const ca = consume(a, sa, pb.message)
      a = ca.doc
      sa = ca.state
    }
    if (!pa.message && !pb.message) return { a, b }
  }
  throw new Error('pingPong: did not settle within 50 iterations')
}

describe('automerge-sync driver', () => {
  it('two docs sharing an init chain converge via produce/consume', () => {
    let alice = fromShared('aa00000000000001')
    const bob = fromShared('bb00000000000002')

    alice = addStroke(alice, 's1', '#ff0000')

    const { a, b } = pingPong(alice, bob)

    expect(Object.keys(b.strokes)).toEqual(['s1'])
    expect(Automerge.getHeads(a)).toEqual(Automerge.getHeads(b))
  })

  it('divergent edits from a shared root converge both ways', () => {
    let alice = fromShared('aa00000000000001')
    let bob = fromShared('bb00000000000002')

    alice = addStroke(alice, 's1', '#aa0000')
    bob = addStroke(bob, 's2', '#0000bb')

    const { a, b } = pingPong(alice, bob)

    expect(Object.keys(a.strokes).sort()).toEqual(['s1', 's2'])
    expect(Object.keys(b.strokes).sort()).toEqual(['s1', 's2'])
    expect(Automerge.getHeads(a)).toEqual(Automerge.getHeads(b))
  })
})
