import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { RecipePicker } from '../components/RecipeBits'
import { RecipeFormEditor, type FormLinkTarget } from '../components/RecipeFormEditor'
import { basename, dirname, markdownPath } from '../lib/domain/paths'
import { parseRecipe, serializeRecipe, type RecipeDoc } from '../lib/domain/recipe'
import { docToFormData, formDataToDoc, newFormBaseDoc, type RecipeFormData } from '../lib/domain/recipeForm'
import { newRecipeMarkdown, stripPlaceholders } from '../lib/domain/template'
import type { EditorMode } from '../lib/storage/settings'
import { useStore, type Recipe } from '../store'
import { recipeUrl } from '../routes'

export function RecipeEdit() {
  const { path } = useParams()
  const { recipes, recipeMap, settings, t, saveRecipe, addImage, deleteRecipe, recipeTemplate } = useStore()
  const navigate = useNavigate()
  const existing = path ? recipeMap.get(path) : undefined
  const headings = { ingredients: t('ingredients'), steps: t('steps'), notes: t('notes') }
  const [fresh] = useState(() => newRecipeMarkdown(recipeTemplate, headings))
  const [mode, setMode] = useState<EditorMode>(settings.editorMode)
  const [raw, setRaw] = useState(() => existing?.content ?? fresh.text)
  const [formBase, setFormBase] = useState<RecipeDoc>(() => existing?.doc ?? newFormBaseDoc())
  const [form, setForm] = useState<RecipeFormData>(() => docToFormData(existing?.doc ?? newFormBaseDoc()))
  const [activeField, setActiveField] = useState<FormLinkTarget>({ kind: 'notes' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [linkPicker, setLinkPicker] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const isNew = !existing
  const baseDir = existing ? dirname(existing.path) : ''

  useEffect(() => {
    // Place the cursor at the title of the new-recipe template in markdown mode.
    if (isNew && mode === 'markdown') {
      editor.current?.focus()
      editor.current?.setSelectionRange(fresh.cursor, fresh.cursor)
    }
  }, [isNew, fresh, mode])

  // Without an H1 the title comes from the file name, which new recipes don't have yet.
  // Placeholder lines the user didn't fill in (e.g. "- INGREDIENT") are dropped from new recipes.
  const docFromMarkdown = () =>
    existing ? parseRecipe(raw, existing.path) : parseRecipe(stripPlaceholders(raw, recipeTemplate), '.md')

  const currentDoc = () => (mode === 'form' ? formDataToDoc(form, formBase, headings) : docFromMarkdown())

  const switchMode = (next: EditorMode) => {
    if (next === mode) return
    if (next === 'form') {
      const doc = docFromMarkdown()
      const base = existing ? doc : { ...newFormBaseDoc(), ...doc }
      setFormBase(base)
      setForm(docToFormData(base))
    } else {
      const doc = formDataToDoc(form, formBase, headings)
      setRaw(serializeRecipe(doc))
    }
    setMode(next)
  }

  const insertAtCursor = (text: string) => {
    const el = editor.current
    setRaw((current) => {
      const start = el?.selectionStart ?? current.length
      const end = el?.selectionEnd ?? current.length
      const before = current.slice(0, start)
      return `${before}${before && !before.endsWith('\n') ? '\n' : ''}${text}\n${current.slice(end)}`
    })
  }

  const insertInline = (text: string) => {
    if (mode === 'form') {
      const append = (prev: string) => prev + (prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : '') + text
      setForm((current) => {
        if (activeField.kind === 'ingredient') {
          return {
            ...current,
            ingredients: current.ingredients.map((row) =>
              row.id === activeField.id ? { ...row, name: append(row.name) } : row,
            ),
          }
        }
        if (activeField.kind === 'step') {
          return {
            ...current,
            steps: current.steps.map((row) =>
              row.id === activeField.id ? { ...row, text: append(row.text) } : row,
            ),
          }
        }
        return { ...current, [activeField.kind]: append(current[activeField.kind]) }
      })
      return
    }
    const el = editor.current
    const start = el?.selectionStart ?? raw.length
    const end = el?.selectionEnd ?? raw.length
    setRaw((current) => current.slice(0, start) + text + current.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  const insertLink = (target: Recipe) => {
    setLinkPicker(false)
    // The file name is enough unless another recipe has the same one.
    const name = basename(target.path).replace(/\.md$/i, '')
    const unique = recipes.filter((r) => basename(r.path).replace(/\.md$/i, '').toLowerCase() === name.toLowerCase()).length === 1
    insertInline(`[[${unique ? name : target.path.replace(/\.md$/i, '')}]]`)
  }

  const onImage = async (files: FileList | null) => {
    if (!files) return
    for (const file of Array.from(files)) {
      const rel = await addImage(file, existing?.path ?? null, currentDoc().title)
      if (mode === 'form') {
        setForm((current) => ({ ...current, image: rel }))
      } else {
        insertAtCursor(`![](${markdownPath(rel)})`)
      }
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const doc = currentDoc()
    if (!doc.title.trim()) {
      setError(t('titleRequired'))
      return
    }
    setSaving(true)
    try {
      const newPath = await saveRecipe(existing?.path ?? null, doc)
      navigate(recipeUrl(newPath), { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  const onDelete = async () => {
    if (!existing || !confirm(t('confirmDelete', { name: existing.doc.title }))) return
    await deleteRecipe(existing.path)
    navigate('/', { replace: true })
  }

  return (
    <form className="page edit" onSubmit={onSave}>
      <div className="toolbar">
        <button type="button" className="btn ghost" onClick={() => navigate(-1)}>
          {t('cancel')}
        </button>
        <div className="spacer" />
        <button
          type="button"
          className="btn ghost"
          onClick={() => switchMode(mode === 'form' ? 'markdown' : 'form')}
        >
          {mode === 'form' ? t('editorMarkdown') : t('editorForm')}
        </button>
        <button type="button" className="btn" onClick={() => setLinkPicker(true)}>
          {t('insertLink')}
        </button>
        {mode === 'markdown' && (
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            {t('insertImage')}
          </button>
        )}
        {existing && (
          <button type="button" className="btn danger" onClick={onDelete}>
            {t('delete')}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={saving}>
          {t('save')}
        </button>
      </div>
      <input ref={fileInput} type="file" accept="image/*" multiple={mode === 'markdown'} hidden onChange={(e) => void onImage(e.target.files)} />
      {error && <p className="error">{error}</p>}
      {mode === 'form' ? (
        <RecipeFormEditor
          value={form}
          baseDir={baseDir}
          isNew={isNew}
          onChange={setForm}
          onPickImage={() => fileInput.current?.click()}
          onFocusField={setActiveField}
        />
      ) : (
        <textarea
          ref={editor}
          className="raw-editor"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          rows={28}
          spellCheck={false}
        />
      )}
      {linkPicker && <RecipePicker onPick={insertLink} onClose={() => setLinkPicker(false)} />}
    </form>
  )
}
