import { beforeEach, describe, expect, it } from 'vitest'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import { Editor } from './editor.js'

function makeEditor(peerId = 'alice'): Editor {
  return Editor.create({
    peerId,
    clock: new FakeClock(100),
    ids: new SeededIdGenerator(peerId),
  })
}

describe('Editor — solo drawing', () => {
  let ed: Editor

  beforeEach(() => {
    ed = makeEditor()
  })

  it('creates an empty document', () => {
    const doc = ed.snapshot()
    expect(doc.strokes).toEqual({})
    expect(doc.strokeOrder).toEqual([])
  })

  it('starts, appends points to, and ends a stroke', () => {
    const id = ed.startStroke({ color: '#ff0000', width: 3 })
    ed.appendPoint({ x: 10, y: 20 })
    ed.appendPoint({ x: 15, y: 25 })
    ed.endStroke()

    const doc = ed.snapshot()
    expect(doc.strokeOrder).toEqual([id])
    expect(doc.strokes[id]!.color).toBe('#ff0000')
    expect(doc.strokes[id]!.points).toHaveLength(2)
    expect(doc.strokes[id]!.points[0]).toMatchObject({ x: 10, y: 20 })
  })

  it('refuses to start a stroke while one is in progress', () => {
    ed.startStroke({ color: '#000', width: 1 })
    expect(() => ed.startStroke({ color: '#000', width: 1 })).toThrow()
  })

  it('erases a stroke', () => {
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.appendPoint({ x: 1, y: 1 })
    ed.endStroke()
    expect(ed.eraseStroke(id)).toBe(true)
    expect(ed.snapshot().strokes[id]).toBeUndefined()
    expect(ed.snapshot().strokeOrder).not.toContain(id)
  })

  it('erase of non-existent stroke returns false', () => {
    expect(ed.eraseStroke('nope')).toBe(false)
  })

  it('appends a batch of points in a single Automerge change', () => {
    const id = ed.startStroke({ color: '#000', width: 1 })
    const before = ed.getChanges().length
    ed.appendPoints([
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ])
    const after = ed.getChanges().length
    expect(after - before).toBe(1)
    expect(ed.snapshot().strokes[id]!.points).toHaveLength(3)
    expect(ed.snapshot().strokes[id]!.points.map((p) => p.x)).toEqual([1, 2, 3])
  })

  it('appendPoints with empty array is a no-op', () => {
    ed.startStroke({ color: '#000', width: 1 })
    const before = ed.getChanges().length
    ed.appendPoints([])
    expect(ed.getChanges().length).toBe(before)
  })

  it('appendPoints with no current stroke is a no-op', () => {
    const before = ed.getChanges().length
    ed.appendPoints([{ x: 1, y: 1 }])
    expect(ed.getChanges().length).toBe(before)
  })

  it('stores pressure on a point only when the caller provides it', () => {
    ed.startStroke({ color: '#000', width: 1 })
    ed.appendPoint({ x: 1, y: 1 })
    ed.appendPoint({ x: 2, y: 2, pressure: 0.7 })
    ed.appendPoints([
      { x: 3, y: 3 },
      { x: 4, y: 4, pressure: 0.4 },
    ])
    const id = ed.snapshot().strokeOrder.at(-1)!
    const points = ed.snapshot().strokes[id]!.points
    expect(points.map((p) => p.pressure)).toEqual([undefined, 0.7, undefined, 0.4])
    // Ensure absent pressure isn't materialised as an explicit `undefined`
    // own-property — the field should genuinely not be present, so it
    // serialises identically to a pre-pressure-era stored point.
    expect(Object.hasOwn(points[0]!, 'pressure')).toBe(false)
    expect(Object.hasOwn(points[1]!, 'pressure')).toBe(true)
  })

  it('appendPoints emits a single local change event regardless of batch size', () => {
    ed.startStroke({ color: '#000', width: 1 })
    const events: string[] = []
    ed.onChange((e) => events.push(e.source))
    ed.appendPoints([
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
      { x: 4, y: 4 },
    ])
    expect(events).toEqual(['local'])
  })
})

