import { describe, it, expect } from 'vitest'
import { CLI_NAME, greet } from './main.js'

describe('@scratch/cli wiring', () => {
  it('exports its name', () => {
    expect(CLI_NAME).toBe('@scratch/cli')
  })

  it('greets with both package names', () => {
    expect(greet()).toBe('@scratch/cli wired to @scratch/core')
  })
})
