import { openDB } from 'idb'
import { basename, dirname } from '../domain/paths'
import { AuthError, type DriveFile, type RemoteDrive, type RemoteEntry } from './types'
import { isUnreachableError, mimeTypeForPath, NasUnreachableError, validateRelativeSegment } from './nasHost'

export interface NetworkListedEntry {
  path: string
  name: string
  isDirectory: boolean
  modifiedTime: string
}

export interface NetworkPathTransport {
  test(rootPath: string): Promise<void>
  list(rootPath: string): Promise<NetworkListedEntry[]>
  mkdir(rootPath: string, relPath: string): Promise<void>
  read(rootPath: string, relPath: string): Promise<Uint8Array>
  write(rootPath: string, relPath: string, data: Uint8Array): Promise<{ modifiedTime: string }>
  remove(rootPath: string, relPath: string): Promise<void>
}

// Browser File System Access API types (not in standard TS lib yet)
interface DirectoryHandleLike {
  name: string
  kind: 'directory'
  entries(): AsyncIterableIterator<[string, FileHandleLike | DirectoryHandleLike]>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>
  removeEntry(name: string): Promise<void>
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
}

interface FileHandleLike {
  name: string
  kind: 'file'
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: BufferSource | Blob | string): Promise<void>; close(): Promise<void> }>
}

interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>
}

const HANDLE_DB = 'recipes-network-handles'
const HANDLE_STORE = 'handles'
const HANDLE_KEY = 'nas-root'

async function openHandleDb() {
  return openDB(HANDLE_DB, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(HANDLE_STORE)) d.createObjectStore(HANDLE_STORE)
    },
  })
}

export async function saveWebDirectoryHandle(handle: DirectoryHandleLike): Promise<void> {
  const d = await openHandleDb()
  await d.put(HANDLE_STORE, handle, HANDLE_KEY)
}

export async function loadWebDirectoryHandle(): Promise<DirectoryHandleLike | null> {
  try {
    const d = await openHandleDb()
    return (await d.get(HANDLE_STORE, HANDLE_KEY)) ?? null
  } catch {
    return null
  }
}

export async function clearWebDirectoryHandle(): Promise<void> {
  try {
    const d = await openHandleDb()
    await d.delete(HANDLE_STORE, HANDLE_KEY)
  } catch {
    // Ignore when IndexedDB is unavailable
  }
}

export function isNetworkPathSupported(): boolean {
  if (typeof window === 'undefined') return false
  return !!window.desktop?.networkPath || typeof (window as unknown as DirectoryPickerWindow).showDirectoryPicker === 'function'
}

export async function pickNetworkFolder(): Promise<{ path: string; name: string } | null> {
  if (typeof window !== 'undefined' && window.desktop?.networkPath) {
    const picked = await window.desktop.networkPath.pickFolder()
    if (!picked) return null
    const name = picked.split(/[/\\]/).filter(Boolean).pop() ?? picked
    return { path: picked, name }
  }
  const picker = (window as unknown as DirectoryPickerWindow).showDirectoryPicker
  if (typeof picker === 'function') {
    const handle = await picker({ id: 'smuttje-nas', mode: 'readwrite' })
    await saveWebDirectoryHandle(handle)
    return { path: handle.name, name: handle.name }
  }
  throw new Error('Network path sync is not supported in this browser')
}

async function ensureWebHandle(interactive: boolean): Promise<DirectoryHandleLike> {
  const handle = await loadWebDirectoryHandle()
  if (!handle) throw new AuthError('No NAS folder selected')
  const mode = { mode: 'readwrite' as const }
  const current = handle.queryPermission ? await handle.queryPermission(mode) : 'granted'
  if (current === 'granted') return handle
  if (!interactive) throw new AuthError('Folder permission required')
  const next = handle.requestPermission ? await handle.requestPermission(mode) : 'denied'
  if (next !== 'granted') throw new AuthError('Folder permission denied')
  return handle
}

async function resolveDir(root: DirectoryHandleLike, relDir: string, create = false): Promise<DirectoryHandleLike> {
  let current = root
  for (const part of relDir.split('/').filter(Boolean)) {
    validateRelativeSegment(part)
    current = await current.getDirectoryHandle(part, { create })
  }
  return current
}

