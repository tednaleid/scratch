import { randomUUID } from 'node:crypto'
import type { IdGenerator } from '@scratch/core'

export class NodeIdGenerator implements IdGenerator {
  newStrokeId(): string {
    return randomUUID()
  }
  newPeerId(): string {
    return randomUUID()
  }
}
