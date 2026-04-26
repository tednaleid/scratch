import type { Editor } from '@scratch/core'
import type { NdjsonOut } from './output.js'

export type JoinResult =
  | { ok: true; roomId: string; peerId: string; url: string }
  | { ok: false; msg: string }

export type CommandContext = {
  editor: Editor
  out: NdjsonOut
  save: () => Promise<void>
  onQuit: () => void
  connectRoom: (url: string) => Promise<JoinResult>
  isInRoom: () => boolean
}

export async function dispatch(line: string, ctx: CommandContext): Promise<void> {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return
  const [cmd, ...rest] = trimmed.split(/\s+/)
  const c = cmd ?? ''
  const { editor, out } = ctx

  try {
    switch (c) {
      case 'set-name': {
        const name = rest.join(' ')
        if (!name) return out.error(c, 'name required')
        editor.setUserName(name)
        return out.ok(c, { name })
      }
      case 'set-color': {
        const color = rest[0]
        if (!color) return out.error(c, 'color required')
        editor.setUserColor(color)
        return out.ok(c, { color })
      }
      case 'stroke-start': {
        const [color, widthStr] = rest
        if (!color || !widthStr) return out.error(c, 'usage: stroke-start <color> <width>')
        const width = Number(widthStr)
        if (!Number.isFinite(width)) return out.error(c, 'width must be a number')
        const id = editor.startStroke({ color, width })
        return out.ok(c, { id })
      }
      case 'stroke-point': {
        const [xs, ys, ps] = rest
        const x = Number(xs)
        const y = Number(ys)
        if (!Number.isFinite(x) || !Number.isFinite(y))
          return out.error(c, 'usage: stroke-point <x> <y> [pressure]')
        let pressure: number | undefined
        if (ps !== undefined) {
          const p = Number(ps)
          if (!Number.isFinite(p) || p < 0 || p > 1)
            return out.error(c, 'pressure must be a number in [0, 1]')
          pressure = p
        }
        editor.appendPoint(pressure === undefined ? { x, y } : { x, y, pressure })
        return out.ok(c, pressure === undefined ? { x, y } : { x, y, pressure })
      }
      case 'stroke-end': {
        editor.endStroke()
        return out.ok(c)
      }
      case 'select': {
        const id = rest[0]
        editor.selectStroke(!id || id === '-' || id === 'none' ? null : id)
        return out.ok(c, { id: editor.selected() })
      }
      case 'recolor': {
        const [id, color] = rest
        if (!id || !color) return out.error(c, 'usage: recolor <id> <color>')
        const ok = editor.setStrokeColor(id, color)
        return out.ok(c, { id, applied: ok })
      }
      case 'width': {
        const [id, widthStr] = rest
        const width = Number(widthStr)
        if (!id || !Number.isFinite(width)) return out.error(c, 'usage: width <id> <n>')
        const ok = editor.setStrokeWidth(id, width)
        return out.ok(c, { id, applied: ok })
      }
      case 'translate': {
        const [id, dxs, dys] = rest
        const dx = Number(dxs)
        const dy = Number(dys)
        if (!id || !Number.isFinite(dx) || !Number.isFinite(dy))
          return out.error(c, 'usage: translate <id> <dx> <dy>')
        const ok = editor.translateStroke(id, dx, dy)
        return out.ok(c, { id, applied: ok })
      }
      case 'resize': {
        const [id, scaleStr] = rest
        const scale = Number(scaleStr)
        if (!id || !Number.isFinite(scale)) return out.error(c, 'usage: resize <id> <scale>')
        const ok = editor.resizeStroke(id, scale)
        return out.ok(c, { id, applied: ok })
      }
      case 'rotate': {
        const [id, degStr] = rest
        const deg = Number(degStr)
        if (!id || !Number.isFinite(deg)) return out.error(c, 'usage: rotate <id> <deg>')
        const ok = editor.rotateStroke(id, deg)
        return out.ok(c, { id, applied: ok })
      }
      case 'gesture-end': {
        editor.endGesture()
        return out.ok(c)
      }
      case 'erase': {
        const id = rest[0]
        if (!id) return out.error(c, 'usage: erase <id>')
        const ok = editor.eraseStroke(id)
        return out.ok(c, { id, applied: ok })
      }
      case 'undo': {
        const applied = editor.undo()
        return out.ok(c, { applied })
      }
      case 'redo': {
        const applied = editor.redo()
        return out.ok(c, { applied })
      }
      case 'snapshot': {
        const doc = editor.snapshot()
        return out.emit({
          t: 'snapshot',
          strokeCount: Object.keys(doc.strokes).length,
          strokeOrder: doc.strokeOrder,
          strokes: doc.strokes,
          users: doc.users,
          meta: doc.meta,
        })
      }
      case 'heads': {
        return out.emit({ t: 'heads', heads: editor.getHeads() })
      }
      case 'changes': {
        const n = Number(rest[0])
        const all = editor.getChanges()
        const entries = Number.isFinite(n) && n > 0 ? all.slice(-n) : all
        return out.emit({
          t: 'changes',
          total: all.length,
          entries: entries.map((ch) => ({
            seq: ch.seq,
            actor: ch.actor,
            time: ch.time,
            message: ch.message,
            ops: ch.ops.length,
            hash: ch.hash,
          })),
        })
      }
      case 'save': {
        await ctx.save()
        return out.ok(c)
      }
      case 'join': {
        const url = rest[0]
        if (!url) return out.error(c, 'usage: join <share-url>')
        if (ctx.isInRoom()) return out.error(c, 'already in a room')
        const res = await ctx.connectRoom(url)
        if (res.ok) {
          return out.emit({
            t: 'joined',
            peerId: res.peerId,
            roomId: res.roomId,
            url: res.url,
          })
        }
        return out.emit({ t: 'join-error', msg: res.msg })
      }
      case 'quit':
      case 'exit': {
        await ctx.save()
        out.ok(c)
        ctx.onQuit()
        return
      }
      default:
        return out.error(c || '(empty)', `unknown command`)
    }
  } catch (err) {
    out.error(c, (err as Error).message)
  }
}
