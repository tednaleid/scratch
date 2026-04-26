import { describe, expect, it } from 'vitest'
import { strokeOutline } from './strokePath.js'

describe('strokeOutline', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
    { x: 30, y: 0 },
    { x: 40, y: 0 },
  ]

  it('returns a closed polygon with at least 3 vertices for a basic line', () => {
    const outline = strokeOutline(points, 8, true)
    expect(outline.length).toBeGreaterThanOrEqual(3)
    for (const [x, y] of outline) {
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(y)).toBe(true)
    }
  })

  it('is deterministic for identical input', () => {
    const a = strokeOutline(points, 8, true)
    const b = strokeOutline(points, 8, true)
    expect(a).toEqual(b)
  })

  it('produces different outlines for last=true vs last=false (end taper)', () => {
    // perfect-freehand's docs recommend last:false while drawing and last:true
    // on commit so the trailing cap pops in only when the stroke ends. If this
    // ever stops being observably different, the option is no longer doing
    // what we expect.
    const drawing = strokeOutline(points, 8, false)
    const finished = strokeOutline(points, 8, true)
    expect(drawing).not.toEqual(finished)
  })

  it('honours real pressure when provided', () => {
    const flat = strokeOutline(
      points.map((p) => ({ ...p, pressure: 0.5 })),
      8,
      true,
    )
    const heavy = strokeOutline(
      points.map((p) => ({ ...p, pressure: 1 })),
      8,
      true,
    )
    expect(flat).not.toEqual(heavy)
  })
})
