import type { Stroke, StrokeId } from '../document/schema.js'

export type InverseOp =
  | { kind: 'delete-stroke'; strokeId: StrokeId }
  | { kind: 'delete-strokes'; strokeIds: StrokeId[] }
  | { kind: 'restore-stroke'; snapshot: Stroke; atIndex: number }
  | { kind: 'restore-strokes'; entries: Array<{ snapshot: Stroke; atIndex: number }> }
  | { kind: 'set-color'; strokeId: StrokeId; before: string }
  | { kind: 'set-width'; strokeId: StrokeId; before: number }
  | {
      kind: 'set-transform'
      strokeId: StrokeId
      before: { x: number; y: number; scale: number; rotate: number }
    }
