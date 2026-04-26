// ABOUTME: Wraps perfect-freehand's getStroke with our default options so the
// ABOUTME: renderer and the in-progress preview share one source of truth for
// ABOUTME: stroke shape — tweak STROKE_OPTIONS here to adjust feel everywhere.

import { getStroke } from 'perfect-freehand'

export const STROKE_OPTIONS = {
  smoothing: 0.5,
  thinning: 0.5,
  streamline: 0.5,
  // simulatePressure synthesises pressure from velocity when input pressure
  // is missing or zero. Mouse-drawn strokes (no pressure) thus still taper
  // naturally; stylus strokes (real pressure values > 0) override the sim.
  simulatePressure: true,
  start: { taper: 0, cap: true },
  end: { taper: 0, cap: true },
} as const

export type PressurePoint = { x: number; y: number; pressure?: number }

export function strokeOutline(
  points: ReadonlyArray<PressurePoint>,
  size: number,
  last: boolean,
): number[][] {
  const input: number[][] = points.map((p) => [p.x, p.y, p.pressure ?? 0.5])
  return getStroke(input, { ...STROKE_OPTIONS, size, last })
}
