import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { RecipePicker } from '../components/RecipeBits'
import { GenerateShoppingButton } from '../components/GenerateShoppingButton'
import { addDays, isoWeek, startOfWeek, toISODate } from '../lib/plan'
import { servingsNumber } from '../lib/recipe'
import { useStore } from '../store'
import { recipeUrl } from '../routes'

export function MealPlanPage() {
  const { mealPlan, recipeMap, t, settings, addToPlan, updatePlanEntry, removePlanEntry } = useStore()
  const navigate = useNavigate()
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [today] = useState(() => toISODate(new Date()))
  const [pickFor, setPickFor] = useState<string | null>(null)
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const from = toISODate(days[0])
  const to = toISODate(days[6])
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(settings.language, opts)

  return (
    <div className="page plan">
      <div className="toolbar">
        <button className="btn" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="prev">
          ‹
        </button>
        <div className="week-title">
          <strong>{t('week', { n: isoWeek(weekStart) })}</strong>
          <small>
            {fmt(days[0], { day: '2-digit', month: '2-digit' })} – {fmt(days[6], { day: '2-digit', month: '2-digit', year: 'numeric' })}
          </small>
        </div>
        <button className="btn" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="next">
          ›
        </button>
        <button className="btn ghost" onClick={() => setWeekStart(startOfWeek(new Date()))}>
          {t('today')}
        </button>
      </div>

      <div className="days">
        {days.map((d) => {
          const iso = toISODate(d)
          const entries = mealPlan.entries.filter((e) => e.date === iso)
          return (
            <section key={iso} className={`day ${iso === today ? 'today' : ''}`}>
              <header>
                <strong>{fmt(d, { weekday: 'long' })}</strong>
                <small>{fmt(d, { day: '2-digit', month: '2-digit' })}</small>
                <button className="icon-btn" onClick={() => setPickFor(iso)} aria-label={t('addRecipe')} title={t('addRecipe')}>
                  +
                </button>
              </header>
              {entries.length === 0 && <p className="muted">{t('emptyDay')}</p>}
              <ul>
                {entries.map((e) => {
                  const r = recipeMap.get(e.recipePath)
                  return (
                    <li key={e.id}>
                      {r ? <Link to={recipeUrl(e.recipePath)}>{r.doc.title}</Link> : <s>{e.recipePath}</s>}
                      <div className="stepper">
                        <button onClick={() => updatePlanEntry(e.id, { servings: Math.max(1, e.servings - 1) })}>−</button>
                        <span title={t('servings')}>{e.servings}</span>
                        <button onClick={() => updatePlanEntry(e.id, { servings: e.servings + 1 })}>+</button>
                      </div>
                      <button className="icon-btn" onClick={() => removePlanEntry(e.id)} aria-label={t('delete')}>
                        ✕
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>

      <GenerateShoppingButton
        className="btn primary block"
        from={from} to={to} label={t('createShoppingList')} onAdded={() => navigate('/shopping')}
      />

      {pickFor && (
        <RecipePicker
          onClose={() => setPickFor(null)}
          onPick={(r) => {
            addToPlan(pickFor, r.path, servingsNumber(r.doc) ?? 2)
            setPickFor(null)
          }}
        />
      )}
    </div>
  )
}