function createWebFsTransport(interactive: boolean): NetworkPathTransport {
  let cachedHandle: DirectoryHandleLike | null = null
  const getRoot = async () => {
    if (!cachedHandle) cachedHandle = await ensureWebHandle(interactive)
    return cachedHandle
  }

  return {
    async test() {
      const root = await getRoot()
      // Touch an iterator to verify the mounted share is actually reachable
      const iter = root.entries()
      await iter.next()
    },
    async list() {
      const root = await getRoot()
      const entries: NetworkListedEntry[] = []
      const walk = async (dir: DirectoryHandleLike, prefix: string) => {
        for await (const [name, handle] of dir.entries()) {
          if (name.startsWith('.') && name !== '.recipe-app') continue
          const relPath = prefix ? `${prefix}/${name}` : name
          if (handle.kind === 'directory') {
            entries.push({ path: relPath, name, isDirectory: true, modifiedTime: '' })
            await walk(handle, relPath)
          } else {
            const file = await handle.getFile()
            entries.push({
              path: relPath,
              name,
              isDirectory: false,
              modifiedTime: `${Math.floor(file.lastModified)}:${file.size}`,
            })
          }
        }
      }
      await walk(root, '')
      return entries
    },
    async mkdir(_rootPath, relPath) {
      const root = await getRoot()
      await resolveDir(root, relPath, true)
    },
    async read(_rootPath, relPath) {
      const root = await getRoot()
      const dir = await resolveDir(root, dirname(relPath), false)
      const fh = await dir.getFileHandle(validateRelativeSegment(basename(relPath)))
      const file = await fh.getFile()
      return new Uint8Array(await file.arrayBuffer())
    },
    async write(_rootPath, relPath, data) {
      const root = await getRoot()
      const dir = await resolveDir(root, dirname(relPath), true)
      const fh = await dir.getFileHandle(validateRelativeSegment(basename(relPath)), { create: true })
      const writable = await fh.createWritable()
      const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
      await writable.write(buffer)
      await writable.close()
      const file = await fh.getFile()
      return { modifiedTime: `${Math.floor(file.lastModified)}:${file.size}` }
    },
    async remove(_rootPath, relPath) {
      const root = await getRoot()
      const dir = await resolveDir(root, dirname(relPath), false)
      try {
        await dir.removeEntry(validateRelativeSegment(basename(relPath)))
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
      }
    },
  }
}

export function getDefaultNetworkPathTransport(interactive = false): NetworkPathTransport {
  if (typeof window !== 'undefined' && window.desktop?.networkPath) {
    return window.desktop.networkPath
  }
  if (typeof window !== 'undefined' && typeof (window as unknown as DirectoryPickerWindow).showDirectoryPicker === 'function') {
    return createWebFsTransport(interactive)
  }
  throw new Error('Network path sync is not supported on this platform')
}

function mapNetworkError(error: unknown): never {
  if (error instanceof AuthError || error instanceof NasUnreachableError) throw error
  const msg = error instanceof Error ? error.message : String(error)
  if (
    error instanceof DOMException &&
    (error.name === 'NotFoundError' || error.name === 'NotReadableError' || error.name === 'InvalidStateError')
  ) {
    throw new NasUnreachableError(msg)
  }
  if (msg.includes('ENOENT') || isUnreachableError(error)) {
    throw new NasUnreachableError(msg)
  }
  throw error instanceof Error ? error : new Error(msg)
}

export class NetworkPathDrive {
  private rootPath: string
  private transport: NetworkPathTransport

  constructor(rootPath: string, transport: NetworkPathTransport = getDefaultNetworkPathTransport(false)) {
    const trimmed = rootPath.trim()
    if (!trimmed) throw new Error('Network path is required')
    this.rootPath = trimmed
    this.transport = transport
  }

  async target() {
    try {
      await this.transport.test(this.rootPath)
      return { root: this.rootPath, account: 'network' }
    } catch (error) {
      mapNetworkError(error)
    }
  }

  async listRecursive(_root: string): Promise<{ files: RemoteEntry[]; folders: Map<string, string> }> {
    try {
      const entries = await this.transport.list(this.rootPath)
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
      mapNetworkError(error)
    }
  }

  async ensureFolder(dirPath: string, folders: Map<string, string>): Promise<string> {
    if (folders.has(dirPath)) return folders.get(dirPath)!
    const name = validateRelativeSegment(basename(dirPath))
    const parent = await this.ensureFolder(dirname(dirPath), folders)
    const relPath = parent ? `${parent}/${name}` : name
    try {
      await this.transport.mkdir(this.rootPath, relPath)
    } catch (error) {
      mapNetworkError(error)
    }
    folders.set(dirPath, relPath)
    return relPath
  }

  async downloadText(id: string): Promise<string> {
    try {
      const bytes = await this.transport.read(this.rootPath, id)
      return new TextDecoder().decode(bytes)
    } catch (error) {
      mapNetworkError(error)
    }
  }

  async downloadBlob(id: string): Promise<Blob> {
    try {
      const bytes = await this.transport.read(this.rootPath, id)
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      return new Blob([buffer], { type: mimeTypeForPath(id) })
    } catch (error) {
      mapNetworkError(error)
    }
  }

  async upload({ id, name, parentId, mimeType, body }: Parameters<RemoteDrive['upload']>[0]): Promise<DriveFile> {
    const safeName = validateRelativeSegment(name)
    const relPath = id ?? (parentId ? `${parentId}/${safeName}` : safeName)
    const data = typeof body === 'string'
      ? new TextEncoder().encode(body)
      : new Uint8Array(await body.arrayBuffer())
    try {
      const { modifiedTime } = await this.transport.write(this.rootPath, relPath, data)
      return { id: relPath, name: safeName, mimeType, modifiedTime }
    } catch (error) {
      mapNetworkError(error)
    }
  }

  async trash(id: string): Promise<void> {
    try {
      await this.transport.remove(this.rootPath, id)
    } catch (error) {
      mapNetworkError(error)
    }
  }
}
