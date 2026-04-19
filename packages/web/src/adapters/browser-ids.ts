import type { IdGenerator } from '@scratch/core'

export class BrowserIdGenerator implements IdGenerator {
  newStrokeId(): string {
    return crypto.randomUUID()
  }
  newPeerId(): string {
    return crypto.randomUUID()
  }
}
