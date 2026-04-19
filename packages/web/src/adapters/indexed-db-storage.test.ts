import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { IndexedDBStorage } from './indexed-db-storage.js'

describe('IndexedDBStorage', () => {
  beforeEach(() => {
    // Fresh fake indexedDB for each test to avoid cross-test state bleed.
    globalThis.indexedDB = new IDBFactory()
  })

  it('round-trips bytes by docId', async () => {
    const storage = new IndexedDBStorage()
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    await storage.save('doc-1', bytes)
    const loaded = await storage.load('doc-1')
    expect(loaded).toEqual(bytes)
  })

  it('returns null for an unknown docId', async () => {
    const storage = new IndexedDBStorage()
    expect(await storage.load('missing')).toBeNull()
  })

  it('overwrites an existing entry on subsequent save', async () => {
    const storage = new IndexedDBStorage()
    await storage.save('d', new Uint8Array([1]))
    await storage.save('d', new Uint8Array([2, 3]))
    expect(await storage.load('d')).toEqual(new Uint8Array([2, 3]))
  })

  it('list() returns every saved docId', async () => {
    const storage = new IndexedDBStorage()
    await storage.save('a', new Uint8Array([1]))
    await storage.save('b', new Uint8Array([2]))
    const keys = await storage.list()
    expect(keys.sort()).toEqual(['a', 'b'])
  })
})
