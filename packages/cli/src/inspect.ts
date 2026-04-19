// ABOUTME: Reads a .scratch file (Automerge.save bytes) and prints diagnostic
// ABOUTME: NDJSON: heads, strokes summary, decoded change history. No network.
import { readFileSync } from 'node:fs'
import * as Automerge from '@automerge/automerge'
import type { ScratchDoc } from '@scratch/core'
import { NdjsonOut } from './output.js'

function main(argv: string[]): void {
  const out = new NdjsonOut(process.stdout)
  const path = argv[2]
  if (!path) {
    out.error('inspect', 'usage: inspect <file.scratch>')
    process.exit(2)
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(readFileSync(path))
  } catch (err) {
    out.error('inspect', `read failed: ${(err as Error).message}`, { path })
    process.exit(1)
  }

  let doc: Automerge.Doc<ScratchDoc>
  try {
    doc = Automerge.load<ScratchDoc>(bytes)
  } catch (err) {
    out.error('inspect', `load failed: ${(err as Error).message}`, { path })
    process.exit(1)
  }

  const heads = Automerge.getHeads(doc)
  const rawChanges = Automerge.getAllChanges(doc)
  const strokes = doc.strokes ?? {}
  const strokeOrder = doc.strokeOrder ?? []
  const users = doc.users ?? {}

  out.emit({
    t: 'file',
    path,
    bytes: bytes.byteLength,
  })
  out.emit({
    t: 'summary',
    heads,
    changes: rawChanges.length,
    strokes: Object.keys(strokes).length,
    strokeOrder,
    users: Object.entries(users).map(([peerId, info]) => ({
      peerId,
      name: info.name,
      color: info.color,
    })),
    title: doc.meta?.title ?? '',
  })

  for (let i = 0; i < rawChanges.length; i++) {
    const c = Automerge.decodeChange(rawChanges[i]!)
    out.emit({
      t: 'change',
      seq: c.seq,
      actor: c.actor,
      time: c.time,
      message: c.message,
      ops: c.ops.length,
      hash: c.hash,
      deps: c.deps,
    })
  }
}

main(process.argv)
