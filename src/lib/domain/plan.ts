import { ingredientLines, nameKey, parseIngredient, stripParentheses, toBaseUnit, type Ingredient } from './ingredients'
import { recipeLinks, replaceLinks, resolveLink } from './links'
import { dirname } from './paths'
import type { Weekday } from '../storage/settings'
import { getSection, servingsNumber, type RecipeDoc } from './recipe'

export interface MealPlanEntry {
  id: string
  date: string // YYYY-MM-DD
  recipePath: string
  servings: number
}

export interface MealPlan {
  entries: MealPlanEntry[]
}

/** A meal plan entry an item is needed for. */
export interface ShoppingSource {
  recipe: string
  entryId?: string
  date?: string // YYYY-MM-DD
  /** Amount needed for this entry, in the item's unit. */
  quantity?: number
}

export interface ShoppingItem {
  id: string
  name: string
  quantity?: number
  unit?: string
  checked: boolean
  sources: ShoppingSource[]
  manual?: boolean
}

export interface ShoppingList {
  items: ShoppingItem[]
  /** Meal plan entries whose ingredients are already on the list. */
  addedEntries?: string[]
  /** Date range of lists created before `addedEntries` existed. */
  from?: string
  to?: string
}

export interface PlanRecipe {
  path: string
  doc: RecipeDoc
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function fromISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d)
  r.setDate(r.getDate() + n)
  return r
}

export function startOfWeek(d: Date, weekStartsOn: Weekday): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  r.setDate(r.getDate() - ((r.getDay() - weekStartsOn + 7) % 7))
  return r
}

const itemKey = (i: { name: string; unit?: string; quantity?: number }) =>
  `${nameKey(i.name)}|${i.unit ?? ''}|${i.quantity === undefined ? 'n' : 'q'}`

/** Brings stored lists of older app versions into the current shape (sources as objects, g/ml units). */
export function normalizeShopping(list?: Partial<ShoppingList> | null): ShoppingList {
  const items = (list?.items ?? []).map((i) => ({
    ...i,
    ...toBaseUnit(i.quantity, i.unit),
    sources: (i.sources ?? []).map((s: ShoppingSource | string) => (typeof s === 'string' ? { recipe: s } : s)),
  }))
  return { ...list, items }
}

export interface BasicShoppingSelection {
  id: string
  name: string
  quantity?: number
  unit?: string
}

/** Adds configured basic items to a shopping list for a selected week. */
export function addBasicShoppingItems(
  list: ShoppingList,
  selections: BasicShoppingSelection[],
  weekDate: string,
  sourceName = 'Basic',
): ShoppingList {
  if (!selections.length) return list
  const items = [...list.items]
  for (const selection of selections) {
    const base = toBaseUnit(selection.quantity, selection.unit)
    const key = itemKey({ name: selection.name, quantity: base.quantity, unit: base.unit })
    const idx = items.findIndex((item) => {
      if (item.checked) return false
      const normalized = toBaseUnit(item.quantity, item.unit)
      return itemKey({ name: item.name, quantity: normalized.quantity, unit: normalized.unit }) === key
    })
    const source: ShoppingSource = { recipe: sourceName, date: weekDate, quantity: base.quantity }
    if (idx >= 0) {
      const match = items[idx]
      const existingBase = toBaseUnit(match.quantity, match.unit)
      items[idx] = {
        ...match,
        quantity:
          base.quantity !== undefined ? (existingBase.quantity ?? 0) + base.quantity : existingBase.quantity,
        unit: existingBase.unit ?? base.unit,
        sources: [...match.sources, source],
      }
    } else {
      items.push({
        id: uid(),
        name: selection.name,
        quantity: base.quantity,
        unit: base.unit,
        checked: false,
        sources: [source],
      })
    }
  }
  return { ...list, items }
}

/** Removes everything that was only needed for meals before `today`. Returns `list` itself if nothing changed. */
export function prunePastEntries(list: ShoppingList, today: string): ShoppingList {
  return removeSources(list, (s) => !!s.date && s.date < today)
}

