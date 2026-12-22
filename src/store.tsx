import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { translate, type Language, type TKey } from './i18n'
import { clearAll, db, type RecipeRecord } from './lib/storage/db'
import { loadImageUrl } from './lib/domain/imageUrl'
import { DEVICE_SETTINGS, saveDeviceSettings } from './lib/storage/deviceSettings'
import { AuthError } from './lib/sync/types'
import { NasLocalOnlyError, NasUnreachableError } from './lib/sync/nasHost'
import { clearWebDirectoryHandle, pickNetworkFolder } from './lib/sync/networkPath'
import { normalizeSftpConfig } from './lib/sync/sftp'
import { normalizeWebDavConfig, WEBDAV_KEYCHAIN_SENTINEL } from './lib/sync/webDav'
import {
  collectPlanRecipes,
  normalizeShopping,
  prunePastEntries,
  removePlanEntries,
  toISODate,
  uid,
  type MealPlan,
  type MealPlanEntry,
  type ShoppingList,
} from './lib/domain/plan'
import { dirname, relativePath } from './lib/domain/paths'
import { getTags, parseRecipe, safeFileName, serializeRecipe, type RecipeDoc } from './lib/domain/recipe'
import { downloadImage, resetSyncTarget, syncWithDrive, TargetMismatch, type DocName, type Provider, type SyncTarget } from './lib/sync/sync'
import {
  exportRecipesZip,
  isBackupDestination,
  isBackupDue,
  isBackupFrequency,
  normalizeRetention,
  pickLocalBackupFolder,
  saveBackupToLocal,
  saveBackupToSync,
  type BackupDestination,
  type BackupFrequency,
} from './lib/storage/backup'
import { isEditorMode, isShareFormat, isWeekday, parseSyncedSettings, pickSyncedSettings, type BasicShoppingItem, type EditorMode, type PageSize, type RecipeSort, type ShareFormat, type Weekday } from './lib/storage/settings'
import type { TagCluster } from './lib/domain/tags'
import { templateMarkdown } from './lib/domain/template'

export interface Recipe {
  path: string
  doc: RecipeDoc
  tags: string[]
  content: string
  dirty: boolean
  /** How often the recipe was planned in the meal plan */
  cookCount: number
}

export interface Settings {
  language: Language
  provider: Provider
  webdavUrl: string
  webdavUser: string
  sftpHost: string
  sftpPort: number
  sftpUser: string
  sftpPath: string
  networkPath: string
  backupFrequency: BackupFrequency
  backupRetention: number
  backupDestination: BackupDestination
  backupLocalPath: string
  lastBackupAt?: number
  pageSize: PageSize
  weekStartsOn: Weekday
  shareFormat: ShareFormat
  editorMode: EditorMode
  recipeSort: RecipeSort
  tagClusters: TagCluster[]
  basicShoppingItems: BasicShoppingItem[]
}

// eslint-disable-next-line react-refresh/only-export-components
export { PAGE_SIZES, RECIPE_SORTS, type PageSize, type RecipeSort } from './lib/storage/settings'

export type SyncStatus = 'local' | 'signedOut' | 'idle' | 'syncing' | 'error' | 'offline' | 'unreachable'

export interface SyncState {
  status: SyncStatus
  lastSync?: number
  error?: string
  targetMismatch?: boolean
  conflicts: string[]
}

const SYNCED_KEYS = ['language', 'pageSize', 'recipeSort', 'tagClusters', 'weekStartsOn', 'shareFormat', 'editorMode', 'basicShoppingItems'] as const
const DESKTOP_KEYCHAIN_SENTINEL = '__DESKTOP_KEYCHAIN__'

function normalizeProvider(p: unknown): Provider {
  if (p === 'sftp' || p === 'network') return p
  return 'webdav'
}

