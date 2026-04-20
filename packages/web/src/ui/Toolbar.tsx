import type { CSSProperties } from 'react'
import type { Editor, SyncEngine } from '@scratch/core'
import type { Tool } from '../canvas/DrawingCanvas.js'
import { SyncStatus } from './SyncStatus.js'

export type ToolbarProps = {
  editor: Editor
  tool: Tool
  onToolChange: (t: Tool) => void
  color: string
  onColorChange: (c: string) => void
  width: number
  onWidthChange: (w: number) => void
  canUndo: boolean
  canRedo: boolean
  changeCount: number
  showInspector: boolean
  onToggleInspector: () => void
  syncEngine: SyncEngine | null
  onShare: () => void
  onSave: () => void
  onNew: () => void
  shareDisabled?: boolean
  syncStatusMessage?: string
}

export function Toolbar(props: ToolbarProps) {
  const btn = (active: boolean): CSSProperties => ({
    padding: '6px 10px',
    border: '1px solid #ccc',
    background: active ? '#2b8aff' : 'white',
    color: active ? 'white' : '#222',
    borderRadius: 4,
    cursor: 'pointer',
  })

  return (
    <div
      style={{
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        padding: 8,
        borderBottom: '1px solid #e0e0e0',
        background: '#fafafa',
      }}
    >
      <button style={btn(props.tool === 'pen')} onClick={() => props.onToolChange('pen')}>
        Pen
      </button>
      <button style={btn(props.tool === 'eraser')} onClick={() => props.onToolChange('eraser')}>
        Eraser
      </button>
      <button style={btn(props.tool === 'select')} onClick={() => props.onToolChange('select')}>
        Select
      </button>

      <span style={{ marginLeft: 12 }}>Color</span>
      <input
        type="color"
        value={props.color}
        onChange={(e) => props.onColorChange(e.target.value)}
        style={{ width: 36, height: 28, border: 'none', padding: 0 }}
      />
      <span>Width</span>
      <input
        type="range"
        min={1}
        max={20}
        value={props.width}
        onChange={(e) => props.onWidthChange(Number(e.target.value))}
      />
      <span style={{ width: 24, textAlign: 'right' }}>{props.width}</span>

      <button
        style={btn(false)}
        onClick={props.onShare}
        disabled={props.shareDisabled}
        title="Generate a share link and start a collaborative room"
      >
        Share
      </button>

      <button
        style={btn(false)}
        onClick={props.onSave}
        title="Download the doc as a .scratch binary (full Automerge history)"
      >
        Save
      </button>

      <button
        style={btn(false)}
        onClick={props.onNew}
        title="Start a fresh room. Discards the current doc locally; anyone still on the old URL keeps it."
      >
        New
      </button>

      <div style={{ flex: 1 }} />
      <button
        style={btn(false)}
        disabled={!props.canUndo}
        onClick={() => props.editor.undo()}
      >
        Undo
      </button>
      <button
        style={btn(false)}
        disabled={!props.canRedo}
        onClick={() => props.editor.redo()}
      >
        Redo
      </button>
      <button
        style={btn(props.showInspector)}
        onClick={props.onToggleInspector}
        title="Show/hide the Automerge change log"
      >
        Changes ({props.changeCount})
      </button>
      <SyncStatus syncEngine={props.syncEngine} transientMessage={props.syncStatusMessage} />
    </div>
  )
}
