import type { Stroke, Transform } from '../document/schema.js'

export function applyTransform(
  point: { x: number; y: number },
  t: Transform,
): { x: number; y: number } {
  const cos = Math.cos((t.rotate * Math.PI) / 180)
  const sin = Math.sin((t.rotate * Math.PI) / 180)
  const sx = point.x * t.scale
  const sy = point.y * t.scale
  const rx = sx * cos - sy * sin
  const ry = sx * sin + sy * cos
  return { x: rx + t.x, y: ry + t.y }
}

export function pointInStroke(
  cursor: { x: number; y: number },
  stroke: Stroke,
  tolerance = 0,
): boolean {
  if (stroke.points.length === 0) return false
  const threshold = stroke.width / 2 + tolerance

  const transformed = stroke.points.map((p) => applyTransform(p, stroke.transform))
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
