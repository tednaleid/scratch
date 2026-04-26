#!/usr/bin/env -S bun run
// ABOUTME: Boots the relay (if not already running) and N Vite dev servers on
// ABOUTME: consecutive ports so each browser window is a separate origin with
// ABOUTME: independent peerId + IndexedDB. Opens each URL in the default browser
// ABOUTME: (macOS), pre-joined to a fixed demo room so drawings persist across
// ABOUTME: launches. Pass --fresh for a one-off random room. Ctrl-C tears down.

import { existsSync } from 'node:fs'
import type { Subprocess } from 'bun'
import {
  buildShareUrl,
  generateRoomCapability,
  type RoomCapability,
} from '../packages/core/src/index.ts'

const RELAY_PORT = 8787
const FIRST_VITE_PORT = 5173
const MAX_INSTANCES = 8
const READY_TIMEOUT_MS = 30_000
const POLL_INTERVAL_MS = 200

// The roomId is the relay's fanout identifier — knowing it lets an observer
// see encrypted frames flow but not decrypt them. We hardcode it so successive
// `just run-demo` launches re-land in the same room and reload prior drawings
// from IndexedDB (`room:${roomId}` is the per-origin storage key). The
// encryption key is the secret that unlocks the wire frames; it's regenerated
// per launch and has no business in source control. All N browsers opened by
// a single launch share that one freshly-generated key, so they can decrypt
// each other. A stale tab from a previous launch (with the previous launch's
// key) will silently fail to decrypt today's frames — close it and reopen.
// Pass --fresh to also generate a new roomId (a clean slate with no
// IndexedDB history; equivalent to clicking the **New** toolbar button).
const DEMO_ROOM_ID = '9ECZ5Kx49f99'

// One name per browser window opened by a single launch. The first browser
// is Alice, the second Bob, and so on. The name rides in the URL fragment
// (`&name=…`) and is applied in-memory by the web app for this session only —
// it does NOT overwrite a name the user may have previously persisted in
// localStorage.
const DEMO_NAMES = [
  'Alice', 'Bob', 'Carol', 'Dave',
  'Eve',   'Frank', 'Grace', 'Heidi',
] as const

type Child = { name: string; proc: Subprocess }

const children: Child[] = []
let tearingDown = false

function log(msg: string): void {
  console.error(`[demo] ${msg}`)
}

async function isPortListening(port: number): Promise<boolean> {
  try {
    await fetch(`http://localhost:${port}/`, {
      signal: AbortSignal.timeout(1000),
    })
    return true
  } catch (err) {
    // Bun reports refused connections as `ConnectionRefused`; Node uses
    // `ECONNREFUSED`. Either means nothing is listening on that port.
    const code = (err as { code?: string; cause?: { code?: string } }).code
      ?? (err as { cause?: { code?: string } }).cause?.code
    if (code === 'ConnectionRefused' || code === 'ECONNREFUSED') return false
    return true
  }
}

async function waitForPort(port: number, label: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (await isPortListening(port)) return
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }
  throw new Error(`${label} on :${port} did not become ready within ${READY_TIMEOUT_MS}ms`)
}

function spawn(name: string, cmd: string[], cwd?: string): Subprocess {
  const proc = Bun.spawn({
    cmd,
    cwd,
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  children.push({ name, proc })
  return proc
}

async function teardown(): Promise<void> {
  if (tearingDown) return
  tearingDown = true
  log(`tearing down ${children.length} child process(es)`)
  for (const { name, proc } of children) {
    try {
      proc.kill('SIGTERM')
      log(`  sent SIGTERM to ${name} (pid ${proc.pid})`)
    } catch {
      // ignore — already dead
    }
  }
  await Promise.all(
    children.map(({ proc }) => proc.exited.catch(() => undefined)),
  )
  log('all children exited')
}

function parseInstances(raw: string | undefined): number {
  if (!raw) return 2
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n) || n < 1) {
    throw new Error(`expected a positive integer for instance count, got ${JSON.stringify(raw)}`)
  }
  if (n > MAX_INSTANCES) {
    log(`warning: requested ${n} instances; capping at ${MAX_INSTANCES}`)
    return MAX_INSTANCES
  }
  return n
}

function parseArgs(argv: string[]): { instances: number; fresh: boolean; windows: boolean } {
  const positional: string[] = []
  let fresh = false
  let windows = false
  for (const arg of argv) {
    if (arg === '--fresh') fresh = true
    else if (arg === '--windows') windows = true
    else if (arg.startsWith('--')) throw new Error(`unknown flag: ${arg}`)
    else positional.push(arg)
  }
  return { instances: parseInstances(positional[0]), fresh, windows }
}

