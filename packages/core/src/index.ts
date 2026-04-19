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
export { WebCryptoProvider } from './sync/web-crypto-provider.js'
export {
  base64UrlEncode,
  base64UrlDecode,
} from './sync/base64url.js'
export {
  buildShareUrl,
  generateRoomCapability,
  parseFragment,
  parseShareUrl,
  ROOM_ID_BYTES,
  ROOM_KEY_BYTES,
  type RoomCapability,
} from './sync/url.js'
export {
  EncryptedWebSocketTransport,
  type EncryptedTransportOptions,
  type WebSocketFactory,
  type WebSocketLike,
} from './sync/encrypted-transport.js'
export { SyncEngine } from './sync/sync-engine.js'
export {
  FRAME_KIND_PRESENCE,
  FRAME_KIND_SYNC,
  SYNC_PAYLOAD,
  SYNC_REQUEST,
  SYNC_SNAPSHOT,
  decodeSync,
  encodeSync,
  type SyncMessage,
} from './sync/protocol.js'
export type {
  Presence,
  PresenceListener,
  PresenceMessage,
} from './ports/presence.js'
