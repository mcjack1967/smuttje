import type { Language } from '../i18n'
import type { TagCluster } from './tags'

export const PAGE_SIZES = [10, 20, 50] as const
export type PageSize = (typeof PAGE_SIZES)[number]

export const RECIPE_SORTS = ['cooked', 'name'] as const
export type RecipeSort = (typeof RECIPE_SORTS)[number]

/** Settings shared across devices via `.recipe-app/settings.json`. */
export interface SyncedSettings {
  language: Language
  pageSize: PageSize
  recipeSort: RecipeSort
  tagClusters: TagCluster[]
}

export function pickSyncedSettings(s: SyncedSettings): SyncedSettings {
  return { language: s.language, pageSize: s.pageSize, recipeSort: s.recipeSort, tagClusters: s.tagClusters }
}

/** The valid synced settings from a downloaded document (invalid or missing fields are left out). */
export function parseSyncedSettings(data: unknown): Partial<SyncedSettings> {
  const d = (data ?? {}) as Record<string, unknown>
  const out: Partial<SyncedSettings> = {}
  if (d.language === 'de' || d.language === 'en') out.language = d.language
  if (PAGE_SIZES.includes(d.pageSize as PageSize)) out.pageSize = d.pageSize as PageSize
  if (RECIPE_SORTS.includes(d.recipeSort as RecipeSort)) out.recipeSort = d.recipeSort as RecipeSort
  if (Array.isArray(d.tagClusters)) {
    out.tagClusters = d.tagClusters
      .filter((c): c is TagCluster => !!c && typeof c.id === 'string' && Array.isArray(c.tags))
      .map((c) => ({ id: c.id, name: typeof c.name === 'string' ? c.name : '', tags: c.tags.filter((t) => typeof t === 'string') }))
  }
  return out
}
