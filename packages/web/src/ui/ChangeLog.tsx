import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { DecodedChange, Editor } from '@scratch/core'
import { CHANGE_MESSAGES } from '@scratch/core'

export type ChangeLogProps = {
  editor: Editor
  onClose: () => void
}

type Group =
  | { kind: 'single'; change: DecodedChange; index: number }
  | {
      kind: 'bundle'
      actor: string
      message: string
      count: number
      firstTime: number
      lastTime: number
      firstIndex: number
      lastIndex: number
      opCount: number
    }

export function ChangeLog({ editor, onClose }: ChangeLogProps) {
  const [, setVersion] = useState(0)
  const [rawMode, setRawMode] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [baseIndex, setBaseIndex] = useState(0)
  const [copyStatus, setCopyStatus] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const autoScrollRef = useRef(true)

  useEffect(() => {
    // Trailing-edge throttle. Rendering the change log walks the full change
    // list and builds a large DOM tree; firing on every appendPoint pins the
    // main thread while drawing. 150ms is imperceptible for a dev panel.
    let pending: ReturnType<typeof setTimeout> | null = null
    const bump = () => {
      if (pending !== null) return
      pending = setTimeout(() => {
        pending = null
        setVersion((v) => v + 1)
      }, 150)
    }
    setVersion((v) => v + 1)
    const unsubscribe = editor.onChange(bump)
    return () => {
      unsubscribe()
      if (pending !== null) clearTimeout(pending)
    }
  }, [editor])

  const changes = editor.getChanges()

  useEffect(() => {
    if (!autoScrollRef.current) return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [changes.length])

  const visible = baseIndex > 0 ? changes.slice(baseIndex) : changes
  const groups = useMemo(
    () => rawMode ? flatGroups(visible) : collapsed(visible),
    [visible, rawMode, changes.length],
  )
  const heads = editor.getHeads()
  const localActor = changes.find((c) => c.actor && !isRemoteActor(c.actor, editor.peerId))?.actor

  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8
    autoScrollRef.current = atBottom
  }

  const headerStyle: CSSProperties = {
    display: 'flex',
    gap: 12,
    alignItems: 'center',
    padding: '6px 10px',
    borderBottom: '1px solid #e0e0e0',
    background: '#f6f6f6',
    fontSize: 12,
  }

  return (
    <section
      style={{
        borderTop: '1px solid #e0e0e0',
        background: '#fcfcfc',
        display: 'flex',
        flexDirection: 'column',
        height: 240,
        flexShrink: 0,
        fontFamily: 'ui-monospace, Menlo, monospace',
      }}
    >
      <div style={headerStyle}>
        <strong>Automerge change log</strong>
        <span style={{ color: '#666' }}>{changes.length} changes</span>
        <span style={{ color: '#666' }}>heads: {heads.map((h) => h.slice(0, 4)).join(' ')}</span>
        {localActor && <ActorChip actor={localActor} label="me" editor={editor} />}
        <div style={{ flex: 1 }} />
        <label style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={rawMode}
            onChange={(e) => setRawMode(e.target.checked)}
            style={{ marginRight: 4 }}
          />
          Raw
        </label>
        <button
          onClick={() => {
            void copyDiagnostics(editor, changes, heads).then((ok) => {
              setCopyStatus(ok ? 'Copied!' : 'Copy failed')
              setTimeout(() => setCopyStatus(null), 1500)
            })
          }}
          style={pillBtn}
          title="Copy a JSON dump (peerId, heads, change count, last 50 changes, strokes summary) to the clipboard for diagnostics"
        >
          {copyStatus ?? 'Copy'}
        </button>
        <button
          onClick={() => { setBaseIndex(changes.length); setExpanded(new Set()) }}
          style={pillBtn}
        >
          Clear
        </button>
        <button onClick={onClose} style={pillBtn}>
          Close
        </button>
      </div>
      <div
        ref={listRef}
        onScroll={onScroll}
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '4px 0',
          fontSize: 12,
        }}
      >
        {groups.length === 0 && (
          <div style={{ color: '#888', padding: '8px 12px' }}>
            No changes yet — draw something.
          </div>
        )}
        {groups.map((g) => (
          <GroupRow
            key={groupKey(g)}
            group={g}
            editor={editor}
            expanded={expanded.has(groupKey(g))}
            onToggle={() => {
              setExpanded((prev) => {
                const next = new Set(prev)
                const key = groupKey(g)
                if (next.has(key)) next.delete(key)
                else next.add(key)
                return next
              })
            }}
          />
        ))}
      </div>
    </section>
  )
}

const pillBtn: CSSProperties = {
  padding: '2px 8px',
  border: '1px solid #ccc',
  background: 'white',
  borderRadius: 10,
  cursor: 'pointer',
  fontSize: 11,
}

function groupKey(g: Group): string {
  if (g.kind === 'single') return `s:${g.index}`
  return `b:${g.firstIndex}-${g.lastIndex}`
}

function flatGroups(changes: DecodedChange[]): Group[] {
  return changes.map((c, i) => ({ kind: 'single', change: c, index: i }))
}