/** Removes the ingredients added for the given meal plan entries. Returns `list` itself if nothing changed. */
export function removePlanEntries(list: ShoppingList, entryIds: Set<string>): ShoppingList {
  const next = removeSources(list, (s) => !!s.entryId && entryIds.has(s.entryId))
  const added = list.addedEntries?.filter((id) => !entryIds.has(id))
  if (added && added.length !== list.addedEntries!.length) return { ...next, addedEntries: added }
  return next
}

function removeSources(list: ShoppingList, remove: (s: ShoppingSource) => boolean): ShoppingList {
  let changed = false
  const items: ShoppingItem[] = []
  for (const item of list.items) {
    const gone = item.sources.filter(remove)
    if (gone.length === 0) {
      items.push(item)
      continue
    }
    changed = true
    const sources = item.sources.filter((s) => !gone.includes(s))
    if (sources.length === 0 && !item.manual) continue
    const removed = gone.reduce((sum, s) => sum + (s.quantity ?? 0), 0)
    items.push({ ...item, sources, quantity: item.quantity !== undefined ? Math.max(0, item.quantity - removed) : undefined })
  }
  return changed ? { ...list, items } : list
}

const SUB_RECIPE = '\u0000'

interface ShoppingLine {
  options: Ingredient[]
  optional: boolean
}

function shoppingLines(recipe: PlanRecipe, recipes: PlanRecipe[]): ShoppingLine[] {
  const dir = dirname(recipe.path)
  const out: ShoppingLine[] = []
  for (const line of ingredientLines(getSection(recipe.doc, 'ingredients'))) {
    const marked = replaceLinks(line, (href, text) => {
      const link = resolveLink(href, dir, recipes)
      return link.kind === 'recipe' && link.recipe ? SUB_RECIPE : text
    })
    const text = marked.replace(/\*\*|__/g, '')
    // Sub-recipes are planned as their own meal plan entries.
    if (text.includes(SUB_RECIPE)) continue
    const options = stripParentheses(text).split('|').map((part) => part.trim()).filter(Boolean).map(parseIngredient)
    if (options.length) out.push({ options, optional: /\([^()]*\boptional\b[^()]*\)/i.test(text) })
  }
  return out
}

/** Recipes linked in the ingredients of `recipe`; `optional` if the line mentions "optional". */
export function referencedRecipes<T extends PlanRecipe>(recipe: T, recipes: T[]): { recipe: T; optional: boolean }[] {
  const out = new Map<string, { recipe: T; optional: boolean }>()
  for (const line of ingredientLines(getSection(recipe.doc, 'ingredients'))) {
    const optional = /optional/i.test(line)
    for (const r of recipeLinks(line, dirname(recipe.path), recipes)) {
      if (r.path === recipe.path) continue
      const prev = out.get(r.path)
      out.set(r.path, { recipe: r, optional: optional && (prev?.optional ?? true) })
    }
  }
  return [...out.values()]
}

/**
 * The recipe plus all recipes it references (recursively). For optional references
 * `askOptional(recipe, parent)` decides whether they are included.
 */
export function collectPlanRecipes<T extends PlanRecipe>(
  root: T,
  recipes: T[],
  askOptional: (recipe: T, parent: T) => boolean,
): T[] {
  const result = [root]
  const seen = new Set([root.path])
  const declined = new Set<string>()
  const visit = (parent: T) => {
    const refs = referencedRecipes(parent, recipes)
    // Required references first, so an optional mention of the same recipe later doesn't ask.
    refs.sort((a, b) => Number(a.optional) - Number(b.optional))
    for (const { recipe, optional } of refs) {
      if (seen.has(recipe.path) || (optional && declined.has(recipe.path))) continue
      if (optional && !askOptional(recipe, parent)) {
        declined.add(recipe.path)
        continue
      }
      seen.add(recipe.path)
      result.push(recipe)
      visit(recipe)
    }
  }
  visit(root)
  return result
}

/**
 * Adds the ingredients of all plan entries within [from, to] (but not before `today`)
 * to the shopping list. Existing items are kept, items only needed for past meals are
 * removed, entries that are already on the list are skipped, and new quantities are
 * merged into matching unchecked items.
 */
