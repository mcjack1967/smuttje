// Google sign-in for the Electron desktop app: the main process (electron/main.cjs)
// runs the browser-based OAuth flow and keeps the refresh token.
import { readCachedToken, setTokenProvider, storeToken } from './auth'
import type { SftpTransport } from './sftp'
import type { NetworkPathTransport } from './networkPath'

interface DesktopSftpBridge extends SftpTransport {
  savePassword(password: string): Promise<void>
  hasPassword(): Promise<boolean>
  clearPassword(): Promise<void>
}

interface DesktopNetworkPathBridge extends NetworkPathTransport {
  pickFolder(): Promise<string | null>
}

interface DesktopBridge {
  printRecipe(html: string): Promise<Uint8Array>
  getToken(options: { clientId: string; clientSecret: string; interactive: boolean }): Promise<{ token: string; expiresIn: number } | null>
  signOut(): Promise<void>
  sftp?: DesktopSftpBridge
  networkPath?: DesktopNetworkPathBridge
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
