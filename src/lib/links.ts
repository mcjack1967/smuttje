import { basename, dirname, resolvePath } from './paths'

const RECIPE_SCHEME = 'recipe:'
const WIKI_LINK = /(?<!!)\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g

interface LinkTarget {
  path: string
  doc: { title: string }
}

const withoutMd = (p: string) => p.replace(/\.md$/i, '')

/** Convert Obsidian-style `[[Name]]` / `[[Name|Text]]` links to markdown links resolved by name (see `resolveLink`). */
export function normalizeWikiLinks(markdown: string): string {
  return markdown.replace(WIKI_LINK, (_, target: string, label?: string) => {
    const text = (label ?? target).trim().replace(/[[\]]/g, '')
    return `[${text}](<${RECIPE_SCHEME}${target.trim()}>)`
  })
}

/** Replace links by their text, for plain-text uses (ingredient names, sharing). */
export function stripLinks(markdown: string): string {
  return markdown
    .replace(WIKI_LINK, (_, target: string, label?: string) => (label ?? target).trim())
    .replace(/(?<!!)\[([^\]]*)\]\((?!https?:|mailto:)[^)]*\)/g, '$1')
}

const MARKDOWN_LINK = /(?<!!)\[([^\]]*)\]\((?:<([^>]*)>|([^)\s]*))[^)]*\)/g

/** Replaces every (wiki or markdown) link using `fn(href, text)`. */
export function replaceLinks(markdown: string, fn: (href: string, text: string) => string): string {
  return normalizeWikiLinks(markdown).replace(MARKDOWN_LINK, (_, text: string, angled?: string, plain?: string) =>
    fn(angled ?? plain ?? '', text),
  )
}

/** The existing recipes linked in `markdown`. */
export function recipeLinks<T extends LinkTarget>(markdown: string, baseDir: string, recipes: T[]): T[] {
  const out: T[] = []
  replaceLinks(markdown, (href) => {
    const link = resolveLink(href, baseDir, recipes)
    if (link.kind === 'recipe' && link.recipe && !out.includes(link.recipe)) out.push(link.recipe)
    return ''
  })
  return out
}

/**
 * What a link in a recipe points to: an external URL, or another recipe
 * (`recipe` is undefined if no such recipe exists).
 */
export function resolveLink<T extends LinkTarget>(
  href: string,
  baseDir: string,
  recipes: T[],
): { kind: 'external' } | { kind: 'recipe'; recipe?: T } {
  if (href.startsWith(RECIPE_SCHEME)) {
    const name = withoutMd(href.slice(RECIPE_SCHEME.length).split('#')[0].trim()).toLowerCase()
    const matches = recipes.filter((r) => {
      const p = withoutMd(r.path).toLowerCase()
      return p === name || p.endsWith(`/${name}`) || r.doc.title.toLowerCase() === name
    })
    // Prefer a recipe in the same folder when names are ambiguous.
    return { kind: 'recipe', recipe: matches.find((r) => dirname(r.path) === baseDir) ?? matches[0] }
  }
  const ref = href.split('#')[0]
  const isOtherFile = /\.[a-z0-9]+$/i.test(basename(ref)) && !/\.md$/i.test(ref)
  if (!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || isOtherFile) return { kind: 'external' }
  const target = resolvePath(baseDir, ref).toLowerCase()
  const full = /\.md$/i.test(target) ? target : `${target}.md`
  return { kind: 'recipe', recipe: recipes.find((r) => r.path.toLowerCase() === full) }
}