function loadSettings(stored: Partial<Settings>): Settings {
  const defaults: Settings = {
    language: navigator.language.startsWith('de') ? 'de' : 'en',
    provider: 'webdav',
    webdavUrl: '',
    webdavUser: '',
    sftpHost: '',
    sftpPort: 22,
    sftpUser: '',
    sftpPath: '',
    networkPath: '',
    backupFrequency: 'off',
    backupRetention: 5,
    backupDestination: 'local',
    backupLocalPath: '',
    pageSize: 20,
    weekStartsOn: 1,
    shareFormat: 'markdown',
    editorMode: 'markdown',
    recipeSort: 'cooked',
    tagClusters: [],
    basicShoppingItems: [],
  }
  return {
    ...defaults,
    ...stored,
    webdavUrl: typeof stored.webdavUrl === 'string' ? stored.webdavUrl : '',
    webdavUser: typeof stored.webdavUser === 'string' ? stored.webdavUser : '',
    provider: normalizeProvider(stored.provider),
    sftpPort: Number.isInteger(stored.sftpPort) && (stored.sftpPort ?? 0) > 0 ? stored.sftpPort! : 22,
    backupFrequency: isBackupFrequency(stored.backupFrequency) ? stored.backupFrequency : defaults.backupFrequency,
    backupRetention: normalizeRetention(stored.backupRetention, defaults.backupRetention),
    backupDestination: isBackupDestination(stored.backupDestination) ? stored.backupDestination : defaults.backupDestination,
    backupLocalPath: typeof stored.backupLocalPath === 'string' ? stored.backupLocalPath : '',
    lastBackupAt: typeof stored.lastBackupAt === 'number' && Number.isFinite(stored.lastBackupAt) ? stored.lastBackupAt : undefined,
    shareFormat: isShareFormat(stored.shareFormat) ? stored.shareFormat : defaults.shareFormat,
    editorMode: isEditorMode(stored.editorMode) ? stored.editorMode : defaults.editorMode,
    weekStartsOn: isWeekday(stored.weekStartsOn) ? stored.weekStartsOn : defaults.weekStartsOn,
  }
}

const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const libraryLock = <T,>(work: () => Promise<T>) => navigator.locks.request('recipes-cloud-sync', work)

async function resizeImage(file: File, maxSize = 1600): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 1_000_000) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.85))
  } catch {
    return file
  }
}

