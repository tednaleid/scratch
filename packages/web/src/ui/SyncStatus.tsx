import { useEffect, useState, type CSSProperties } from 'react'
import type { SyncEngine, TransportState } from '@scratch/core'

export type SyncStatusProps = {
  syncEngine: SyncEngine | null
  transientMessage?: string
}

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

  const display = transientMessage ?? describe(state)

  const isTransient = transientMessage != null

  return (
    <div style={chipStyle(isTransient)} title={describe(state)}>
      <span style={dotStyle(state, isTransient)} />
      <span>{display}</span>
    </div>
  )
}

function describe(s: TransportState | null): string {
  switch (s) {
    case 'connected': return 'Connected'
    case 'connecting': return 'Connecting…'
    case 'offline': return 'Offline'
    case 'closed': return 'Disconnected'
    default: return 'Disconnected'
  }
}

function dotColor(s: TransportState | null): string {
  switch (s) {
    case 'connected': return '#2ecc71'
    case 'connecting': return '#f39c12'
    case 'offline': return '#95a5a6'
    case 'closed': return '#95a5a6'
    default: return '#95a5a6'
  }
}

function chipStyle(transient: boolean): CSSProperties {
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
