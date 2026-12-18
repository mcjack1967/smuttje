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
import { installDesktopAuth, isDesktop } from './lib/sync/desktopAuth'
import { installNativeAuth } from './lib/sync/nativeAuth'
import { readDeviceSettings } from './lib/storage/deviceSettings'

if (isDesktop()) installDesktopAuth()
else if (Capacitor.isNativePlatform()) installNativeAuth()

if (!isDesktop() && !Capacitor.isNativePlatform()) {
  void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
}

const root = createRoot(document.getElementById('root')!)
void readDeviceSettings().then((settings) => {
  root.render(<StrictMode><App initialSettings={settings} /></StrictMode>)
}).catch((error: unknown) => {
  root.render(<main className="page" role="alert">{error instanceof Error ? error.message : String(error)}</main>)
})
