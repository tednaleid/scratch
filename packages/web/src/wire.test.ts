import { describe, it, expect } from 'vitest'
import { PACKAGE_NAME } from '@scratch/core'

describe('@scratch/web wiring', () => {
  it('can import @scratch/core', () => {
    expect(PACKAGE_NAME).toBe('@scratch/core')
  })
})
