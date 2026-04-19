import type { Clock } from '../ports/clock.js'

export class FakeClock implements Clock {
  constructor(private current = 0) {}

  now(): number {
    return this.current
  }

  advance(ms: number): void {
    this.current += ms
  }

  set(ms: number): void {
    this.current = ms
  }
}
