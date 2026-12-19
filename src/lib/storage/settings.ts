import type { Language } from '../../i18n'
import type { TagCluster } from '../domain/tags'

export const PAGE_SIZES = [10, 20, 50] as const
export type PageSize = (typeof PAGE_SIZES)[number]

export const RECIPE_SORTS = ['cooked', 'name'] as const
export type RecipeSort = (typeof RECIPE_SORTS)[number]

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const
export type Weekday = (typeof WEEKDAYS)[number]
export const isWeekday = (value: unknown): value is Weekday => WEEKDAYS.some((day) => day === value)

export const SHARE_FORMATS = ['markdown', 'html', 'pdf'] as const
export type ShareFormat = (typeof SHARE_FORMATS)[number]
export const isShareFormat = (value: unknown): value is ShareFormat => SHARE_FORMATS.some(format => value === format)

export const EDITOR_MODES = ['markdown', 'form'] as const
export type EditorMode = (typeof EDITOR_MODES)[number]
export const isEditorMode = (value: unknown): value is EditorMode => EDITOR_MODES.some((mode) => value === mode)

export interface BasicShoppingItem {
  id: string
  name: string
  quantity?: number
  unit?: string
}

/** Settings shared across devices via `.recipe-app/settings.json`. */
export interface SyncedSettings {
  language: Language
  pageSize: PageSize
  recipeSort: RecipeSort
  weekStartsOn: Weekday
  shareFormat: ShareFormat
  editorMode: EditorMode
  tagClusters: TagCluster[]
  basicShoppingItems: BasicShoppingItem[]
}

export function pickSyncedSettings(s: SyncedSettings): SyncedSettings {
  return { language: s.language, pageSize: s.pageSize, recipeSort: s.recipeSort, tagClusters: s.tagClusters, weekStartsOn: s.weekStartsOn, shareFormat: s.shareFormat, editorMode: s.editorMode, basicShoppingItems: s.basicShoppingItems }
}

/** The valid synced settings from a downloaded document (invalid or missing fields are left out). */
export function parseSyncedSettings(data: unknown): Partial<SyncedSettings> {
  const d = (data ?? {}) as Record<string, unknown>
  const out: Partial<SyncedSettings> = {}
  if (d.language === 'de' || d.language === 'en') out.language = d.language
  if (isWeekday(d.weekStartsOn)) out.weekStartsOn = d.weekStartsOn
  if (isShareFormat(d.shareFormat)) out.shareFormat = d.shareFormat
  if (isEditorMode(d.editorMode)) out.editorMode = d.editorMode
  if (PAGE_SIZES.includes(d.pageSize as PageSize)) out.pageSize = d.pageSize as PageSize
  if (RECIPE_SORTS.includes(d.recipeSort as RecipeSort)) out.recipeSort = d.recipeSort as RecipeSort
  if (Array.isArray(d.tagClusters)) {
    out.tagClusters = d.tagClusters
      .filter((c): c is TagCluster => !!c && typeof c.id === 'string' && Array.isArray(c.tags))
      .map((c) => ({ id: c.id, name: typeof c.name === 'string' ? c.name : '', tags: c.tags.filter((t) => typeof t === 'string') }))
  }
  if (Array.isArray(d.basicShoppingItems)) {
    out.basicShoppingItems = d.basicShoppingItems
      .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
      .filter((i) => typeof i.id === 'string' && typeof i.name === 'string')
      .map((i) => ({
        id: i.id as string,
        name: i.name as string,
        quantity: typeof i.quantity === 'number' && Number.isFinite(i.quantity) ? i.quantity : undefined,
        unit: typeof i.unit === 'string' ? i.unit : undefined,
      }))
  }
  return out
}
