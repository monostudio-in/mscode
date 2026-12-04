import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initNativeHaptics } from './core/haptics/nativeHaptics'
import { AppErrorBoundary } from './ui/components/ErrorBoundary/ErrorBoundary'
import './index.css'
import App from './App.tsx'

initNativeHaptics();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
