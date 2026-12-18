import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Markdown, RecipeImage } from '../components/Markdown'
import { toISODate } from '../lib/domain/plan'
import { dirname } from '../lib/domain/paths'
import { getMeta, isDraft, servingsNumber, splitLeadImage, type SectionKind } from '../lib/domain/recipe'
import { share } from '../lib/share/share'
import { useStore } from '../store'
import { editUrl } from '../routes'

export function RecipeView() {
  const { path = '' } = useParams()
  const { recipeMap, t, addToPlan, settings, getImageUrl } = useStore()
  const content = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const recipe = recipeMap.get(path)
  const [planOpen, setPlanOpen] = useState(false)
  const [date, setDate] = useState(() => toISODate(new Date()))
  const [servings, setServings] = useState<number>(() => (recipe && servingsNumber(recipe.doc)) || 2)
  const [added, setAdded] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const [sharing, setSharing] = useState(false)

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
  const wait = getMeta(doc, 'waitTime')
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
        <button
          className="btn icon"
          aria-label={t('share')}
          title={t('share')}
          disabled={sharing}
          onClick={async () => {
            if (!content.current) return
            setSharing(true)
            setShareNote('')
            try {
              const result = await share(doc.title, recipe.content, settings.shareFormat, {
                element: content.current, baseDir, getImageUrl, language: settings.language,
              })
              if (result === 'downloaded') setShareNote(t('downloaded'))
              if (result === 'print') setShareNote(t('saveAsPdf'))
            } catch (e) {
              setShareNote(e instanceof Error ? e.message : String(e))
            } finally {
              setSharing(false)
            }
          }}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="18" cy="5" r="2.5" />
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="19" r="2.5" />
            <path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4" />
          </svg>
        </button>
      </div>
      {shareNote && <p className="notice">{shareNote}</p>}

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

      <div ref={content}>
        {(recipe.tags.length > 0 || isDraft(doc)) && (
          <div className="labels">
            {isDraft(doc) && <span className="draft-badge">{t('draft')}</span>}
            {recipe.tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        )}
        <h1>{doc.title}</h1>
        {lead.image && <RecipeImage src={lead.image} baseDir={baseDir} alt={doc.title} className="recipe-hero" />}
        <div className="meta-line recipe-meta">
          {prep && <span title={t('prepTime')}>🔪 {prep}</span>}
          {wait && <span title={t('waitTime')}>⏳ {wait}</span>}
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
      </div>
    </article>
  )
}