describe('Editor — undo/redo', () => {
  it('undoes and redoes a new stroke', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#f00', width: 2 })
    ed.appendPoint({ x: 5, y: 5 })
    ed.endStroke()

    ed.undo()
    expect(ed.snapshot().strokes[id]).toBeUndefined()
    expect(ed.snapshot().strokeOrder).not.toContain(id)

    ed.redo()
    expect(ed.snapshot().strokes[id]).toBeDefined()
    expect(ed.snapshot().strokeOrder).toContain(id)
  })

  it('undoes an erase by restoring the exact snapshot', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#0f0', width: 4 })
    ed.appendPoint({ x: 1, y: 2 })
    ed.appendPoint({ x: 3, y: 4 })
    ed.endStroke()
    const before = structuredClone(ed.snapshot().strokes[id])

    ed.eraseStroke(id)
    expect(ed.snapshot().strokes[id]).toBeUndefined()

    ed.undo()
    expect(ed.snapshot().strokes[id]).toEqual(before)
  })

  it('undoes a color change', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.setStrokeColor(id, '#ff0000')
    expect(ed.snapshot().strokes[id]!.color).toBe('#ff0000')
    ed.undo()
    expect(ed.snapshot().strokes[id]!.color).toBe('#000')
    ed.redo()
    expect(ed.snapshot().strokes[id]!.color).toBe('#ff0000')
  })

  it('coalesces a drag gesture into a single undo entry', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.translateStroke(id, 10, 0)
    ed.translateStroke(id, 5, 0)
    ed.translateStroke(id, 2, 3)
    ed.endGesture()
    expect(ed.snapshot().strokes[id]!.transform.x).toBe(17)
    expect(ed.snapshot().strokes[id]!.transform.y).toBe(3)

    ed.undo()
    expect(ed.snapshot().strokes[id]!.transform.x).toBe(0)
    expect(ed.snapshot().strokes[id]!.transform.y).toBe(0)
  })

  it('undo and redo of resize', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.resizeStroke(id, 2)
    ed.endGesture()
    ed.undo()
    expect(ed.snapshot().strokes[id]!.transform.scale).toBe(1)
    ed.redo()
    expect(ed.snapshot().strokes[id]!.transform.scale).toBe(2)
  })

  it('redo stack clears on a new edit after undo', () => {
    const ed = makeEditor()
    ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.undo()
    expect(ed.canRedo()).toBe(true)

    ed.startStroke({ color: '#fff', width: 1 })
    ed.endStroke()
    expect(ed.canRedo()).toBe(false)
  })

  it('coalesces a multi-stroke erase gesture into a single undo entry', () => {
    const ed = makeEditor()
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const id = ed.startStroke({ color: '#000', width: 1 })
      ed.appendPoint({ x: i, y: i })
      ed.endStroke()
      ids.push(id)
    }
    expect(ed.snapshot().strokeOrder).toEqual(ids)

    ed.beginEraseGesture()
    for (const id of ids) ed.eraseStroke(id)
    ed.endGesture()

    expect(ed.snapshot().strokeOrder).toEqual([])
    // Three strokes erased, one undo step.
    ed.undo()
    expect(ed.snapshot().strokeOrder).toEqual(ids)
    for (const id of ids) {
      expect(ed.snapshot().strokes[id]).toBeDefined()
    }
    // Single redo brings them all down again.
    ed.redo()
    expect(ed.snapshot().strokeOrder).toEqual([])
  })

  it('restores erased strokes at their original z-order positions', () => {
    const ed = makeEditor()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const id = ed.startStroke({ color: '#000', width: 1 })
      ed.endStroke()
      ids.push(id)
    }
    // Erase the middle three in one gesture; first and last survive.
    ed.beginEraseGesture()
    ed.eraseStroke(ids[1]!)
    ed.eraseStroke(ids[2]!)
    ed.eraseStroke(ids[3]!)
    ed.endGesture()
    expect(ed.snapshot().strokeOrder).toEqual([ids[0], ids[4]])

    ed.undo()
    expect(ed.snapshot().strokeOrder).toEqual(ids)
  })

  it('a single eraseStroke without an open gesture still produces one undo entry', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    expect(ed.eraseStroke(id)).toBe(true)
    expect(ed.canUndo()).toBe(true)
    ed.undo()
    expect(ed.snapshot().strokes[id]).toBeDefined()
  })
})

