import { Capacitor, registerPlugin } from '@capacitor/core'
import { basename, dirname } from '../domain/paths'
import { AuthError, type DriveFile, type RemoteDrive, type RemoteEntry } from './types'
import {
  isUnreachableError,
  mimeTypeForPath,
  NasLocalOnlyError,
  NasUnreachableError,
  normalizeRemotePath,
  validateNasHost,
  validateRelativeSegment,
} from './nasHost'

export interface SftpConfig {
  host: string
  port: number
  user: string
  password: string
  remotePath: string
}

export interface SftpListedEntry {
  path: string
  name: string
  isDirectory: boolean
  modifiedTime: string
}

export interface SftpTransport {
  test(config: SftpConfig): Promise<void>
  list(config: SftpConfig): Promise<SftpListedEntry[]>
  mkdir(config: SftpConfig, relPath: string): Promise<void>
  read(config: SftpConfig, relPath: string): Promise<Uint8Array>
  write(config: SftpConfig, relPath: string, data: Uint8Array): Promise<{ modifiedTime: string }>
  remove(config: SftpConfig, relPath: string): Promise<void>
}

interface NativeSftpPlugin {
  test(options: SftpConfig): Promise<void>
  list(options: SftpConfig): Promise<{ entries: SftpListedEntry[] }>
  mkdir(options: SftpConfig & { relPath: string }): Promise<void>
  read(options: SftpConfig & { relPath: string }): Promise<{ dataBase64: string }>
  write(options: SftpConfig & { relPath: string; dataBase64: string }): Promise<{ modifiedTime: string }>
  remove(options: SftpConfig & { relPath: string }): Promise<void>
}

const NativeSftp = registerPlugin<NativeSftpPlugin>('SftpSync')

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function isSftpSupported(): boolean {
  if (typeof window !== 'undefined' && window.desktop?.sftp) return true
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export function getDefaultSftpTransport(): SftpTransport {
  if (typeof window !== 'undefined' && window.desktop?.sftp) {
    return window.desktop.sftp
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return {
      test: (config) => NativeSftp.test(config),
      list: async (config) => (await NativeSftp.list(config)).entries,
      mkdir: (config, relPath) => NativeSftp.mkdir({ ...config, relPath }),
      read: async (config, relPath) => fromBase64((await NativeSftp.read({ ...config, relPath })).dataBase64),
      write: (config, relPath, data) => NativeSftp.write({ ...config, relPath, dataBase64: toBase64(data) }),
      remove: (config, relPath) => NativeSftp.remove({ ...config, relPath }),
    }
  }
  throw new Error('SFTP sync is only available in the Desktop and Android apps')
}

function mapSftpError(error: unknown): never {
  if (error instanceof AuthError || error instanceof NasUnreachableError || error instanceof NasLocalOnlyError) {
    throw error
  }
  const msg = error instanceof Error ? error.message : String(error)
  if (msg.includes('NAS_LOCAL_ONLY')) throw new NasLocalOnlyError()
  if (msg.includes('AUTH_ERROR') || /All configured authentication methods failed|Auth fail|Auth cancel/i.test(msg)) {
    throw new AuthError('SFTP authentication failed')
  }
  if (isUnreachableError(error)) {
    throw new NasUnreachableError(msg)
  }
  throw error instanceof Error ? error : new Error(msg)
}

export function parseSftpPort(raw: number | string): number {
  const port = typeof raw === 'number' ? raw : Number.parseInt(String(raw).trim() || '22', 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SFTP port')
  return port
}

export function normalizeSftpConfig(config: SftpConfig): SftpConfig {
  const host = validateNasHost(config.host)
  const port = parseSftpPort(config.port)
  const user = config.user.trim()
  if (!user) throw new Error('SFTP username is required')
  if (!config.password) throw new Error('SFTP password is required')
  const remotePath = normalizeRemotePath(config.remotePath)
  return { host, port, user, password: config.password, remotePath }
}

export class SftpDrive {
  private config: SftpConfig
  private transport: SftpTransport

  constructor(config: SftpConfig, transport: SftpTransport = getDefaultSftpTransport()) {
    this.config = normalizeSftpConfig(config)
    this.transport = transport
  }

  async target() {
    try {
      await this.transport.test(this.config)
      return {
        root: this.config.remotePath,
        account: `${this.config.user}@${this.config.host}:${this.config.port}`,
      }
    } catch (error) {
      mapSftpError(error)
    }
  }

  async listRecursive(_root: string): Promise<{ files: RemoteEntry[]; folders: Map<string, string> }> {
    try {
      const entries = await this.transport.list(this.config)
      const files: RemoteEntry[] = []
      const folders = new Map<string, string>([['', '']])
      for (const entry of entries) {
        if (entry.isDirectory) {
          folders.set(entry.path, entry.path)
        } else {
          files.push({
            id: entry.path,
            path: entry.path,
            name: entry.name,
            modifiedTime: entry.modifiedTime,
            mimeType: mimeTypeForPath(entry.path),
          })
        }
      }
      return { files, folders }
    } catch (error) {
      mapSftpError(error)
    }
  }

  async ensureFolder(dirPath: string, folders: Map<string, string>): Promise<string> {
    if (folders.has(dirPath)) return folders.get(dirPath)!
    const name = validateRelativeSegment(basename(dirPath))
    const parent = await this.ensureFolder(dirname(dirPath), folders)
    const relPath = parent ? `${parent}/${name}` : name
    try {
      await this.transport.mkdir(this.config, relPath)
    } catch (error) {
      mapSftpError(error)
    }
    folders.set(dirPath, relPath)
    return relPath
  }

  async downloadText(id: string): Promise<string> {
    try {
      const bytes = await this.transport.read(this.config, id)
      return new TextDecoder().decode(bytes)
    } catch (error) {
      mapSftpError(error)
    }
  }

  async downloadBlob(id: string): Promise<Blob> {
    try {
      const bytes = await this.transport.read(this.config, id)
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      return new Blob([buffer], { type: mimeTypeForPath(id) })
    } catch (error) {
      mapSftpError(error)
    }
  }

  async upload({ id, name, parentId, mimeType, body }: Parameters<RemoteDrive['upload']>[0]): Promise<DriveFile> {
    const safeName = validateRelativeSegment(name)
    const relPath = id ?? (parentId ? `${parentId}/${safeName}` : safeName)
    const data = typeof body === 'string'
      ? new TextEncoder().encode(body)
      : new Uint8Array(await body.arrayBuffer())
    try {
      const { modifiedTime } = await this.transport.write(this.config, relPath, data)
      return { id: relPath, name: safeName, mimeType, modifiedTime }
    } catch (error) {
      mapSftpError(error)
    }
  }

  async trash(id: string): Promise<void> {
    try {
      await this.transport.remove(this.config, id)
    } catch (error) {
      mapSftpError(error)
    }
  }
}
