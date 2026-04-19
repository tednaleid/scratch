import {
  Editor,
  EncryptedWebSocketTransport,
  SyncEngine,
  WebCryptoProvider,
  type PeerId,
  type Presence,
  type RoomCapability,
  type WebSocketLike,
} from '@scratch/core'
import { browserClock } from './adapters/browser-clock.js'
import { BrowserIdGenerator } from './adapters/browser-ids.js'
import { IndexedDBStorage } from './adapters/indexed-db-storage.js'
import { WebSocketPresence } from './adapters/web-socket-presence.js'
import { loadUserInfo } from './identity.js'

export const SOLO_DOC_ID = 'solo'
const DEBOUNCE_MS = 250

const RELAY_URL =
  (import.meta.env.VITE_RELAY_URL as string | undefined) ?? 'ws://localhost:8787'

export type SoloBoot = { kind: 'solo' }
export type RoomBoot = {
  kind: 'room'
  cap: RoomCapability
  seedFromSoloBytes?: Uint8Array
}
export type Boot = SoloBoot | RoomBoot

export type OpenedDoc = {
  editor: Editor
  syncEngine: SyncEngine | null
  presence: Presence | null
  roomId: string | null
  dispose: () => Promise<void>
}

export async function openDoc(boot: Boot, peerId: PeerId): Promise<OpenedDoc> {
  const storage = new IndexedDBStorage()
  const editorOpts = {
    peerId,
    clock: browserClock,
    ids: new BrowserIdGenerator(),
  }

  const docId = boot.kind === 'solo' ? SOLO_DOC_ID : `room:${boot.cap.roomId}`

  let editor: Editor
  if (boot.kind === 'room' && boot.seedFromSoloBytes) {
    await storage.save(docId, boot.seedFromSoloBytes).catch((err) => {
      console.warn('failed to seed room doc', err)
    })
    editor = Editor.load(editorOpts, boot.seedFromSoloBytes)
  } else {
    const existing = await storage.load(docId).catch((err) => {
      console.warn('failed to load persisted doc, starting fresh', err)
      return null
    })
    editor = existing ? Editor.load(editorOpts, existing) : Editor.create(editorOpts)
  }

  const user = loadUserInfo(peerId)
  if (user.color) editor.setUserColor(user.color)
  if (user.name) editor.setUserName(user.name)

  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = async (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    try {
      await storage.save(docId, editor.exportBytes())
    } catch (err) {
      console.warn('failed to persist doc', err)
    }
  }
  const flushSync = (): void => { void flush() }
  const unsubscribeEditor = editor.onChange(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { void flush() }, DEBOUNCE_MS)
  })
  window.addEventListener('beforeunload', flushSync)

  let syncEngine: SyncEngine | null = null
  let presence: WebSocketPresence | null = null
  if (boot.kind === 'room') {
    const crypto = new WebCryptoProvider()
    const keyHandle = await crypto.importKey(boot.cap.keyBytes)
    presence = new WebSocketPresence()
    const localPresence = presence
    const transport = new EncryptedWebSocketTransport({
      serverUrl: RELAY_URL,
      roomId: boot.cap.roomId,
      keyHandle,
      crypto,
      webSocketFactory: (url) => new WebSocket(url) as unknown as WebSocketLike,
      onPresenceFrame: (b) => localPresence.handleFrame(b),
    })
    presence.setTransport(transport)
    syncEngine = new SyncEngine({ editor, transport, roomId: boot.cap.roomId })
    await syncEngine.start()
  }

  const dispose = async (): Promise<void> => {
    unsubscribeEditor()
    await flush()
    window.removeEventListener('beforeunload', flushSync)
    if (syncEngine) await syncEngine.stop()
  }

  return {
    editor,
    syncEngine,
    presence,
    roomId: boot.kind === 'room' ? boot.cap.roomId : null,
    dispose,
  }
}
