import { aggregateIngredients, parseIngredientList } from './ingredients'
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

export interface ShoppingItem {
  id: string
  name: string
  quantity?: number
  unit?: string
  checked: boolean
  sources: string[]
  manual?: boolean
}

export interface ShoppingList {
  items: ShoppingItem[]
  from?: string
  to?: string
  /** Meal plan entries whose ingredients are already on the list. */
  addedEntries?: string[]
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

export function startOfWeek(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7)) // Monday
  return r
}

export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

const itemKey = (i: { name: string; unit?: string }) => `${i.name.toLowerCase()}|${i.unit ?? ''}`

/**
 * Adds the ingredients of all plan entries within [from, to] to the shopping list.
 * Existing items are kept; entries that were already added are skipped, and new
 * quantities are merged into matching unchecked items.
 */
export function buildShoppingList(
  plan: MealPlan,
  recipes: Map<string, { doc: RecipeDoc }>,
  from: string,
  to: string,
  previous?: ShoppingList,
): ShoppingList {
  // Lists created before `addedEntries` existed contain everything in their range.
  const legacy = (e: MealPlanEntry) =>
    !previous?.addedEntries && !!previous?.from && !!previous.to && e.date >= previous.from && e.date <= previous.to
  const added = new Set(previous?.addedEntries ?? plan.entries.filter(legacy).map((e) => e.id))
  const inputs = []
  for (const e of plan.entries) {
    if (e.date < from || e.date > to || added.has(e.id)) continue
    added.add(e.id)
    const r = recipes.get(e.recipePath)
    if (!r) continue
    const base = servingsNumber(r.doc)
    const factor = base ? e.servings / base : 1
    for (const ingredient of parseIngredientList(getSection(r.doc, 'ingredients'))) {
      inputs.push({ ingredient, factor, source: r.doc.title })
    }
  }
  const items = [...(previous?.items ?? [])]
  for (const a of aggregateIngredients(inputs)) {
    const i = items.findIndex((x) => !x.checked && !x.manual && itemKey(x) === itemKey(a))
    if (i < 0) {
      items.push({ id: uid(), name: a.name, quantity: a.quantity, unit: a.unit, sources: a.sources, checked: false })
      continue
    }
    const x = items[i]
    items[i] = {
      ...x,
      quantity: x.quantity !== undefined || a.quantity !== undefined ? (x.quantity ?? 0) + (a.quantity ?? 0) : undefined,
      sources: [...new Set([...x.sources, ...a.sources])],
    }
  }
  return { items, from, to, addedEntries: [...added] }
}