function shoppingBatch(
  plan: MealPlan,
  recipes: Map<string, PlanRecipe>,
  from: string,
  to: string,
  today: string,
  previous?: ShoppingList,
) {
  const prev = prunePastEntries(normalizeShopping(previous), today)
  // Lists created before `addedEntries` existed contain everything in their range.
  const legacy = (e: MealPlanEntry) =>
    !prev.addedEntries && !!prev.from && !!prev.to && e.date >= prev.from && e.date <= prev.to
  const added = new Set(prev.addedEntries ?? plan.entries.filter(legacy).map((e) => e.id))
  for (const i of prev.items) for (const s of i.sources) if (s.entryId) added.add(s.entryId)

  const all = [...recipes.values()]
  const start = from > today ? from : today
  const entries = plan.entries.filter((e) => e.date >= start && e.date <= to && !added.has(e.id))
  const meals = entries.sort((a, b) => a.date.localeCompare(b.date)).map((entry) => {
    const recipe = recipes.get(entry.recipePath)
    const lines = recipe ? shoppingLines(recipe, all) : []
    return { entry, recipe, lines: lines.map((line, i) => ({ ...line, key: `${entry.id}:${i}` })) }
  })
  return { prev, added, meals }
}

export function shoppingChoices(...args: Parameters<typeof shoppingBatch>) {
  return shoppingBatch(...args).meals.flatMap(({ entry, recipe, lines }) =>
    lines.filter((line) => line.optional || line.options.length > 1)
      .map((line) => ({ ...line, recipe: recipe!.doc.title, date: entry.date })),
  )
}

export function buildShoppingList(
  plan: MealPlan, recipes: Map<string, PlanRecipe>, from: string, to: string, today: string,
  previous?: ShoppingList, selections: ReadonlyMap<string, number> = new Map(),
): ShoppingList {
  const { prev, added, meals } = shoppingBatch(plan, recipes, from, to, today, previous)
  const items = [...prev.items]
  const created: ShoppingItem[] = []
  for (const { entry: e, recipe: r, lines } of meals) {
    added.add(e.id)
    if (!r) continue
    const base = servingsNumber(r.doc)
    const factor = base ? e.servings / base : 1
    for (const line of lines) {
      const selected = selections.get(line.key) ?? (line.optional ? -1 : 0)
      if (line.optional && selected === -1) continue
      const ing = line.options[selected]
      const { quantity, unit } = toBaseUnit(ing.quantity !== undefined ? ing.quantity * factor : undefined, ing.unit)
      const add = { name: ing.name, quantity, unit }
      const source: ShoppingSource = { recipe: r.doc.title, entryId: e.id, date: e.date, quantity }
      const matches = (x: ShoppingItem) => !x.checked && !x.manual && itemKey(x) === itemKey(add)
      // Existing items keep their order, new ones are appended alphabetically.
      const list = [items, created].find((l) => l.some(matches))
      if (!list) {
        created.push({ id: uid(), ...add, checked: false, sources: [source] })
        continue
      }
      const i = list.findIndex(matches)
      const x = list[i]
      const same = x.sources.findIndex((s) => s.entryId === e.id)
      const sources =
        same < 0
          ? [...x.sources, source]
          : x.sources.map((s, j) => (j === same ? { ...s, quantity: sum(s.quantity, quantity) } : s))
      list[i] = { ...x, quantity: sum(x.quantity, quantity), sources }
    }
  }
  created.sort((a, b) => a.name.localeCompare(b.name))

  const current = new Set(plan.entries.filter((e) => e.date >= today).map((e) => e.id))
  return { items: [...items, ...created], addedEntries: [...added].filter((id) => current.has(id)) }
}

const sum = (a?: number, b?: number) => (a !== undefined || b !== undefined ? (a ?? 0) + (b ?? 0) : undefined)

/** Amount and meals of an item within [from, to] (open-ended if empty). Undated sources always count. */
export function itemInRange(item: ShoppingItem, from: string, to: string): { quantity?: number; sources: ShoppingSource[] } {
  const inRange = (s: ShoppingSource) => !s.date || ((!from || s.date >= from) && (!to || s.date <= to))
  const outside = item.sources.filter((s) => !inRange(s))
  const removed = outside.reduce((n, s) => n + (s.quantity ?? 0), 0)
  return {
    quantity: item.quantity !== undefined ? item.quantity - removed : undefined,
    sources: item.sources.filter(inRange),
  }
}
