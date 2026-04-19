import { describe, expect, it } from 'vitest'
import { IDENTITY_TRANSFORM, type Stroke } from '../document/schema.js'
import { localCenter, pointInStroke, worldCenter, worldPoint } from './hit-test.js'

function makeStroke(points: Array<{ x: number; y: number }>, width = 4): Stroke {
  return {
    id: 's1',
    peerId: 'p1',
    color: '#000',
    width,
    transform: { ...IDENTITY_TRANSFORM },
    points: points.map((p) => ({ ...p, t: 0 })),
    createdAt: 0,
  }
}

describe('hit-test', () => {
  it('point on a stroke segment is a hit', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    expect(pointInStroke({ x: 50, y: 0 }, stroke)).toBe(true)
  })

  it('point near a stroke within width/2 is a hit', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    expect(pointInStroke({ x: 50, y: 1.5 }, stroke)).toBe(true)
  })

  it('point beyond width/2 is a miss', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    expect(pointInStroke({ x: 50, y: 10 }, stroke)).toBe(false)
  })

  it('tolerance extends the hit area', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    expect(pointInStroke({ x: 50, y: 6 }, stroke, 5)).toBe(true)
  })

  it('scale enlarges the hit threshold', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    stroke.transform.scale = 3
    // Width 4 × scale 3 → threshold 6. A point 5px off the line should now hit.
    expect(pointInStroke({ x: 50, y: 5 }, stroke)).toBe(true)
  })

  it('translate shifts the hit location', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    stroke.transform.x = 500
    expect(pointInStroke({ x: 50, y: 0 }, stroke)).toBe(false)
    expect(pointInStroke({ x: 550, y: 0 }, stroke)).toBe(true)
  })

  it('rotate 90° pivots around the stroke centre, not the origin', () => {
    // Horizontal line from (100, 100) to (200, 100); local centre is (150, 100).
    const stroke = makeStroke([{ x: 100, y: 100 }, { x: 200, y: 100 }], 4)
    stroke.transform.rotate = 90

    // After centre-rotation the stroke becomes a vertical line through (150, 100)
    // spanning y 50 → 150.
    expect(pointInStroke({ x: 150, y: 75 }, stroke)).toBe(true)
    expect(pointInStroke({ x: 150, y: 125 }, stroke)).toBe(true)
    // The original horizontal location is now empty.
    expect(pointInStroke({ x: 100, y: 100 }, stroke, 3)).toBe(false)
  })

  it('localCenter / worldCenter track the bounding box centre', () => {
    const stroke = makeStroke([{ x: 10, y: 20 }, { x: 30, y: 40 }])
    expect(localCenter(stroke)).toEqual({ cx: 20, cy: 30 })
    stroke.transform.x = 5
    stroke.transform.y = 7
    expect(worldCenter(stroke)).toEqual({ x: 25, y: 37 })
  })

  it('worldPoint rotates around the stroke centre', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 20, y: 0 }])
    stroke.transform.rotate = 90
    // Centre is (10, 0). Point (20, 0) is 10 right of centre, rotated 90° → 10 below centre.
    const out = worldPoint({ x: 20, y: 0 }, stroke)
    expect(out.x).toBeCloseTo(10, 5)
    expect(out.y).toBeCloseTo(10, 5)
  })

  it('empty stroke is never a hit', () => {
    const stroke = makeStroke([])
    expect(pointInStroke({ x: 0, y: 0 }, stroke)).toBe(false)
  })

  it('single-point stroke uses point distance', () => {
    const stroke = makeStroke([{ x: 100, y: 100 }], 10)
    expect(pointInStroke({ x: 102, y: 102 }, stroke)).toBe(true)
    expect(pointInStroke({ x: 120, y: 120 }, stroke)).toBe(false)
  })
})
