import { createRoot } from 'react-dom/client'
import { PACKAGE_NAME } from '@scratch/core'

function App() {
  return (
    <main style={{ fontFamily: 'system-ui', padding: 24 }}>
      <h1>Scratch</h1>
      <p>Phase 0 scaffolding — wired to {PACKAGE_NAME}</p>
    </main>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
