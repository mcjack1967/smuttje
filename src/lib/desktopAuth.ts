// Google sign-in for the Electron desktop app: the main process (electron/main.cjs)
// runs the browser-based OAuth flow and keeps the refresh token.
import { readCachedToken, setTokenProvider, storeToken } from './auth'

interface DesktopBridge {
  printRecipe(html: string): Promise<Uint8Array>
  getToken(options: { provider?: 'onedrive'; clientId: string; clientSecret: string; interactive: boolean }): Promise<{ token: string; expiresIn: number } | null>
  signOut(provider?: 'onedrive'): Promise<void>
}

declare global {
  interface Window {
    desktop?: DesktopBridge
  }
}

export const isDesktop = () => !!window.desktop

export function installDesktopAuth() {
  const bridge = window.desktop!
  setTokenProvider(
    async ({ clientId, clientSecret }, interactive) => {
      const cached = readCachedToken()
      if (cached) return cached
      const res = await bridge.getToken({ clientId, clientSecret, interactive })
      if (!res) return null
      storeToken(res.token, res.expiresIn)
      return res.token
    },
    () => void bridge.signOut(),
  )
}
