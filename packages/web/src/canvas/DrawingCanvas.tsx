import { useEffect, useRef } from 'react'
import { Editor, pointInStroke, worldBbox, worldCenter } from '@scratch/core'
import { renderDoc } from './StrokeRenderer.js'

export type Tool = 'pen' | 'eraser' | 'select'

export type DrawingCanvasProps = {
  editor: Editor
  tool: Tool
  color: string
  width: number
}

export function DrawingCanvas({ editor, tool, color, width }: DrawingCanvasProps) {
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

  // Keep latest tool/color/width in refs so handlers don't need re-binding.
  toolRef.current = tool
  colorRef.current = color
  widthRef.current = width

  // Render on editor changes.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const paint = () => {
      renderDoc(ctx, editor.snapshot(), {
        width: canvas.width,
        height: canvas.height,
        selection: editor.selected(),
        showResizeHandle: toolRef.current === 'select',
      })
    }

    paint()
    const unsubscribe = editor.onChange(paint)
    return () => { unsubscribe() }
  }, [editor, tool])

  // Canvas sizing — match device pixel ratio.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      canvas.width = rect.width * dpr
      canvas.height = rect.height * dpr
      const ctx = canvas.getContext('2d')
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  function localPoint(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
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
      editor.appendPoint(p)
      pointerRef.current = { kind: 'pen', strokeId }
    } else if (currentTool === 'eraser') {
      pointerRef.current = { kind: 'erase', lastPoint: p }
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

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const state = pointerRef.current
    if (!state) return
    const p = localPoint(e)

    if (state.kind === 'pen') {
      editor.appendPoint(p)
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
      editor.endStroke()
      editor.selectStroke(state.strokeId)
    } else if (state.kind === 'move' || state.kind === 'resize') {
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
      style={{ display: 'block', width: '100%', height: '100%', cursor, touchAction: 'none' }}
    />
  )
}
