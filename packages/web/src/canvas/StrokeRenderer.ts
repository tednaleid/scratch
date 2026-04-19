import type { ScratchDoc, Stroke } from '@scratch/core'

export function renderDoc(
  ctx: CanvasRenderingContext2D,
  doc: ScratchDoc,
  options: { width: number; height: number; selection: string | null },
): void {
  ctx.clearRect(0, 0, options.width, options.height)
  for (const id of doc.strokeOrder) {
    const stroke = doc.strokes[id]
    if (!stroke) continue
    drawStroke(ctx, stroke, options.selection === id)
  }
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  isSelected: boolean,
): void {
  if (stroke.points.length === 0) return
  ctx.save()
  ctx.translate(stroke.transform.x, stroke.transform.y)
  ctx.rotate((stroke.transform.rotate * Math.PI) / 180)
  ctx.scale(stroke.transform.scale, stroke.transform.scale)

  ctx.strokeStyle = stroke.color
  ctx.lineWidth = stroke.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.beginPath()
  ctx.moveTo(stroke.points[0]!.x, stroke.points[0]!.y)
  for (let i = 1; i < stroke.points.length; i++) {
    ctx.lineTo(stroke.points[i]!.x, stroke.points[i]!.y)
  }
  if (stroke.points.length === 1) {
    // single-point dot
    ctx.arc(stroke.points[0]!.x, stroke.points[0]!.y, stroke.width / 2, 0, Math.PI * 2)
    ctx.fillStyle = stroke.color
    ctx.fill()
  } else {
    ctx.stroke()
  }

  ctx.restore()

  if (isSelected) drawSelectionHighlight(ctx, stroke)
}

function drawSelectionHighlight(ctx: CanvasRenderingContext2D, stroke: Stroke): void {
  const bbox = computeWorldBbox(stroke)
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
  // Corner handle for uniform resize.
  ctx.fillStyle = '#2b8aff'
  ctx.fillRect(bbox.maxX + 2, bbox.maxY + 2, 6, 6)
  ctx.restore()
}

export function computeWorldBbox(stroke: Stroke): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (stroke.points.length === 0) return null
  const t = stroke.transform
  const cos = Math.cos((t.rotate * Math.PI) / 180)
  const sin = Math.sin((t.rotate * Math.PI) / 180)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of stroke.points) {
    const sx = p.x * t.scale
    const sy = p.y * t.scale
    const rx = sx * cos - sy * sin
    const ry = sx * sin + sy * cos
    const wx = rx + t.x
    const wy = ry + t.y
    if (wx < minX) minX = wx
    if (wy < minY) minY = wy
    if (wx > maxX) maxX = wx
    if (wy > maxY) maxY = wy
  }
  return { minX, minY, maxX, maxY }
}
