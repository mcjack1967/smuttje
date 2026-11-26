import { useEffect, useMemo, useState } from 'react'
import { isExternalUrl, resolvePath } from '../lib/paths'
import { useStore, type Recipe } from '../store'

export function useImageUrl(src: string | undefined, baseDir: string): string | null {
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
  return resolved?.key === key ? resolved.url : null
}

export type RecipeSort = 'cooked' | 'name'
const SORT_KEY = 'recipes.sort'

export function useRecipeFilter(recipes: Recipe[]) {
  const [query, setQuery] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [sort, setSortState] = useState<RecipeSort>(() => (localStorage.getItem(SORT_KEY) === 'name' ? 'name' : 'cooked'))
  const setSort = (s: RecipeSort) => {
    localStorage.setItem(SORT_KEY, s)
    setSortState(s)
  }
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = recipes.filter(
      (r) =>
        tags.every((tag) => r.tags.includes(tag)) &&
        (!q || r.doc.title.toLowerCase().includes(q) || r.content.toLowerCase().includes(q)),
    )
    // recipes are already sorted by name, and sort() is stable
    return sort === 'cooked' ? [...list].sort((a, b) => b.cookCount - a.cookCount) : list
  }, [recipes, query, tags, sort])
  return { query, setQuery, tags, setTags, sort, setSort, filtered }
}
