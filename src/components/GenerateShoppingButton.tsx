import { useState } from 'react'
import { buildShoppingList, shoppingChoices, toISODate } from '../lib/domain/plan'
import { useStore } from '../store'

export function GenerateShoppingButton({ from = '', to = '9999-12-31', onAdded, className, label }: {
  from?: string; to?: string; onAdded?: () => void; className: string; label: string
}) {
  const { mealPlan, recipeMap, shopping, updateShopping, t } = useStore()
  const [selectionDate, setSelectionDate] = useState<string | null>(null)
  const choices = (today: string) => shoppingChoices(mealPlan, recipeMap, from, to, today, shopping)
  const add = (today: string, answers: Map<string, number>) => {
    updateShopping((prev) => buildShoppingList(mealPlan, recipeMap, from, to, today, prev, answers))
    setSelectionDate(null)
    onAdded?.()
  }
  return <>
    <button className={className} onClick={() => {
      const today = toISODate(new Date())
      if (choices(today).length) setSelectionDate(today)
      else add(today, new Map())
    }}>{label}</button>
    {selectionDate && <div className="modal-backdrop" onClick={() => setSelectionDate(null)}>
      <form className="modal ingredient-choices" role="dialog" aria-modal="true" aria-label={t('chooseIngredients')}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') setSelectionDate(null) }}
        onSubmit={(event) => {
          event.preventDefault()
          const answers = new Map<string, number>()
          new FormData(event.currentTarget).forEach((value, key) => answers.set(key, Number(value)))
          add(selectionDate, answers)
        }}>
        <div className="modal-header"><h2>{t('chooseIngredients')}</h2></div>
        {choices(selectionDate).map(({ key, recipe, date, optional, options }) => <fieldset key={key}>
          <legend>{recipe} · {date}</legend>
          {options.map((ingredient, i) => <label key={i}>
            <input type="radio" name={key} value={i} required defaultChecked={!optional && i === 0} /> {ingredient.raw}
          </label>)}
          {optional && <label><input type="radio" name={key} value="-1" defaultChecked /> {t('skipIngredient')}</label>}
        </fieldset>)}
        <div className="toolbar">
          <button type="submit" className="btn primary">{t('add')}</button>
          <button type="button" className="btn" onClick={() => setSelectionDate(null)}>{t('cancel')}</button>
        </div>
      </form>
    </div>}
  </>
}
