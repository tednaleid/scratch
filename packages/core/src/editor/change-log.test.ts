import { describe, expect, it } from 'vitest'
import { FakeClock } from '../testing/fake-clock.js'
import { SeededIdGenerator } from '../testing/seeded-ids.js'
import { Editor } from './editor.js'
import { CHANGE_MESSAGES } from './change-messages.js'

function makeEditor(peerId = 'alice'): Editor {
  return Editor.create({
    peerId,
    clock: new FakeClock(100),
    ids: new SeededIdGenerator(peerId),
  })
}

function messages(ed: Editor, skipCreation = true): string[] {
  const all = ed.getChanges().map((c) => c.message ?? '')
  return skipCreation ? all.slice(1) : all
}

describe('change messages', () => {
  it('a pen stroke produces start-stroke then N append-point changes', () => {
    const ed = makeEditor()
    ed.startStroke({ color: '#000', width: 2 })
    ed.appendPoint({ x: 0, y: 0 })
    ed.appendPoint({ x: 5, y: 5 })
    ed.appendPoint({ x: 10, y: 10 })
    ed.endStroke()

    expect(messages(ed)).toEqual([
      CHANGE_MESSAGES.startStroke,
      CHANGE_MESSAGES.appendPoint,
      CHANGE_MESSAGES.appendPoint,
      CHANGE_MESSAGES.appendPoint,
    ])
  })

  it('labels shape mutations distinctly', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 2 })
    ed.endStroke()
    ed.setStrokeColor(id, '#ff0000')
    ed.setStrokeWidth(id, 5)
    ed.translateStroke(id, 10, 0)
    ed.resizeStroke(id, 2)
    ed.rotateStroke(id, 45)
    ed.endGesture()
    ed.eraseStroke(id)

    expect(messages(ed)).toEqual([
      CHANGE_MESSAGES.startStroke,
      CHANGE_MESSAGES.setColor,
      CHANGE_MESSAGES.setWidth,
      CHANGE_MESSAGES.translate,
      CHANGE_MESSAGES.resize,
      CHANGE_MESSAGES.rotate,
      CHANGE_MESSAGES.eraseStroke,
    ])
  })

  it('undo / redo land as their own labelled changes', () => {
    const ed = makeEditor()
    const id = ed.startStroke({ color: '#000', width: 2 })
    ed.endStroke()
    ed.setStrokeColor(id, '#ff0000')
    ed.undo()
    ed.redo()

    const msgs = messages(ed)
    expect(msgs.slice(-2)).toEqual([CHANGE_MESSAGES.undo, CHANGE_MESSAGES.redo])
  })

  it('user-info mutations are labelled', () => {
    const ed = makeEditor()
    ed.setUserName('alice')
    ed.setUserColor('#123456')
    expect(messages(ed)).toEqual([
      CHANGE_MESSAGES.setUserName,
      CHANGE_MESSAGES.setUserColor,
    ])
  })

  it('getHeads advances on every mutation', () => {
    const ed = makeEditor()
    const before = ed.getHeads()
    ed.startStroke({ color: '#000', width: 1 })
    const after = ed.getHeads()
    expect(after).not.toEqual(before)
  })

  it('each local mutation records the local peer as actor', () => {
    const ed = makeEditor('alice')
    // Canonical empty doc contributes one init change under a fixed
    // all-zeros actor — skip past it and assert that everything after
    // is from the local peer.
    const before = ed.getChanges().length
    ed.startStroke({ color: '#000', width: 2 })
    ed.appendPoint({ x: 1, y: 1 })
    ed.endStroke()

    const localActors = new Set(ed.getChanges().slice(before).map((c) => c.actor))
    expect(localActors.size).toBe(1)
  })
})
