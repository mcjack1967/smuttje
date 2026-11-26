import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Markdown, RecipeImage } from '../components/Markdown'
import { toISODate } from '../lib/plan'
import { dirname } from '../lib/paths'
import { getMeta, servingsNumber, splitLeadImage, type SectionKind } from '../lib/recipe'
import { useStore } from '../store'
import { editUrl } from '../routes'

export function RecipeView() {
  const { path = '' } = useParams()
  const { recipeMap, t, addToPlan } = useStore()
  const navigate = useNavigate()
  const recipe = recipeMap.get(path)
  const [planOpen, setPlanOpen] = useState(false)
  const [date, setDate] = useState(() => toISODate(new Date()))
  const [servings, setServings] = useState<number>(() => (recipe && servingsNumber(recipe.doc)) || 2)
  const [added, setAdded] = useState(false)

  if (!recipe) {
    return (
      <div className="page">
        <p>{t('notFound')}</p>
        <Link to="/">{t('back')}</Link>
      </div>
    )
  }
  const { doc } = recipe
  const baseDir = dirname(path)
  const prep = getMeta(doc, 'prepTime')
  const cook = getMeta(doc, 'cookTime')
  const servingsText = getMeta(doc, 'servings')
  const lead = splitLeadImage(doc.intro)
  const order: SectionKind[] = ['ingredients', 'steps', 'notes', 'other']
  const sections = doc.sections
    .filter((s) => s.body.trim())
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  const sectionTitle = (kind: SectionKind, heading: string) =>
    kind === 'ingredients' ? t('ingredients') : kind === 'steps' ? t('steps') : kind === 'notes' ? t('notes') : heading

  return (
    <article className="page recipe">
      <div className="toolbar">
        <button className="btn ghost" onClick={() => navigate(-1)}>
          ← {t('back')}
        </button>
        <div className="spacer" />
        <button className="btn" onClick={() => setPlanOpen((o) => !o)}>
          {t('addToPlan')}
        </button>
        <button className="btn" onClick={() => navigate(editUrl(path))}>
          {t('edit')}
        </button>
      </div>

      {planOpen && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            addToPlan(date, path, servings)
            setAdded(true)
            setPlanOpen(false)
          }}
        >
          <label>
            {t('date')}
            <input type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            {t('servings')}
            <input type="number" min={1} value={servings} onChange={(e) => setServings(Number(e.target.value) || 1)} />
          </label>
          <button className="btn primary" type="submit">
            {t('add')}
          </button>
        </form>
      )}
      {added && !planOpen && (
        <p className="notice">
          ✓ <Link to="/plan">{t('navPlan')}</Link>
        </p>
      )}

      {recipe.tags.length > 0 && (
        <div className="labels">
          {recipe.tags.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      )}
      <h1>{doc.title}</h1>
      {lead.image && <RecipeImage src={lead.image} baseDir={baseDir} alt={doc.title} className="recipe-hero" />}
      <div className="meta-line recipe-meta">
        {prep && <span title={t('prepTime')}>🔪 {prep}</span>}
        {cook && <span title={t('cookTime')}>⏱ {cook}</span>}
        {servingsText && <span title={t('servings')}>🍽 {t('servingsShort', { n: servingsText })}</span>}
        <span>🍳 {t('cookedTimes', { n: recipe.cookCount })}</span>
      </div>
      {lead.rest && <Markdown text={lead.rest} baseDir={baseDir} />}
      <div className="recipe-body">
        {sections.map((s, i) => (
          <section key={i} className={`section-${s.kind}`}>
            <h2>{sectionTitle(s.kind, s.heading)}</h2>
            <Markdown text={s.body} baseDir={baseDir} />
          </section>
        ))}
      </div>
    </article>
  )
}
