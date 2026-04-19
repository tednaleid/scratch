import { describe, it, expect } from 'vitest'
import { RELAY_NAME, stubRelay } from './server.js'

describe('@scratch/relay wiring', () => {
  it('exports its name', () => {
    expect(RELAY_NAME).toBe('@scratch/relay')
  })

  it('stub relay reports not-started', () => {
    expect(stubRelay()).toBe('relay-not-started')
  })
})
