import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { Editor, systemClock } from '@scratch/core'
import { dispatch } from './commands.js'
import { NdjsonOut } from './output.js'
import { NodeIdGenerator } from './ids.js'

type JoinResult =
  | { ok: true; roomId: string; peerId: string; url: string }
  | { ok: false; msg: string }

function makeHarness(opts: {
  connectRoom?: (url: string) => Promise<JoinResult>
  isInRoom?: () => boolean
} = {}) {
  const events: Record<string, unknown>[] = []
  const stream = new Writable({
    write(chunk, _enc, cb) {
      const text = chunk.toString()
      for (const line of text.split('\n')) {
        if (line) events.push(JSON.parse(line))
      }
      cb()
    },
  })
  const out = new NdjsonOut(stream)
  const editor = Editor.create({
    peerId: 'alice',
    clock: systemClock,
    ids: new NodeIdGenerator(),
  })
  return {
    events,
    run: async (line: string) =>
      dispatch(line, {
        editor,
        out,
        save: async () => {},
        onQuit: () => {},
        connectRoom: opts.connectRoom ?? (async () => ({ ok: false, msg: 'no connector' })),
        isInRoom: opts.isInRoom ?? (() => false),
      }),
    editor,
  }
}

describe('CLI command dispatch', () => {
  it('start→append→end builds a stroke and acks each command', async () => {
    const h = makeHarness()
    await h.run('stroke-start #ff0000 3')
    await h.run('stroke-point 0 0')
    await h.run('stroke-point 10 10')
    await h.run('stroke-end')

    const strokeIds = Object.keys(h.editor.snapshot().strokes)
    expect(strokeIds).toHaveLength(1)
    expect(h.editor.snapshot().strokes[strokeIds[0]!]!.points).toHaveLength(2)

    const oks = h.events.filter((e) => e.t === 'ok').map((e) => e.cmd)
    expect(oks).toEqual(['stroke-start', 'stroke-point', 'stroke-point', 'stroke-end'])

    const startEvent = h.events.find((e) => e.cmd === 'stroke-start')
    expect(startEvent?.id).toBe(strokeIds[0])
  })

  it('stroke-point accepts an optional pressure arg in [0, 1]', async () => {
    const h = makeHarness()
    await h.run('stroke-start #000 1')
    await h.run('stroke-point 0 0')
    await h.run('stroke-point 5 5 0.7')
    await h.run('stroke-point 10 10 1')
    await h.run('stroke-end')

    const id = Object.keys(h.editor.snapshot().strokes)[0]!
    const points = h.editor.snapshot().strokes[id]!.points
    expect(points.map((p) => p.pressure)).toEqual([undefined, 0.7, 1])

    const ackedPressures = h.events
      .filter((e) => e.cmd === 'stroke-point')
      .map((e) => e.pressure)
    expect(ackedPressures).toEqual([undefined, 0.7, 1])
  })

  it('stroke-point rejects an out-of-range pressure', async () => {
    const h = makeHarness()
    await h.run('stroke-start #000 1')
    await h.run('stroke-point 0 0 1.5')
    const errs = h.events.filter((e) => e.t === 'error' && e.cmd === 'stroke-point')
    expect(errs).toHaveLength(1)
    // The point should not have been recorded.
    const id = Object.keys(h.editor.snapshot().strokes)[0]!
    expect(h.editor.snapshot().strokes[id]!.points).toHaveLength(0)
  })

  it('recolor + undo cycles the stroke colour', async () => {
    const h = makeHarness()
    await h.run('stroke-start #000000 2')
    await h.run('stroke-end')
    const id = Object.keys(h.editor.snapshot().strokes)[0]!

    await h.run(`recolor ${id} #ff0000`)
    expect(h.editor.snapshot().strokes[id]!.color).toBe('#ff0000')

    await h.run('undo')
    expect(h.editor.snapshot().strokes[id]!.color).toBe('#000000')

    await h.run('redo')
    expect(h.editor.snapshot().strokes[id]!.color).toBe('#ff0000')
  })

  it('snapshot emits doc fields', async () => {
    const h = makeHarness()
    await h.run('stroke-start #000 1')
    await h.run('stroke-point 5 5')
    await h.run('stroke-end')
    await h.run('snapshot')

    const snap = h.events.find((e) => e.t === 'snapshot')
    expect(snap).toBeDefined()
    expect(snap?.strokeCount).toBe(1)
    expect(Array.isArray(snap?.strokeOrder)).toBe(true)
  })

  it('changes emits decoded metadata only', async () => {
    const h = makeHarness()
    await h.run('stroke-start #000 1')
    await h.run('stroke-point 0 0')
    await h.run('stroke-end')
    await h.run('changes 3')

    const chs = h.events.find((e) => e.t === 'changes')
    expect(chs).toBeDefined()
    const entries = chs?.entries as Array<{ message: string }>
    // Last two changes are start-stroke + append-point (init is older).
    expect(entries.slice(-2).map((e) => e.message)).toEqual([
      'start-stroke',
      'append-point',
    ])
  })

  it('invalid commands emit an error event', async () => {
    const h = makeHarness()
    await h.run('floof 1 2 3')
    await h.run('stroke-start')
    const errs = h.events.filter((e) => e.t === 'error')
    expect(errs).toHaveLength(2)
  })

  it('comments and blank lines are ignored', async () => {
    const h = makeHarness()
    await h.run('# this is a comment')
    await h.run('')
    expect(h.events).toHaveLength(0)
  })

  it('join <url> emits {t:"joined"} when connectRoom succeeds', async () => {
    const h = makeHarness({
      connectRoom: async (url) => ({ ok: true, roomId: 'rm123', peerId: 'alice', url }),
    })
    await h.run('join https://example.com/#roomId=rm123&key=AAAA')
    const joined = h.events.find((e) => e.t === 'joined')
    expect(joined).toMatchObject({
      t: 'joined',
      roomId: 'rm123',
      peerId: 'alice',
      url: 'https://example.com/#roomId=rm123&key=AAAA',
    })
  })

  it('join <url> emits {t:"join-error"} when connectRoom fails', async () => {
    const h = makeHarness({
      connectRoom: async () => ({ ok: false, msg: 'invalid share URL' }),
    })
    await h.run('join garbage')
    const err = h.events.find((e) => e.t === 'join-error')
    expect(err).toMatchObject({ t: 'join-error', msg: 'invalid share URL' })
  })

  it('join with no URL emits an error', async () => {
    const h = makeHarness()
    await h.run('join')
    const errs = h.events.filter((e) => e.t === 'error' && e.cmd === 'join')
    expect(errs).toHaveLength(1)
  })

  it('join refuses when already in a room', async () => {
    const h = makeHarness({ isInRoom: () => true })
    await h.run('join https://example.com/#roomId=rm&key=AAAA')
    const errs = h.events.filter((e) => e.t === 'error' && e.cmd === 'join')
    expect(errs).toHaveLength(1)
    expect(errs[0]?.msg).toMatch(/already/)
  })
})
