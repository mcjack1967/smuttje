import { describe, expect, it } from 'vitest'
import { buildShoppingList, type MealPlan } from './plan'
import { parseRecipe } from './recipe'

const recipe = (title: string, ingredients: string) => ({
  doc: parseRecipe(`# ${title}\n\n## Zutaten\n${ingredients}\n`, `${title}.md`),
})
const recipes = new Map([
  ['Omelett.md', recipe('Omelett', '- 2 Eier')],
  ['Kuchen.md', recipe('Kuchen', '- 3 Eier\n- 200 g Mehl')],
])
const entry = (id: string, date: string, recipePath: string) => ({ id, date, recipePath, servings: 0 })

describe('buildShoppingList', () => {
  it('keeps existing items and adds each meal only once', () => {
    const week1: MealPlan = { entries: [entry('a', '2026-11-23', 'Omelett.md')] }
    const first = buildShoppingList(week1, recipes, '2026-11-23', '2026-11-29', {
      items: [{ id: 'm', name: 'Milch', checked: false, sources: [], manual: true }],
    })
    const plan: MealPlan = { entries: [...week1.entries, entry('b', '2026-11-30', 'Kuchen.md')] }
    const second = buildShoppingList(plan, recipes, '2026-11-30', '2026-12-06', first)
    const again = buildShoppingList(plan, recipes, '2026-11-23', '2026-12-06', second)

    const summary = again.items.map((i) => `${i.quantity ?? ''}${i.unit ?? ''} ${i.name}`.trim())
    expect(summary.sort()).toEqual(['200g Mehl', '5 Eier', 'Milch'])
    expect(again.items.find((i) => i.name === 'Eier')?.sources).toEqual(['Omelett', 'Kuchen'])
  })

  it('adds a separate item when the matching one is already ticked off', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-23', 'Omelett.md'), entry('b', '2026-11-24', 'Kuchen.md')] }
    const first = buildShoppingList({ entries: [plan.entries[0]] }, recipes, '2026-11-23', '2026-11-29')
    first.items[0].checked = true
    const eggs = buildShoppingList(plan, recipes, '2026-11-23', '2026-11-29', first).items.filter((i) => i.name === 'Eier')
    expect(eggs.map((i) => [i.quantity, i.checked])).toEqual([[2, true], [3, false]])
  })
})
