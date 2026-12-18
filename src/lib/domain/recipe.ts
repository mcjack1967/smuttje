// Parsing and serialising of recipe markdown files.
//
// Expected format (keys/headings may be German or English):
//
//   <!--
//   tags: [Hauptgericht, Vegan]
//   serves: 2
//   preperation_time: 10 min
//   waiting_time: 0
//   cooking_time: 20 min
//   draft: false
//   -->
//   # Optional title (otherwise the filename is used)
//
// The older fenced block after the title (or YAML frontmatter) works too:
//
//   # Title
//   ```
//   Vorbereitungszeit: 10 min
//   Zubereitungszeit: 20 min
//   Portionen: 2
//   Tags: Hauptgericht, Vegan
//   ```
//   ## Zutaten
//   - ...
//   ## Zubereitung
//   1. ...
//   ## Notizen
//   ...
//
// Unknown meta keys and sections are preserved on round-trip.

export type MetaField = 'prepTime' | 'waitTime' | 'cookTime' | 'servings' | 'tags' | 'draft'
export type SectionKind = 'ingredients' | 'steps' | 'notes' | 'other'

export interface MetaEntry {
  key: string
  value: string
}

export interface Section {
  kind: SectionKind
  heading: string
  body: string
}

export interface RecipeDoc {
  title: string
  hasTitleHeading: boolean
  metaFormat: 'fence' | 'frontmatter' | 'comment'
  meta: MetaEntry[]
  intro: string
  sections: Section[]
}

const META_ALIASES: Record<MetaField, string[]> = {
  prepTime: ['vorbereitungszeit', 'vorbereitung', 'prep time', 'preparation time', 'prep', 'preptime', 'preperation_time', 'preparation_time', 'prep_time'],
  waitTime: ['wartezeit', 'ruhezeit', 'waiting time', 'wait time', 'waiting_time', 'wait_time'],
  cookTime: ['zubereitungszeit', 'kochzeit', 'garzeit', 'backzeit', 'cook time', 'cooking time', 'cooktime', 'cooking_time', 'cook_time'],
  servings: ['portionen', 'personen', 'serves', 'servings', 'portions', 'yield'],
  tags: ['tags', 'kategorien', 'kategorie', 'categories', 'category'],
  draft: ['draft', 'entwurf'],
}

const DEFAULT_META_KEYS: Record<MetaField, string> = {
  prepTime: 'Vorbereitungszeit',
  waitTime: 'Wartezeit',
  cookTime: 'Zubereitungszeit',
  servings: 'Portionen',
  tags: 'Tags',
  draft: 'Entwurf',
}

const SECTION_ALIASES: Record<Exclude<SectionKind, 'other'>, string[]> = {
  ingredients: ['zutaten', 'ingredients'],
  steps: ['zubereitung', 'schritte', 'anleitung', 'steps', 'instructions', 'directions', 'method', 'preparation'],
  notes: ['notizen', 'hinweise', 'tipps', 'anmerkungen', 'notes', 'tips'],
}

export const DEFAULT_SECTION_HEADINGS: Record<Exclude<SectionKind, 'other'>, string> = {
  ingredients: 'Zutaten',
  steps: 'Zubereitung',
  notes: 'Notizen',
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[:\s]+$/, '')

function metaFieldOf(key: string): MetaField | undefined {
  const k = norm(key)
  return (Object.keys(META_ALIASES) as MetaField[]).find((f) => META_ALIASES[f].includes(k))
}

function sectionKindOf(heading: string): SectionKind {
  const h = norm(heading)
  for (const kind of Object.keys(SECTION_ALIASES) as (keyof typeof SECTION_ALIASES)[]) {
    if (SECTION_ALIASES[kind].includes(h)) return kind
  }
  return 'other'
}

