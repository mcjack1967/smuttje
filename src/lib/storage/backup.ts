import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { openDB } from 'idb'
import { createDrive, DOC_NAMES, APP_DIR, type SyncTarget } from '../sync/sync'
import { db, imageData } from './db'
import { createZip, type ZipEntry } from './zip'

export const BACKUP_FREQUENCIES = ['off', 'daily', 'weekly', 'monthly'] as const
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number]
export const isBackupFrequency = (v: unknown): v is BackupFrequency => BACKUP_FREQUENCIES.some((f) => f === v)

export const BACKUP_DESTINATIONS = ['local', 'sync'] as const
export type BackupDestination = (typeof BACKUP_DESTINATIONS)[number]
export const isBackupDestination = (v: unknown): v is BackupDestination => BACKUP_DESTINATIONS.some((d) => d === v)

export const BACKUP_DIR = 'backups'
export const BACKUP_FILE_RE = /^\d{8}(?:_\d{6})?_backup_smuttje\.zip$/

const DAY_MS = 24 * 60 * 60 * 1000
const INTERVAL_MS: Record<Exclude<BackupFrequency, 'off'>, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
}

const pad2 = (n: number) => String(n).padStart(2, '0')

export function formatDateStamp(date: Date = new Date()): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
}

export function formatBackupFilename(date: Date = new Date(), existingNames?: Iterable<string>): string {
  const stamp = formatDateStamp(date)
  const base = `${stamp}_backup_smuttje.zip`
  if (!existingNames) return base
  const existing = new Set(existingNames)
  if (!existing.has(base)) return base
  const time = `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  return `${stamp}_${time}_backup_smuttje.zip`
}

export function formatExportFilename(date: Date = new Date()): string {
  return `${formatDateStamp(date)}_recipes_smuttje.zip`
}

export function normalizeRetention(value: unknown, fallback = 5): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(365, Math.floor(n))
}

export function isBackupDue(frequency: BackupFrequency, lastBackupAt: number | undefined, now = Date.now()): boolean {
  if (frequency === 'off') return false
  if (!lastBackupAt) return true
  return now - lastBackupAt >= INTERVAL_MS[frequency]
}

export function backupsToPrune(names: string[], retention: number): string[] {
  const keep = normalizeRetention(retention)
  const matching = names.filter((n) => BACKUP_FILE_RE.test(n)).sort((a, b) => b.localeCompare(a))
  return matching.slice(keep)
}

export async function buildLibraryZip(includeAppDocs: boolean, now = new Date()): Promise<{ bytes: Uint8Array; recipeCount: number }> {
  const d = await db()
  const enc = new TextEncoder()
  const entries: ZipEntry[] = []

  const recipes = (await d.getAll('recipes')).filter((r) => !r.deleted)
  for (const rec of recipes) {
    entries.push({ path: rec.path, data: enc.encode(rec.content), date: new Date(rec.updatedAt || now.getTime()) })
  }

  for (const meta of await d.imageMetadata()) {
    const img = await d.get('images', meta.path)
    if (!img) continue
    const buf = await imageData(img)
    if (!buf) continue
    entries.push({ path: img.path, data: new Uint8Array(buf), date: now })
  }

  if (includeAppDocs) {
    for (const name of DOC_NAMES) {
      const doc = await d.get('docs', name)
      if (!doc) continue
      entries.push({
        path: `${APP_DIR}/${name}.json`,
        data: enc.encode(JSON.stringify(doc.data, null, 2)),
        date: now,
      })
    }
  }

  return { bytes: createZip(entries), recipeCount: recipes.length }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function triggerBrowserDownload(bytes: Uint8Array, filename: string) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const blob = new Blob([buffer], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export async function exportRecipesZip(now = new Date()): Promise<{ filename: string; recipeCount: number }> {
  const { bytes, recipeCount } = await buildLibraryZip(false, now)
  const filename = formatExportFilename(now)
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: filename,
      data: uint8ToBase64(bytes),
      directory: Directory.Cache,
    })
    await Share.share({ title: filename, url: uri })
    return { filename, recipeCount }
  }
  triggerBrowserDownload(bytes, filename)
  return { filename, recipeCount }
}

// ---- Web File System Access API backup folder handle ------------------------

interface BackupDirHandleLike {
  name: string
  entries(): AsyncIterableIterator<[string, { kind: string; name: string }]>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(): Promise<{ write(data: BufferSource | Blob): Promise<void>; close(): Promise<void> }>
  }>
  removeEntry(name: string): Promise<void>
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>
}

interface PickerWindow {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<BackupDirHandleLike>
}

const BACKUP_HANDLE_DB = 'recipes-backup-handles'
const BACKUP_HANDLE_STORE = 'handles'
const BACKUP_HANDLE_KEY = 'local-backup-root'

async function openBackupHandleDb() {
  return openDB(BACKUP_HANDLE_DB, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(BACKUP_HANDLE_STORE)) d.createObjectStore(BACKUP_HANDLE_STORE)
    },
  })
}

async function loadWebBackupHandle(): Promise<BackupDirHandleLike | null> {
  try {
    const d = await openBackupHandleDb()
    return (await d.get(BACKUP_HANDLE_STORE, BACKUP_HANDLE_KEY)) ?? null
  } catch {
    return null
  }
}

async function saveWebBackupHandle(handle: BackupDirHandleLike): Promise<void> {
  const d = await openBackupHandleDb()
  await d.put(BACKUP_HANDLE_STORE, handle, BACKUP_HANDLE_KEY)
}

export function isLocalBackupFolderPickable(): boolean {
  if (typeof window === 'undefined') return false
  if (window.desktop?.networkPath) return true
  return typeof (window as unknown as PickerWindow).showDirectoryPicker === 'function'
}

export async function pickLocalBackupFolder(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  if (window.desktop?.networkPath) {
    return window.desktop.networkPath.pickFolder()
  }
  const picker = (window as unknown as PickerWindow).showDirectoryPicker
  if (typeof picker !== 'function') return null
  try {
    const handle = await picker({ id: 'smuttje-backup-folder', mode: 'readwrite' })
    await saveWebBackupHandle(handle)
    return handle.name
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
}

export interface BackupRunResult {
  filename: string
  pruned: number
  destination: BackupDestination
}

export async function saveBackupToSync(target: SyncTarget, retention: number, now = new Date()): Promise<BackupRunResult> {
  const { drive, folder } = createDrive(target)
  const { root } = await drive.target(folder)
  const { files, folders } = await drive.listRecursive(root)
  const parentId = await drive.ensureFolder(BACKUP_DIR, folders)

  const existingBackups = files.filter((f) => {
    const prefix = `${BACKUP_DIR}/`
    if (!f.path.startsWith(prefix)) return false
    const rel = f.path.slice(prefix.length)
    return !rel.includes('/') && BACKUP_FILE_RE.test(rel)
  })
  const existingNames = existingBackups.map((f) => f.path.slice(BACKUP_DIR.length + 1))

  const { bytes } = await buildLibraryZip(true, now)
  const filename = formatBackupFilename(now, existingNames)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  await drive.upload({
    name: filename,
    parentId,
    mimeType: 'application/zip',
    body: new Blob([buffer], { type: 'application/zip' }),
  })

  const allNames = [...existingNames, filename]
  const toDelete = new Set(backupsToPrune(allNames, retention))
  let pruned = 0
  for (const file of existingBackups) {
    const name = file.path.slice(BACKUP_DIR.length + 1)
    if (toDelete.has(name)) {
      await drive.trash(file.id)
      pruned++
    }
  }

  return { filename, pruned, destination: 'sync' }
}

const NATIVE_BACKUP_DIR = 'Smuttje/backups'

export async function saveBackupToLocal(
  localPath: string,
  retention: number,
  interactive: boolean,
  now = new Date(),
): Promise<BackupRunResult | null> {
  const { bytes } = await buildLibraryZip(true, now)

  // Desktop Electron: write directly to the selected local folder and enforce retention
  if (typeof window !== 'undefined' && window.desktop?.networkPath) {
    const root = localPath.trim()
    if (!root) {
      if (!interactive) return null
      throw new Error('Please choose a local backup folder first.')
    }
    const entries = await window.desktop.networkPath.list(root)
    const existingNames = entries
      .filter((e) => !e.isDirectory && !e.path.includes('/') && BACKUP_FILE_RE.test(e.name))
      .map((e) => e.name)
    const filename = formatBackupFilename(now, existingNames)
    await window.desktop.networkPath.write(root, filename, bytes)
    const prune = backupsToPrune([...existingNames, filename], retention)
    for (const name of prune) {
      await window.desktop.networkPath.remove(root, name)
    }
    return { filename, pruned: prune.length, destination: 'local' }
  }

  // Capacitor Android/iOS: store in Documents/Smuttje/backups and enforce retention
  if (Capacitor.isNativePlatform()) {
    await Filesystem.mkdir({ path: NATIVE_BACKUP_DIR, directory: Directory.Documents, recursive: true }).catch(() => {})
    const listed = await Filesystem.readdir({ path: NATIVE_BACKUP_DIR, directory: Directory.Documents }).catch(() => ({ files: [] }))
    const existingNames = listed.files.map((f) => f.name).filter((n) => BACKUP_FILE_RE.test(n))
    const filename = formatBackupFilename(now, existingNames)
    await Filesystem.writeFile({
      path: `${NATIVE_BACKUP_DIR}/${filename}`,
      data: uint8ToBase64(bytes),
      directory: Directory.Documents,
    })
    const prune = backupsToPrune([...existingNames, filename], retention)
    for (const name of prune) {
      await Filesystem.deleteFile({ path: `${NATIVE_BACKUP_DIR}/${name}`, directory: Directory.Documents }).catch(() => {})
    }
    return { filename, pruned: prune.length, destination: 'local' }
  }

  // Web with File System Access API directory handle
  const handle = await loadWebBackupHandle()
  if (handle) {
    const perm = (await handle.queryPermission?.({ mode: 'readwrite' })) ?? 'granted'
    const granted = perm === 'granted' || (interactive && (await handle.requestPermission?.({ mode: 'readwrite' })) === 'granted')
    if (granted) {
      const existingNames: string[] = []
      for await (const [name, entry] of handle.entries()) {
        if (entry.kind === 'file' && BACKUP_FILE_RE.test(name)) existingNames.push(name)
      }
      const filename = formatBackupFilename(now, existingNames)
      const fh = await handle.getFileHandle(filename, { create: true })
      const writable = await fh.createWritable()
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      await writable.write(buffer)
      await writable.close()
      const prune = backupsToPrune([...existingNames, filename], retention)
      for (const name of prune) {
        await handle.removeEntry(name).catch(() => {})
      }
      return { filename, pruned: prune.length, destination: 'local' }
    }
    if (!interactive) return null
  }

  // Fallback for browsers without File System Access API: manual download only
  if (!interactive) return null
  const filename = formatBackupFilename(now)
  triggerBrowserDownload(bytes, filename)
  return { filename, pruned: 0, destination: 'local' }
}
