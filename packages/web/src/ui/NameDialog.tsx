import { useState } from 'react'

export type NameDialogProps = {
  initialName: string
  onSubmit: (name: string) => void
}

export function NameDialog({ initialName, onSubmit }: NameDialogProps) {
  const [name, setName] = useState(initialName)

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
      }}
    >
      <div
        style={{
          background: 'white',
          padding: 20,
          borderRadius: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          minWidth: 280,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>What should we call you?</h2>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && name.trim()) onSubmit(name.trim())
          }}
          placeholder="Your name"
          style={{ padding: 8, fontSize: 14, border: '1px solid #ccc', borderRadius: 4 }}
        />
        <button
          disabled={!name.trim()}
          onClick={() => onSubmit(name.trim())}
          style={{
            padding: '8px 10px',
            borderRadius: 4,
            border: 'none',
            background: '#2b8aff',
            color: 'white',
            cursor: 'pointer',
          }}
        >
          Continue
        </button>
      </div>
    </div>
  )
}
