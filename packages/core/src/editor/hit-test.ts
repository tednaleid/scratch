import type { Stroke } from '../document/schema.js'

export function localCenter(stroke: Stroke): { cx: number; cy: number } {
  if (stroke.points.length === 0) return { cx: 0, cy: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

export function worldPoint(
  local: { x: number; y: number },
  stroke: Stroke,
  center: { cx: number; cy: number } = localCenter(stroke),
): { x: number; y: number } {
  const t = stroke.transform
  const dx = (local.x - center.cx) * t.scale
  const dy = (local.y - center.cy) * t.scale
  const cos = Math.cos((t.rotate * Math.PI) / 180)
  const sin = Math.sin((t.rotate * Math.PI) / 180)
  const rx = dx * cos - dy * sin
  const ry = dx * sin + dy * cos
  return { x: rx + center.cx + t.x, y: ry + center.cy + t.y }
}

export function worldCenter(stroke: Stroke): { x: number; y: number } {
  const { cx, cy } = localCenter(stroke)
  return { x: cx + stroke.transform.x, y: cy + stroke.transform.y }
}

export function worldBbox(
  stroke: Stroke,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (stroke.points.length === 0) return null
  const center = localCenter(stroke)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of stroke.points) {
    const w = worldPoint(p, stroke, center)
    if (w.x < minX) minX = w.x
    if (w.y < minY) minY = w.y
    if (w.x > maxX) maxX = w.x
    if (w.y > maxY) maxY = w.y
  }
  return { minX, minY, maxX, maxY }
}

export function pointInStroke(
  cursor: { x: number; y: number },
  stroke: Stroke,
  tolerance = 0,
): boolean {
  if (stroke.points.length === 0) return false
  const threshold = (stroke.width * stroke.transform.scale) / 2 + tolerance

  const center = localCenter(stroke)
  const transformed = stroke.points.map((p) => worldPoint(p, stroke, center))
  if (transformed.length === 1) {
    return distance(cursor, transformed[0]!) <= threshold
  }

  for (let i = 0; i < transformed.length - 1; i++) {
    if (pointToSegmentDistance(cursor, transformed[i]!, transformed[i + 1]!) <= threshold) {
      return true
    }
  }
  return false
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

function pointToSegmentDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return distance(p, a)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared
  t = Math.max(0, Math.min(1, t))
  const closest = { x: a.x + t * dx, y: a.y + t * dy }
  return distance(p, closest)
}
