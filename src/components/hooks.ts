import { useEffect, useMemo, useState } from 'react'
import { isExternalUrl, resolvePath } from '../lib/paths'
import { matchesTags } from '../lib/tags'
import { useStore, type Recipe } from '../store'

/** Object URL of a recipe image: `undefined` while loading, `null` if there is none or it can't be loaded. */
export function useImageUrl(src: string | undefined, baseDir: string): string | null | undefined {
  const { getImageUrl } = useStore()
  const [resolved, setResolved] = useState<{ key: string; url: string | null } | null>(null)
  const key = src && !isExternalUrl(src) ? resolvePath(baseDir, src) : ''
  useEffect(() => {
    if (!key) return
    let active = true
    getImageUrl(key)
      .then((url) => active && setResolved({ key, url }))
      .catch(() => active && setResolved({ key, url: null }))
    return () => {
      active = false
    }
  }, [key, getImageUrl])
  if (!src) return null
  if (isExternalUrl(src)) return src
  return resolved?.key === key ? resolved.url : undefined
}

export type RecipeSort = 'cooked' | 'name'
const SORT_KEY = 'recipes.sort'

function loadFilter(key?: string): { query: string; tags: string[] } {
  try {
    const f = key ? JSON.parse(sessionStorage.getItem(key) ?? 'null') : null
    if (f && typeof f.query === 'string' && Array.isArray(f.tags)) return f
  } catch {
    // ignore invalid stored state
  }
  return { query: '', tags: [] }
}

/** `persistKey` keeps query and tags for the session, so they survive navigating to a recipe and back. */
export function useRecipeFilter(recipes: Recipe[], persistKey?: string) {
  const { settings } = useStore()
  const [query, setQuery] = useState(() => loadFilter(persistKey).query)
  const [tags, setTags] = useState<string[]>(() => loadFilter(persistKey).tags)
  useEffect(() => {
    if (persistKey) sessionStorage.setItem(persistKey, JSON.stringify({ query, tags }))
  }, [persistKey, query, tags])
  const [sort, setSortState] = useState<RecipeSort>(() => (localStorage.getItem(SORT_KEY) === 'name' ? 'name' : 'cooked'))
  const setSort = (s: RecipeSort) => {
    localStorage.setItem(SORT_KEY, s)
    setSortState(s)
  }
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = recipes.filter(
      (r) =>
        matchesTags(r.tags, tags, settings.tagClusters) &&
        (!q || r.doc.title.toLowerCase().includes(q) || r.content.toLowerCase().includes(q)),
    )
    // recipes are already sorted by name, and sort() is stable
    return sort === 'cooked' ? [...list].sort((a, b) => b.cookCount - a.cookCount) : list
  }, [recipes, query, tags, sort, settings.tagClusters])
  return { query, setQuery, tags, setTags, sort, setSort, filtered }
}
