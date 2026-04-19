import { describe, it, expect } from 'vitest'
import { PACKAGE_NAME } from './index.js'
import { InMemoryStorage } from './testing/in-memory-storage.js'
import { createInMemoryTransportPair } from './testing/in-memory-transport.js'
import { FakeCryptoProvider } from './testing/fake-crypto.js'
import { FakeClock } from './testing/fake-clock.js'
import { SeededIdGenerator } from './testing/seeded-ids.js'

describe('@scratch/core wiring', () => {
  it('exports its package name', () => {
    expect(PACKAGE_NAME).toBe('@scratch/core')
  })

  it('has an in-memory storage adapter that round-trips bytes', async () => {
    const storage = new InMemoryStorage()
    const input = new Uint8Array([1, 2, 3, 4])
    await storage.save('doc-1', input)
    const out = await storage.load('doc-1')
    expect(out).toEqual(input)
  })

  it('has an in-memory transport pair that delivers frames', async () => {
    const [a, b] = createInMemoryTransportPair()
    const received: Uint8Array[] = []
    await a.connect('room-x', { onFrame: (f) => { received.push(f) }, onState: () => {} })
    await b.connect('room-x', { onFrame: () => {}, onState: () => {} })
    await b.send(new Uint8Array([42]))
    await new Promise((r) => queueMicrotask(() => r(undefined)))
    expect(received).toEqual([new Uint8Array([42])])
  })

  it('has fake crypto, clock, and id generators', async () => {
    const crypto = new FakeCryptoProvider()
    const { handle, rawBytes } = await crypto.generateKey()
    expect(rawBytes).toHaveLength(32)
    const ct = await crypto.encrypt(handle, new Uint8Array(12), new Uint8Array([1, 2, 3]))
    const pt = await crypto.decrypt(handle, new Uint8Array(12), ct)
    expect(pt).toEqual(new Uint8Array([1, 2, 3]))

    const clock = new FakeClock(100)
    clock.advance(50)
    expect(clock.now()).toBe(150)

    const ids = new SeededIdGenerator('t')
    expect(ids.newStrokeId()).toBe('t-stroke-1')
    expect(ids.newPeerId()).toBe('t-peer-1')
  })
})