describe('Editor — selection and user info', () => {
  it('selects and deselects an existing stroke', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.selectStroke(id)
    expect(ed.selected()).toBe(id)
    ed.selectStroke(null)
    expect(ed.selected()).toBeNull()
  })

  it('ignores selection of unknown strokes', () => {
    const ed = makeEditor()
    ed.selectStroke('ghost')
    expect(ed.selected()).toBeNull()
  })

  it('fires a change event when selection changes', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    const events: string[] = []
    ed.onChange((e) => events.push(e.source))
    ed.selectStroke(id)
    expect(events).toContain('local')
  })

  it('deselects when the selected stroke is erased', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.endStroke()
    ed.selectStroke(id)
    ed.eraseStroke(id)
    expect(ed.selected()).toBeNull()
  })

  it('deselects when a remote peer erases the selected stroke', () => {
    // SidePanel surfaces a red "Selected stroke no longer exists." when this
    // isn't handled. The fix is in the Editor: adopting remote changes that
    // drop the selected stroke should clear the selection.
    const alice = makeEditor('alice')
    const bytes = alice.exportBytes()
    const bob = Editor.load(
      { peerId: 'bob', clock: new FakeClock(100), ids: new SeededIdGenerator('bob') },
      bytes,
    )
    const id = alice.startStroke({ color: '#000', width: 1 })
    alice.endStroke()
    bob.importBytes(alice.exportBytes())
    alice.selectStroke(id)
    expect(alice.selected()).toBe(id)

    bob.eraseStroke(id)
    alice.importBytes(bob.exportBytes())

    expect(alice.snapshot().strokes[id]).toBeUndefined()
    expect(alice.selected()).toBeNull()
  })

  it('stores user name and color in the doc', () => {
    const ed = makeEditor()
    ed.setUserName('Alice')
    ed.setUserColor('#aa00aa')
    expect(ed.userInfo()).toEqual({ name: 'Alice', color: '#aa00aa' })
  })

  it('resolves a remote actor id back to that peer\'s user info', () => {
    // Mimics the real sync path the change-log relies on: alice draws and
    // sets her identity, bob (fresh) adopts alice's snapshot, then bob sets
    // his own identity. Bob's doc.users now contains both peers, so
    // userInfoForActor on either peer's change resolves to the right name.
    const alice = makeEditor('alice')
    alice.setUserName('Alice')
    alice.setUserColor('#aa00aa')
    alice.startStroke({ color: '#aa00aa', width: 2 })
    alice.appendPoint({ x: 1, y: 1 })
    alice.endStroke()

    const bob = makeEditor('bob')
    bob.replaceFromBytes(alice.exportBytes())
    bob.setUserName('Bob')
    bob.setUserColor('#00bbbb')

    const seen = new Set<string>()
    for (const ch of bob.getChanges()) {
      const info = bob.userInfoForActor(ch.actor)
      if (info?.name) seen.add(info.name)
    }
    expect(seen).toEqual(new Set(['Alice', 'Bob']))

    // Unknown actor returns undefined, not a throw.
    expect(bob.userInfoForActor('ffffffffffffffffffffffffffffffff')).toBeUndefined()
  })
})

describe('Editor — change notifications', () => {
  it('fires local events on mutations', () => {
    const ed = makeEditor()
    const events: string[] = []
    ed.onChange((e) => events.push(e.source))
    const id = ed.startStroke({ color: '#000', width: 1 })
    ed.appendPoint({ x: 1, y: 1 })
    ed.endStroke()
    ed.setStrokeColor(id, '#fff')
    expect(events.every((e) => e === 'local')).toBe(true)
    expect(events.length).toBeGreaterThanOrEqual(4)
  })
})
