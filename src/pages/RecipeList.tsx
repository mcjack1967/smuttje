import { useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useRecipeFilter } from '../components/hooks'
import { FilterBar, RecipeCard } from '../components/RecipeBits'
import { recipeUrl } from '../routes'
import { useStore } from '../store'

export function RecipeList() {
  const { recipes, t, loaded, settings } = useStore()
  const navigate = useNavigate()
  const filter = useRecipeFilter(recipes, 'recipes.listFilter')
  const [params, setParams] = useSearchParams()

  // The page lives in the URL so "back" from a recipe returns to it.
  const pages = Math.max(1, Math.ceil(filter.filtered.length / settings.pageSize))
  const page = Math.min(pages, Math.max(1, Number(params.get('page')) || 1))
  const setPage = (p: number) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (p > 1) next.set('page', String(p))
        else next.delete('page')
        return next
      },
      { replace: true },
    )
  const visible = filter.filtered.slice((page - 1) * settings.pageSize, page * settings.pageSize)

  const filterKey = JSON.stringify([filter.query, filter.tags, filter.sort, settings.pageSize])
  const prevFilterKey = useRef(filterKey)
  useEffect(() => {
    if (prevFilterKey.current === filterKey) return
    prevFilterKey.current = filterKey
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey])

  return (
    <div className="page">
      <FilterBar filter={filter} sortable />
      {loaded && filter.filtered.length === 0 && (
        <div className="empty">
          <p>{t('noRecipes')}</p>
          {recipes.length === 0 && <p className="muted">{t('noRecipesHint')}</p>}
        </div>
      )}
      <div className="grid">
        {visible.map((r) => (
          <RecipeCard key={r.path} recipe={r} onClick={() => navigate(recipeUrl(r.path))} />
        ))}
      </div>
      {pages > 1 && (
        <nav className="pager">
          <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label={t('prevPage')}>
            ←
          </button>
          <span className="muted">{t('pageOf', { page, pages })}</span>
          <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label={t('nextPage')}>
            →
          </button>
        </nav>
      )}
      <button className="fab" onClick={() => navigate('/new')} aria-label={t('newRecipe')} title={t('newRecipe')}>
        +
      </button>
    </div>
  )
}
