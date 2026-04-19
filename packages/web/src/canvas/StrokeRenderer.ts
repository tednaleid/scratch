import type { ScratchDoc, Stroke } from '@scratch/core'
import { localCenter, worldBbox } from '@scratch/core'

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

  ctx.strokeStyle = stroke.color
  ctx.lineWidth = stroke.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (stroke.points.length === 1) {
    const p = stroke.points[0]!
    ctx.beginPath()
    ctx.arc(p.x, p.y, stroke.width / 2, 0, Math.PI * 2)
    ctx.fillStyle = stroke.color
    ctx.fill()
  } else {
    ctx.beginPath()
    ctx.moveTo(stroke.points[0]!.x, stroke.points[0]!.y)
    for (let i = 1; i < stroke.points.length; i++) {
      ctx.lineTo(stroke.points[i]!.x, stroke.points[i]!.y)
    }
    ctx.stroke()
  }

  ctx.restore()

  if (isSelected) drawSelectionHighlight(ctx, stroke, showResizeHandle)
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
