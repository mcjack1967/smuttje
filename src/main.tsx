import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/source-serif-pro/latin-300.css'
import '@fontsource/source-serif-pro/latin-400.css'
import '@fontsource/source-serif-pro/latin-600.css'
import '@fontsource/source-code-pro/latin-400.css'
import '@fontsource/source-code-pro/latin-500.css'
import './index.css'
import App from './App.tsx'
import { Capacitor } from '@capacitor/core'
import { installDesktopAuth, isDesktop } from './lib/desktopAuth'
import { installNativeAuth } from './lib/nativeAuth'

if (isDesktop()) installDesktopAuth()
else if (Capacitor.isNativePlatform()) installNativeAuth()

if (!isDesktop()) void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
