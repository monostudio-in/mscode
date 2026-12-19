import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { recordBootMark } from './core/diagnostics/bootTrace'
import { initNativeHaptics } from './core/haptics/nativeHaptics'
import { initTouchEffectDelegate } from './core/theme/touchEffects'
import { AppErrorBoundary } from './ui/components/ErrorBoundary/ErrorBoundary'
import '@vscode/codicons/dist/codicon.css'
import './index.css'
import './core/theme/touchEffects.css'
import { PreviewLauncher } from './PreviewLauncher'

recordBootMark('main-start');
initNativeHaptics();
initTouchEffectDelegate();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <PreviewLauncher />
    </AppErrorBoundary>
  </StrictMode>,
)
