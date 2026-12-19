import { parseIngredient } from './ingredients'
import { markdownPath } from './paths'
import { uid } from './plan'
import {
  getMeta,
  getSection,
  getTags,
  isDraft,
  setMeta,
  splitLeadImage,
  type RecipeDoc,
  type Section,
} from './recipe'

export interface FormIngredientRow {
  id: string
  name: string
  quantity: string
  unit: string
  /** Preserves markdown subheadings like "### Für die Sauce" on round-trip. */
  heading?: boolean
}

export interface FormStepRow {
  id: string
  text: string
  /** Preserves markdown subheadings like "### Sauce" on round-trip. */
  heading?: boolean
}

export interface RecipeFormData {
  title: string
  subtitle: string
  image: string
  tags: string[]
  servings: string
  prepTime: string
  waitTime: string
  cookTime: string
  draft: boolean
  ingredients: FormIngredientRow[]
  steps: FormStepRow[]
  notes: string
}

export interface SectionHeadings {
  ingredients: string
  steps: string
  notes: string
}

export function emptyIngredientRow(): FormIngredientRow {
  return { id: uid(), name: '', quantity: '', unit: '' }
}

export function emptyStepRow(): FormStepRow {
  return { id: uid(), text: '' }
}

export function newFormBaseDoc(): RecipeDoc {
  return {
    title: '',
    hasTitleHeading: true,
    metaFormat: 'comment',
    meta: [
      { key: 'tags', value: '' },
      { key: 'serves', value: '' },
      { key: 'preperation_time', value: '' },
      { key: 'waiting_time', value: '' },
      { key: 'cooking_time', value: '' },
      { key: 'draft', value: 'false' },
    ],
    intro: '',
    sections: [],
  }
}

const NUM = String.raw`(?:\d*\s*[½⅓⅔¼¾⅕⅛]|\d+\/\d+|\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?)`
const QTY_PREFIX_RE = new RegExp(String.raw`^(${NUM}(?:\s*[-–]\s*${NUM})?)\s*`)

function parseSingleIngredient(text: string): { name: string; quantity: string; unit: string } {
  let rest = text
  let quantity = ''
  let unit = ''

  const qtyMatch = rest.match(QTY_PREFIX_RE)
  if (qtyMatch) {
    quantity = qtyMatch[1].trim()
    rest = rest.slice(qtyMatch[0].length)
  }

  const parsed = parseIngredient(text)
  if (parsed.unit) {
    const unitToken = rest.match(/^([^\s\d,()]+)(?=\s|$)/)
    if (unitToken) {
      unit = unitToken[1]
      rest = rest.slice(unitToken[0].length).trim()
    }
  }

  return { name: rest.trim(), quantity, unit }
}

export function parseIngredientRows(body: string): FormIngredientRow[] {
  const rows: FormIngredientRow[] = []
  for (const rawLine of body.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (/^#{1,6}\s/.test(trimmed)) {
      rows.push({ id: uid(), name: trimmed, quantity: '', unit: '', heading: true })
      continue
    }
    const stripped = trimmed.replace(/^[-*+]\s+/, '').trim()
    if (!stripped) continue

    if (stripped.includes('|')) {
      const alts = stripped.split('|').map((s) => s.trim()).filter(Boolean)
      const parsedAlts = alts.map(parseSingleIngredient)
      const first = parsedAlts[0]
      const sameQtyUnit =
        parsedAlts.length > 1 &&
        Boolean(first.quantity || first.unit) &&
        parsedAlts.every((a) => a.quantity === first.quantity && a.unit === first.unit && a.name)

      if (sameQtyUnit) {
        rows.push({
          id: uid(),
          name: parsedAlts.map((a) => a.name).join(' | '),
          quantity: first.quantity,
          unit: first.unit,
        })
      } else {
        // Keep heterogeneous alternative lines (e.g. "100 g Butter | 80 ml Öl") intact.
        rows.push({ id: uid(), name: stripped, quantity: '', unit: '' })
      }
      continue
    }

    rows.push({ id: uid(), ...parseSingleIngredient(stripped) })
  }
  return rows
}

