import { useEffect, useState } from 'react'
import { isExternalUrl, resolvePath } from '../lib/domain/paths'
import {
  emptyIngredientRow,
  emptyStepRow,
  type FormIngredientRow,
  type FormStepRow,
  type RecipeFormData,
} from '../lib/domain/recipeForm'
import { useStore } from '../store'

export type FormLinkTarget =
  | { kind: 'subtitle' }
  | { kind: 'notes' }
  | { kind: 'ingredient'; id: string }
  | { kind: 'step'; id: string }

interface Props {
  value: RecipeFormData
  baseDir: string
  isNew: boolean
  onChange: (next: RecipeFormData) => void
  onPickImage: () => void
  onFocusField: (target: FormLinkTarget) => void
}

export function RecipeFormEditor({ value, baseDir, isNew, onChange, onPickImage, onFocusField }: Props) {
  const { t, allTags, getImageUrl } = useStore()
  const [tagInput, setTagInput] = useState('')
  const [loadedImage, setLoadedImage] = useState<{ path: string; url: string | null } | null>(null)
  const localImagePath = value.image && !isExternalUrl(value.image) ? resolvePath(baseDir, value.image) : null

  useEffect(() => {
    if (!localImagePath) return
    let active = true
    void getImageUrl(localImagePath).then((url) => {
      if (active) setLoadedImage({ path: localImagePath, url })
    })
    return () => {
      active = false
    }
  }, [localImagePath, getImageUrl])

  const previewUrl = !value.image
    ? null
    : isExternalUrl(value.image)
      ? value.image
      : loadedImage?.path === localImagePath
        ? loadedImage.url
        : null

  const set = <K extends keyof RecipeFormData>(key: K, val: RecipeFormData[K]) => onChange({ ...value, [key]: val })

  const addTag = (rawTag: string) => {
    const cleaned = rawTag.trim().replace(/^#/, '')
    if (!cleaned) return
    if (!value.tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      set('tags', [...value.tags, cleaned])
    }
    setTagInput('')
  }

  const removeTag = (tag: string) => set('tags', value.tags.filter((x) => x !== tag))

  const suggestedTags = allTags.filter((tag) => !value.tags.some((x) => x.toLowerCase() === tag.toLowerCase())).slice(0, 12)

  return (
    <div className="recipe-form">
      <section className="panel">
        <label className="field">
          {t('formTitle')}
          <input
            value={value.title}
            placeholder={t('formTitlePlaceholder')}
            autoFocus={isNew}
            onChange={(e) => set('title', e.target.value)}
          />
        </label>
        <label className="field">
          {t('formSubtitle')}
          <input
            value={value.subtitle}
            placeholder={t('formSubtitlePlaceholder')}
            onFocus={() => onFocusField({ kind: 'subtitle' })}
            onChange={(e) => set('subtitle', e.target.value)}
          />
        </label>

        <div className="form-meta-grid">
          <label className="field">
            {t('servings')}
            <input value={value.servings} placeholder="2" onChange={(e) => set('servings', e.target.value)} />
          </label>
          <label className="field">
            {t('prepTime')}
            <input value={value.prepTime} placeholder="10 min" onChange={(e) => set('prepTime', e.target.value)} />
          </label>
          <label className="field">
            {t('waitTime')}
            <input value={value.waitTime} placeholder="30 min" onChange={(e) => set('waitTime', e.target.value)} />
          </label>
          <label className="field">
            {t('cookTime')}
            <input value={value.cookTime} placeholder="20 min" onChange={(e) => set('cookTime', e.target.value)} />
          </label>
        </div>

        <label className="form-checkbox">
          <input type="checkbox" checked={value.draft} onChange={(e) => set('draft', e.target.checked)} />
          <span>{t('draft')}</span>
        </label>
      </section>

      <section className="panel">
        <h2>{t('tags')}</h2>
        {value.tags.length > 0 && (
          <div className="chips">
            {value.tags.map((tag) => (
              <button key={tag} type="button" className="chip active" onClick={() => removeTag(tag)}>
                {tag} ×
              </button>
            ))}
          </div>
        )}
        <div className="add-row">
          <input
            value={tagInput}
            placeholder={t('tagPlaceholder')}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault()
                addTag(tagInput)
              }
            }}
          />
          <button type="button" className="btn" onClick={() => addTag(tagInput)}>
            {t('add')}
          </button>
        </div>
        {suggestedTags.length > 0 && (
          <div className="chips form-tag-suggestions">
            {suggestedTags.map((tag) => (
              <button key={tag} type="button" className="chip" onClick={() => addTag(tag)}>
                + {tag}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <h2>{t('formImage')}</h2>
        {value.image && (
          <div className="form-image-preview">
            {previewUrl && <img src={previewUrl} alt={value.title || t('formImage')} />}
            <div className="form-image-actions">
              <small className="muted">{value.image}</small>
              <button type="button" className="btn danger" onClick={() => set('image', '')}>
                {t('removeImage')}
              </button>
            </div>
          </div>
        )}
        <button type="button" className="btn" onClick={onPickImage}>
          {t('insertImage')}
        </button>
      </section>

      <section className="panel">
        <h2>{t('ingredients')}</h2>
        {value.ingredients.map((item) => {
          const updateIngredient = (patch: Partial<FormIngredientRow>) =>
            set(
              'ingredients',
              value.ingredients.map((row) => (row.id === item.id ? { ...row, ...patch } : row)),
            )
          const removeIngredient = () => {
            const next = value.ingredients.filter((row) => row.id !== item.id)
            set('ingredients', next.length > 0 ? next : [emptyIngredientRow()])
          }
          if (item.heading) {
            return (
              <div key={item.id} className="add-row">
                <input
                  value={item.name}
                  aria-label={t('formIngredientName')}
                  onChange={(e) => updateIngredient({ name: e.target.value })}
                />
                <button type="button" className="btn danger" onClick={removeIngredient}>
                  {t('delete')}
                </button>
              </div>
            )
          }
          return (
            <div key={item.id} className="add-row basic-item-row">
              <input
                value={item.name}
                placeholder={t('formIngredientName')}
                aria-label={t('formIngredientName')}
                onFocus={() => onFocusField({ kind: 'ingredient', id: item.id })}
                onChange={(e) => updateIngredient({ name: e.target.value })}
              />
              <input
                inputMode="decimal"
                value={item.quantity}
                placeholder={t('basicItemQuantity')}
                aria-label={t('basicItemQuantity')}
                onChange={(e) => updateIngredient({ quantity: e.target.value })}
              />
              <input
                value={item.unit}
                placeholder={t('basicItemUnit')}
                aria-label={t('basicItemUnit')}
                onChange={(e) => updateIngredient({ unit: e.target.value })}
              />
              <button type="button" className="btn danger" onClick={removeIngredient}>
                {t('delete')}
              </button>
            </div>
          )
        })}
        <button
          type="button"
          className="btn"
          onClick={() => set('ingredients', [...value.ingredients, emptyIngredientRow()])}
        >
          + {t('addIngredient')}
        </button>
      </section>

      <section className="panel">
        <h2>{t('steps')}</h2>
        {value.steps.map((step, index) => {
          const number = step.heading
            ? null
            : value.steps.slice(0, index + 1).filter((row) => !row.heading).length
          const updateStep = (patch: Partial<FormStepRow>) =>
            set(
              'steps',
              value.steps.map((row) => (row.id === step.id ? { ...row, ...patch } : row)),
            )
          const removeStep = () => {
            const next = value.steps.filter((row) => row.id !== step.id)
            set('steps', next.length > 0 ? next : [emptyStepRow()])
          }
          return (
            <div key={step.id} className="add-row step-row">
              {number !== null && <span className="step-number">{number}.</span>}
              <input
                value={step.text}
                placeholder={t('formStepPlaceholder')}
                aria-label={number !== null ? `${t('steps')} ${number}` : t('steps')}
                onFocus={() => onFocusField({ kind: 'step', id: step.id })}
                onChange={(e) => updateStep({ text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    set('steps', [...value.steps, emptyStepRow()])
                  }
                }}
              />
              <button type="button" className="btn danger" onClick={removeStep}>
                {t('delete')}
              </button>
            </div>
          )
        })}
        <button
          type="button"
          className="btn"
          onClick={() => set('steps', [...value.steps, emptyStepRow()])}
        >
          + {t('addStep')}
        </button>
      </section>

      <section className="panel">
        <label className="field">
          {t('notes')}
          <textarea
            value={value.notes}
            placeholder={t('formNotesHint')}
            rows={4}
            onFocus={() => onFocusField({ kind: 'notes' })}
            onChange={(e) => set('notes', e.target.value)}
          />
        </label>
      </section>
    </div>
  )
}
