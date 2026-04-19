import type { DocumentStorage } from '@scratch/core'

const DEFAULT_DB = 'scratch-docs'
const DEFAULT_STORE = 'docs'

export class IndexedDBStorage implements DocumentStorage {
  private dbPromise: Promise<IDBDatabase>

  constructor(
    private dbName = DEFAULT_DB,
    private storeName = DEFAULT_STORE,
  ) {
    this.dbPromise = this.openDb()
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  async save(docId: string, bytes: Uint8Array): Promise<void> {
    const db = await this.dbPromise
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite')
      tx.objectStore(this.storeName).put(bytes, docId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async load(docId: string): Promise<Uint8Array | null> {
    const db = await this.dbPromise
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly')
      const req = tx.objectStore(this.storeName).get(docId)
      req.onsuccess = () => {
        const value = req.result
        if (!value) resolve(null)
        else if (value instanceof Uint8Array) resolve(value)
        else resolve(new Uint8Array(value))
      }
      req.onerror = () => reject(req.error)
    })
  }

  async list(): Promise<string[]> {
    const db = await this.dbPromise
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly')
      const req = tx.objectStore(this.storeName).getAllKeys()
      req.onsuccess = () => resolve(req.result.map((k) => String(k)))
      req.onerror = () => reject(req.error)
    })
  }
}
