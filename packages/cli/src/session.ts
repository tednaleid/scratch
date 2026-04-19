import { Editor, systemClock, type DocumentStorage, type IdGenerator } from '@scratch/core'

export type SessionOptions = {
  peerId: string
  docId: string
  storage: DocumentStorage
  ids: IdGenerator
}

export type Session = {
  editor: Editor
  docId: string
  save: () => Promise<void>
}

export async function openSession(options: SessionOptions): Promise<Session> {
  const editorOpts = {
    peerId: options.peerId,
    clock: systemClock,
    ids: options.ids,
  }
  const existing = await options.storage.load(options.docId)
  const editor = existing
    ? Editor.load(editorOpts, existing)
    : Editor.create(editorOpts)

  const save = async () => {
    await options.storage.save(options.docId, editor.exportBytes())
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  editor.onChange(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      save().catch((err) => {
        console.error('save failed:', err)
      })
    }, 250)
  })

  return { editor, docId: options.docId, save }
}
