import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { translate, type Language, type TKey } from './i18n'
import { clearToken, getToken, preloadGoogleScript, revoke } from './lib/auth'
import { clearAll, db, imageData, type RecipeRecord } from './lib/db'
import { DEVICE_SETTINGS, saveDeviceSettings } from './lib/deviceSettings'
import { AuthError } from './lib/drive'
import { disconnectOneDrive, oneDriveToken } from './lib/oneDriveAuth'
import { webDavFolder } from './lib/webDav'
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
} from './lib/plan'
import { basename, dirname, relativePath } from './lib/paths'
import { getTags, parseRecipe, safeFileName, serializeRecipe, type RecipeDoc } from './lib/recipe'
import { downloadImage, syncWithDrive, TargetMismatch, type DocName, type Provider } from './lib/sync'
import { isWeekday, parseSyncedSettings, pickSyncedSettings, type PageSize, type RecipeSort, type Weekday } from './lib/settings'
import type { TagCluster } from './lib/tags'
import { templateMarkdown } from './lib/template'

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
  webDavUrl: string
  webDavUser: string
  microsoftClientId: string
  clientId: string
  folderId: string
  folderName: string
  /** Client secret of the Google "Desktop app" OAuth client (desktop app only) */
  clientSecret: string
  pageSize: PageSize
  weekStartsOn: Weekday
  recipeSort: RecipeSort
  tagClusters: TagCluster[]
}

// eslint-disable-next-line react-refresh/only-export-components
export { PAGE_SIZES, RECIPE_SORTS, type PageSize, type RecipeSort } from './lib/settings'

export type SyncStatus = 'local' | 'signedOut' | 'idle' | 'syncing' | 'error' | 'offline'

export interface SyncState {
  status: SyncStatus
  lastSync?: number
  error?: string
  conflicts: string[]
}

const SYNCED_KEYS = ['language', 'pageSize', 'recipeSort', 'tagClusters', 'weekStartsOn'] as const

function loadSettings(stored: Partial<Settings>): Settings {
  const defaults: Settings = {
    language: navigator.language.startsWith('de') ? 'de' : 'en',
    provider: 'google',
    webDavUrl: '',
    webDavUser: '',
    microsoftClientId: import.meta.env.VITE_MICROSOFT_CLIENT_ID ?? '',
    clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '',
    folderId: '',
    folderName: '',
    clientSecret: '',
    pageSize: 20,
    weekStartsOn: 1,
    recipeSort: 'cooked',
    tagClusters: [],
  }
  return { ...defaults, ...stored, clientId: stored.clientId || defaults.clientId,
    provider: stored.provider === 'onedrive' || stored.provider === 'webdav' ? stored.provider : 'google',
    microsoftClientId: stored.microsoftClientId || defaults.microsoftClientId,
    weekStartsOn: isWeekday(stored.weekStartsOn) ? stored.weekStartsOn : defaults.weekStartsOn }
}

