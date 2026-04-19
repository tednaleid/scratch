export const PACKAGE_NAME = '@scratch/core'

export * from './document/schema.js'
export { Editor } from './editor/editor.js'
export type {
  EditorOptions,
  EditorListener,
  EditorChangeEvent,
} from './editor/editor.js'
export {
  pointInStroke,
  worldPoint,
  worldCenter,
  worldBbox,
  localCenter,
} from './editor/hit-test.js'
export type { InverseOp } from './editor/undo.js'
export { CHANGE_MESSAGES, type ChangeMessage } from './editor/change-messages.js'
export type { DecodedChange, Heads } from '@automerge/automerge'
export { systemClock } from './ports/clock.js'
export type { Clock } from './ports/clock.js'
export type { IdGenerator } from './ports/ids.js'
export type {
  DocumentStorage,
} from './ports/storage.js'
export { InMemoryStorage } from './testing/in-memory-storage.js'
export type {
  NetworkTransport,
  TransportListener,
  TransportState,
} from './ports/transport.js'
export type {
  CryptoKeyHandle,
  CryptoProvider,
} from './ports/crypto.js'
export type {
  Presence,
  PresenceListener,
  PresenceMessage,
} from './ports/presence.js'
