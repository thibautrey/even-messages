import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { LensPreview } from './dev/lensPreview'
import { installDebugLogCapture } from './utils/debugLog'
import './styles/variables.css'

// Capture console output (including the glasses renderer) before anything
// else runs, so a launch failure is visible from the in-app debug console.
installDebugLogCapture()

// Global error handler for development
window.addEventListener('error', (event) => {
  console.error('[Message Lens] Error:', event.error)
})

window.addEventListener('unhandledrejection', (event) => {
  console.error('[Message Lens] Unhandled rejection:', event.reason)
})

const root = document.getElementById('root')

// Dev-only glasses preview: /?lens-preview=inbox|thread|reply
const lensPreview = new URLSearchParams(window.location.search).get(
  'lens-preview',
)
const lensMode =
  lensPreview === 'inbox' || lensPreview === 'thread' || lensPreview === 'reply'
    ? lensPreview
    : null

if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      {lensMode ? (
        <LensPreview mode={lensMode} />
      ) : (
        <BrowserRouter>
          <App />
        </BrowserRouter>
      )}
    </React.StrictMode>
  )
}
