#!/usr/bin/env -S bun run
// ABOUTME: Tear down anything we might have left running locally — relay on
// ABOUTME: :8787, vite dev servers on :5173..:5180, and the run-demo wrapper.
// ABOUTME: SIGTERM first, brief grace period, then SIGKILL stragglers.

const PORTS = [8787, 5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180]
const COMMAND_PATTERNS = ['scripts/run-demo.ts']
const GRACE_MS = 1000

async function captureLines(cmd: string[]): Promise<number[]> {
  const proc = Bun.spawn({ cmd, stdout: 'pipe', stderr: 'ignore' })
  const text = await new Response(proc.stdout).text()
  await proc.exited
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isFinite(n) && n > 0)
}

// `-sTCP:LISTEN` narrows to processes that are *listening* on the port, so we
// don't accidentally SIGTERM a browser tab that has an open client connection
// to localhost:5173. Bare `lsof -ti :PORT` would catch both.
const pidsOnPort = (port: number): Promise<number[]> =>
  captureLines(['lsof', '-tiTCP:' + port, '-sTCP:LISTEN'])

const pidsByPattern = (pattern: string): Promise<number[]> =>
  captureLines(['pgrep', '-f', pattern])

function signal(pid: number, sig: 'SIGTERM' | 'SIGKILL'): void {
  try {
    process.kill(pid, sig)
  } catch {
    // already gone
  }
}

async function main(): Promise<void> {
  const ownPid = process.pid
  const filterSelf = (pids: number[]): number[] => pids.filter((p) => p !== ownPid)

  type Target = { label: string; pids: number[] }
  const collect = async (): Promise<Target[]> => {
    const out: Target[] = []
    for (const port of PORTS) {
      const pids = filterSelf(await pidsOnPort(port))
      if (pids.length) out.push({ label: `:${port}`, pids })
    }
    for (const pattern of COMMAND_PATTERNS) {
      const pids = filterSelf(await pidsByPattern(pattern))
      if (pids.length) out.push({ label: `/${pattern}/`, pids })
    }
    return out
  }

  const initial = await collect()
  if (initial.length === 0) {
    console.log('[stop] nothing to do — no managed processes detected')
    return
  }

  for (const { label, pids } of initial) {
    console.log(`[stop] ${label} → SIGTERM ${pids.join(', ')}`)
    for (const pid of pids) signal(pid, 'SIGTERM')
  }

  await new Promise((r) => setTimeout(r, GRACE_MS))

  const stragglers = await collect()
  if (stragglers.length === 0) {
    console.log('[stop] all clean')
    return
  }
  for (const { label, pids } of stragglers) {
    console.log(`[stop] ${label} pid(s) ${pids.join(', ')} did not exit — SIGKILL`)
    for (const pid of pids) signal(pid, 'SIGKILL')
  }
}

main().catch((err) => {
  console.error('[stop] fatal:', err)
  process.exit(1)
})
