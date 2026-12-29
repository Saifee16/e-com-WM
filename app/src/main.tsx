import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

if (import.meta.env.PROD) void import('./vitals').catch(() => undefined)
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
