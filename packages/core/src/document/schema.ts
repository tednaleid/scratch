export type StrokeId = string
export type PeerId = string

export type Point = { x: number; y: number; t: number; pressure?: number }

export type Transform = {
  x: number
  y: number
  scale: number
  rotate: number
}

export type Stroke = {
  id: StrokeId
  peerId: PeerId
  color: string
  width: number
  transform: Transform
  points: Point[]
  createdAt: number
}

export type UserInfo = {
  name: string
  color: string
}

export type ScratchDoc = {
  meta: { title: string; createdAt: number }
  strokes: Record<StrokeId, Stroke>
  strokeOrder: StrokeId[]
  users: Record<PeerId, UserInfo>
}

export const IDENTITY_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotate: 0 }

export function emptyDoc(createdAt: number): ScratchDoc {
  return {
    meta: { title: '', createdAt },
    strokes: {},
    strokeOrder: [],
    users: {},
  }
}
