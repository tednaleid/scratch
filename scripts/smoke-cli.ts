#!/usr/bin/env -S bun run
// ABOUTME: End-to-end smoke test for `cli join`. Boots a real relay on an ephemeral
// ABOUTME: port, spawns two CLI subprocesses, has them join the same room, and
// ABOUTME: asserts a stroke drawn by one shows up as remote change events on the other.

import type { Subprocess } from 'bun'
import { startRelay } from '../packages/relay/src/server.ts'
import { buildShareUrl, generateRoomCapability } from '../packages/core/src/index.ts'

type Event = { t: string; [k: string]: unknown }

class CliPeer {
  readonly events: Event[] = []
  private readonly waiters: Array<{
    predicate: (e: Event) => boolean
    resolve: (e: Event) => void
    timer: ReturnType<typeof setTimeout>
  }> = []

  constructor(readonly name: string, readonly proc: Subprocess) {
    void this.consume()
  }

  private async consume(): Promise<void> {
    const stdout = this.proc.stdout
    if (!stdout || typeof stdout === 'number') return
    const reader = (stdout as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        try {
          const e = JSON.parse(line) as Event
          this.events.push(e)
          this.notify(e)
        } catch {
          console.error(`[${this.name}] non-json: ${line}`)
        }
      }
    }
  }

  private notify(e: Event): void {
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i]!
      if (w.predicate(e)) {
        clearTimeout(w.timer)
        w.resolve(e)
        this.waiters.splice(i, 1)
      }
    }
  }

  send(line: string): void {
    const stdin = this.proc.stdin
    if (!stdin || typeof stdin === 'number') throw new Error('no stdin')
    ;(stdin as { write: (s: string) => number; flush?: () => void }).write(`${line}\n`)
    ;(stdin as { flush?: () => void }).flush?.()
  }

  waitFor(
    predicate: (e: Event) => boolean,
    timeoutMs = 5000,
    label = 'event',
  ): Promise<Event> {
    for (const e of this.events) {
      if (predicate(e)) return Promise.resolve(e)
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`[${this.name}] timed out waiting for ${label}`)),
        timeoutMs,
      )
      this.waiters.push({ predicate, resolve, timer })
    })
  }

  waitForCount(
    predicate: (e: Event) => boolean,
    target: number,
    timeoutMs = 5000,
    label = 'events',
  ): Promise<void> {
    const have = this.events.filter(predicate).length
    if (have >= target) return Promise.resolve()
    let count = have
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `[${this.name}] timed out waiting for ${target} ${label} (got ${count})`,
            ),
          ),
        timeoutMs,
      )
      const counting = (e: Event): boolean => {
        if (!predicate(e)) return false
        count += 1
        if (count >= target) {
          clearTimeout(timer)
          resolve()
          return true
        }
        return false
      }
      this.waiters.push({ predicate: counting, resolve: () => undefined, timer })
    })
  }

  async stop(): Promise<void> {
    try {
      const stdin = this.proc.stdin
      ;(stdin as { end?: () => void } | undefined)?.end?.()
    } catch {
      // ignore
    }
    await this.proc.exited
  }
}

async function run(): Promise<void> {
  const relay = await startRelay({ port: 0, host: '127.0.0.1' })
  console.log(`[smoke] relay on ${relay.url}`)

  const cap = generateRoomCapability()
  const url = buildShareUrl('https://example.com/', cap)
  console.log(`[smoke] share url ${url}`)

  const env = { ...process.env, SCRATCH_RELAY_URL: relay.url }
  const spawnCli = (peer: string): Subprocess =>
    Bun.spawn({
      cmd: ['bun', 'run', 'packages/cli/src/main.ts', '--memory', '--verbose', '--peer', peer],
      env,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    })

  const alice = new CliPeer('alice', spawnCli('alice'))
  const bob = new CliPeer('bob', spawnCli('bob'))

  let pass = false
  try {
    await Promise.all([
      alice.waitFor((e) => e.t === 'ready', 5000, 'ready'),
      bob.waitFor((e) => e.t === 'ready', 5000, 'ready'),
    ])
    console.log('[smoke] both peers ready')

    alice.send(`join ${url}`)
    bob.send(`join ${url}`)

    await Promise.all([
      alice.waitFor((e) => e.t === 'joined', 5000, 'joined'),
      bob.waitFor((e) => e.t === 'joined', 5000, 'joined'),
    ])
    console.log('[smoke] both peers joined')

    // brief settle for the sync-request/response handshake
    await new Promise((r) => setTimeout(r, 200))

    alice.send('stroke-start #ff0000 3')
    alice.send('stroke-point 10 10')
    alice.send('stroke-point 20 20')
    alice.send('stroke-end')

    // alice produces 3 changes: start-stroke + 2 append-point. (endStroke
    // doesn't make an Automerge change — it just clears in-memory state.)
    const remoteChange = (msg: string) => (e: Event) =>
      e.t === 'change' && e.actor !== 'bob' && e.message === msg
    await bob.waitFor(remoteChange('start-stroke'), 5000, 'remote start-stroke')
    await bob.waitForCount(remoteChange('append-point'), 2, 5000, 'remote append-points')
    console.log(`[smoke] bob saw alice's stroke (start + 2 points)`)

    pass = true
  } catch (err) {
    console.error('[smoke] FAIL:', (err as Error).message)
  } finally {
    try { alice.send('quit') } catch { /* ignore */ }
    try { bob.send('quit') } catch { /* ignore */ }
    await Promise.all([alice.stop(), bob.stop()]).catch(() => undefined)
    await relay.stop().catch(() => undefined)
  }

  if (pass) {
    console.log('\n[smoke] PASS')
    process.exit(0)
  } else {
    console.log('\n[smoke] FAIL')
    process.exit(1)
  }
}

run().catch((err) => {
  console.error('[smoke] uncaught:', err)
  process.exit(1)
})
