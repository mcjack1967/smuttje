import type { SftpTransport } from './sftp'
import type { NetworkPathTransport } from './networkPath'
import type { WebDavHttpRequest, WebDavHttpResponse } from './webDav'

interface DesktopSftpBridge extends SftpTransport {
  savePassword(password: string): Promise<void>
  hasPassword(): Promise<boolean>
  clearPassword(): Promise<void>
}

interface DesktopWebDavBridge {
  savePassword(password: string): Promise<void>
  hasPassword(): Promise<boolean>
  clearPassword(): Promise<void>
  request(req: WebDavHttpRequest): Promise<WebDavHttpResponse>
}

interface DesktopNetworkPathBridge extends NetworkPathTransport {
  pickFolder(): Promise<string | null>
}

interface DesktopBridge {
  printRecipe(html: string): Promise<Uint8Array>
  sftp?: DesktopSftpBridge
  webdav?: DesktopWebDavBridge
  networkPath?: DesktopNetworkPathBridge
}

declare global {
  interface Window {
    desktop?: DesktopBridge
  }
}

export const isDesktop = () => !!window.desktop
