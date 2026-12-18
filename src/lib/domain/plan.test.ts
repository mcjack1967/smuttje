import { describe, expect, it } from 'vitest'
import { formatItem, prettifyUnit } from './ingredients'
import { addBasicShoppingItems, addDays, buildShoppingList, collectPlanRecipes, fromISODate, itemInRange, prunePastEntries, removePlanEntries, shoppingChoices, startOfWeek, toISODate, type MealPlan } from './plan'
import { parseRecipe } from './recipe'

describe('startOfWeek', () => {
  it('finds the configured start across a year boundary and includes the start day itself', () => {
    expect(toISODate(startOfWeek(fromISODate('2027-01-03'), 4))).toBe('2026-12-31')
    expect(toISODate(startOfWeek(fromISODate('2027-01-03'), 0))).toBe('2027-01-03')
    expect(toISODate(startOfWeek(fromISODate('2027-01-03'), 1))).toBe('2026-12-28')
  })
})

describe('addBasicShoppingItems', () => {
  it('adds selected amounts for a week with Basic source and merges with an existing unchecked item', () => {
    const original = {
      items: [{ id: 'oats', name: 'Haferflocken', quantity: 500, unit: 'g', checked: false, sources: [{ recipe: 'Porridge', date: '2026-12-19', quantity: 500 }] }],
    }
    const result = addBasicShoppingItems(original, [
      { id: 'oats-basic', name: 'Haferflocken', quantity: 1, unit: 'kg' },
      { id: 'milk-basic', name: 'Milch', quantity: 1 },
    ], '2026-12-20')

    expect(original.items[0].quantity).toBe(500)
    expect(result.items).toHaveLength(2)
    expect(result.items[0]).toMatchObject({ name: 'Haferflocken', quantity: 1500, unit: 'g', checked: false })
    expect(result.items[0].sources).toContainEqual({
      recipe: 'Basic',
      date: '2026-12-20',
      quantity: 1000,
    })
    expect(formatItem(prettifyUnit(result.items[0]), ',')).toBe('1½ kg Haferflocken')
    expect(formatItem(prettifyUnit(result.items[1]), ',')).toBe('1 Milch')
  })

  it('survives pruning during the current week and is removed cleanly once the week passes', () => {
    const today = '2026-12-18'
    const weekEnd = toISODate(addDays(startOfWeek(fromISODate(today), 1), 6))
    const added = addBasicShoppingItems({ items: [] }, [
      { id: 'milk', name: 'Milch', quantity: 1 },
      { id: 'oats', name: 'Haferflocken', quantity: 1, unit: 'kg' },
    ], weekEnd, 'Basic')

    const duringWeek = prunePastEntries(added, today)
    expect(duringWeek.items.map((item) => formatItem(prettifyUnit(item), ','))).toEqual([
      '1 Milch',
      '1 kg Haferflocken',
    ])
    expect(duringWeek.items.every((item) => item.sources[0]?.recipe === 'Basic')).toBe(true)

    const afterWeek = prunePastEntries(added, '2026-12-21')
    expect(afterWeek.items).toEqual([])
  })
})

const recipe = (title: string, ingredients: string) => ({
  path: `${title}.md`,
  doc: parseRecipe(`# ${title}\n\n## Zutaten\n${ingredients}\n`, `${title}.md`),
})
const list = [
  recipe('Omelett', '- 2 Eier (Größe M)\n- 1 Prise Salz (fein)'),
  recipe('Kuchen', '- 3 Eier\n- 200 g Mehl'),
  recipe('Pizza', '- 1 [[Pizzateig]]\n- 1 Dose Tomaten\n- [[Pesto]] (optional)'),
  recipe('Pizzateig', '- 500 g Mehl'),
  recipe('Pesto', '- 1 Bund Basilikum\n- [[Pizza]]'),
]
const recipes = new Map(list.map((r) => [r.path, r]))
const entry = (id: string, date: string, recipePath: string) => ({ id, date, recipePath, servings: 0 })
const TODAY = '2026-11-23'
const summary = (items: { quantity?: number; unit?: string; name: string }[]) =>
  items.map((i) => `${i.quantity ?? ''}${i.unit ?? ''} ${i.name}`.trim()).sort()

