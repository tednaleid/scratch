import { useCallback, useEffect, useRef, useState } from 'react'
import {
  buildShareUrl,
  generateRoomCapability,
  parseFragment,
  parseFragmentUserName,
  type PeerId,
} from '@scratch/core'
import { DrawingCanvas, type HoverInfo, type Tool } from './canvas/DrawingCanvas.js'
import { CursorLayer } from './canvas/CursorLayer.js'
import { Toolbar } from './ui/Toolbar.js'
import { SidePanel } from './ui/SidePanel.js'
import { NameDialog } from './ui/NameDialog.js'
import { ChangeLog } from './ui/ChangeLog.js'
import { openDoc, type Boot, type OpenedDoc } from './bootstrap.js'
import { loadOrCreatePeerId, loadUserInfo, persistUserName } from './identity.js'

export function App() {
  const [peerId] = useState<PeerId>(() => loadOrCreatePeerId())
  const [opened, setOpened] = useState<OpenedDoc | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)

  useEffect(() => {
    let cancelled = false
    let current: OpenedDoc | null = null
    const initialBoot: Boot = (() => {
      const cap = parseFragment(window.location.hash)
      return cap ? { kind: 'room', cap } : { kind: 'solo' }
    })()
    // URL-supplied name (e.g. `&name=Alice` from `just run-demo`) is persisted
    // to localStorage so bootstrap's existing setUserName-from-localStorage
    // path applies it on first open AND so the re-apply effect below has a
    // source of truth when the doc later wipes our user entry. (That happens
    // when we're fresh and adopt another peer's snapshot via replaceFromBytes
    // — the snapshot doesn't include our local users[me] change because it
    // was never broadcast: setUserName from a fresh peer skips broadcast.)
    const fragmentName = parseFragmentUserName(window.location.hash)
    if (fragmentName) persistUserName(fragmentName)
    openDoc(initialBoot, peerId)
      .then((doc) => {
        if (cancelled) {
          void doc.dispose()
          return
        }
        current = doc
        setOpened(doc)
      })
      .catch((err) => {
        // Without this, a rejection here leaves the page on "Loading…"
        // forever and the error is only visible in DevTools.
        console.error('openDoc failed', err)
        if (!cancelled) setBootError(err)
      })
    return () => {
      cancelled = true
      if (current) void current.dispose()
    }
  }, [peerId])

  // After replaceFromBytes (when we adopt another peer's snapshot), our own
  // users[me] entry is gone — the snapshot we adopted came from a peer who
  // never received our setUserName change (we were fresh when it was made,
  // so it never broadcast). Re-apply from localStorage whenever the doc
  // changes and our user info is missing. setUserName is a no-op when the
  // name already matches, so this can't loop.
  useEffect(() => {
    if (!opened) return
    const reapply = (): void => {
      if (!opened.editor.userInfo()?.name) {
        const stored = loadUserInfo(opened.editor.peerId).name
        if (stored) opened.editor.setUserName(stored)
      }
    }
    reapply()
    return opened.editor.onChange(reapply)
  }, [opened])

  const sharing = useRef(false)
  const [shareMessage, setShareMessage] = useState<string | undefined>(undefined)

  const handleSave = useCallback(() => {
    if (!opened) return
    const bytes = opened.editor.exportBytes()
    const tag = opened.roomId ?? 'solo'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    downloadBytes(bytes, `scratch-${tag}-${stamp}.scratch`)
    flashMessage(setShareMessage, 'Saved')
  }, [opened])

  const handleNew = useCallback(async () => {
    if (!opened) return
    const hasContent = Object.keys(opened.editor.snapshot().strokes).length > 0
    if (hasContent && !window.confirm(
      'Start a fresh room? The current drawing will be replaced locally. ' +
      'Use Save first if you want to keep it.',
    )) {
      return
    }
    const cap = generateRoomCapability()
    const base = window.location.origin + window.location.pathname
    const shareUrl = buildShareUrl(base, cap)
    window.history.replaceState(null, '', shareUrl)
    await tryClipboard(shareUrl)
    const prev = opened
    // No seedFromSoloBytes: this is a deliberately fresh room, decoupled from
    // whatever the user had previously accumulated in solo or another room.
    const next = await openDoc({ kind: 'room', cap }, peerId)
    setOpened(next)
    void prev.dispose()
    flashMessage(setShareMessage, 'New room — link copied')
  }, [opened, peerId])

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
          padding: 16,
        }}
      >
        {bootError ? (
          <div style={{ maxWidth: 480, textAlign: 'center' }}>
            <div style={{ color: '#c00', fontWeight: 600, marginBottom: 8 }}>
              Failed to open document
            </div>
            <pre
              style={{
                fontSize: 12,
                whiteSpace: 'pre-wrap',
                textAlign: 'left',
                background: '#f6f6f6',
                padding: 8,
                borderRadius: 4,
              }}
            >
              {String((bootError as { message?: string })?.message ?? bootError)}
            </pre>
            <div style={{ marginTop: 12, fontSize: 12, color: '#888' }}>
              Try clearing site data for this origin and reloading.
            </div>
          </div>
        ) : (
          'Loading…'
        )}
      </div>
    )
  }
  return (
    <Workspace
      opened={opened}
      onShare={handleShare}
      onSave={handleSave}
      onNew={handleNew}
      shareMessage={shareMessage}
    />
  )
}

