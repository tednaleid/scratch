import { useEffect, useState } from 'react'
import type { Editor } from '@scratch/core'
import { DrawingCanvas, type Tool } from './canvas/DrawingCanvas.js'
import { Toolbar } from './ui/Toolbar.js'
import { SidePanel } from './ui/SidePanel.js'
import { NameDialog } from './ui/NameDialog.js'
import { ChangeLog } from './ui/ChangeLog.js'
import { createEditor } from './bootstrap.js'
import { loadUserInfo, persistUserName } from './identity.js'

export function App() {
  const [editor, setEditor] = useState<Editor | null>(null)

  useEffect(() => {
    let cancelled = false
    createEditor().then((ed) => {
      if (!cancelled) setEditor(ed)
    })
    return () => { cancelled = true }
  }, [])

  if (!editor) {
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
  return <Workspace editor={editor} />
}

function Workspace({ editor }: { editor: Editor }) {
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