function collapsed(changes: DecodedChange[]): Group[] {
  const out: Group[] = []
  let i = 0
  while (i < changes.length) {
    const c = changes[i]!
    if (c.message === CHANGE_MESSAGES.appendPoint) {
      let j = i
      while (
        j < changes.length &&
        changes[j]!.message === CHANGE_MESSAGES.appendPoint &&
        changes[j]!.actor === c.actor
      ) {
        j++
      }
      const span = changes.slice(i, j)
      out.push({
        kind: 'bundle',
        actor: c.actor,
        message: CHANGE_MESSAGES.appendPoint,
        count: span.length,
        firstTime: c.time,
        lastTime: span[span.length - 1]!.time,
        firstIndex: i,
        lastIndex: j - 1,
        opCount: span.reduce((n, x) => n + x.ops.length, 0),
      })
      i = j
    } else {
      out.push({ kind: 'single', change: c, index: i })
      i++
    }
  }
  return out
}

function GroupRow({
  group,
  editor,
  expanded,
  onToggle,
}: {
  group: Group
  editor: Editor
  expanded: boolean
  onToggle: () => void
}) {
  if (group.kind === 'bundle') {
    const duration = Math.max(0, group.lastTime - group.firstTime)
    return (
      <div style={row()}>
        <ActorChip actor={group.actor} editor={editor} />
        <span style={{ color: '#888', width: 64 }}>{relativeTime(group.firstTime)}</span>
        <span style={{ flex: 1 }}>
          <code>{group.message}</code> ×{group.count}
          <span style={{ color: '#888' }}>
            {' '}— {group.opCount} ops · {(duration / 1000).toFixed(2)}s
          </span>
        </span>
      </div>
    )
  }
  const c = group.change
  return (
    <>
      <div style={row()} onClick={onToggle}>
        <ActorChip actor={c.actor} editor={editor} />
        <span style={{ color: '#888', width: 64 }}>{relativeTime(c.time)}</span>
        <span style={{ flex: 1 }}>
          <code>{c.message || '(initial)'}</code>
          <span style={{ color: '#888' }}> — {c.ops.length} ops · seq {c.seq}</span>
        </span>
        <span style={{ color: '#888' }}>{c.hash.slice(0, 6)}</span>
      </div>
      {expanded && (
        <pre
          style={{
            margin: 0,
            padding: '4px 10px 8px 46px',
            background: '#f6f6f6',
            fontSize: 11,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
          }}
        >
          {JSON.stringify(
            {
              actor: c.actor,
              seq: c.seq,
              time: new Date(c.time).toISOString(),
              deps: c.deps.map((d) => d.slice(0, 8)),
              ops: c.ops,
            },
            null,
            2,
          )}
        </pre>
      )}
    </>
  )
}

function row(): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '3px 10px',
    cursor: 'pointer',
    borderBottom: '1px solid #f0f0f0',
  }
}

function ActorChip({
  actor,
  editor,
  label,
}: {
  actor: string
  editor: Editor
  label?: string
}) {
  const remoteInfo = !actorMatchesPeerId(actor, editor.peerId)
    ? editor.userInfoForActor(actor)
    : undefined
  const color = remoteInfo?.color ?? actorColor(actor)
  const name = label ?? actorLabel(actor, editor, remoteInfo)
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        background: color,
        color: contrastColor(color),
        padding: '1px 6px',
        borderRadius: 8,
        fontSize: 11,
        minWidth: 44,
      }}
    >
      {name}
    </span>
  )
}

function isRemoteActor(actor: string, localPeerId: string): boolean {
  return !actorMatchesPeerId(actor, localPeerId)
}

function actorMatchesPeerId(actor: string, peerId: string): boolean {
  const bytes = new TextEncoder().encode(peerId)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  const expected = (hex + 'a0a0a0a0a0a0a0a0a0a0a0a0').slice(0, 32)
  return actor === expected
}

function actorLabel(
  actor: string,
  editor: Editor,
  remoteInfo?: { name: string; color: string },
): string {
  if (actorMatchesPeerId(actor, editor.peerId)) {
    const info = editor.userInfo(editor.peerId)
    if (info?.name) return info.name
    return 'me'
  }
  if (remoteInfo?.name) return remoteInfo.name
  return actor.slice(0, 6)
}

function actorColor(actor: string): string {
  let h = 0
  for (let i = 0; i < actor.length; i++) h = (h * 31 + actor.charCodeAt(i)) & 0xffffff
  const hue = h % 360
  return `hsl(${hue} 55% 65%)`
}

function contrastColor(_bg: string): string {
  return '#1a1a1a'
}

async function copyDiagnostics(
  editor: Editor,
  changes: DecodedChange[],
  heads: string[],
): Promise<boolean> {
  const snap = editor.snapshot()
  const lastN = changes.slice(-50).map((c) => ({
    seq: c.seq,
    actor: c.actor,
    time: new Date(c.time).toISOString(),
    message: c.message,
    ops: c.ops.length,
    hash: c.hash,
    deps: c.deps,
  }))
  const dump = {
    capturedAt: new Date().toISOString(),
    peerId: editor.peerId,
    heads,
    changeCount: changes.length,
    strokeCount: Object.keys(snap.strokes).length,
    strokeOrder: snap.strokeOrder,
    users: Object.entries(snap.users).map(([peerId, info]) => ({
      peerId,
      name: info.name,
      color: info.color,
    })),
    lastChanges: lastN,
  }
  try {
    await navigator.clipboard.writeText(JSON.stringify(dump, null, 2))
    return true
  } catch (err) {
    console.warn('clipboard write failed', err)
    return false
  }
}

function relativeTime(epochMs: number): string {
  if (!epochMs) return ''
  const delta = Date.now() - epochMs
  if (delta < 1000) return 'just now'
  if (delta < 60_000) return `${Math.floor(delta / 1000)}s ago`
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`
  return `${Math.floor(delta / 3_600_000)}h ago`
}