function downloadBytes(bytes: Uint8Array, filename: string): void {
  // Copy into a fresh Uint8Array so the buffer type is ArrayBuffer, not the
  // generic ArrayBufferLike that Automerge.save returns. Blob() rejects the
  // wider type under strict TS.
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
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
  onSave,
  onNew,
  shareMessage,
}: {
  opened: OpenedDoc
  onShare: () => void
  onSave: () => void
  onNew: () => void
  shareMessage?: string
}) {
  const { editor, syncEngine, presence } = opened

  const handleCursorMove = presence
    ? (p: { x: number; y: number } | null) => {
        const info = editor.userInfo(editor.peerId)
        presence.broadcast({
          peerId: editor.peerId,
          name: info?.name,
          color: info?.color,
          cursor: p ?? undefined,
        })
      }
    : undefined
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState('#1a1a1a')
  const [width, setWidth] = useState(3)
  const [selection, setSelection] = useState<string | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [, setVersion] = useState(0)
  const [changeCount, setChangeCount] = useState(() => editor.getChanges().length)
  const [showInspector, setShowInspector] = useState(true)
  // Read the editor's live user state rather than localStorage directly so
  // that a URL-supplied name (applied in App's boot effect) also satisfies
  // this check and doesn't trigger the prompt.
  const [needsName, setNeedsName] = useState(() => !editor.userInfo()?.name)
  const [hovered, setHovered] = useState<HoverInfo | null>(null)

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
        onSave={onSave}
        onNew={onNew}
        syncStatusMessage={shareMessage}
      />

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, background: 'white', position: 'relative' }}>
          <DrawingCanvas
            editor={editor}
            tool={tool}
            color={color}
            width={width}
            onCursorMove={handleCursorMove}
            onHover={setHovered}
          />
          <CursorLayer editor={editor} presence={presence} />
          <AuthorTooltip editor={editor} hovered={hovered} />
        </div>
        <SidePanel editor={editor} selection={selection} />
      </div>

      {showInspector && <ChangeLog editor={editor} onClose={() => setShowInspector(false)} />}
    </div>
  )
}

function AuthorTooltip({ editor, hovered }: { editor: OpenedDoc['editor']; hovered: HoverInfo | null }) {
  if (!hovered) return null
  const stroke = editor.snapshot().strokes[hovered.strokeId]
  if (!stroke || stroke.peerId === editor.peerId) return null
  const info = editor.userInfo(stroke.peerId)
  const name = info?.name
  if (!name) return null
  const color = info?.color ?? '#888'
  return (
    <div
      style={{
        position: 'absolute',
        left: hovered.x + 12,
        top: hovered.y + 12,
        background: color,
        color: 'white',
        fontSize: 11,
        padding: '2px 6px',
        borderRadius: 6,
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
      }}
    >
      {name}
    </div>
  )
}
