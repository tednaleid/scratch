import { describe, expect, it } from 'vitest'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import { Editor } from './editor.js'

function pair(): { alice: Editor; bob: Editor } {
  const clock = new FakeClock(1000)
  const alice = Editor.create({
    peerId: 'alice',
    clock,
    ids: new SeededIdGenerator('alice'),
  })
  const bytes = alice.exportBytes()
  const bob = Editor.load(
    { peerId: 'bob', clock, ids: new SeededIdGenerator('bob') },
    bytes,
  )
  return { alice, bob }
}

function converge(a: Editor, b: Editor): void {
  const aBytes = a.exportBytes()
  const bBytes = b.exportBytes()
  b.importBytes(aBytes)
  a.importBytes(bBytes)
}

describe('Merge semantics — Automerge conflicts', () => {
  it('concurrent independent strokes: both survive', () => {
    const { alice, bob } = pair()
    const aliceId = alice.startStroke({ color: '#ff0000', width: 2 })
    alice.appendPoint({ x: 0, y: 0 })
    alice.endStroke()
    const bobId = bob.startStroke({ color: '#0000ff', width: 3 })
    bob.appendPoint({ x: 50, y: 50 })
    bob.endStroke()

    converge(alice, bob)

    const aliceDoc = alice.snapshot()
    const bobDoc = bob.snapshot()
    expect(aliceDoc.strokes[aliceId]).toBeDefined()
    expect(aliceDoc.strokes[bobId]).toBeDefined()
    expect(bobDoc.strokes[aliceId]).toBeDefined()
    expect(bobDoc.strokes[bobId]).toBeDefined()
    expect(aliceDoc.strokeOrder).toEqual(bobDoc.strokeOrder)
  })

  it('concurrent recolor of the same stroke: LWW — both peers converge', () => {
    const { alice, bob } = pair()
    const id = alice.startStroke({ color: '#000000', width: 1 })
    alice.endStroke()
    converge(alice, bob)

    alice.setStrokeColor(id, '#ff0000')
    bob.setStrokeColor(id, '#0000ff')
    converge(alice, bob)

    const finalColor = alice.snapshot().strokes[id]!.color
    expect(['#ff0000', '#0000ff']).toContain(finalColor)
    expect(bob.snapshot().strokes[id]!.color).toBe(finalColor)
  })

  it('concurrent drag + resize on the same stroke: different fields — both survive', () => {
    const { alice, bob } = pair()
    const id = alice.startStroke({ color: '#000', width: 1 })
    alice.endStroke()
    converge(alice, bob)

    alice.translateStroke(id, 50, 25)
    alice.endGesture()
    bob.resizeStroke(id, 2)
    bob.endGesture()

    converge(alice, bob)

    const s = alice.snapshot().strokes[id]!
    expect(s.transform.x).toBe(50)
    expect(s.transform.y).toBe(25)
    expect(s.transform.scale).toBe(2)
    expect(bob.snapshot().strokes[id]!.transform).toEqual(s.transform)
  })

  it('concurrent drag by both peers: LWW per coordinate, still converges', () => {
    const { alice, bob } = pair()
    const id = alice.startStroke({ color: '#000', width: 1 })
    alice.endStroke()
    converge(alice, bob)

    alice.translateStroke(id, 10, 10)
    alice.endGesture()
    bob.translateStroke(id, 100, 100)
    bob.endGesture()

    converge(alice, bob)

    const a = alice.snapshot().strokes[id]!.transform
    const b = bob.snapshot().strokes[id]!.transform
    expect(a.x).toEqual(b.x)
    expect(a.y).toEqual(b.y)
    expect([10, 100]).toContain(a.x)
  })

  it('concurrent recolor + erase: delete wins', () => {
    const { alice, bob } = pair()
    const id = alice.startStroke({ color: '#000', width: 1 })
    alice.endStroke()
    converge(alice, bob)

    alice.setStrokeColor(id, '#ff0000')
    bob.eraseStroke(id)

    converge(alice, bob)

    expect(alice.snapshot().strokes[id]).toBeUndefined()
    expect(bob.snapshot().strokes[id]).toBeUndefined()
    expect(alice.snapshot().strokeOrder).not.toContain(id)
    expect(bob.snapshot().strokeOrder).not.toContain(id)
  })

  it('offline edits on both peers converge on reconnect', () => {
    const { alice, bob } = pair()

    const a1 = alice.startStroke({ color: '#f00', width: 1 })
    alice.appendPoint({ x: 0, y: 0 })
    alice.endStroke()
    const a2 = alice.startStroke({ color: '#f00', width: 1 })
    alice.appendPoint({ x: 5, y: 5 })
    alice.endStroke()

    const b1 = bob.startStroke({ color: '#00f', width: 2 })
    bob.appendPoint({ x: 100, y: 100 })
    bob.endStroke()

    converge(alice, bob)

    const doc = alice.snapshot()
    expect(doc.strokes[a1]).toBeDefined()
    expect(doc.strokes[a2]).toBeDefined()
    expect(doc.strokes[b1]).toBeDefined()
    expect(bob.snapshot().strokeOrder).toEqual(alice.snapshot().strokeOrder)
  })

  it('remote merge does not push to the local undo stack', () => {
    const { alice, bob } = pair()
    const id = bob.startStroke({ color: '#00f', width: 2 })
    bob.endStroke()

    const aliceUndosBefore = alice.canUndo()
    alice.importBytes(bob.exportBytes())
    expect(alice.snapshot().strokes[id]).toBeDefined()
    expect(alice.canUndo()).toBe(aliceUndosBefore)
  })

  it('per-user undo: alice cannot undo bob\'s stroke', () => {
    const { alice, bob } = pair()
    const bobId = bob.startStroke({ color: '#00f', width: 2 })
    bob.endStroke()
    converge(alice, bob)

    const before = alice.canUndo()
    expect(before).toBe(false)

    const aliceId = alice.startStroke({ color: '#f00', width: 1 })
    alice.endStroke()
    converge(alice, bob)

    alice.undo()
    const aliceDoc = alice.snapshot()
    expect(aliceDoc.strokes[aliceId]).toBeUndefined()
    expect(aliceDoc.strokes[bobId]).toBeDefined()
  })

  it('emits a remote change event when importing bytes', () => {
    const { alice, bob } = pair()
    const bobId = bob.startStroke({ color: '#00f', width: 1 })
    bob.endStroke()

    const events: string[] = []
    alice.onChange((e) => events.push(e.source))
    alice.importBytes(bob.exportBytes())

    expect(alice.snapshot().strokes[bobId]).toBeDefined()
    expect(events).toEqual(['remote'])
  })

  // The pair() helper above seeds Bob from Alice's bytes, so they share an
  // init change. This test instead constructs both peers independently via
  // Editor.create and asserts that disjoint stroke additions still merge
  // losslessly — the canonical-empty-doc invariant. Without it, Automerge's
  // LWW-per-key on the root `strokes` field picks one peer's map and orphans
  // the other's strokes (Alice's house and Bob's boat can't both survive).
  it('two independently-created peers merge concurrent strokes losslessly', () => {
    const clock = new FakeClock(1000)
    const alice = Editor.create({
      peerId: 'alice',
      clock,
      ids: new SeededIdGenerator('alice'),
    })
    const bob = Editor.create({
      peerId: 'bob',
      clock,
      ids: new SeededIdGenerator('bob'),
    })

    const aliceId = alice.startStroke({ color: '#ff0000', width: 2 })
    alice.appendPoint({ x: 0, y: 0 })
    alice.endStroke()

    const bobId = bob.startStroke({ color: '#0000ff', width: 3 })
    bob.appendPoint({ x: 50, y: 50 })
    bob.endStroke()

    converge(alice, bob)

    expect(alice.snapshot().strokes[aliceId]).toBeDefined()
    expect(alice.snapshot().strokes[bobId]).toBeDefined()
    expect(bob.snapshot().strokes[aliceId]).toBeDefined()
    expect(bob.snapshot().strokes[bobId]).toBeDefined()
    expect(alice.snapshot().strokeOrder).toEqual(bob.snapshot().strokeOrder)
  })
})
