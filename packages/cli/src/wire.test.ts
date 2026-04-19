import { describe, expect, it } from 'vitest'
import { InMemoryStorage } from '@scratch/core'

describe('@scratch/cli wiring', () => {
  it('can import @scratch/core and instantiate an in-memory storage', async () => {
    const storage = new InMemoryStorage()
    await storage.save('d', new Uint8Array([1, 2, 3]))
    expect(await storage.load('d')).toEqual(new Uint8Array([1, 2, 3]))
  })
})
