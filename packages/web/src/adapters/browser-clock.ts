import type { Clock } from '@scratch/core'

export const browserClock: Clock = { now: () => Date.now() }
