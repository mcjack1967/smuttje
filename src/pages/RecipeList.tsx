import { useNavigate } from 'react-router-dom'
import { useRecipeFilter } from '../components/hooks'
import { FilterBar, RecipeCard } from '../components/RecipeBits'
import { recipeUrl } from '../routes'
import { useStore } from '../store'

export function RecipeList() {
  const { recipes, t, loaded } = useStore()
  const navigate = useNavigate()
  const filter = useRecipeFilter(recipes)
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
        {filter.filtered.map((r) => (
          <RecipeCard key={r.path} recipe={r} onClick={() => navigate(recipeUrl(r.path))} />
        ))}
      </div>
      <button className="fab" onClick={() => navigate('/new')} aria-label={t('newRecipe')} title={t('newRecipe')}>
        +
      </button>
    </div>
  )
}
