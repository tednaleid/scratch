import type { DocumentStorage } from '../ports/storage.js'

export class InMemoryStorage implements DocumentStorage {
  private store = new Map<string, Uint8Array>()

  async save(docId: string, bytes: Uint8Array): Promise<void> {
    this.store.set(docId, new Uint8Array(bytes))
  }

  async load(docId: string): Promise<Uint8Array | null> {
    const bytes = this.store.get(docId)
    return bytes ? new Uint8Array(bytes) : null
  }

  async list(): Promise<string[]> {
    return [...this.store.keys()]
  }
}
