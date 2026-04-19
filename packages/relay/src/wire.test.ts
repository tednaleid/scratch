import { describe, expect, it } from 'vitest'
import { RELAY_NAME, startRelay } from './server.js'

describe('@scratch/relay wiring', () => {
  it('exports its name', () => {
    expect(RELAY_NAME).toBe('@scratch/relay')
  })

  it('startRelay binds to an ephemeral port and stops cleanly', async () => {
    const r = await startRelay({ port: 0, host: '127.0.0.1' })
    expect(r.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/)
    await r.stop()
  })
})
