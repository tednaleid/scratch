import type { IdGenerator } from '../ports/ids.js'

export class SeededIdGenerator implements IdGenerator {
  private stroke = 0
  private peer = 0

  constructor(private prefix = 'test') {}

  newStrokeId(): string {
    this.stroke += 1
    return `${this.prefix}-stroke-${this.stroke}`
  }

  newPeerId(): string {
    this.peer += 1
    return `${this.prefix}-peer-${this.peer}`
  }
}