export function serializeIngredientRows(rows: FormIngredientRow[]): string {
  const lines: string[] = []
  for (const row of rows) {
    const name = row.name.trim()
    const quantity = row.quantity.trim()
    const unit = row.unit.trim()
    if (row.heading) {
      if (name) lines.push(name)
      continue
    }
    if (!name && !quantity && !unit) continue
    if (name.includes('|') && (quantity || unit)) {
      const prefix = [quantity, unit].filter(Boolean).join(' ')
      const alts = name
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((alt) => (QTY_PREFIX_RE.test(alt) ? alt : `${prefix} ${alt}`))
      lines.push(`- ${alts.join(' | ')}`)
      continue
    }
    const parts = [quantity, unit, name].filter(Boolean)
    lines.push(`- ${parts.join(' ')}`)
  }
  return lines.join('\n')
}

export function parseStepRows(body: string): FormStepRow[] {
  const rows: FormStepRow[] = []
  for (const rawLine of body.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (/^#{1,6}\s/.test(trimmed)) {
      rows.push({ id: uid(), text: trimmed, heading: true })
      continue
    }
    const text = trimmed.replace(/^(?:\d+[.)]|[-*+])\s+/, '').trim()
    if (text) rows.push({ id: uid(), text })
  }
  return rows
}

export function serializeStepRows(rows: FormStepRow[]): string {
  const lines: string[] = []
  let num = 1
  for (const row of rows) {
    const text = row.text.trim()
    if (!text) continue
    if (row.heading) {
      lines.push(text)
      continue
    }
    lines.push(`${num++}. ${text}`)
  }
  return lines.join('\n')
}

export function docToFormData(doc: RecipeDoc): RecipeFormData {
  const { image, rest } = splitLeadImage(doc.intro)
  const ingredients = parseIngredientRows(getSection(doc, 'ingredients'))
  const steps = parseStepRows(getSection(doc, 'steps'))
  return {
    title: doc.title,
    subtitle: rest,
    image: image ?? '',
    tags: getTags(doc),
    servings: getMeta(doc, 'servings'),
    prepTime: getMeta(doc, 'prepTime'),
    waitTime: getMeta(doc, 'waitTime'),
    cookTime: getMeta(doc, 'cookTime'),
    draft: isDraft(doc),
    ingredients: ingredients.length > 0 ? ingredients : [emptyIngredientRow()],
    steps: steps.length > 0 ? steps : [emptyStepRow()],
    notes: getSection(doc, 'notes'),
  }
}

function upsertSection(
  sections: Section[],
  kind: 'ingredients' | 'steps' | 'notes',
  heading: string,
  body: string,
): Section[] {
  const idx = sections.findIndex((s) => s.kind === kind)
  const next = [...sections]
  if (idx >= 0) {
    next[idx] = { ...next[idx], body }
  } else if (body.trim()) {
    next.push({ kind, heading, body })
  }
  return next
}

export function formDataToDoc(
  form: RecipeFormData,
  base: RecipeDoc,
  headings: SectionHeadings,
): RecipeDoc {
  let doc: RecipeDoc = {
    ...base,
    title: form.title.trim(),
    hasTitleHeading: base.hasTitleHeading || Boolean(form.title.trim()),
  }

  doc = setMeta(doc, 'tags', form.tags.map((t) => t.trim()).filter(Boolean).join(', '))
  doc = setMeta(doc, 'servings', form.servings.trim())
  doc = setMeta(doc, 'prepTime', form.prepTime.trim())
  doc = setMeta(doc, 'waitTime', form.waitTime.trim())
  doc = setMeta(doc, 'cookTime', form.cookTime.trim())
  if (form.draft || base.metaFormat === 'comment' || base.meta.some((m) => /^(draft|entwurf)$/i.test(m.key.trim()))) {
    doc = setMeta(doc, 'draft', form.draft ? 'true' : 'false')
  }

  const introParts: string[] = []
  if (form.subtitle.trim()) introParts.push(form.subtitle.trim())
  if (form.image.trim()) introParts.push(`![](${markdownPath(form.image.trim())})`)
  doc.intro = introParts.join('\n')

  let sections = [...base.sections]
  sections = upsertSection(sections, 'ingredients', headings.ingredients, serializeIngredientRows(form.ingredients))
  sections = upsertSection(sections, 'steps', headings.steps, serializeStepRows(form.steps))
  sections = upsertSection(sections, 'notes', headings.notes, form.notes.trim())
  doc.sections = sections

  return doc
}
