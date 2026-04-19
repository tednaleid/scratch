import { Editor } from '@scratch/core'
import { browserClock } from './adapters/browser-clock.js'
import { BrowserIdGenerator } from './adapters/browser-ids.js'
import { loadOrCreatePeerId, loadUserInfo } from './identity.js'

export function createEditor(): Editor {
  const peerId = loadOrCreatePeerId()
  const editor = Editor.create({
    peerId,
    clock: browserClock,
    ids: new BrowserIdGenerator(),
  })
  const user = loadUserInfo(peerId)
  if (user.color) editor.setUserColor(user.color)
  if (user.name) editor.setUserName(user.name)
  return editor
}
