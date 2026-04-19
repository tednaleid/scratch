import { Editor } from '@scratch/core'
import { browserClock } from './adapters/browser-clock.js'
import { BrowserIdGenerator } from './adapters/browser-ids.js'
import { IndexedDBStorage } from './adapters/indexed-db-storage.js'
import { loadOrCreatePeerId, loadUserInfo } from './identity.js'

const SOLO_DOC_ID = 'solo'
const DEBOUNCE_MS = 250

export async function createEditor(): Promise<Editor> {
  const peerId = loadOrCreatePeerId()
  const storage = new IndexedDBStorage()
  const editorOpts = {
    peerId,
    clock: browserClock,
    ids: new BrowserIdGenerator(),
  }

  const existing = await storage.load(SOLO_DOC_ID).catch((err) => {
    console.warn('failed to load persisted doc, starting fresh', err)
    return null
  })
  const editor = existing
    ? Editor.load(editorOpts, existing)
    : Editor.create(editorOpts)

  const user = loadUserInfo(peerId)
  if (user.color) editor.setUserColor(user.color)
  if (user.name) editor.setUserName(user.name)

  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    storage.save(SOLO_DOC_ID, editor.exportBytes()).catch((err) => {
      console.warn('failed to persist doc', err)
    })
  }
  editor.onChange(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, DEBOUNCE_MS)
  })
  window.addEventListener('beforeunload', flush)

  return editor
}
