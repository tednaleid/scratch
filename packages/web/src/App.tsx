import { useCallback, useEffect, useRef, useState } from 'react'
import {
  buildShareUrl,
  generateRoomCapability,
  parseFragment,
  type PeerId,
} from '@scratch/core'
import { DrawingCanvas, type Tool } from './canvas/DrawingCanvas.js'
import { Toolbar } from './ui/Toolbar.js'
import { SidePanel } from './ui/SidePanel.js'
import { NameDialog } from './ui/NameDialog.js'
import { ChangeLog } from './ui/ChangeLog.js'
import { openDoc, type Boot, type OpenedDoc } from './bootstrap.js'
import { loadOrCreatePeerId, loadUserInfo, persistUserName } from './identity.js'

export function App() {
  const [peerId] = useState<PeerId>(() => loadOrCreatePeerId())
  const [opened, setOpened] = useState<OpenedDoc | null>(null)

  useEffect(() => {
    let cancelled = false
    let current: OpenedDoc | null = null
    const initialBoot: Boot = (() => {
      const cap = parseFragment(window.location.hash)
      return cap ? { kind: 'room', cap } : { kind: 'solo' }
    })()
    openDoc(initialBoot, peerId).then((doc) => {
      if (cancelled) {
        void doc.dispose()
        return
      }
      current = doc
      setOpened(doc)
    })
    return () => {
      cancelled = true
      if (current) void current.dispose()
    }
  }, [peerId])

  const sharing = useRef(false)
  const [shareMessage, setShareMessage] = useState<string | undefined>(undefined)

  const handleShare = useCallback(async () => {
    if (sharing.current || !opened) return
    sharing.current = true
    try {
      if (opened.roomId) {
        const url = window.location.href
        await tryClipboard(url)
        flashMessage(setShareMessage, 'Link copied')
        return
      }
      const cap = generateRoomCapability()
      const seedFromSoloBytes = opened.editor.exportBytes()
      const base = window.location.origin + window.location.pathname
      const shareUrl = buildShareUrl(base, cap)
      window.history.replaceState(null, '', shareUrl)
      await tryClipboard(shareUrl)
      const prev = opened
      const next = await openDoc({ kind: 'room', cap, seedFromSoloBytes }, peerId)
      setOpened(next)
      void prev.dispose()
      flashMessage(setShareMessage, 'Link copied')
    } catch (err) {
      console.warn('share failed', err)
      flashMessage(setShareMessage, 'Share failed')
    } finally {
      sharing.current = false
    }
  }, [opened, peerId])

  if (!opened) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, sans-serif',
          color: '#888',
        }}
      >
        Loading…
      </div>
    )
  }
  return (
    <Workspace
      opened={opened}
      onShare={handleShare}
      shareMessage={shareMessage}
    />
  )
}

async function tryClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch (err) {
    console.warn('clipboard write failed', err)
  }
}

function flashMessage(
  set: (v: string | undefined) => void,
  msg: string,
  durationMs = 2000,
): void {
  set(msg)
  setTimeout(() => set(undefined), durationMs)
}

function Workspace({
  opened,
  onShare,
  shareMessage,
}: {
  opened: OpenedDoc
  onShare: () => void
  shareMessage?: string
}) {
  const { editor, syncEngine } = opened
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState('#1a1a1a')
  const [width, setWidth] = useState(3)
  const [selection, setSelection] = useState<string | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [, setVersion] = useState(0)
  const [changeCount, setChangeCount] = useState(() => editor.getChanges().length)
  const [showInspector, setShowInspector] = useState(true)
  const [needsName, setNeedsName] = useState(() => !loadUserInfo(editor.peerId).name)

  useEffect(() => {
    const refresh = () => {
      setSelection(editor.selected())
      setCanUndo(editor.canUndo())
      setCanRedo(editor.canRedo())
      setChangeCount(editor.getChanges().length)
      setVersion((v) => v + 1)
    }
    refresh()
    return editor.onChange(refresh)
  }, [editor])

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      {needsName && (
        <NameDialog
          initialName={loadUserInfo(editor.peerId).name ?? ''}
          onSubmit={(n) => {
            persistUserName(n)
            editor.setUserName(n)
            setNeedsName(false)
          }}
        />
      )}

      <Toolbar
        editor={editor}
        tool={tool}
        onToolChange={setTool}
        color={color}
        onColorChange={setColor}
        width={width}
        onWidthChange={setWidth}
        canUndo={canUndo}
        canRedo={canRedo}
        changeCount={changeCount}
        showInspector={showInspector}
        onToggleInspector={() => setShowInspector((v) => !v)}
        syncEngine={syncEngine}
        onShare={onShare}
        syncStatusMessage={shareMessage}
      />

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, background: 'white' }}>
          <DrawingCanvas editor={editor} tool={tool} color={color} width={width} />
        </div>
        <SidePanel editor={editor} selection={selection} />
      </div>

      {showInspector && <ChangeLog editor={editor} onClose={() => setShowInspector(false)} />}
    </div>
  )
}
