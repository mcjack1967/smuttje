import { describe, expect, it } from 'vitest'
import {
  emptyRecipe,
  getMeta,
  getSection,
  getTags,
  imageRefs,
  normalizeEmbeds,
  parseRecipe,
  serializeRecipe,
  servingsNumber,
  setMeta,
  setSection,
  splitLeadImage,
} from './recipe'

const SAMPLE = `\`\`\`
Vorbereitungszeit: 10 min
Zubereitungszeit: 10h-3Tage
Portionen: 2
\`\`\`
## Zutaten
- 6 Eier
- 100ml Sojasauce
## Zubereitung
1. Eier weich kochen.
2. Alle anderen Zutaten vermischen.
`

describe('parseRecipe', () => {
  it('parses the fenced meta block, sections and filename title', () => {
    const doc = parseRecipe(SAMPLE, 'Asiatisch/Ramen Eier.md')
    expect(doc.title).toBe('Ramen Eier')
    expect(getMeta(doc, 'prepTime')).toBe('10 min')
    expect(getMeta(doc, 'cookTime')).toBe('10h-3Tage')
    expect(servingsNumber(doc)).toBe(2)
    expect(getSection(doc, 'ingredients')).toBe('- 6 Eier\n- 100ml Sojasauce')
    expect(getSection(doc, 'steps')).toContain('2. Alle anderen')
    expect(getTags(doc)).toEqual([])
  })

  it('round-trips without changes', () => {
    expect(serializeRecipe(parseRecipe(SAMPLE, 'x.md'))).toBe(SAMPLE)
  })

  it('reads H1 title, intro images, tags, English keys and unknown sections', () => {
    const md = `# Pasta\n![cover](bilder/pasta.jpg)\n\`\`\`\nServes: 4\nTags: Main dish, Italian\nQuelle: Oma\n\`\`\`\n## Ingredients\n- 500 g Pasta\n## Wein\nRotwein\n## Notes\nLecker\n`
    const doc = parseRecipe(md, 'p.md')
    expect(doc.title).toBe('Pasta')
    expect(doc.intro).toBe('![cover](bilder/pasta.jpg)')
    expect(getTags(doc)).toEqual(['Main dish', 'Italian'])
    expect(getSection(doc, 'notes')).toBe('Lecker')
    const out = serializeRecipe(doc)
    expect(out).toContain('Quelle: Oma')
    expect(out).toContain('## Wein\nRotwein')
  })

  it('supports YAML frontmatter with list tags', () => {
    const doc = parseRecipe(`---\nportionen: 3\ntags:\n  - Vegan\n  - Dessert\n---\n## Zutaten\n- 1 Apfel\n`, 'a.md')
    expect(getTags(doc)).toEqual(['Vegan', 'Dessert'])
    expect(servingsNumber(doc)).toBe(3)
  })
})

describe('editing helpers', () => {
  it('adds tags and sections with default German keys', () => {
    let doc = parseRecipe(SAMPLE, 'x.md')
    doc = setMeta(doc, 'tags', 'Vegetarisch, Japanisch')
    doc = setSection(doc, 'notes', 'Hält 1 Woche')
    const out = serializeRecipe(doc)
    expect(out).toContain('Portionen: 2\nTags: Vegetarisch, Japanisch\n```')
    expect(out.endsWith('## Notizen\nHält 1 Woche\n')).toBe(true)
  })

  it('omits empty meta lines and empty standard sections for new recipes', () => {
    let doc = emptyRecipe()
    doc = setMeta(doc, 'servings', '4')
    doc = setSection(doc, 'ingredients', '- 1 Ei')
    expect(serializeRecipe(doc)).toBe('```\nPortionen: 4\n```\n## Zutaten\n- 1 Ei\n')
  })
})

describe('images', () => {
  it('finds markdown and obsidian images', () => {
    expect(imageRefs('![a](img/a.png) text ![[b c.jpg|300]] ![x](<my pic.png> "t")')).toEqual([
      'img/a.png',
      'my pic.png',
      'b c.jpg',
    ])
    expect(normalizeEmbeds('![[b c.jpg]]')).toBe('![](<b c.jpg>)')
  })

  it('splits off the lead image', () => {
    expect(splitLeadImage('![](bilder/a.jpg)\n\nLecker.\n![](b.jpg)')).toEqual({ image: 'bilder/a.jpg', rest: 'Lecker.\n![](b.jpg)' })
    expect(splitLeadImage('Text ![[c.png|200]]')).toEqual({ image: 'c.png', rest: 'Text' })
    expect(splitLeadImage('Kein Bild')).toEqual({ rest: 'Kein Bild' })
  })
})
