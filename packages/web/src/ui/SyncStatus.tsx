import { useEffect, useState, type CSSProperties } from 'react'
import type { SyncEngine, TransportState } from '@scratch/core'

export type SyncStatusProps = {
  syncEngine: SyncEngine | null
  transientMessage?: string
}

// Clickable connection chip. While the engine is in any state other than
// 'closed' a click stops it (manual disconnect — useful for simulating
// partitions in two-window collaboration without bouncing the relay). While
// 'closed', a click re-starts it. Transient messages (e.g., "Sharing…")
// override the label and disable the click action while they're showing.
export function SyncStatus({ syncEngine, transientMessage }: SyncStatusProps) {
  const [state, setState] = useState<TransportState | null>(
    syncEngine ? syncEngine.state() : null,
  )

  useEffect(() => {
    if (!syncEngine) return
    setState(syncEngine.state())
    return syncEngine.onStateChange(setState)
  }, [syncEngine])

  if (!syncEngine) return null

  const isTransient = transientMessage != null
  const label = transientMessage ?? describe(state)
  const action: 'disconnect' | 'reconnect' | null = isTransient
    ? null
    : state === 'closed'
    ? 'reconnect'
    : 'disconnect'
  const tooltip = action === 'disconnect'
    ? `${describe(state)} — click to disconnect`
    : action === 'reconnect'
    ? 'Disconnected — click to reconnect'
    : describe(state)

  const onClick = (): void => {
    if (action === 'disconnect') void syncEngine.stop()
    else if (action === 'reconnect') void syncEngine.start()
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={action === null}
      title={tooltip}
      style={chipStyle(isTransient, action)}
    >
      <span style={dotStyle(state, isTransient)} />
      <span>{label}</span>
    </button>
  )
}

function describe(s: TransportState | null): string {
  switch (s) {
    case 'connected': return 'Connected'
    case 'connecting': return 'Connecting…'
    case 'offline': return 'Reconnecting…'
    case 'closed': return 'Disconnected'
    default: return 'Disconnected'
  }
}

function dotColor(s: TransportState | null): string {
  switch (s) {
    case 'connected': return '#2ecc71'
    case 'connecting': return '#f39c12'
    case 'offline': return '#f39c12'
    case 'closed': return '#95a5a6'
    default: return '#95a5a6'
  }
}

function chipStyle(
  transient: boolean,
  action: 'disconnect' | 'reconnect' | null,
): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 10px',
    border: '1px solid #ccc',
    borderRadius: 999,
    background: transient ? '#eaf5ff' : 'white',
    color: '#222',
    fontSize: 13,
    userSelect: 'none',
    cursor: action ? 'pointer' : 'default',
    font: 'inherit',
  }
}

function dotStyle(s: TransportState | null, transient: boolean): CSSProperties {
  return {
    width: 8,
    height: 8,
    borderRadius: 4,
    background: transient ? '#2b8aff' : dotColor(s),
  }
}
