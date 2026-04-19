import { describe, expect, it } from 'vitest'
import type { PresenceMessage } from '@scratch/core'
import { WebSocketPresence } from './web-socket-presence.js'

class FakeTransport {
  sent: Uint8Array[] = []
  async sendPresence(plaintext: Uint8Array): Promise<void> {
    this.sent.push(plaintext)
  }
}

describe('WebSocketPresence', () => {
  it('round-trips a PresenceMessage through broadcast and handleFrame', () => {
    const transport = new FakeTransport()
    const presence = new WebSocketPresence()
    presence.setTransport(transport)

    const received: PresenceMessage[] = []
    presence.subscribe({ onPresence: (m) => received.push(m) })

    const msg: PresenceMessage = {
      peerId: 'alice',
      name: 'Alice',
      color: '#aa00aa',
      cursor: { x: 100, y: 200 },
    }
    presence.broadcast(msg)

    expect(transport.sent).toHaveLength(1)
    presence.handleFrame(transport.sent[0]!)

    expect(received).toEqual([msg])
  })

  it('unsubscribe stops the listener from firing', () => {
    const presence = new WebSocketPresence()
    const received: PresenceMessage[] = []
    const unsubscribe = presence.subscribe({ onPresence: (m) => received.push(m) })
    unsubscribe()

    const bytes = new TextEncoder().encode(JSON.stringify({ peerId: 'bob' }))
    presence.handleFrame(bytes)

    expect(received).toEqual([])
  })

  it('drops malformed JSON frames without throwing', () => {
    const presence = new WebSocketPresence()
    const received: PresenceMessage[] = []
    presence.subscribe({ onPresence: (m) => received.push(m) })

    presence.handleFrame(new TextEncoder().encode('not json'))
    expect(received).toEqual([])
  })

  it('broadcast before setTransport silently drops the message', () => {
    const presence = new WebSocketPresence()
    expect(() =>
      presence.broadcast({ peerId: 'alice', cursor: { x: 0, y: 0 } }),
    ).not.toThrow()
  })
})
