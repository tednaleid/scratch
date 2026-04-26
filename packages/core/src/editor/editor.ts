import * as Automerge from '@automerge/automerge'
import { CANONICAL_EMPTY_BYTES } from '../document/canonical.js'
import {
  IDENTITY_TRANSFORM,
  type PeerId,
  type Point,
  type ScratchDoc,
  type Stroke,
  type StrokeId,
  type UserInfo,
} from '../document/schema.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/ids.js'
import { CHANGE_MESSAGES } from './change-messages.js'
import type { InverseOp } from './undo.js'

export type EditorOptions = {
  peerId: PeerId
  clock: Clock
  ids: IdGenerator
}

export type EditorChangeEvent = {
  source: 'local' | 'remote'
}

export type EditorListener = (event: EditorChangeEvent) => void

type GestureField = 'transform'

type Gesture =
  | {
      kind: 'transform'
      strokeId: StrokeId
      before: Stroke['transform']
      fields: Set<GestureField>
    }
  | {
      kind: 'erase'
      entries: Array<{ snapshot: Stroke; atIndex: number }>
    }

export class Editor {
  readonly peerId: PeerId
  private doc: Automerge.Doc<ScratchDoc>
  private undoStack: InverseOp[] = []
  private redoStack: InverseOp[] = []
  private currentStroke: StrokeId | null = null
  private selection: StrokeId | null = null
  private gesture: Gesture | null = null
  private listeners = new Set<EditorListener>()
  private readonly clock: Clock
  private readonly ids: IdGenerator
  private decodedCache: Automerge.DecodedChange[] = []
  private decodedCount = 0

  private constructor(options: EditorOptions, doc: Automerge.Doc<ScratchDoc>) {
    this.peerId = options.peerId
    this.clock = options.clock
    this.ids = options.ids
    this.doc = doc
  }

  private changeOpts(message: string): Automerge.ChangeOptions<ScratchDoc> {
    return { message, time: this.clock.now() }
  }

  // Every fresh peer starts from CANONICAL_EMPTY_BYTES — the same bytes for
  // every peer in every room. That guarantees the root-level objects (the
  // strokes map, strokeOrder list, users map, meta map) all share an ObjID
  // across peers, which is what makes future bloom merges of disjoint
  // additions converge losslessly. See packages/core/src/document/canonical.ts
  // and ARCHITECTURE.md → "Canonical empty doc" for the rationale.
  static create(options: EditorOptions): Editor {
    const doc = Automerge.load<ScratchDoc>(CANONICAL_EMPTY_BYTES, {
      actor: actorIdFor(options.peerId),
    })
    return new Editor(options, doc)
  }

  static load(options: EditorOptions, bytes: Uint8Array): Editor {
    const doc = Automerge.load<ScratchDoc>(bytes, { actor: actorIdFor(options.peerId) })
    return new Editor(options, doc)
  }

  snapshot(): Automerge.Doc<ScratchDoc> {
    return this.doc
  }

  getChanges(): Automerge.DecodedChange[] {
    const raw = Automerge.getAllChanges(this.doc)
    if (raw.length < this.decodedCount) {
      // Rare: a merge could reorder / prune history. Rebuild from scratch.
      this.decodedCache = raw.map((c) => Automerge.decodeChange(c))
      this.decodedCount = raw.length
    } else if (raw.length > this.decodedCount) {
      for (let i = this.decodedCount; i < raw.length; i++) {
        this.decodedCache.push(Automerge.decodeChange(raw[i]!))
      }
      this.decodedCount = raw.length
    }
    return this.decodedCache
  }

  getHeads(): Automerge.Heads {
    return Automerge.getHeads(this.doc)
  }

