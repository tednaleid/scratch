import type { CSSProperties } from 'react'
import type { Editor } from '@scratch/core'

export type SidePanelProps = {
  editor: Editor
  selection: string | null
}

export function SidePanel({ editor, selection }: SidePanelProps) {
  const style: CSSProperties = {
    width: 220,
    borderLeft: '1px solid #e0e0e0',
    padding: 12,
    background: '#fafafa',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  }

  if (!selection) {
    return (
      <aside style={style}>
        <h3 style={{ margin: 0, fontSize: 14 }}>No selection</h3>
        <p style={{ margin: 0, color: '#666', fontSize: 12 }}>
          Pick the Select tool and click a stroke to edit its color, width, or position.
        </p>
      </aside>
    )
  }

  const stroke = editor.snapshot().strokes[selection]
  if (!stroke) {
    return (
      <aside style={style}>
        <p style={{ margin: 0, color: '#a00', fontSize: 12 }}>Selected stroke no longer exists.</p>
      </aside>
    )
  }

  return (
    <aside style={style}>
      <h3 style={{ margin: 0, fontSize: 14 }}>Selected stroke</h3>
      <label style={{ fontSize: 12 }}>
        Color
        <input
          type="color"
          value={stroke.color}
          onChange={(e) => editor.setStrokeColor(selection, e.target.value)}
          style={{ marginLeft: 8, width: 36, height: 28, padding: 0, border: 'none' }}
        />
      </label>
      <label style={{ fontSize: 12 }}>
        Width {stroke.width}
        <input
          type="range"
          min={1}
          max={40}
          value={stroke.width}
          onChange={(e) => editor.setStrokeWidth(selection, Number(e.target.value))}
          style={{ width: '100%' }}
        />
      </label>
      <label style={{ fontSize: 12 }}>
        Rotate {stroke.transform.rotate.toFixed(0)}°
        <input
          type="range"
          min={-180}
          max={180}
          value={stroke.transform.rotate}
          onChange={(e) => {
            editor.rotateStroke(selection, Number(e.target.value))
          }}
          onMouseUp={() => editor.endGesture()}
          onBlur={() => editor.endGesture()}
          style={{ width: '100%' }}
        />
      </label>
      <button
        onClick={() => {
          editor.eraseStroke(selection)
        }}
        style={{
          padding: '6px 10px',
          border: '1px solid #ccc',
          borderRadius: 4,
          background: 'white',
          cursor: 'pointer',
        }}
      >
        Delete
      </button>
    </aside>
  )
}
