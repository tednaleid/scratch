import { useEffect, useRef } from 'react'
import { Editor, pointInStroke, worldBbox, worldCenter } from '@scratch/core'
import { fillOutline, renderDoc } from './StrokeRenderer.js'
import { strokeOutline, type PressurePoint } from './strokePath.js'

export type Tool = 'pen' | 'eraser' | 'select'

export type HoverInfo = { strokeId: string; x: number; y: number }

export type DrawingCanvasProps = {
  editor: Editor
  tool: Tool
  color: string
  width: number
  onCursorMove?: (p: { x: number; y: number } | null) => void
  onHover?: (h: HoverInfo | null) => void
}

const CURSOR_THROTTLE_MS = 50  // ~20Hz

export function DrawingCanvas({ editor, tool, color, width, onCursorMove, onHover }: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const toolRef = useRef(tool)
  const colorRef = useRef(color)
  const widthRef = useRef(width)
  const pointerRef = useRef<
    | { kind: 'pen'; strokeId: string }
    | { kind: 'erase'; lastPoint: { x: number; y: number } | null }
    | { kind: 'move'; strokeId: string; lastPoint: { x: number; y: number } }
    | { kind: 'resize'; strokeId: string; startScale: number; origin: { x: number; y: number }; startDist: number }
    | null
  >(null)
  const lastCursorSent = useRef(0)
  const onCursorMoveRef = useRef(onCursorMove)
  onCursorMoveRef.current = onCursorMove
  const onHoverRef = useRef(onHover)
  onHoverRef.current = onHover
  const lastHover = useRef<HoverInfo | null>(null)

  // Keep latest tool/color/width in refs so handlers don't need re-binding.
  toolRef.current = tool
  colorRef.current = color
  widthRef.current = width

  const pendingPoints = useRef<{ x: number; y: number; pressure?: number }[]>([])
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const schedulePaintRef = useRef<(() => void) | null>(null)

  // Flush cadence trades off remote-peer update granularity vs local Automerge
  // change count. 100ms gives ~6 points/change on a 60Hz pointer, a ~6× drop
  // in change volume without remote peers feeling jumpy. Local perceived lag
  // is 0 because the pending buffer is shadow-rendered on the current canvas.
  const POINT_FLUSH_INTERVAL_MS = 100

  function flushPendingPoints(): void {
    if (flushTimer.current !== null) {
      clearTimeout(flushTimer.current)
      flushTimer.current = null
    }
    if (pendingPoints.current.length === 0) return
    const batch = pendingPoints.current
    pendingPoints.current = []
    editor.appendPoints(batch)
  }

  function schedulePointFlush(): void {
    if (flushTimer.current !== null) return
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null
      flushPendingPoints()
    }, POINT_FLUSH_INTERVAL_MS)
  }

  // Canvas sizing + render loop, merged so a layout-driven resize also repaints.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let paintRaf: number | null = null
    const paint = () => {
      const rect = canvas.getBoundingClientRect()
      renderDoc(ctx, editor.snapshot(), {
        width: rect.width,
        height: rect.height,
        selection: editor.selected(),
        showResizeHandle: toolRef.current === 'select',
      })
      // Shadow tail: if a pen gesture is in flight, extend the current
      // stroke through any buffered-but-not-yet-committed points. This is
      // purely local — remote peers see the committed tail-chunk on the next
      // POINT_FLUSH_INTERVAL_MS boundary. Strokes under construction have
      // identity transform (you can't move/resize them mid-draw), so we can
      // draw in local coords without replaying renderDoc's transform stack.
      const state = pointerRef.current
      if (state?.kind === 'pen' && pendingPoints.current.length > 0) {
        const stroke = editor.snapshot().strokes[state.strokeId]
        if (stroke) {
          // Re-run perfect-freehand over committed + buffered points with
          // last:false so the trailing cap doesn't pop in until the gesture
          // ends. The whole stroke is redrawn each frame; this is acceptable
          // because the draw-in-flight stroke is the only thing changing.
          // Strip `t` while concatenating: strokeOutline only needs x/y/p.
          const all: PressurePoint[] = []
          for (const p of stroke.points) all.push({ x: p.x, y: p.y, pressure: p.pressure })
          for (const p of pendingPoints.current) all.push(p)
          ctx.save()
          ctx.fillStyle = stroke.color
          fillOutline(ctx, strokeOutline(all, stroke.width, false))
          ctx.restore()
        }
      }
    }
    // Coalesce back-to-back editor.onChange events — and pending-buffer
    // updates from pointermove — into one paint per frame. Without this a
    // 60Hz pointer stream fans out to N subscribers × N changes each, and
    // `renderDoc` walks every stroke on every call.
    const schedulePaint = () => {
      if (paintRaf !== null) return
      paintRaf = requestAnimationFrame(() => {
        paintRaf = null
        paint()
      })
    }
    schedulePaintRef.current = schedulePaint

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paint()
    }

    resize()
    const unsubscribe = editor.onChange(schedulePaint)
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    return () => {
      unsubscribe()
      ro.disconnect()
      if (paintRaf !== null) cancelAnimationFrame(paintRaf)
      schedulePaintRef.current = null
    }
  }, [editor, tool])

  function localPoint(
    e: React.PointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number; pressure?: number } {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    // PointerEvent.pressure is 0 for devices that don't report pressure
    // (typical mouse). Only forward strictly-positive values so perfect-
    // freehand falls back to its velocity-based simulatePressure for
    // non-pressure-bearing input.
    const pressure = e.pressure > 0 ? e.pressure : undefined
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, pressure }
  }

  function hitTestTopmost(p: { x: number; y: number }): string | null {
    const doc = editor.snapshot()
    for (let i = doc.strokeOrder.length - 1; i >= 0; i--) {
      const id = doc.strokeOrder[i]!
      const stroke = doc.strokes[id]
      if (stroke && pointInStroke(p, stroke, 8)) return id
    }
    return null
  }

  function isResizeHandle(p: { x: number; y: number }, selection: string | null): boolean {
    if (!selection) return false
    const doc = editor.snapshot()
    const stroke = doc.strokes[selection]
    if (!stroke) return false
    const bbox = worldBbox(stroke)
    if (!bbox) return false
    const hx = bbox.maxX + 5
    const hy = bbox.maxY + 5
    return Math.abs(p.x - hx) <= 8 && Math.abs(p.y - hy) <= 8
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = localPoint(e)
    const currentTool = toolRef.current

    if (currentTool === 'pen') {
      editor.selectStroke(null)
      const strokeId = editor.startStroke({ color: colorRef.current, width: widthRef.current })
      pendingPoints.current.push(p)
      schedulePointFlush()
      schedulePaintRef.current?.()
      pointerRef.current = { kind: 'pen', strokeId }
    } else if (currentTool === 'eraser') {
      pointerRef.current = { kind: 'erase', lastPoint: p }
      editor.beginEraseGesture()
      const hit = hitTestTopmost(p)
      if (hit) editor.eraseStroke(hit)
    } else {
      const selection = editor.selected()
      if (selection && isResizeHandle(p, selection)) {
        const stroke = editor.snapshot().strokes[selection]!
        const origin = worldCenter(stroke)
        const startDist = Math.max(1, Math.hypot(p.x - origin.x, p.y - origin.y))
        pointerRef.current = {
          kind: 'resize',
          strokeId: selection,
          startScale: stroke.transform.scale,
          origin,
          startDist,
        }
      } else {
        const hit = hitTestTopmost(p)
        editor.selectStroke(hit)
        if (hit) {
          pointerRef.current = { kind: 'move', strokeId: hit, lastPoint: p }
        }
      }
    }
  }

  function broadcastCursor(p: { x: number; y: number } | null): void {
    const cb = onCursorMoveRef.current
    if (!cb) return
    if (p === null) {
      lastCursorSent.current = 0
      cb(null)
      return
    }
    const now = Date.now()
    if (now - lastCursorSent.current < CURSOR_THROTTLE_MS) return
    lastCursorSent.current = now
    cb(p)
  }

  function updateHover(p: { x: number; y: number } | null): void {
    const cb = onHoverRef.current
    if (!cb) return
    // No hover when drawing/gesturing, or pointer left canvas.
    if (p === null || pointerRef.current !== null || toolRef.current === 'pen') {
      if (lastHover.current !== null) {
        lastHover.current = null
        cb(null)
      }
      return
    }
    const strokeId = hitTestTopmost(p)
    if (!strokeId) {
      if (lastHover.current !== null) {
        lastHover.current = null
        cb(null)
      }
      return
    }
    const prev = lastHover.current
    if (
      prev &&
      prev.strokeId === strokeId &&
      Math.abs(prev.x - p.x) < 4 &&
      Math.abs(prev.y - p.y) < 4
    ) {
      return
    }
    const info: HoverInfo = { strokeId, x: p.x, y: p.y }
    lastHover.current = info
    cb(info)
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const p = localPoint(e)
    broadcastCursor(p)
    updateHover(p)

    const state = pointerRef.current
    if (!state) return

    if (state.kind === 'pen') {
      pendingPoints.current.push(p)
      schedulePointFlush()
      schedulePaintRef.current?.()
    } else if (state.kind === 'erase') {
      const hit = hitTestTopmost(p)
      if (hit) editor.eraseStroke(hit)
      state.lastPoint = p
    } else if (state.kind === 'move') {
      const dx = p.x - state.lastPoint.x
      const dy = p.y - state.lastPoint.y
      editor.translateStroke(state.strokeId, dx, dy)
      state.lastPoint = p
    } else if (state.kind === 'resize') {
      const dist = Math.hypot(p.x - state.origin.x, p.y - state.origin.y)
      const scale = Math.max(0.1, state.startScale * (dist / state.startDist))
      editor.resizeStroke(state.strokeId, scale)
    }
  }

  function onPointerUp() {
    const state = pointerRef.current
    if (!state) return
    if (state.kind === 'pen') {
      // Flush any buffered pointer samples so the stroke commits fully before
      // endStroke fires. endStroke runs even if there's nothing pending, since
      // the rAF flush may have already landed earlier.
      flushPendingPoints()
      editor.endStroke()
      editor.selectStroke(state.strokeId)
    } else if (state.kind === 'move' || state.kind === 'resize' || state.kind === 'erase') {
      editor.endGesture()
    }
    pointerRef.current = null
  }

  const cursor = tool === 'pen' ? 'crosshair' : tool === 'eraser' ? 'cell' : 'default'

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        broadcastCursor(null)
        updateHover(null)
      }}
      style={{ display: 'block', width: '100%', height: '100%', cursor, touchAction: 'none' }}
    />
  )
}