  onChange(listener: EditorListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  exportBytes(): Uint8Array {
    return Automerge.save(this.doc)
  }

  importBytes(bytes: Uint8Array): void {
    const incoming = Automerge.load<ScratchDoc>(bytes)
    this.doc = Automerge.merge(this.doc, incoming)
    this.emit('remote')
  }

  // Replace this peer's doc with the loaded snapshot, keeping our actor id.
  // Use this when joining a room — preserves our identity for subsequent
  // local changes while adopting the remote history as our own.
  replaceFromBytes(bytes: Uint8Array): void {
    this.doc = Automerge.load<ScratchDoc>(bytes, { actor: actorIdFor(this.peerId) })
    this.decodedCache = []
    this.decodedCount = 0
    this.emit('remote')
  }

  merge(other: Editor): void {
    this.doc = Automerge.merge(this.doc, other.doc)
    this.emit('remote')
  }

  applyIncomingChanges(changes: Uint8Array[]): void {
    if (changes.length === 0) return
    const [next] = Automerge.applyChanges(this.doc, changes)
    this.doc = next
    this.emit('remote')
  }

  // Swap in a doc produced by Automerge.receiveSyncMessage. Unlike
  // replaceFromBytes, this preserves our actor id implicitly (the returned doc
  // is a continuation of our existing doc with new changes merged in).
  adoptSyncedDoc(doc: Automerge.Doc<ScratchDoc>): void {
    this.doc = doc
    this.emit('remote')
  }

  changesSinceHeads(remoteHeads: Automerge.Heads): Uint8Array[] {
    if (remoteHeads.length === 0) return Automerge.getAllChanges(this.doc)
    try {
      return Automerge.getChanges(Automerge.view(this.doc, remoteHeads), this.doc)
    } catch {
      // Remote has heads we don't know. Caller should fall back to a snapshot.
      return Automerge.getAllChanges(this.doc)
    }
  }

  knowsHeads(remoteHeads: Automerge.Heads): boolean {
    if (remoteHeads.length === 0) return true
    const myHashes = new Set(this.getChanges().map((c) => c.hash))
    return remoteHeads.every((h) => myHashes.has(h))
  }

  // ——— Drawing ————————————————————————————————————————————————————————————

  startStroke(args: { color: string; width: number }): StrokeId {
    if (this.currentStroke) {
      throw new Error('stroke already in progress; call endStroke first')
    }
    const id = this.ids.newStrokeId()
    const stroke: Stroke = {
      id,
      peerId: this.peerId,
      color: args.color,
      width: args.width,
      transform: { ...IDENTITY_TRANSFORM },
      points: [],
      createdAt: this.clock.now(),
    }
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.startStroke), (d) => {
      d.strokes[id] = stroke
      d.strokeOrder.push(id)
    })
    this.currentStroke = id
    this.pushUndo({ kind: 'delete-stroke', strokeId: id })
    this.emit('local')
    return id
  }

  appendPoint(point: { x: number; y: number; pressure?: number }): void {
    if (!this.currentStroke) return
    const id = this.currentStroke
    const t = this.clock.now()
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.appendPoint), (d) => {
      d.strokes[id]?.points.push(makePoint(point.x, point.y, t, point.pressure))
    })
    this.emit('local')
  }

  // Batched variant: record many points in one Automerge change so a high-rate
  // pointermove stream doesn't generate one change per sample. Callers should
  // buffer in their own loop (e.g. requestAnimationFrame) and flush here.
  appendPoints(points: ReadonlyArray<{ x: number; y: number; pressure?: number }>): void {
    if (!this.currentStroke) return
    if (points.length === 0) return
    const id = this.currentStroke
    const t = this.clock.now()
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.appendPoint), (d) => {
      const stroke = d.strokes[id]
      if (!stroke) return
      for (const p of points) stroke.points.push(makePoint(p.x, p.y, t, p.pressure))
    })
    this.emit('local')
  }

  endStroke(): void {
    if (!this.currentStroke) return
    this.currentStroke = null
    this.emit('local')
  }

  eraseStroke(id: StrokeId): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    const snapshot = cloneStroke(stroke)
    const atIndex = this.doc.strokeOrder.indexOf(id)
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.eraseStroke), (d) => {
      delete d.strokes[id]
      const i = d.strokeOrder.indexOf(id)
      if (i >= 0) d.strokeOrder.splice(i, 1)
    })
    if (this.gesture?.kind === 'erase') {
      this.gesture.entries.push({ snapshot, atIndex })
    } else {
      this.pushUndo({ kind: 'restore-stroke', snapshot, atIndex })
    }
    if (this.selection === id) this.selection = null
    this.emit('local')
    return true
  }

  beginEraseGesture(): void {
    if (this.gesture?.kind === 'erase') return
    if (this.gesture) this.endGesture()
    this.gesture = { kind: 'erase', entries: [] }
  }

  // ——— Selection (client-local, not in doc) ———————————————————————————————

  selectStroke(id: StrokeId | null): void {
    if (id !== null && !this.doc.strokes[id]) return
    if (this.selection === id) return
    this.selection = id
    this.emit('local')
  }

  selected(): StrokeId | null {
    return this.selection
  }

  // ——— Shape mutation ——————————————————————————————————————————————————————

  setStrokeColor(id: StrokeId, color: string): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    const before = stroke.color
    if (before === color) return false
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.setColor), (d) => {
      const s = d.strokes[id]
      if (s) s.color = color
    })
    this.pushUndo({ kind: 'set-color', strokeId: id, before })
    this.emit('local')
    return true
  }

  setStrokeWidth(id: StrokeId, width: number): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    const before = stroke.width
    if (before === width) return false
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.setWidth), (d) => {
      const s = d.strokes[id]
      if (s) s.width = width
    })
    this.pushUndo({ kind: 'set-width', strokeId: id, before })
    this.emit('local')
    return true
  }

  translateStroke(id: StrokeId, dx: number, dy: number): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    this.ensureTransformGesture(id, stroke.transform)
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.translate), (d) => {
      const s = d.strokes[id]
      if (!s) return
      s.transform.x += dx
      s.transform.y += dy
    })
    this.emit('local')
    return true
  }

  resizeStroke(id: StrokeId, scale: number): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    this.ensureTransformGesture(id, stroke.transform)
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.resize), (d) => {
      const s = d.strokes[id]
      if (s) s.transform.scale = scale
    })
    this.emit('local')
    return true
  }

  rotateStroke(id: StrokeId, degrees: number): boolean {
    const stroke = this.doc.strokes[id]
    if (!stroke) return false
    this.ensureTransformGesture(id, stroke.transform)
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.rotate), (d) => {
      const s = d.strokes[id]
      if (s) s.transform.rotate = degrees
    })
    this.emit('local')
    return true
  }

  endGesture(): void {
    if (!this.gesture) return
    const g = this.gesture
    this.gesture = null
    if (g.kind === 'erase') {
      if (g.entries.length > 0) {
        this.pushUndo({ kind: 'restore-strokes', entries: g.entries })
      }
      return
    }
    const current = this.doc.strokes[g.strokeId]
    if (!current) return
    const noChange =
      current.transform.x === g.before.x &&
      current.transform.y === g.before.y &&
      current.transform.scale === g.before.scale &&
      current.transform.rotate === g.before.rotate
    if (noChange) return
    this.pushUndo({ kind: 'set-transform', strokeId: g.strokeId, before: g.before })
  }

  private ensureTransformGesture(id: StrokeId, currentTransform: Stroke['transform']): void {
    if (this.gesture?.kind === 'transform' && this.gesture.strokeId === id) return
    if (this.gesture) this.endGesture()
    this.gesture = {
      kind: 'transform',
      strokeId: id,
      before: { ...currentTransform },
      fields: new Set<GestureField>(['transform']),
    }
  }

  // ——— User ————————————————————————————————————————————————————————————————

  setUserName(name: string): void {
    const peerId = this.peerId
    const existing = this.doc.users[peerId]
    if (existing?.name === name) return
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.setUserName), (d) => {
      const cur = d.users[peerId]
      if (cur) cur.name = name
      else d.users[peerId] = { name, color: '#888888' } as UserInfo
    })
    this.emit('local')
  }

  setUserColor(color: string): void {
    const peerId = this.peerId
    const existing = this.doc.users[peerId]
    if (existing?.color === color) return
    this.doc = Automerge.change(this.doc, this.changeOpts(CHANGE_MESSAGES.setUserColor), (d) => {
      const cur = d.users[peerId]
      if (cur) cur.color = color
      else d.users[peerId] = { name: '', color } as UserInfo
    })
    this.emit('local')
  }

  userInfo(peerId: PeerId = this.peerId): UserInfo | undefined {
    return this.doc.users[peerId]
  }

  // Map an Automerge actor id back to the user info of the peer who owns
  // that actor. Used by the change log to render remote peers' names and
  // colours. Returns undefined when the actor doesn't match any peer in
  // doc.users (e.g. the peer never set a name/colour).
  userInfoForActor(actor: string): UserInfo | undefined {
    const peerId = this.peerIdForActor(actor)
    return peerId ? this.doc.users[peerId] : undefined
  }

  peerIdForActor(actor: string): PeerId | undefined {
    for (const peerId of Object.keys(this.doc.users)) {
      if (actorIdFor(peerId) === actor) return peerId
    }
    return undefined
  }

  // ——— History ————————————————————————————————————————————————————————————

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  undo(): boolean {
    this.endGesture()
    const op = this.undoStack.pop()
    if (!op) return false
    const inverse = this.applyInverse(op, CHANGE_MESSAGES.undo)
    if (inverse) this.redoStack.push(inverse)
    this.emit('local')
    return true
  }

  redo(): boolean {
    const op = this.redoStack.pop()
    if (!op) return false
    const inverse = this.applyInverse(op, CHANGE_MESSAGES.redo)
    if (inverse) this.undoStack.push(inverse)
    this.emit('local')
    return true
  }

  private applyInverse(op: InverseOp, message: string): InverseOp | null {
    switch (op.kind) {
      case 'delete-stroke': {
        const stroke = this.doc.strokes[op.strokeId]
        if (!stroke) return null
        const snapshot = cloneStroke(stroke)
        const atIndex = this.doc.strokeOrder.indexOf(op.strokeId)
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          delete d.strokes[op.strokeId]
          const i = d.strokeOrder.indexOf(op.strokeId)
          if (i >= 0) d.strokeOrder.splice(i, 1)
        })
        if (this.selection === op.strokeId) this.selection = null
        return { kind: 'restore-stroke', snapshot, atIndex }
      }
      case 'restore-stroke': {
        const { snapshot, atIndex } = op
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          d.strokes[snapshot.id] = cloneStroke(snapshot)
          const insertAt = atIndex >= 0 && atIndex <= d.strokeOrder.length
            ? atIndex
            : d.strokeOrder.length
          d.strokeOrder.splice(insertAt, 0, snapshot.id)
        })
        return { kind: 'delete-stroke', strokeId: snapshot.id }
      }
      case 'restore-strokes': {
        // Each entry's atIndex was captured at the moment that stroke was
        // deleted, with all previously-deleted strokes already gone. Undo by
        // re-inserting in reverse order of deletion: each insert restores the
        // list to its state immediately before that deletion.
        const reversed = [...op.entries].reverse()
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          for (const { snapshot, atIndex } of reversed) {
            d.strokes[snapshot.id] = cloneStroke(snapshot)
            const insertAt = atIndex >= 0 && atIndex <= d.strokeOrder.length
              ? atIndex
              : d.strokeOrder.length
            d.strokeOrder.splice(insertAt, 0, snapshot.id)
          }
        })
        return {
          kind: 'delete-strokes',
          strokeIds: op.entries.map((e) => e.snapshot.id),
        }
      }
      case 'delete-strokes': {
        const restored: Array<{ snapshot: Stroke; atIndex: number }> = []
        for (const id of op.strokeIds) {
          const stroke = this.doc.strokes[id]
          if (!stroke) continue
          restored.push({
            snapshot: cloneStroke(stroke),
            atIndex: this.doc.strokeOrder.indexOf(id),
          })
        }
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          for (const id of op.strokeIds) {
            delete d.strokes[id]
            const i = d.strokeOrder.indexOf(id)
            if (i >= 0) d.strokeOrder.splice(i, 1)
          }
        })
        for (const id of op.strokeIds) {
          if (this.selection === id) this.selection = null
        }
        return { kind: 'restore-strokes', entries: restored }
      }
      case 'set-color': {
        const stroke = this.doc.strokes[op.strokeId]
        if (!stroke) return null
        const current = stroke.color
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          const s = d.strokes[op.strokeId]
          if (s) s.color = op.before
        })
        return { kind: 'set-color', strokeId: op.strokeId, before: current }
      }
      case 'set-width': {
        const stroke = this.doc.strokes[op.strokeId]
        if (!stroke) return null
        const current = stroke.width
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          const s = d.strokes[op.strokeId]
          if (s) s.width = op.before
        })
        return { kind: 'set-width', strokeId: op.strokeId, before: current }
      }
      case 'set-transform': {
        const stroke = this.doc.strokes[op.strokeId]
        if (!stroke) return null
        const current = { ...stroke.transform }
        this.doc = Automerge.change(this.doc, this.changeOpts(message), (d) => {
          const s = d.strokes[op.strokeId]
          if (!s) return
          s.transform.x = op.before.x
          s.transform.y = op.before.y
          s.transform.scale = op.before.scale
          s.transform.rotate = op.before.rotate
        })
        return { kind: 'set-transform', strokeId: op.strokeId, before: current }
      }
    }
  }

  private pushUndo(op: InverseOp): void {
    this.undoStack.push(op)
    this.redoStack = []
  }

  private emit(source: 'local' | 'remote'): void {
    if (source === 'remote' && this.selection && !this.doc.strokes[this.selection]) {
      this.selection = null
    }
    for (const l of this.listeners) l({ source })
  }
}

// Only attach pressure when the caller actually provided a value. Writing
// `pressure: undefined` into Automerge would record an explicit undefined
// op; leaving the field out preserves the "absent" semantics that older
// stored points already have, so old and new docs encode the same way.
function makePoint(x: number, y: number, t: number, pressure: number | undefined): Point {
  return pressure === undefined ? { x, y, t } : { x, y, t, pressure }
}

function cloneStroke(s: Stroke): Stroke {
  return {
    id: s.id,
    peerId: s.peerId,
    color: s.color,
    width: s.width,
    transform: { ...s.transform },
    points: s.points.map((p) => ({ ...p })),
    createdAt: s.createdAt,
  }
}

function actorIdFor(peerId: PeerId): string {
  const bytes = new TextEncoder().encode(peerId)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  return (hex + 'a0a0a0a0a0a0a0a0a0a0a0a0').slice(0, 32)
}