const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const folderFor = (s: Settings) => s.provider === 'webdav' ? s.webDavUrl : s.folderId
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
  const davPassword = useRef('')
  const tokenFor = useCallback((s: Settings, interactive: boolean) => s.provider === 'webdav' ? davPassword.current
    : s.provider === 'onedrive' ? oneDriveToken(s.microsoftClientId, interactive) : getToken(s, interactive), [])
  const syncAgain = useRef(false)
  const syncTimer = useRef<number | undefined>(undefined)
  const [imageUrls, setImageUrls] = useState(() => new Map<string, string>())
  useEffect(() => () => imageUrls.forEach(url => URL.revokeObjectURL(url)), [imageUrls])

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
      if (s.provider === 'webdav' ? !s.webDavUrl || !s.webDavUser : s.provider === 'onedrive' ? !s.microsoftClientId : !s.clientId || !s.folderId) {
        setSync((p) => ({ ...p, status: 'local' }))
        return
      }
      if (!navigator.onLine) {
        setSync((p) => ({ ...p, status: 'offline' }))
        return
      }
      if (syncing.current) {
        syncAgain.current = true
        return
      }
      syncing.current = true
      try {
        setSync((p) => ({ ...p, status: 'syncing', error: undefined }))
        const token = await tokenFor(s, interactive)
        if (!token) {
          setSync((p) => ({ ...p, status: 'signedOut' }))
          return
        }
        const result = await libraryLock(() => syncWithDrive(token, folderFor(s), s.provider, s.webDavUser))
        if (result.imagesChanged) setImageUrls(new Map())
        await reload()
        setSync({ status: 'idle', lastSync: Date.now(), conflicts: result.conflicts })
      } catch (e) {
        if (e instanceof AuthError) {
          if (s.provider === 'onedrive') await disconnectOneDrive(s.microsoftClientId).catch(() => {})
          else if (s.provider === 'webdav') davPassword.current = ''
          else clearToken()
          setSync((p) => s.provider === 'webdav' ? { ...p, status: 'error', error: e.message } : { ...p, status: 'signedOut' })
        } else {
          setSync((p) => ({ ...p, status: 'error', error: e instanceof TargetMismatch
            ? translate(s.language, 'targetMismatch') : e instanceof Error ? e.message : String(e) }))
        }
      } finally {
        syncing.current = false
        if (syncAgain.current) {
          syncAgain.current = false
          void runSync(false)
        }
      }
    },
    [reload, tokenFor],
  )

  const scheduleSync = useCallback(() => {
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => void runSync(false), 2000)
  }, [runSync])

  useEffect(() => {
    void reload().then(() => runSync(false)).catch((error: unknown) =>
      setSync(p => ({ ...p, status: 'error', error: error instanceof Error ? error.message : String(error) })))
    if (settingsRef.current.provider === 'google' && settingsRef.current.clientId) preloadGoogleScript().catch(() => {})
    const onWake = () => void runSync(false)
    window.addEventListener('focus', onWake)
    window.addEventListener('online', onWake)
    const interval = window.setInterval(onWake, 5 * 60_000)
    return () => {
      window.removeEventListener('focus', onWake)
      window.removeEventListener('online', onWake)
      window.clearInterval(interval)
    }
  }, [reload, runSync])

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
      const connectionChange = ['folderId', 'clientId', 'clientSecret', 'provider', 'microsoftClientId', 'webDavUrl', 'webDavUser'].some(k => k in patch)
      if (connectionChange && syncing.current) return
      if (patch.provider) davPassword.current = ''
      const next = { ...settingsRef.current, ...patch }
      settingsRef.current = next
      setSettings(next)
      void saveDeviceSettings(next).catch((error: unknown) =>
        setSync({ status: 'error', conflicts: [], error: error instanceof Error ? error.message : String(error) }))
      if (SYNCED_KEYS.some((k) => k in patch)) void saveDoc('settings', pickSyncedSettings(next))
      if (patch.clientId) preloadGoogleScript().catch(() => {})
      if (connectionChange) {
        setSync({ status: 'local', conflicts: [] })
        void runSync(false)
      }
    },
    [runSync, saveDoc],
  )

  const connect = useCallback(() => runSync(true), [runSync])
  const connectWebDav = (folder: string, user: string, password: string) => {
    if (settingsRef.current.provider !== 'webdav' || syncing.current) return
    const url = webDavFolder(folder.trim())
    if (!user.trim() || user.includes(':') || !password) throw new Error('Invalid WebDAV credentials')
    davPassword.current = password
    updateSettings({ webDavUrl: url, webDavUser: user.trim() })
  }

  const getAccessToken = useCallback(
    (interactive: boolean) => getToken(settingsRef.current, interactive),
    [],
  )

  const disconnect = useCallback(async () => {
    if (syncing.current) return
    const s = settingsRef.current
    if (s.provider === 'onedrive') await disconnectOneDrive(s.microsoftClientId)
    else if (s.provider === 'webdav') davPassword.current = ''
    else revoke()
    setSync((p) => ({ ...p, status: 'signedOut' }))
  }, [])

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
    async (path: string): Promise<string | null> => libraryLock(async () => {
      const cached = imageUrls.get(path)
      if (cached) return cached
      const d = await db()
      let rec = await d.get('images', path)
      if (!rec) {
        // Fallback: match by file name anywhere (e.g. Obsidian-style embeds)
        const name = basename(path).toLowerCase()
        const key = (await d.getAllKeys('images')).find((k) => basename(k).toLowerCase() === name)
        if (key) rec = await d.get('images', key)
      }
      if (!rec) return null
      let data = await imageData(rec)
      if (!data && rec.driveId) {
        const s = settingsRef.current
        const token = await tokenFor(s, false)
        if (!token) return null
        data = await (await downloadImage(token, rec.driveId, folderFor(s), s.provider, s.webDavUser)).arrayBuffer()
        await d.put('images', { ...rec, data })
      } else if (data && !rec.data) {
        // Migrate legacy Blob records while they are still readable.
        await d.put('images', { path: rec.path, mimeType: rec.mimeType, data, driveId: rec.driveId, dirty: rec.dirty })
      }
      if (!data) return null
      const url = URL.createObjectURL(new Blob([data], { type: rec.mimeType }))
      imageUrls.set(path, url)
      return url
    }),
    [imageUrls, tokenFor],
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
    hasWebDavPassword: !!davPassword.current,
    disconnect,
    syncNow: () => runSync(true),
    getAccessToken,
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
