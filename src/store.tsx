import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { translate, type Language, type TKey } from './i18n'
import { clearToken, getToken, preloadGoogleScript, revoke } from './lib/auth'
import { clearAll, db, imageData, type RecipeRecord } from './lib/db'
import { AuthError } from './lib/drive'
import {
  buildShoppingList,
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
import { downloadImage, syncWithDrive, type DocName } from './lib/sync'
import { parseSyncedSettings, pickSyncedSettings, type PageSize, type RecipeSort } from './lib/settings'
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
  clientId: string
  folderId: string
  folderName: string
  /** Client secret of the Google "Desktop app" OAuth client (desktop app only) */
  clientSecret: string
  pageSize: PageSize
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

const SETTINGS_KEY = 'recipes.settings'
const SYNCED_KEYS = ['language', 'pageSize', 'recipeSort', 'tagClusters'] as const

function loadSettings(): Settings {
  const defaults: Settings = {
    language: navigator.language.startsWith('de') ? 'de' : 'en',
    clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '',
    folderId: '',
    folderName: '',
    clientSecret: '',
    pageSize: 20,
    // Before it became a setting, the sort order was stored separately.
    recipeSort: localStorage.getItem('recipes.sort') === 'name' ? 'name' : 'cooked',
    tagClusters: [],
  }
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>
    return { ...defaults, ...stored, clientId: stored.clientId || defaults.clientId }
  } catch {
    return defaults
  }
}

const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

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

function useStoreImpl() {
  const [settings, setSettings] = useState<Settings>(loadSettings)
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
  const syncAgain = useRef(false)
  const syncTimer = useRef<number | undefined>(undefined)
  const imageUrls = useRef(new Map<string, string>())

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
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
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
      if (!s.clientId || !s.folderId) {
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
        const token = await getToken(s, interactive)
        if (!token) {
          setSync((p) => ({ ...p, status: 'signedOut' }))
          return
        }
        setSync((p) => ({ ...p, status: 'syncing', error: undefined }))
        const result = await syncWithDrive(token, s.folderId)
        await reload()
        setSync({ status: 'idle', lastSync: Date.now(), conflicts: result.conflicts })
      } catch (e) {
        if (e instanceof AuthError) {
          clearToken()
          setSync((p) => ({ ...p, status: 'signedOut' }))
        } else {
          setSync((p) => ({ ...p, status: 'error', error: e instanceof Error ? e.message : String(e) }))
        }
      } finally {
        syncing.current = false
        if (syncAgain.current) {
          syncAgain.current = false
          void runSync(false)
        }
      }
    },
    [reload],
  )

  const scheduleSync = useCallback(() => {
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => void runSync(false), 2000)
  }, [runSync])

  useEffect(() => {
    void reload().then(() => runSync(false))
    if (settingsRef.current.clientId) preloadGoogleScript().catch(() => {})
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
      const tx = d.transaction('docs', 'readwrite')
      const prev = await tx.store.get(name)
      await tx.store.put({ ...prev, name, data, dirty: true })
      await tx.done
      scheduleSync()
    },
    [scheduleSync],
  )

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      const next = { ...settingsRef.current, ...patch }
      settingsRef.current = next
      setSettings(next)
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      if (SYNCED_KEYS.some((k) => k in patch)) void saveDoc('settings', pickSyncedSettings(next))
      if (patch.clientId) preloadGoogleScript().catch(() => {})
      if (patch.folderId !== undefined || patch.clientId !== undefined || patch.clientSecret !== undefined) void runSync(false)
    },
    [runSync, saveDoc],
  )

  const connect = useCallback(() => runSync(true), [runSync])

  const getAccessToken = useCallback(
    (interactive: boolean) => getToken(settingsRef.current, interactive),
    [],
  )

  const disconnect = useCallback(() => {
    revoke()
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
    async (path: string): Promise<string | null> => {
      const cached = imageUrls.current.get(path)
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
        const token = await getAccessToken(false)
        if (!token) return null
        data = await (await downloadImage(token, rec.driveId)).arrayBuffer()
        await d.put('images', { path: rec.path, mimeType: rec.mimeType, data, driveId: rec.driveId, dirty: rec.dirty })
      } else if (data && !rec.data) {
        // Migrate legacy Blob records while they are still readable.
        await d.put('images', { path: rec.path, mimeType: rec.mimeType, data, driveId: rec.driveId, dirty: rec.dirty })
      }
      if (!data) return null
      const url = URL.createObjectURL(new Blob([data], { type: rec.mimeType }))
      imageUrls.current.set(path, url)
      return url
    },
    [getAccessToken],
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
          await d.put('images', { path: rel, data: await file.arrayBuffer(), mimeType: file.type, dirty: true })
          imageUrls.current.delete(rel)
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

  /** Adds the meal plan entries in [from, to] (default: the whole plan) from today on to the shopping list. */
  const generateShopping = useCallback(
    (from = '', to = '9999-12-31') =>
      updateShopping((prev) => buildShoppingList(mealPlan, recipeMap, from, to, toISODate(new Date()), prev)),
    [mealPlan, recipeMap, updateShopping],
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
    await clearAll()
    imageUrls.current.clear()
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
    generateShopping,
    prunePastShopping,
    recipeTemplate,
    resetLocal,
  }
}

export type Store = ReturnType<typeof useStoreImpl>

const StoreContext = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreImpl()
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('StoreProvider missing')
  return s
}