describe('buildShoppingList', () => {
  it('adds only the chosen alternatives and optional ingredients for each new meal', () => {
    const bowl = recipe('Bowl', '- 100 g Reis | 125g Bulgur\n- Petersilie (optional)\n- Salz (fein)\n- [[Pesto|Sauce]]')
    const catalog = new Map([...recipes, [bowl.path, bowl]])
    const plan = { entries: [entry('a', TODAY, bowl.path), entry('b', TODAY, bowl.path)] }
    const choices = shoppingChoices(plan, catalog, TODAY, TODAY, TODAY)
    expect(choices.map((c) => c.options.map((i) => i.name))).toEqual([
      ['Reis', 'Bulgur'], ['Petersilie'], ['Reis', 'Bulgur'], ['Petersilie'],
    ])
    const result = buildShoppingList(plan, catalog, TODAY, TODAY, TODAY, undefined,
      new Map(choices.map((c, i) => [c.key, [1, -1, 0, 0][i]])))
    expect(summary(result.items)).toEqual(['100g Reis', '125g Bulgur', 'Petersilie', 'Salz'])
    expect(result.items.find((i) => i.name === 'Petersilie')?.sources.map((s) => s.entryId)).toEqual(['b'])
    expect(shoppingChoices(plan, catalog, TODAY, TODAY, TODAY, result)).toEqual([])
  })

  it('keeps existing items, adds each meal only once and references recipe and date', () => {
    const week1: MealPlan = { entries: [entry('a', '2026-11-23', 'Omelett.md')] }
    const first = buildShoppingList(week1, recipes, '2026-11-23', '2026-11-29', TODAY, {
      items: [{ id: 'm', name: 'Milch', checked: false, sources: [], manual: true }],
    })
    const plan: MealPlan = { entries: [...week1.entries, entry('b', '2026-11-30', 'Kuchen.md')] }
    const second = buildShoppingList(plan, recipes, '2026-11-30', '2026-12-06', TODAY, first)
    const again = buildShoppingList(plan, recipes, '2026-11-23', '2026-12-06', TODAY, second)

    expect(summary(again.items)).toEqual(['1Prise Salz', '200g Mehl', '5 Eier', 'Milch'])
    expect(again.items.find((i) => i.name === 'Eier')?.sources).toEqual([
      { recipe: 'Omelett', entryId: 'a', date: '2026-11-23', quantity: 2 },
      { recipe: 'Kuchen', entryId: 'b', date: '2026-11-30', quantity: 3 },
    ])
  })

  it('adds a separate item when the matching one is already ticked off', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-23', 'Omelett.md'), entry('b', '2026-11-24', 'Kuchen.md')] }
    const first = buildShoppingList({ entries: [plan.entries[0]] }, recipes, '2026-11-23', '2026-11-29', TODAY)
    first.items.find((i) => i.name === 'Eier')!.checked = true
    const eggs = buildShoppingList(plan, recipes, '2026-11-23', '2026-11-29', TODAY, first).items.filter(
      (i) => i.name === 'Eier',
    )
    expect(eggs.map((i) => [i.quantity, i.checked])).toEqual([[2, true], [3, false]])
  })

  it('skips past meals and removes items that were only needed for them', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-20', 'Omelett.md'), entry('b', '2026-11-25', 'Kuchen.md')] }
    const old = buildShoppingList(plan, recipes, '', '9999-12-31', '2026-11-20')
    expect(summary(old.items)).toEqual(['1Prise Salz', '200g Mehl', '5 Eier'])
    const pruned = prunePastEntries(old, TODAY)
    expect(summary(pruned.items)).toEqual(['200g Mehl', '3 Eier'])
    expect(prunePastEntries(pruned, TODAY)).toBe(pruned)
    expect(summary(buildShoppingList(plan, recipes, '', '9999-12-31', TODAY).items)).toEqual(['200g Mehl', '3 Eier'])
  })

  it('removes the ingredients of deleted meal plan entries', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-24', 'Omelett.md'), entry('b', '2026-11-25', 'Kuchen.md')] }
    const shop = buildShoppingList(plan, recipes, '', '9999-12-31', TODAY)
    const next = removePlanEntries(shop, new Set(['b']))
    expect(summary(next.items)).toEqual(['1Prise Salz', '2 Eier'])
    expect(next.addedEntries).toEqual(['a'])
    expect(removePlanEntries(next, new Set(['b']))).toBe(next)
  })

  it('leaves out linked sub-recipes and sums units across meals', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-24', 'Pizza.md'), entry('b', '2026-11-24', 'Pizzateig.md')] }
    const list = buildShoppingList(plan, recipes, '', '9999-12-31', TODAY, {
      items: [{ id: 'x', name: 'Mehl', quantity: 0.5, unit: 'kg', checked: false, sources: ['Brot' as never] }],
    })
    expect(summary(list.items)).toEqual(['1000g Mehl', '1Dose Tomaten'])
    expect(list.items[0].sources.map((s) => s.recipe)).toEqual(['Brot', 'Pizzateig'])
  })
})

describe('itemInRange', () => {
  it('only counts meals within the range', () => {
    const plan: MealPlan = { entries: [entry('a', '2026-11-23', 'Omelett.md'), entry('b', '2026-11-30', 'Kuchen.md')] }
    const eggs = buildShoppingList(plan, recipes, '', '9999-12-31', TODAY).items.find((i) => i.name === 'Eier')!
    expect(itemInRange(eggs, '2026-11-30', '').quantity).toBe(3)
    expect(itemInRange(eggs, '', '2026-11-29').sources.map((s) => s.recipe)).toEqual(['Omelett'])
  })
})

describe('collectPlanRecipes', () => {
  it('adds referenced recipes recursively and asks for optional ones', () => {
    const asked: string[] = []
    const ask = (answer: boolean) => (r: { doc: { title: string } }) => (asked.push(r.doc.title), answer)
    expect(collectPlanRecipes(list[2], list, ask(false)).map((r) => r.doc.title)).toEqual(['Pizza', 'Pizzateig'])
    expect(collectPlanRecipes(list[2], list, ask(true)).map((r) => r.doc.title)).toEqual(['Pizza', 'Pizzateig', 'Pesto'])
    expect(asked).toEqual(['Pesto', 'Pesto'])
  })
})
