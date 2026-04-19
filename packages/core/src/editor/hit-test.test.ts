import { describe, expect, it } from 'vitest'
import { IDENTITY_TRANSFORM, type Stroke } from '../document/schema.js'
import { applyTransform, pointInStroke } from './hit-test.js'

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

  it('transform applies to stroke before hit-testing', () => {
    const stroke = makeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)
    stroke.transform.x = 500
    stroke.transform.y = 0
    expect(pointInStroke({ x: 50, y: 0 }, stroke)).toBe(false)
    expect(pointInStroke({ x: 550, y: 0 }, stroke)).toBe(true)
  })

  it('applyTransform rotates points', () => {
    const t = { x: 0, y: 0, scale: 1, rotate: 90 }
    const out = applyTransform({ x: 10, y: 0 }, t)
    expect(out.x).toBeCloseTo(0, 5)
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
