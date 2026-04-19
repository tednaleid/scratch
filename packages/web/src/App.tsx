import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@scratch/core'
import { DrawingCanvas, type Tool } from './canvas/DrawingCanvas.js'
import { Toolbar } from './ui/Toolbar.js'
import { SidePanel } from './ui/SidePanel.js'
import { NameDialog } from './ui/NameDialog.js'
import { createEditor } from './bootstrap.js'
import { loadUserInfo, persistUserName } from './identity.js'

export function App() {
  const editor = useMemo<Editor>(() => createEditor(), [])
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState('#1a1a1a')
  const [width, setWidth] = useState(3)
  const [selection, setSelection] = useState<string | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [, setVersion] = useState(0)
  const [needsName, setNeedsName] = useState(() => !loadUserInfo(editor.peerId).name)

  useEffect(() => {
    const refresh = () => {
      setSelection(editor.selected())
      setCanUndo(editor.canUndo())
      setCanRedo(editor.canRedo())
      setVersion((v) => v + 1)
    }
    refresh()
    return editor.onChange(refresh)
  }, [editor])

  // Keep selection state in sync when we change tools away from select.
  useEffect(() => {
    if (tool !== 'select' && editor.selected()) {
      editor.selectStroke(null)
      setSelection(null)
    }
  }, [tool, editor])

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
      />

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, background: 'white' }}>
          <DrawingCanvas editor={editor} tool={tool} color={color} width={width} />
        </div>
        <SidePanel editor={editor} selection={selection} />
      </div>
    </div>
  )
}
