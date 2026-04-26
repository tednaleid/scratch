import type { ScratchDoc, Stroke } from '@scratch/core'
import { localCenter, worldBbox } from '@scratch/core'
import { strokeOutline } from './strokePath.js'

export type RenderOptions = {
  width: number
  height: number
  selection: string | null
  showResizeHandle: boolean
}

export function renderDoc(
  ctx: CanvasRenderingContext2D,
  doc: ScratchDoc,
  options: RenderOptions,
): void {
  ctx.clearRect(0, 0, options.width, options.height)
  for (const id of doc.strokeOrder) {
    const stroke = doc.strokes[id]
    if (!stroke) continue
    const isSelected = options.selection === id
    drawStroke(ctx, stroke, isSelected, isSelected && options.showResizeHandle)
  }
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  isSelected: boolean,
  showResizeHandle: boolean,
): void {
  if (stroke.points.length === 0) return
  const { cx, cy } = localCenter(stroke)
  const t = stroke.transform

  ctx.save()
  // Pivot rotation and scale around the stroke's local centre.
  ctx.translate(t.x + cx, t.y + cy)
  ctx.rotate((t.rotate * Math.PI) / 180)
  ctx.scale(t.scale, t.scale)
  ctx.translate(-cx, -cy)

  ctx.fillStyle = stroke.color

  if (stroke.points.length === 1) {
    // perfect-freehand can't taper a one-point stroke meaningfully; render
    // a dot the size of the configured width so a stylus tap still leaves
    // a visible mark.
    const p = stroke.points[0]!
    ctx.beginPath()
    ctx.arc(p.x, p.y, stroke.width / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    fillOutline(ctx, strokeOutline(stroke.points, stroke.width, true))
  }

  ctx.restore()

  if (isSelected) drawSelectionHighlight(ctx, stroke, showResizeHandle)
}

export function fillOutline(
  ctx: CanvasRenderingContext2D,
  outline: number[][],
): void {
  if (outline.length < 3) return
  ctx.beginPath()
  ctx.moveTo(outline[0]![0]!, outline[0]![1]!)
  for (let i = 1; i < outline.length; i++) {
    ctx.lineTo(outline[i]![0]!, outline[i]![1]!)
  }
  ctx.closePath()
  ctx.fill()
}

function drawSelectionHighlight(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  showResizeHandle: boolean,
): void {
  const bbox = worldBbox(stroke)
  if (!bbox) return
  ctx.save()
  ctx.strokeStyle = '#2b8aff'
  ctx.setLineDash([4, 4])
  ctx.lineWidth = 1
  ctx.strokeRect(
    bbox.minX - 4,
    bbox.minY - 4,
    bbox.maxX - bbox.minX + 8,
    bbox.maxY - bbox.minY + 8,
  )
  ctx.setLineDash([])
  if (showResizeHandle) {
    ctx.fillStyle = '#2b8aff'
    ctx.fillRect(bbox.maxX + 2, bbox.maxY + 2, 6, 6)
  }
  ctx.restore()
}
