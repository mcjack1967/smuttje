import { useStore, type Recipe } from '../store'
import { useRecipeFilter, type RecipeSort } from './hooks'
import { RecipeImage } from './Markdown'
import { dirname } from '../lib/paths'
import { getMeta, imageRefs } from '../lib/recipe'

export function FilterBar({ filter, sortable }: { filter: ReturnType<typeof useRecipeFilter>; sortable?: boolean }) {
  const { allTags, t } = useStore()
  const toggle = (tag: string) =>
    filter.setTags(filter.tags.includes(tag) ? filter.tags.filter((x) => x !== tag) : [...filter.tags, tag])
  return (
    <div className="filter-bar">
      <div className="search-row">
        <input type="search" value={filter.query} placeholder={t('search')} onChange={(e) => filter.setQuery(e.target.value)} />
        {sortable && (
          <label className="sort">
            {t('sortBy')}
            <select value={filter.sort} onChange={(e) => filter.setSort(e.target.value as RecipeSort)}>
              <option value="cooked">{t('sortCooked')}</option>
              <option value="name">{t('sortName')}</option>
            </select>
          </label>
        )}
      </div>
      {allTags.length > 0 && (
        <div className="chips scroll">
          <button className={`chip ${filter.tags.length === 0 ? 'active' : ''}`} onClick={() => filter.setTags([])}>
            {t('allTags')}
          </button>
          {allTags.map((tag) => (
            <button key={tag} className={`chip ${filter.tags.includes(tag) ? 'active' : ''}`} onClick={() => toggle(tag)}>
              {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function RecipeCard({ recipe, onClick }: { recipe: Recipe; onClick: () => void }) {
  const { t } = useStore()
  const prep = getMeta(recipe.doc, 'prepTime')
  const cook = getMeta(recipe.doc, 'cookTime')
  const servings = getMeta(recipe.doc, 'servings')
  return (
    <button className="card" onClick={onClick}>
      <RecipeImage src={imageRefs(recipe.content)[0]} baseDir={dirname(recipe.path)} className="card-img" />
      <div className="card-body">
        {recipe.tags.length > 0 && (
          <div className="labels">
            {recipe.tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        )}
        <h3>{recipe.doc.title}</h3>
        <div className="meta-line">
          {prep && <span>🔪 {prep}</span>}
          {cook && <span>⏱ {cook}</span>}
          {servings && <span>🍽 {t('servingsShort', { n: servings })}</span>}
          <span title={t('cookedTimes', { n: recipe.cookCount })}>🍳 {recipe.cookCount}×</span>
        </div>
      </div>
    </button>
  )
}

export function RecipePicker({ onPick, onClose }: { onPick: (r: Recipe) => void; onClose: () => void }) {
  const { recipes, t } = useStore()
  const filter = useRecipeFilter(recipes)
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{t('chooseRecipe')}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t('cancel')}>
            ✕
          </button>
        </div>
        <FilterBar filter={filter} />
        <ul className="pick-list">
          {filter.filtered.map((r) => (
            <li key={r.path}>
              <button onClick={() => onPick(r)}>
                <strong>{r.doc.title}</strong>
                {r.tags.length > 0 && <small>{r.tags.join(', ')}</small>}
              </button>
            </li>
          ))}
          {filter.filtered.length === 0 && <li className="muted">{t('noRecipes')}</li>}
        </ul>
      </div>
    </div>
  )
}
