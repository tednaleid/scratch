import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket as WsClient } from 'ws'
import { startRelay } from './server.js'

type Relay = Awaited<ReturnType<typeof startRelay>>

function openClient(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => resolve(ws)
    ws.onerror = (e) => reject(e)
  })
}

function nextFrame(ws: WebSocket, timeoutMs = 1500): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    const onMsg = (ev: MessageEvent) => {
      clearTimeout(timer)
      ws.removeEventListener('message', onMsg)
      const data = ev.data as ArrayBuffer
      resolve(new Uint8Array(data))
    }
    ws.addEventListener('message', onMsg)
  })
}

function closedPromise(ws: WebSocket): Promise<{ code: number }> {
  return new Promise((resolve) => {
    ws.onclose = (ev) => resolve({ code: ev.code })
  })
}

describe('relay server', () => {
  let relay: Relay

  beforeEach(async () => {
    relay = await startRelay({ port: 0, host: '127.0.0.1' })
  })

  afterEach(async () => {
    await relay.stop()
  })

  it('forwards binary frames between peers in the same room', async () => {
    const room = 'testroomABCD'
    const a = await openClient(`${relay.url}/${room}`)
    const b = await openClient(`${relay.url}/${room}`)
    const seen = nextFrame(b)
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    a.send(payload)
    expect(await seen).toEqual(payload)
    a.close()
    b.close()
  })

  it('does not echo frames back to the sender', async () => {
    const a = await openClient(`${relay.url}/echo-test-xx`)
    let echoed = false
    a.onmessage = () => { echoed = true }
    a.send(new Uint8Array([1, 2, 3]))
    await new Promise((r) => setTimeout(r, 50))
    expect(echoed).toBe(false)
    a.close()
  })

  it('fans out to multiple peers but not the sender', async () => {
    const room = 'fanoutroom123'
    const a = await openClient(`${relay.url}/${room}`)
    const b = await openClient(`${relay.url}/${room}`)
    const c = await openClient(`${relay.url}/${room}`)
    const sawB = nextFrame(b)
    const sawC = nextFrame(c)
    const payload = new Uint8Array([0xaa, 0xbb])
    a.send(payload)
    expect(await sawB).toEqual(payload)
    expect(await sawC).toEqual(payload)
    a.close(); b.close(); c.close()
  })

  it('rejects websocket upgrades with malformed room ids', async () => {
    await new Promise<void>((resolve, reject) => {
      const ws = new WsClient(`${relay.url}/short`)
      const timer = setTimeout(() => reject(new Error('timeout')), 1500)
      ws.on('error', () => { clearTimeout(timer); resolve() })
      ws.on('open', () => { clearTimeout(timer); reject(new Error('unexpectedly opened')) })
    })
  })

  it('rejects room joins past maxRoomSize', async () => {
    const tiny = await startRelay({ port: 0, host: '127.0.0.1', maxRoomSize: 1 })
    try {
      const a = await openClient(`${tiny.url}/tinyroom12`)
      const b = new WebSocket(`${tiny.url}/tinyroom12`)
      b.binaryType = 'arraybuffer'
      const closed = closedPromise(b)
      const { code } = await closed
      expect(code).toBe(1008)
      a.close()
    } finally {
      await tiny.stop()
    }
  })

  it('rejects oversized messages', async () => {
    const small = await startRelay({ port: 0, host: '127.0.0.1', maxMessageBytes: 64 })
    try {
      const a = await openClient(`${small.url}/sizedroom1`)
      a.onerror = () => {}
      const closed = closedPromise(a)
      a.send(new Uint8Array(128))
      const { code } = await closed
      // ws closes with 1009 'message too big' (server-initiated)
      expect([1009, 1006]).toContain(code)
    } finally {
      await small.stop()
    }
  })

  it('tracks roomCount / peerCountFor correctly', async () => {
    expect(relay.roomCount()).toBe(0)
    const a = await openClient(`${relay.url}/countroom12`)
    await new Promise((r) => setTimeout(r, 20))
    expect(relay.roomCount()).toBe(1)
    expect(relay.peerCountFor('countroom12')).toBe(1)
    a.close()
    await new Promise((r) => setTimeout(r, 50))
    expect(relay.roomCount()).toBe(0)
  })
})
