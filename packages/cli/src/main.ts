import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { WebSocket as WsClient } from 'ws'
import { FileStorage } from './adapters/file-storage.js'
import { NodeIdGenerator } from './ids.js'
import { NdjsonOut } from './output.js'
import { dispatch, type JoinResult } from './commands.js'
import { openSession } from './session.js'
import {
  EncryptedWebSocketTransport,
  InMemoryStorage,
  parseShareUrl,
  SyncEngine,
  WebCryptoProvider,
  type WebSocketLike,
} from '@scratch/core'

const RELAY_URL = process.env.SCRATCH_RELAY_URL ?? 'ws://localhost:8787'

type Args = {
  docId: string
  dir: string | null
  memory: boolean
  peerId: string
  verbose: boolean
  join: string | null
}

function parseArgs(argv: string[]): Args {
  let docId = 'solo'
  let dir: string | null = null
  let memory = false
  let peerId = ''
  let verbose = false
  let join: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    switch (a) {
      case '--doc': docId = argv[++i] ?? docId; break
      case '--dir': dir = argv[++i] ?? null; break
      case '--memory': memory = true; break
      case '--peer': peerId = argv[++i] ?? ''; break
      case '--verbose': verbose = true; break
      case '--join': join = argv[++i] ?? null; break
      case '--help':
      case '-h':
        printHelp()
        process.exit(0)
    }
  }
  return { docId, dir, memory, peerId, verbose, join }
}

function printHelp(): void {
  console.error(`scratch-cli — local-only driver for the @scratch/core Editor

Usage:
  bun run src/main.ts [--doc <id>] [--dir <path>] [--memory] [--peer <id>] [--verbose]

Flags:
  --doc <id>     Document identifier (default: "solo")
  --dir <path>   Directory for file-backed storage (default: ~/.scratch/docs)
  --memory       Use in-memory storage (no persistence). Overrides --dir.
  --peer <id>    Peer id (default: random UUID). Keeps identity stable across runs.
  --verbose      Emit one {t:"change"} event per Automerge change as it happens.
  --join <url>   Auto-join the room at <url> after startup. Equivalent to
                 typing 'join <url>' on stdin. Useful with --verbose for a
                 read-only observer (see 'just listen').

Commands on stdin (one per line):
  set-name <name>          | set-color <hex>
  stroke-start <color> <w> | stroke-point <x> <y> | stroke-end
  select <id|-|none>       | gesture-end
  recolor <id> <hex>       | width <id> <n>
  translate <id> <dx> <dy> | resize <id> <scale> | rotate <id> <deg>
  erase <id>               | undo | redo
  snapshot                 | heads | changes [n] | save | quit
`)
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const out = new NdjsonOut(process.stdout)

  const storage = args.memory
    ? new InMemoryStorage()
    : await (async () => {
        const dir = args.dir ?? join(homedir(), '.scratch', 'docs')
        await mkdir(dir, { recursive: true })
        return new FileStorage(dir)
      })()

  const peerId = args.peerId || randomUUID()
  const session = await openSession({
    peerId,
    docId: args.docId,
    storage,
    ids: new NodeIdGenerator(),
  })

  if (args.verbose) {
    let lastSeen = session.editor.getChanges().length
    session.editor.onChange(() => {
      const all = session.editor.getChanges()
      for (let i = lastSeen; i < all.length; i++) {
        const c = all[i]!
        out.emit({
          t: 'change',
          seq: c.seq,
          actor: c.actor,
          time: c.time,
          message: c.message,
          ops: c.ops.length,
          hash: c.hash,
        })
      }
      lastSeen = all.length
    })
  }

  out.emit({
    t: 'ready',
    peerId,
    docId: args.docId,
    storage: args.memory ? 'memory' : 'file',
    heads: session.editor.getHeads(),
    strokes: Object.keys(session.editor.snapshot().strokes).length,
  })

  const room: { engine: SyncEngine | null } = { engine: null }
  const connectRoom = async (url: string): Promise<JoinResult> => {
    const cap = parseShareUrl(url)
    if (!cap) return { ok: false, msg: 'invalid share URL' }
    try {
      const cryptoP = new WebCryptoProvider()
      const keyHandle = await cryptoP.importKey(cap.keyBytes)
      const transport = new EncryptedWebSocketTransport({
        serverUrl: RELAY_URL,
        roomId: cap.roomId,
        keyHandle,
        crypto: cryptoP,
        webSocketFactory: (u) => {
          const ws = new WsClient(u) as unknown as WebSocketLike
          ;(ws as { binaryType?: unknown }).binaryType = 'arraybuffer'
          return ws
        },
      })
      const engine = new SyncEngine({
        editor: session.editor,
        transport,
        roomId: cap.roomId,
      })
      await engine.start()
      room.engine = engine
      return { ok: true, roomId: cap.roomId, peerId, url }
    } catch (err) {
      return { ok: false, msg: (err as Error).message }
    }
  }

  let quitting = false
  const ctx = {
    editor: session.editor,
    out,
    save: session.save,
    onQuit: () => { quitting = true },
    connectRoom,
    isInRoom: () => room.engine !== null,
  }

  if (args.join) {
    await dispatch(`join ${args.join}`, ctx)
  }

  const rl = createInterface({ input: process.stdin })
  for await (const line of rl) {
    if (quitting) break
    await dispatch(line, ctx)
    if (quitting) break
  }

  if (room.engine) await room.engine.stop()
  await session.save()
}

main().catch((err) => {
  console.error('scratch-cli fatal:', err)
  process.exit(1)
})