function useStoreImpl(initialSettings: Partial<Settings>) {
  const [settings, setSettings] = useState(() => loadSettings(initialSettings))
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [records, setRecords] = useState<RecipeRecord[]>([])
  const [mealPlan, setMealPlan] = useState<MealPlan>({ entries: [] })
  const mealPlanRef = useRef(mealPlan)
  mealPlanRef.current = mealPlan
  const [shopping, setShoppingState] = useState<ShoppingList>({ items: [] })
  const [recipeTemplate, setRecipeTemplate] = useState(() => templateMarkdown(undefined))
  const [loaded, setLoaded] = useState(false)
  const [sync, setSync] = useState<SyncState>({ status: 'local', conflicts: [] })
  const syncing = useRef(false)
  const backingUp = useRef(false)
  const sftpPassword = useRef('')
  const [hasSftpPassword, setHasSftpPassword] = useState(false)
  const hasDesktopKeychainPassword = useRef(false)
  const webdavPassword = useRef('')
  const [hasWebDavPassword, setHasWebDavPassword] = useState(false)
  const hasDesktopWebDavPassword = useRef(false)
  const buildTarget = useCallback(async (s: Settings, interactive: boolean): Promise<SyncTarget | null> => {
    if (s.provider === 'sftp') {
      const pw = sftpPassword.current || (hasDesktopKeychainPassword.current ? DESKTOP_KEYCHAIN_SENTINEL : '')
      if (!pw) return null
      return {
        provider: 'sftp',
        config: {
          host: s.sftpHost,
          port: s.sftpPort,
          user: s.sftpUser,
          password: pw,
          remotePath: s.sftpPath,
        },
      }
    }
    if (s.provider === 'network') {
      if (!s.networkPath) return null
      return { provider: 'network', folderPath: s.networkPath, interactive }
    }
    const pw = webdavPassword.current || (hasDesktopWebDavPassword.current ? WEBDAV_KEYCHAIN_SENTINEL : '')
    if (!s.webdavUrl || !s.webdavUser || !pw) return null
    return {
      provider: 'webdav',
      config: {
        url: s.webdavUrl,
        user: s.webdavUser,
        password: pw,
      },
    }
  }, [])
  const syncAgain = useRef(false)
  const syncTimer = useRef<number | undefined>(undefined)
  const [imageUrls, setImageUrls] = useState(() => new Map<string, Promise<string | null>>())
  useEffect(() => () => {
    imageUrls.forEach(p => void p.then(url => { if (url) URL.revokeObjectURL(url) }, () => {}))
    imageUrls.clear()
  }, [imageUrls])

  const t = useCallback(
    (key: TKey, vars?: Record<string, string | number>) => translate(settings.language, key, vars),
    [settings.language],
  )

  const reload = useCallback(async () => {
    const d = await db()
    const [recs, plan, shop, template, synced] = await Promise.all([
      d.getAll('recipes'),
      d.get('docs', 'mealplan'),
      d.get('docs', 'shopping'),
      d.get('docs', 'recipe-template'),
      d.get('docs', 'settings'),
    ])
    if (synced) {
      const next = { ...settingsRef.current, ...parseSyncedSettings(synced.data) }
      if (JSON.stringify(next) !== JSON.stringify(settingsRef.current)) {
        settingsRef.current = next
        setSettings(next)
        await saveDeviceSettings(next)
      }
    } else {
      // Not dirty: Drive's settings win if they exist, otherwise these are uploaded.
      await d.put('docs', { name: 'settings', data: pickSyncedSettings(settingsRef.current), dirty: false })
    }
    setRecords(recs)
    setMealPlan((plan?.data as MealPlan) ?? { entries: [] })
    setShoppingState(normalizeShopping(shop?.data as ShoppingList | undefined))
    setRecipeTemplate(templateMarkdown(template?.data))
    setLoaded(true)
  }, [])

  const parsedRecipes = useMemo(
    () =>
      records
        .filter((r) => !r.deleted)
        .map((r) => {
          const doc = parseRecipe(r.content, r.path)
          return { path: r.path, doc, tags: getTags(doc), content: r.content, dirty: r.dirty }
        })
        .sort((a, b) => a.doc.title.localeCompare(b.doc.title)),
    [records],
  )
  const recipes = useMemo<Recipe[]>(() => {
    const counts = new Map<string, number>()
    for (const e of mealPlan.entries) counts.set(e.recipePath, (counts.get(e.recipePath) ?? 0) + 1)
    return parsedRecipes.map((r) => ({ ...r, cookCount: counts.get(r.path) ?? 0 }))
  }, [parsedRecipes, mealPlan])
  const recipeMap = useMemo(() => new Map(recipes.map((r) => [r.path, r])), [recipes])
  const allTags = useMemo(() => [...new Set(recipes.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b)), [recipes])
  const pending = useMemo(() => records.filter((r) => r.dirty).length, [records])

  // ---- Sync ----------------------------------------------------------------

  const runSync = useCallback(
    async (interactive: boolean) => {
      const s = settingsRef.current
      const configured =
        s.provider === 'sftp'
          ? Boolean(s.sftpHost && s.sftpUser && s.sftpPath)
          : s.provider === 'network'
            ? Boolean(s.networkPath)
            : Boolean(s.webdavUrl && s.webdavUser)
      if (!configured) {
        setSync((p) => ({ ...p, status: 'local' }))
        return
      }
      if (s.provider === 'webdav' && !navigator.onLine) {
        setSync((p) => ({ ...p, status: 'offline' }))
        return
      }
      if (syncing.current) {
        syncAgain.current = true
        return
      }
      syncing.current = true
      try {
        setSync((p) => ({ ...p, status: 'syncing', error: undefined, targetMismatch: false }))
        const target = await buildTarget(s, interactive)
        if (!target) {
          setSync((p) => ({ ...p, status: 'signedOut' }))
          return
        }
        const result = await libraryLock(() => syncWithDrive(target))
        if (result.imagesChanged) setImageUrls(new Map())
        await reload()
        setSync({ status: 'idle', lastSync: Date.now(), conflicts: result.conflicts, targetMismatch: false })
      } catch (e) {
        if (e instanceof NasUnreachableError) {
          setSync((p) => ({ ...p, status: 'unreachable', error: translate(s.language, 'nasUnreachable'), targetMismatch: false }))
        } else if (e instanceof NasLocalOnlyError) {
          setSync((p) => ({ ...p, status: 'error', error: translate(s.language, 'nasLocalOnly'), targetMismatch: false }))
        } else if (e instanceof AuthError) {
          if (s.provider === 'sftp') {
            sftpPassword.current = ''
            hasDesktopKeychainPassword.current = false
            setHasSftpPassword(false)
            void window.desktop?.sftp?.clearPassword().catch(() => {})
            setSync((p) => ({ ...p, status: 'error', error: translate(s.language, 'sftpAuthError'), targetMismatch: false }))
          } else if (s.provider === 'network') {
            setSync((p) => ({ ...p, status: 'signedOut', targetMismatch: false }))
          } else {
            webdavPassword.current = ''
            hasDesktopWebDavPassword.current = false
            setHasWebDavPassword(false)
            void window.desktop?.webdav?.clearPassword().catch(() => {})
            setSync((p) => ({ ...p, status: 'error', error: translate(s.language, 'webdavAuthError'), targetMismatch: false }))
          }
        } else {
          const mismatch = e instanceof TargetMismatch
          setSync((p) => ({
            ...p,
            status: 'error',
            targetMismatch: mismatch,
            error: mismatch ? translate(s.language, 'targetMismatch') : e instanceof Error ? e.message : String(e),
          }))
        }
      } finally {
        syncing.current = false
        if (syncAgain.current) {
          syncAgain.current = false
          void runSync(false)
        }
      }
    },
    [buildTarget, reload],
  )

  const scheduleSync = useCallback(() => {
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => void runSync(false), 2000)
  }, [runSync])

  const runBackup = useCallback(
    async (interactive: boolean) => {
      if (backingUp.current) return null
      backingUp.current = true
      try {
        const s = settingsRef.current
        const retention = normalizeRetention(s.backupRetention)
        let res = null
        if (s.backupDestination === 'sync') {
          const target = await buildTarget(s, interactive)
          if (!target) {
            if (!interactive) return null
            throw new Error(translate(s.language, 'backupSyncNotConfigured'))
          }
          res = await saveBackupToSync(target, retention)
        } else {
          res = await saveBackupToLocal(s.backupLocalPath, retention, interactive)
        }
        if (res) {
          const next = { ...settingsRef.current, lastBackupAt: Date.now() }
          settingsRef.current = next
          setSettings(next)
          await saveDeviceSettings(next)
        }
        return res
      } finally {
        backingUp.current = false
      }
    },
    [buildTarget],
  )

  const checkScheduledBackup = useCallback(() => {
    const s = settingsRef.current
    if (!isBackupDue(s.backupFrequency, s.lastBackupAt)) return
    void runBackup(false).catch(() => {})
  }, [runBackup])

  useEffect(() => {
    const init = async () => {
      if (window.desktop?.sftp) {
        const saved = await window.desktop.sftp.hasPassword().catch(() => false)
        hasDesktopKeychainPassword.current = saved
        setHasSftpPassword(saved)
      }
      if (window.desktop?.webdav) {
        const saved = await window.desktop.webdav.hasPassword().catch(() => false)
        hasDesktopWebDavPassword.current = saved
        setHasWebDavPassword(saved)
      }
      await reload()
      await runSync(false)
      checkScheduledBackup()
    }
    void init().catch((error: unknown) =>
      setSync(p => ({ ...p, status: 'error', error: error instanceof Error ? error.message : String(error) })))
    const onWake = () => {
      void runSync(false)
      checkScheduledBackup()
    }
    window.addEventListener('focus', onWake)
    window.addEventListener('online', onWake)
    const interval = window.setInterval(onWake, 5 * 60_000)
    return () => {
      window.removeEventListener('focus', onWake)
      window.removeEventListener('online', onWake)
      window.clearInterval(interval)
    }
  }, [checkScheduledBackup, reload, runSync])

  // ---- Settings ------------------------------------------------------------

  const saveDoc = useCallback(
    async (name: DocName, data: unknown) => {
      const d = await db()
      await d.updateDoc(name, (prev) => ({ ...prev, name, data, dirty: true }))
      scheduleSync()
    },
    [scheduleSync],
  )

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      const connectionChange = ['webdavUrl', 'webdavUser', 'provider', 'sftpHost', 'sftpPort', 'sftpUser', 'sftpPath', 'networkPath'].some(k => k in patch)
      if (connectionChange && syncing.current) return
      if (patch.provider) {
        sftpPassword.current = ''
        if (!hasDesktopKeychainPassword.current) setHasSftpPassword(false)
        webdavPassword.current = ''
        if (!hasDesktopWebDavPassword.current) setHasWebDavPassword(false)
      }
      const next = { ...settingsRef.current, ...patch }
      settingsRef.current = next
      setSettings(next)
      void saveDeviceSettings(next).catch((error: unknown) =>
        setSync({ status: 'error', conflicts: [], error: error instanceof Error ? error.message : String(error) }))
      if (SYNCED_KEYS.some((k) => k in patch)) void saveDoc('settings', pickSyncedSettings(next))
      if (connectionChange) {
        setSync({ status: 'local', conflicts: [] })
        void runSync(false)
      }
    },
    [runSync, saveDoc],
  )

  const connect = useCallback(() => runSync(true), [runSync])
  const connectWebDav = async (url: string, user: string, password: string) => {
    if (settingsRef.current.provider !== 'webdav' || syncing.current) return
    const normalized = normalizeWebDavConfig({ url, user, password })
    webdavPassword.current = normalized.password
    setHasWebDavPassword(true)
    if (window.desktop?.webdav) {
      await window.desktop.webdav.savePassword(normalized.password)
      hasDesktopWebDavPassword.current = true
    }
    updateSettings({
      webdavUrl: normalized.url,
      webdavUser: normalized.user,
    })
  }
  const connectSftp = async (host: string, port: number, user: string, password: string, remotePath: string) => {
    if (settingsRef.current.provider !== 'sftp' || syncing.current) return
    const normalized = normalizeSftpConfig({ host, port, user, password, remotePath })
    sftpPassword.current = normalized.password
    setHasSftpPassword(true)
    if (window.desktop?.sftp) {
      await window.desktop.sftp.savePassword(normalized.password)
      hasDesktopKeychainPassword.current = true
    }
    updateSettings({
      sftpHost: normalized.host,
      sftpPort: normalized.port,
      sftpUser: normalized.user,
      sftpPath: normalized.remotePath,
    })
  }

  const connectNetworkPath = (folderPath: string) => {
    if (settingsRef.current.provider !== 'network' || syncing.current) return
    const trimmed = folderPath.trim()
    if (!trimmed) throw new Error('Network path is required')
    updateSettings({ networkPath: trimmed })
  }

  const pickNetworkPath = async (): Promise<string | null> => {
    if (syncing.current) return null
    const picked = await pickNetworkFolder()
    if (!picked) return null
    updateSettings({ networkPath: picked.path })
    return picked.path
  }

  const disconnect = useCallback(async () => {
    if (syncing.current) return
    const s = settingsRef.current
    if (s.provider === 'sftp') {
      sftpPassword.current = ''
      hasDesktopKeychainPassword.current = false
      setHasSftpPassword(false)
      await window.desktop?.sftp?.clearPassword().catch(() => {})
    } else if (s.provider === 'network') {
      await clearWebDirectoryHandle()
      updateSettings({ networkPath: '' })
      return
    } else {
      webdavPassword.current = ''
      hasDesktopWebDavPassword.current = false
      setHasWebDavPassword(false)
      await window.desktop?.webdav?.clearPassword().catch(() => {})
    }
    setSync((p) => ({ ...p, status: 'signedOut' }))
  }, [updateSettings])

  // ---- Recipes -------------------------------------------------------------

  const uniquePath = async (path: string) => {
    const d = await db()
    let candidate = path
    for (let i = 2; ; i++) {
      const existing = await d.get('recipes', candidate)
      if (!existing || existing.deleted) return candidate
      candidate = path.replace(/\.md$/i, ` ${i}.md`)
    }
  }

  const updatePlan = useCallback(
    (fn: (p: MealPlan) => MealPlan) => {
      setMealPlan((prev) => {
        const next = fn(prev)
        void saveDoc('mealplan', next)
        return next
      })
    },
    [saveDoc],
  )

  /** Removes the ingredients of deleted meal plan entries from the shopping list. */
  const dropFromShopping = useCallback(
    (entryIds: string[]) => {
      if (entryIds.length === 0) return
      setShoppingState((prev) => {
        const next = removePlanEntries(prev, new Set(entryIds))
        if (next !== prev) void saveDoc('shopping', next)
        return next
      })
    },
    [saveDoc],
  )

  const saveRecipe = useCallback(
    async (oldPath: string | null, doc: RecipeDoc): Promise<string> => {
      const d = await db()
      const dir = oldPath ? dirname(oldPath) : ''
      let path = joinPath(dir, `${safeFileName(doc.title)}.md`)
      if (path !== oldPath) path = await uniquePath(path)
      if (oldPath && path !== oldPath) {
        const old = await d.get('recipes', oldPath)
        if (old?.driveId) await d.put('recipes', { ...old, deleted: true, dirty: true })
        else if (old) await d.delete('recipes', oldPath)
        updatePlan((p) => ({ entries: p.entries.map((e) => (e.recipePath === oldPath ? { ...e, recipePath: path } : e)) }))
      }
      const base = await d.get('recipes', path)
      await d.put('recipes', {
        path,
        content: serializeRecipe(doc),
        driveId: base?.driveId,
        remoteModified: base?.remoteModified,
        dirty: true,
        deleted: false,
        updatedAt: Date.now(),
      })
      await reload()
      scheduleSync()
      return path
    },
    [reload, scheduleSync, updatePlan],
  )

  const deleteRecipe = useCallback(
    async (path: string) => {
      const d = await db()
      const rec = await d.get('recipes', path)
      if (rec?.driveId) await d.put('recipes', { ...rec, deleted: true, dirty: true, updatedAt: Date.now() })
      else await d.delete('recipes', path)
      dropFromShopping(mealPlanRef.current.entries.filter((e) => e.recipePath === path).map((e) => e.id))
      updatePlan((p) => ({ entries: p.entries.filter((e) => e.recipePath !== path) }))
      await reload()
      scheduleSync()
    },
    [dropFromShopping, reload, scheduleSync, updatePlan],
  )

  /** Stores an image next to the recipe (in `bilder/`) and returns the path relative to the recipe. */
  const addImage = useCallback(
    async (file: File, recipePath: string | null, title: string): Promise<string> => {
      const dir = recipePath ? dirname(recipePath) : ''
      const blob = await resizeImage(file)
      const ext = blob.type === 'image/jpeg' ? 'jpg' : (file.name.split('.').pop() ?? 'jpg').toLowerCase()
      const name = `${safeFileName(title || 'Bild').replace(/\s+/g, '-')}-${Date.now().toString(36)}.${ext}`
      const path = joinPath(joinPath(dir, 'bilder'), name)
      const d = await db()
      await d.put('images', { path, data: await blob.arrayBuffer(), mimeType: blob.type || file.type, dirty: true })
      scheduleSync()
      return relativePath(dir, path)
    },
    [scheduleSync],
  )

  const getImageUrl = useCallback(
    (path: string): Promise<string | null> => {
      const cached = imageUrls.get(path)
      if (cached) return cached
      const request = loadImageUrl(path, async id => {
        const s = settingsRef.current
        const target = await buildTarget(s, false)
        return target ? downloadImage(target, id) : null
      })
      imageUrls.set(path, request)
      const forget = () => { if (imageUrls.get(path) === request) imageUrls.delete(path) }
      void request.then(url => { if (!url) forget() }, forget)
      return request
    },
    [buildTarget, imageUrls],
  )

  const importFiles = useCallback(
    async (files: File[]): Promise<number> => {
      const d = await db()
      let n = 0
      for (const file of files) {
        const rel = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name
        if (/\.md$/i.test(rel)) {
          const existing = await d.get('recipes', rel)
          await d.put('recipes', {
            path: rel,
            content: await file.text(),
            driveId: existing?.driveId,
            remoteModified: existing?.remoteModified,
            dirty: true,
            deleted: false,
            updatedAt: Date.now(),
          })
          n++
        } else if (file.type.startsWith('image/')) {
          const previous = await d.get('images', rel)
          await d.put('images', { ...previous, path: rel, data: await file.arrayBuffer(), mimeType: file.type, dirty: true })
          setImageUrls(new Map())
          n++
        }
      }
      await reload()
      scheduleSync()
      return n
    },
    [reload, scheduleSync],
  )

  // ---- Meal plan & shopping --------------------------------------------------

  /** Plans the recipe and the recipes it references (optional ones only after asking). */
  const addToPlan = useCallback(
    (date: string, recipePath: string, servings: number) => {
      const recipe = recipeMap.get(recipePath)
      const paths = recipe
        ? collectPlanRecipes(recipe, recipes, (r, parent) =>
            confirm(t('confirmAddOptional', { name: r.doc.title, parent: parent.doc.title })),
          ).map((r) => r.path)
        : [recipePath]
      updatePlan((p) => ({ entries: [...p.entries, ...paths.map((path) => ({ id: uid(), date, recipePath: path, servings }))] }))
    },
    [recipeMap, recipes, t, updatePlan],
  )

  const updatePlanEntry = useCallback(
    (id: string, patch: Partial<MealPlanEntry>) =>
      updatePlan((p) => ({ entries: p.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
    [updatePlan],
  )

  const removePlanEntry = useCallback(
    (id: string) => {
      dropFromShopping([id])
      updatePlan((p) => ({ entries: p.entries.filter((e) => e.id !== id) }))
    },
    [dropFromShopping, updatePlan],
  )

  const updateShopping = useCallback(
    (fn: (s: ShoppingList) => ShoppingList) => {
      setShoppingState((prev) => {
        const next = fn(prev)
        void saveDoc('shopping', next)
        return next
      })
    },
    [saveDoc],
  )

  /** Removes shopping items that were only needed for past meals. */
  const prunePastShopping = useCallback(() => {
    const today = toISODate(new Date())
    setShoppingState((prev) => {
      const next = prunePastEntries(prev, today)
      if (next !== prev) void saveDoc('shopping', next)
      return next
    })
  }, [saveDoc])

  const resetLocal = useCallback(async () => {
    if (syncing.current) return
    await libraryLock(() => clearAll(DEVICE_SETTINGS))
    setImageUrls(new Map())
    await reload()
    void runSync(false)
  }, [reload, runSync])

  return {
    t,
    loaded,
    settings,
    updateSettings,
    sync,
    pending,
    connect,
    connectWebDav,
    hasWebDavPassword,
    connectSftp,
    hasSftpPassword,
    connectNetworkPath,
    pickNetworkPath,
    disconnect,
    switchSyncTarget: async () => {
      await libraryLock(() => resetSyncTarget())
      await reload()
      await runSync(true)
    },
    syncNow: () => runSync(true),
    recipes,
    recipeMap,
    allTags,
    saveRecipe,
    deleteRecipe,
    addImage,
    getImageUrl,
    importFiles,
    mealPlan,
    addToPlan,
    updatePlanEntry,
    removePlanEntry,
    shopping,
    updateShopping,
    prunePastShopping,
    recipeTemplate,
    resetLocal,
    exportRecipes: () => exportRecipesZip(),
    runBackup: () => runBackup(true),
    pickBackupFolder: async () => {
      const picked = await pickLocalBackupFolder()
      if (picked) updateSettings({ backupLocalPath: picked })
      return picked
    },
  }
}

export type Store = ReturnType<typeof useStoreImpl>

const StoreContext = createContext<Store | null>(null)

export function StoreProvider({ children, initialSettings }: { children: ReactNode; initialSettings: Partial<Settings> }) {
  const store = useStoreImpl(initialSettings)
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('StoreProvider missing')
  return s
}
