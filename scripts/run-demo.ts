#!/usr/bin/env -S bun run
// ABOUTME: Boots the relay (if not already running) and N Vite dev servers on
// ABOUTME: consecutive ports so each browser window is a separate origin with
// ABOUTME: independent peerId + IndexedDB. Opens each URL in the default browser
// ABOUTME: (macOS). Ctrl-C tears down every child started here.

import type { Subprocess } from 'bun'

const RELAY_PORT = 8787
const FIRST_VITE_PORT = 5173
const MAX_INSTANCES = 8
const READY_TIMEOUT_MS = 30_000
const POLL_INTERVAL_MS = 200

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

async function main(): Promise<void> {
  const instances = parseInstances(process.argv[2])
  log(`launching ${instances} browser instance(s)`)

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

  for (const port of ports) {
    const url = `http://localhost:${port}/`
    log(`opening ${url}`)
    Bun.spawn({ cmd: ['open', url], stdout: 'inherit', stderr: 'inherit' })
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
