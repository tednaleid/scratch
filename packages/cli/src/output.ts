import type { Writable } from 'node:stream'

export class NdjsonOut {
  constructor(private readonly stream: Writable) {}

  emit(event: Record<string, unknown>): void {
    this.stream.write(`${JSON.stringify(event)}\n`)
  }

  ok(cmd: string, extra: Record<string, unknown> = {}): void {
    this.emit({ t: 'ok', cmd, ...extra })
  }

  error(cmd: string, msg: string, extra: Record<string, unknown> = {}): void {
    this.emit({ t: 'error', cmd, msg, ...extra })
  }
}
