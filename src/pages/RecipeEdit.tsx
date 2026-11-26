import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { markdownPath } from '../lib/paths'
import { parseRecipe } from '../lib/recipe'
import { useStore } from '../store'
import { recipeUrl } from '../routes'

const NEW_RECIPE_TEMPLATE = `# 
\`\`\`
Vorbereitungszeit: 
Zubereitungszeit: 
Portionen: 
Tags: 
\`\`\`

## Zutaten

## Zubereitung

## Notizen
`

export function RecipeEdit() {
  const { path } = useParams()
  const { recipeMap, t, saveRecipe, addImage, deleteRecipe } = useStore()
  const navigate = useNavigate()
  const existing = path ? recipeMap.get(path) : undefined
  const [raw, setRaw] = useState(() => existing?.content ?? NEW_RECIPE_TEMPLATE)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const isNew = !existing

  useEffect(() => {
    // Place the cursor after "# " in the new-recipe template.
    if (isNew) {
      editor.current?.focus()
      editor.current?.setSelectionRange(2, 2)
    }
  }, [isNew])

  // Without an H1 the title comes from the file name, which new recipes don't have yet.
  const currentDoc = () => parseRecipe(raw, existing?.path ?? '.md')

  const insertAtCursor = (text: string) => {
    const el = editor.current
    setRaw((current) => {
      const start = el?.selectionStart ?? current.length
      const end = el?.selectionEnd ?? current.length
      const before = current.slice(0, start)
      return `${before}${before && !before.endsWith('\n') ? '\n' : ''}${text}\n${current.slice(end)}`
    })
  }

  const onImage = async (files: FileList | null) => {
    if (!files) return
    for (const file of Array.from(files)) {
      const rel = await addImage(file, existing?.path ?? null, currentDoc().title)
      insertAtCursor(`![](${markdownPath(rel)})`)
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
        <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
          {t('insertImage')}
        </button>
        {existing && (
          <button type="button" className="btn danger" onClick={onDelete}>
            {t('delete')}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={saving}>
          {t('save')}
        </button>
      </div>
      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => void onImage(e.target.files)} />
      {error && <p className="error">{error}</p>}
      <textarea
        ref={editor}
        className="raw-editor"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        rows={28}
        spellCheck={false}
      />
    </form>
  )
}