function parseMetaLines(lines: string[]): MetaEntry[] | null {
  const entries: MetaEntry[] = []
  let listTarget: MetaEntry | null = null
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const listItem = line.match(/^-\s+(.*)$/)
    if (listItem && listTarget) {
      listTarget.value = listTarget.value ? `${listTarget.value}, ${listItem[1]}` : listItem[1]
      continue
    }
    const m = line.match(/^([^:]+):\s*(.*)$/)
    if (!m) return null
    const unquote = (v: string) => v.trim().replace(/^["'](.*)["']$/, '$1')
    let value = m[2].trim()
    const arr = value.match(/^\[(.*)\]$/)
    if (arr) value = arr[1].split(',').map(unquote).filter(Boolean).join(', ')
    const entry = { key: m[1].trim(), value: unquote(value) }
    entries.push(entry)
    listTarget = value === '' ? entry : null
  }
  return entries
}

export function titleFromPath(path: string): string {
  const name = path.split('/').pop() ?? path
  return name.replace(/\.md$/i, '')
}

export function parseRecipe(markdown: string, path: string): RecipeDoc {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const doc: RecipeDoc = {
    title: titleFromPath(path),
    hasTitleHeading: false,
    metaFormat: 'fence',
    meta: [],
    intro: '',
    sections: [],
  }

  let i = 0
  const introLines: string[] = []
  let metaFound = false

  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, j) => j > 0 && l.trim() === '---')
    if (end > 0) {
      const meta = parseMetaLines(lines.slice(1, end))
      if (meta) {
        doc.meta = meta
        doc.metaFormat = 'frontmatter'
        metaFound = true
        i = end + 1
      }
    }
  }

  for (; i < lines.length; i++) {
    const line = lines[i]
    if (/^##\s+/.test(line)) break
    const h1 = line.match(/^#\s+(.+?)\s*#*\s*$/)
    if (h1 && !doc.hasTitleHeading) {
      doc.title = h1[1]
      doc.hasTitleHeading = true
      continue
    }
    if (!metaFound && line.trim() === '<!--') {
      const end = lines.findIndex((l, j) => j > i && l.trim() === '-->')
      const meta = end > 0 ? parseMetaLines(lines.slice(i + 1, end)) : null
      if (meta && meta.length > 0) {
        doc.meta = meta
        doc.metaFormat = 'comment'
        metaFound = true
        i = end
        continue
      }
    }
    if (!metaFound && /^```\s*\w*\s*$/.test(line.trim())) {
      const end = lines.findIndex((l, j) => j > i && l.trim().startsWith('```'))
      if (end > 0) {
        const meta = parseMetaLines(lines.slice(i + 1, end))
        if (meta && meta.length > 0) {
          doc.meta = meta
          metaFound = true
          i = end
          continue
        }
      }
    }
    introLines.push(line)
  }
  doc.intro = introLines.join('\n').trim()

  let current: Section | null = null
  const bodyLines: string[] = []
  const flush = () => {
    if (current) {
      current.body = bodyLines.join('\n').trim()
      doc.sections.push(current)
    }
    bodyLines.length = 0
  }
  for (; i < lines.length; i++) {
    const h2 = lines[i].match(/^##\s+(.+?)\s*#*\s*$/)
    if (h2) {
      flush()
      current = { kind: sectionKindOf(h2[1]), heading: h2[1], body: '' }
    } else {
      bodyLines.push(lines[i])
    }
  }
  flush()
  return doc
}

export function serializeRecipe(doc: RecipeDoc): string {
  const out: string[] = []
  if (doc.metaFormat === 'comment') {
    // Keep every key (also empty ones) so files stay in the shape of the template.
    const line = (m: MetaEntry) =>
      metaFieldOf(m.key) === 'tags' ? `${m.key}: [${splitTags(m.value).join(', ')}]` : `${m.key}: ${m.value.trim()}`
    out.push('<!--', ...doc.meta.map(line), '-->')
  }
  const metaLines = doc.meta.filter((m) => m.value.trim() !== '').map((m) => `${m.key}: ${m.value.trim()}`)
  if (doc.metaFormat === 'frontmatter' && metaLines.length) out.push('---', ...metaLines, '---')
  if (doc.hasTitleHeading) out.push(`# ${doc.title}`)
  if (doc.metaFormat === 'fence' && metaLines.length) out.push('```', ...metaLines, '```')
  if (doc.intro.trim()) out.push(doc.intro.trim(), '')
  for (const s of doc.sections) {
    if (s.kind !== 'other' && !s.body.trim()) continue
    out.push(`## ${s.heading}`)
    if (s.body.trim()) out.push(s.body.trim())
  }
  return out.join('\n').trim() + '\n'
}

/** Meta value; template defaults like `0` count as empty. */
export function getMeta(doc: RecipeDoc, field: MetaField): string {
  const value = doc.meta.find((m) => metaFieldOf(m.key) === field)?.value.trim() ?? ''
  return value === '0' ? '' : value
}

export function isDraft(doc: RecipeDoc): boolean {
  return /^(true|yes|ja|1)$/i.test(getMeta(doc, 'draft'))
}

export function setMeta(doc: RecipeDoc, field: MetaField, value: string): RecipeDoc {
  const idx = doc.meta.findIndex((m) => metaFieldOf(m.key) === field)
  const meta = [...doc.meta]
  if (idx >= 0) meta[idx] = { ...meta[idx], value }
  else if (value.trim()) meta.push({ key: DEFAULT_META_KEYS[field], value })
  return { ...doc, meta }
}

export function splitTags(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
}

export function getTags(doc: RecipeDoc): string[] {
  return splitTags(getMeta(doc, 'tags'))
}

export function getSection(doc: RecipeDoc, kind: SectionKind): string {
  return doc.sections.find((s) => s.kind === kind)?.body ?? ''
}

export function setSection(doc: RecipeDoc, kind: Exclude<SectionKind, 'other'>, body: string): RecipeDoc {
  const idx = doc.sections.findIndex((s) => s.kind === kind)
  const sections = [...doc.sections]
  if (idx >= 0) sections[idx] = { ...sections[idx], body }
  else if (body.trim()) sections.push({ kind, heading: DEFAULT_SECTION_HEADINGS[kind], body })
  return { ...doc, sections }
}

export function emptyRecipe(): RecipeDoc {
  return {
    title: '',
    hasTitleHeading: false,
    metaFormat: 'fence',
    meta: [
      { key: DEFAULT_META_KEYS.prepTime, value: '' },
      { key: DEFAULT_META_KEYS.cookTime, value: '' },
      { key: DEFAULT_META_KEYS.servings, value: '' },
      { key: DEFAULT_META_KEYS.tags, value: '' },
    ],
    intro: '',
    sections: [
      { kind: 'ingredients', heading: DEFAULT_SECTION_HEADINGS.ingredients, body: '' },
      { kind: 'steps', heading: DEFAULT_SECTION_HEADINGS.steps, body: '' },
      { kind: 'notes', heading: DEFAULT_SECTION_HEADINGS.notes, body: '' },
    ],
  }
}

/** Number of servings (first number found), or undefined. */
export function servingsNumber(doc: RecipeDoc): number | undefined {
  const m = getMeta(doc, 'servings').match(/\d+(?:[.,]\d+)?/)
  return m ? parseFloat(m[0].replace(',', '.')) : undefined
}

/** All image references (markdown and Obsidian-style) in a markdown string. */
export function imageRefs(markdown: string): string[] {
  const refs: string[] = []
  for (const m of markdown.matchAll(/!\[[^\]]*\]\(\s*<?([^)>]+?)>?(?:\s+"[^"]*")?\s*\)/g)) refs.push(m[1])
  for (const m of markdown.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) refs.push(m[1])
  return refs
}

/** Split off the first image of a markdown string (e.g. the recipe photo in the intro). */
export function splitLeadImage(markdown: string): { image?: string; rest: string } {
  const m = markdown.match(/!\[[^\]]*\]\(\s*<?([^)>]+?)>?(?:\s+"[^"]*")?\s*\)|!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/)
  if (!m || m.index === undefined) return { rest: markdown }
  const rest = (markdown.slice(0, m.index) + markdown.slice(m.index + m[0].length)).replace(/\n{3,}/g, '\n\n').trim()
  return { image: m[1] ?? m[2], rest }
}

/** Convert Obsidian-style `![[img.png]]` embeds to standard markdown images. */
export function normalizeEmbeds(markdown: string): string {
  return markdown.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, p: string) => `![](<${p}>)`)
}

export function safeFileName(title: string): string {
  return (
    title
      .replace(/[\\/:*?"<>|#^[\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Rezept'
  )
}
