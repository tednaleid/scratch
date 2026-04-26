import { useEffect, useState, type CSSProperties } from 'react'
import type { Editor, PeerId, Presence, PresenceMessage } from '@scratch/core'

const IDLE_PRUNE_MS = 5000

type RemoteCursor = {
  x: number
  y: number
  name: string
  color: string
  lastSeen: number
}

export type CursorLayerProps = {
  editor: Editor
  presence: Presence | null
}

export function CursorLayer({ editor, presence }: CursorLayerProps) {
  const [cursors, setCursors] = useState<Map<PeerId, RemoteCursor>>(new Map())

  useEffect(() => {
    if (!presence) return
    const myPeerId = editor.peerId
    const onPresence = (msg: PresenceMessage): void => {
      if (msg.peerId === myPeerId) return
      setCursors((prev) => {
        const next = new Map(prev)
        if (!msg.cursor) {
          next.delete(msg.peerId)
          return next
        }
        next.set(msg.peerId, {
          x: msg.cursor.x,
          y: msg.cursor.y,
          name: msg.name ?? editor.userInfo(msg.peerId)?.name ?? '',
          color: msg.color ?? editor.userInfo(msg.peerId)?.color ?? '#888',
          lastSeen: Date.now(),
        })
        return next
      })
    }
    const unsubscribe = presence.subscribe({ onPresence })

    const prune = setInterval(() => {
      const cutoff = Date.now() - IDLE_PRUNE_MS
      setCursors((prev) => {
        let changed = false
        const next = new Map(prev)
        for (const [peerId, c] of prev) {
          if (c.lastSeen < cutoff) {
            next.delete(peerId)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }, 1000)

    return () => {
      unsubscribe()
      clearInterval(prune)
    }
  }, [editor, presence])

  if (cursors.size === 0) return null

  return (
    <div style={layerStyle}>
      {Array.from(cursors).map(([peerId, c]) => (
        <div key={peerId} style={cursorStyle(c.x, c.y)}>
          <span style={dotStyle(c.color)} />
          {c.name && <span style={labelStyle(c.color)}>{c.name}</span>}
        </div>
      ))}
    </div>
  )
}

const layerStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
  overflow: 'hidden',
}

// Smooth out the per-sample snap from network presence updates by letting
// the browser interpolate between received positions on a GPU-composited
// transform. Linear easing chains cleanly when a new sample interrupts the
// current transition; ease-out would stutter on direction changes. Duration
// is tuned to ~1.5x the CURSOR_THROTTLE_MS sender cadence so the cursor
// always reaches (or nearly reaches) the previous target before the next
// sample, trading ~30-50ms of trailing lag for visibly smoother motion.
const CURSOR_TRANSITION = 'transform 80ms linear'

function cursorStyle(x: number, y: number): CSSProperties {
  return {
    position: 'absolute',
    left: 0,
    top: 0,
    transform: `translate3d(${x - 2}px, ${y - 2}px, 0)`,
    transition: CURSOR_TRANSITION,
    willChange: 'transform',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
  }
}

function dotStyle(color: string): CSSProperties {
  return {
    display: 'inline-block',
    width: 10,
    height: 10,
    borderRadius: 5,
    background: color,
    boxShadow: '0 0 0 2px white',
  }
}

function labelStyle(color: string): CSSProperties {
  return {
    background: color,
    color: 'white',
    fontSize: 11,
    padding: '1px 6px',
    borderRadius: 8,
    whiteSpace: 'nowrap',
  }
}
