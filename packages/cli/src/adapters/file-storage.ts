import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DocumentStorage } from '@scratch/core'

export class FileStorage implements DocumentStorage {
  constructor(private readonly dir: string) {}

  private async ensure(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
  }

  async save(docId: string, bytes: Uint8Array): Promise<void> {
    if (!isSafeId(docId)) throw new Error(`invalid docId: ${docId}`)
    await this.ensure()
    await writeFile(join(this.dir, `${docId}.automerge`), bytes)
  }

  async load(docId: string): Promise<Uint8Array | null> {
    if (!isSafeId(docId)) throw new Error(`invalid docId: ${docId}`)
    try {
      const buf = await readFile(join(this.dir, `${docId}.automerge`))
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async list(): Promise<string[]> {
    try {
      const entries = await readdir(this.dir)
      return entries
        .filter((name) => name.endsWith('.automerge'))
        .map((name) => name.slice(0, -'.automerge'.length))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
  }
}

function isSafeId(docId: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(docId) && docId.length <= 64
}
