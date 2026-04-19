export const RELAY_NAME = '@scratch/relay'

// Phase 3 replaces this with the full content-blind room relay.
// For Phase 0 we export a marker and leave the server entry point
// as a no-op so the package builds and tests can wire against it.
export function stubRelay(): string {
  return 'relay-not-started'
}

if (import.meta.main) {
  console.log('Scratch relay placeholder — Phase 3 implements the real server.')
}
