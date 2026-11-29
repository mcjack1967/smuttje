import { describe, expect, it } from 'vitest'
import { getMeta, getTags, isDraft, parseRecipe, serializeRecipe } from './recipe'
import { DEFAULT_TEMPLATE, newRecipeMarkdown, stripPlaceholders, templateMarkdown } from './template'

const headings = { ingredients: 'Zutaten', steps: 'Zubereitung', notes: 'Notizen' }

describe('recipe template', () => {
  it('uses the synced template, falling back to the default', () => {
    expect(templateMarkdown({ markdownTemplate: '# X\n' })).toBe('# X\n')
    expect(templateMarkdown(undefined)).toBe(DEFAULT_TEMPLATE)
  })

  it('creates a new recipe with localized headings and an empty title', () => {
    const { text, cursor } = newRecipeMarkdown(DEFAULT_TEMPLATE, headings)
    expect(text).toContain('\n# \n*RECIPE SUPTITLE*\n')
    expect(text).toContain('## Zutaten\n- INGREDIENT\n## Zubereitung\n1. STEP\n## Notizen\n')
    expect(text.slice(cursor - 2, cursor)).toBe('# ')
  })

  it('drops untouched placeholders and round-trips the comment meta', () => {
    const filled = newRecipeMarkdown(DEFAULT_TEMPLATE, headings)
      .text.replace('# \n', '# Pfannkuchen\n')
      .replace('tags: []', 'tags: [Süß, "Schnell"]')
      .replace('waiting_time: 0', 'waiting_time: 30 min')
      .replace('draft: false', 'draft: true')
      .replace('- INGREDIENT', '- 2 Eier\n- INGREDIENT')
    const doc = parseRecipe(stripPlaceholders(filled, DEFAULT_TEMPLATE), '.md')
    expect(doc.title).toBe('Pfannkuchen')
    expect(getTags(doc)).toEqual(['Süß', 'Schnell'])
    expect(getMeta(doc, 'waitTime')).toBe('30 min')
    expect(getMeta(doc, 'servings')).toBe('')
    expect(isDraft(doc)).toBe(true)
    expect(serializeRecipe(doc)).toBe(
      '<!--\ntags: [Süß, Schnell]\nserves: 0\npreperation_time: 0\nwaiting_time: 30 min\ncooking_time: 0\ndraft: true\n-->\n' +
        '# Pfannkuchen\n## Zutaten\n- 2 Eier\n',
    )
  })
})
