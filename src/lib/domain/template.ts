// Template for new recipes, synced as `.recipe-app/recipe-template.json`.

export const DEFAULT_TEMPLATE = `<!--
tags: []
serves: 0
preperation_time: 0
waiting_time: 0
cooking_time: 0
draft: false
-->
# RECIPE NAME
*RECIPE SUPTITLE*
![](bilder/RECIPE.jpg)
## INGREDIANTS
- INGREDIENT
## STEPS
1. STEP
## NOTES
- NOTE
`

const TITLE_PLACEHOLDER = 'RECIPE NAME'
// Section headings in the template are placeholders for the headings in the app language.
const HEADING_PLACEHOLDERS: Record<string, 'ingredients' | 'steps' | 'notes'> = {
  ingrediants: 'ingredients',
  ingredients: 'ingredients',
  steps: 'steps',
  notes: 'notes',
}

/** The markdown template from the synced `recipe-template.json` document (or the default). */
export function templateMarkdown(data: unknown): string {
  const t = (data as { markdownTemplate?: unknown } | undefined)?.markdownTemplate
  return typeof t === 'string' && t.trim() ? t : DEFAULT_TEMPLATE
}

/** Markdown for a new recipe; `cursor` is where the title goes. */
export function newRecipeMarkdown(
  template: string,
  headings: Record<'ingredients' | 'steps' | 'notes', string>,
): { text: string; cursor: number } {
  const text = template
    .replace(/\r\n?/g, '\n')
    .replace(/^##\s+(.+?)\s*$/gm, (line, h: string) => {
      const kind = HEADING_PLACEHOLDERS[h.trim().toLowerCase()]
      return kind ? `## ${headings[kind]}` : line
    })
    .replace(new RegExp(`^#\\s+${TITLE_PLACEHOLDER}\\s*$`, 'm'), '# ')
  const title = text.match(/^# /m)
  return { text, cursor: title?.index !== undefined ? title.index + 2 : 0 }
}

/** Remove placeholder lines of the template that were left unchanged (e.g. `- INGREDIENT`). */
export function stripPlaceholders(markdown: string, template: string): string {
  const body = template.replace(/\r\n?/g, '\n').replace(/^[\s\S]*?-->\n/, '')
  const placeholders = new Set(
    body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#')),
  )
  return markdown
    .split('\n')
    .filter((l) => !placeholders.has(l.trim()))
    .join('\n')
}