// Build the `open` argv for a single URL. With --windows, prefer browsers
// that support a per-launch new-window flag (Firefox, Chrome). Auto-detects
// based on /Applications presence; falls back to plain `open` otherwise.
// Note: `-na <browser>` overrides the system default browser, so on a
// machine with both Firefox and Chrome installed we'll always pick Firefox
// for the demo even if Chrome is the user's daily driver. That's a
// deliberate trade-off — predictable demo experience over default-respect.
function openCommand(url: string, windows: boolean): string[] {
  if (!windows) return ['open', url]
  if (existsSync('/Applications/Firefox.app')) {
    return ['open', '-na', 'Firefox', '--args', '-new-window', url]
  }
  if (existsSync('/Applications/Google Chrome.app')) {
    return ['open', '-na', 'Google Chrome', '--args', '--new-window', url]
  }
  log('--windows requested but neither Firefox nor Chrome is installed; using default browser (likely tabs)')
  return ['open', url]
}

function resolveCapability(fresh: boolean): RoomCapability {
  // generateRoomCapability() rolls roomId + 32-byte AES-GCM key together. For
  // the default (stable) path we keep the hardcoded roomId and replace just
  // the key with a freshly-generated one — that's what gives us "persistence
  // across launches via IndexedDB" while keeping the secret out of source.
  // --fresh discards the stable roomId too, for a clean slate.
  const generated = generateRoomCapability()
  return fresh ? generated : { roomId: DEMO_ROOM_ID, keyBytes: generated.keyBytes }
}

async function main(): Promise<void> {
  const { instances, fresh, windows } = parseArgs(process.argv.slice(2))
  log(`launching ${instances} browser instance(s)${fresh ? ' (fresh room)' : ''}${windows ? ' (new windows)' : ''}`)

  process.on('SIGINT', () => { void teardown().then(() => process.exit(130)) })
  process.on('SIGTERM', () => { void teardown().then(() => process.exit(143)) })

  if (await isPortListening(RELAY_PORT)) {
    log(`relay already listening on :${RELAY_PORT} — reusing it`)
  } else {
    log(`relay not detected — starting one on :${RELAY_PORT}`)
    // Spawn the relay's entry script directly so the spawned PID *is* the
    // relay process. Going through `bun run --filter @scratch/relay dev`
    // creates a wrapper-then-grandchild tree where SIGTERM only hits the
    // wrapper and leaves the relay orphaned on :8787.
    spawn('relay', ['bun', 'run', 'packages/relay/src/server.ts'])
    await waitForPort(RELAY_PORT, 'relay')
    log(`relay ready on :${RELAY_PORT}`)
  }

  const ports: number[] = []
  for (let i = 0; i < instances; i += 1) {
    const port = FIRST_VITE_PORT + i
    ports.push(port)
    log(`spawning vite on :${port}`)
    spawn(
      `vite-${port}`,
      ['bunx', 'vite', '--port', String(port), '--strictPort'],
      'packages/web',
    )
  }

  await Promise.all(ports.map((p) => waitForPort(p, `vite`)))
  log(`all ${instances} vite server(s) ready: ${ports.map((p) => `:${p}`).join(', ')}`)

  const cap = resolveCapability(fresh)
  log(`demo room: ${cap.roomId}${fresh ? ' (fresh roomId)' : ' (stable roomId, drawings persist)'}`)
  log(`encryption key generated for this launch — old tabs can't decrypt today's frames`)
  // The roomId+key portion of the fragment is shared across all browsers in
  // this launch; only the host:port and the per-window `name=` differ. Print
  // a "no-name" representative URL for copying into `just listen` etc.
  log(`share URL: ${buildShareUrl(`http://localhost:${ports[0]!}/`, cap)}`)

  // `open` returns to the shell as soon as it's handed off to LaunchServices,
  // so back-to-back calls can race against a cold-starting browser (Firefox
  // in particular will sometimes drop the second URL while it's still
  // booting). A short delay between opens lets the first window settle.
  const OPEN_GAP_MS = 600
  for (const [i, port] of ports.entries()) {
    const name = DEMO_NAMES[i % DEMO_NAMES.length]!
    const url = `${buildShareUrl(`http://localhost:${port}/`, cap)}&name=${encodeURIComponent(name)}`
    log(`opening ${name.padEnd(5)} → ${url}`)
    Bun.spawn({ cmd: openCommand(url, windows), stdout: 'inherit', stderr: 'inherit' })
    if (i < ports.length - 1) {
      await new Promise((r) => setTimeout(r, OPEN_GAP_MS))
    }
  }

  log('demo running. Ctrl-C to tear everything down.')

  // Keep the process alive until a signal handler exits it. Watching child
  // exits would let us bail early if vite crashes, but for a manual demo a
  // simple wait-forever is fine.
  await new Promise<void>(() => undefined)
}

main().catch(async (err) => {
  console.error(`[demo] fatal:`, err)
  await teardown()
  process.exit(1)
})
