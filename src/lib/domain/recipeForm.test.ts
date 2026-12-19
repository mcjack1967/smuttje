import { describe, expect, it } from 'vitest'
import { parseRecipe, serializeRecipe } from './recipe'
import { docToFormData, formDataToDoc, newFormBaseDoc } from './recipeForm'

const HEADINGS = { ingredients: 'Zutaten', steps: 'Zubereitung', notes: 'Notizen' }

describe('recipeForm', () => {
  it('converts structured ingredient rows and auto-numbered steps into markdown', () => {
    const doc = formDataToDoc(
      {
        title: 'Pfannkuchen',
        subtitle: '*Schnell und fluffig*',
        image: 'bilder/pfannkuchen.jpg',
        tags: ['Süß', 'Frühstück'],
        servings: '4',
        prepTime: '10 min',
        waitTime: '',
        cookTime: '15 min',
        draft: false,
        ingredients: [
          { id: '1', name: 'Mehl', quantity: '200', unit: 'g' },
          { id: '2', name: 'Eier', quantity: '2', unit: '' },
          { id: '3', name: 'Milch', quantity: '300', unit: 'ml' },
          { id: '4', name: '', quantity: '', unit: '' },
        ],
        steps: [
          { id: 's1', text: 'Teig anrühren' },
          { id: 's2', text: '' },
          { id: 's3', text: 'In der Pfanne backen' },
        ],
        notes: 'Mit Apfelmus servieren.',
      },
      newFormBaseDoc(),
      HEADINGS,
    )

    const md = serializeRecipe(doc)
    expect(md).toContain('<!--\ntags: [Süß, Frühstück]\nserves: 4\npreperation_time: 10 min\nwaiting_time: \ncooking_time: 15 min\ndraft: false\n-->')
    expect(md).toContain('# Pfannkuchen')
    expect(md).toContain('*Schnell und fluffig*')
    expect(md).toContain('![](bilder/pfannkuchen.jpg)')
    expect(md).toContain('## Zutaten\n- 200 g Mehl\n- 2 Eier\n- 300 ml Milch')
    expect(md).toContain('## Zubereitung\n1. Teig anrühren\n2. In der Pfanne backen')
    expect(md).toContain('## Notizen\nMit Apfelmus servieren.')
  })

  it('round-trips an existing recipe preserving unknown metadata, links, and extra sections', () => {
    const original = `---
Vorbereitungszeit: 5 min
Portionen: 2
Quelle: Oma
Tags: Suppe
---
# Tomatensuppe
![](bilder/suppe.jpg)
Leckere Suppe.

## Zutaten
- 500 g Tomaten
- 1 [[Brühe]]
## Zubereitung
1. Kochen.
2. Pürieren.
## Beilage
Brot.
`
    const parsed = parseRecipe(original, 'Tomatensuppe.md')
    const form = docToFormData(parsed)
    expect(form.title).toBe('Tomatensuppe')
    expect(form.image).toBe('bilder/suppe.jpg')
    expect(form.subtitle).toBe('Leckere Suppe.')
    expect(form.tags).toEqual(['Suppe'])
    expect(form.ingredients).toMatchObject([
      { name: 'Tomaten', quantity: '500', unit: 'g' },
      { name: '[[Brühe]]', quantity: '1', unit: '' },
    ])
    expect(form.steps).toMatchObject([{ text: 'Kochen.' }, { text: 'Pürieren.' }])

    const updated = formDataToDoc({ ...form, servings: '4', draft: true }, parsed, HEADINGS)
    const md = serializeRecipe(updated)
    expect(md).toContain('Quelle: Oma')
    expect(md).toContain('Portionen: 4')
    expect(md).toContain('Entwurf: true')
    expect(md).toContain('- 500 g Tomaten\n- 1 [[Brühe]]')
    expect(md).toContain('1. Kochen.\n2. Pürieren.')
    expect(md).toContain('## Beilage\nBrot.')
  })

  it('distributes shared quantity and unit across alternative ingredients and round-trips them', () => {
    const doc = formDataToDoc(
      {
        title: 'Test',
        subtitle: '',
        image: '',
        tags: [],
        servings: '',
        prepTime: '',
        waitTime: '',
        cookTime: '',
        draft: false,
        ingredients: [
          { id: '1', name: 'Ingredient A | Ingredient B', quantity: '100', unit: 'g' },
          { id: '2', name: '100 g Butter | 80 ml Öl', quantity: '', unit: '' },
          { id: '3', name: 'Salz | Pfeffer', quantity: '', unit: '' },
        ],
        steps: [],
        notes: '',
      },
      newFormBaseDoc(),
      HEADINGS,
    )

    const md = serializeRecipe(doc)
    expect(md).toContain('- 100 g Ingredient A | 100 g Ingredient B')
    expect(md).toContain('- 100 g Butter | 80 ml Öl')
    expect(md).toContain('- Salz | Pfeffer')

    const reparsed = docToFormData(parseRecipe(md, 'Test.md'))
    expect(reparsed.ingredients).toMatchObject([
      { name: 'Ingredient A | Ingredient B', quantity: '100', unit: 'g' },
      { name: '100 g Butter | 80 ml Öl', quantity: '', unit: '' },
      { name: 'Salz | Pfeffer', quantity: '', unit: '' },
    ])
  })
})
