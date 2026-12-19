import type { MealPlan } from './plan'
import { getMeta, getTags, isDraft, servingsNumber, type RecipeDoc } from './recipe'

export interface StatsRecipeInput {
  path: string
  doc: RecipeDoc
  cookCount: number
}

export interface RecipeStatItem {
  path: string
  title: string
  cookCount: number
  lastCooked?: string
  prepMinutes?: number
  cookMinutes?: number
  waitMinutes?: number
  totalMinutes?: number
  servings?: number
}

export interface RecentCookEntry {
  id: string
  date: string
  path: string
  title: string
  servings: number
}

export interface MonthlyActivity {
  month: string // YYYY-MM
  count: number
}

export interface TagStat {
  tag: string
  recipeCount: number
  cookCount: number
}

export interface RecipeStats {
  totalRecipes: number
  draftCount: number
  totalPlanned: number
  uniqueCooked: number
  neverCooked: RecipeStatItem[]
  mostCooked: RecipeStatItem[]
  recentlyCooked: RecentCookEntry[]
  monthlyActivity: MonthlyActivity[]
  avgPrepMinutes?: number
  avgCookMinutes?: number
  avgWaitMinutes?: number
  avgTotalMinutes?: number
  avgServings?: number
  fastestRecipes: RecipeStatItem[]
  longestRecipes: RecipeStatItem[]
  topTags: TagStat[]
}

/** Parses duration strings like "15 min", "1 h 30 min", "1,5 Std.", "45m", or "20" into minutes. */
export function parseDurationMinutes(raw: string): number | undefined {
  const s = raw.trim().toLowerCase()
  if (!s) return undefined

  let total = 0
  let matched = false

  const hours = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours|std\.?|stunde|stunden)\b/)
  if (hours) {
    total += parseFloat(hours[1].replace(',', '.')) * 60
    matched = true
  }

  const mins = s.match(/(\d+(?:[.,]\d+)?)\s*(?:m|min\.?|minute|minutes|minuten)\b/)
  if (mins) {
    total += parseFloat(mins[1].replace(',', '.'))
    matched = true
  }

  if (!matched) {
    const plain = s.match(/^(\d+(?:[.,]\d+)?)$/)
    if (plain) {
      total = parseFloat(plain[1].replace(',', '.'))
      matched = true
    }
  }

  if (!matched || !Number.isFinite(total) || total <= 0) return undefined
  return Math.round(total)
}

export function formatDuration(minutes: number): string {
  const rounded = Math.round(minutes)
  if (rounded < 60) return `${rounded} min`
  const h = Math.floor(rounded / 60)
  const m = rounded % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

function average(values: number[]): number | undefined {
  if (values.length === 0) return undefined
  return values.reduce((sum, n) => sum + n, 0) / values.length
}

function recentMonths(now: Date, count: number): string[] {
  const out: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    out.push(`${y}-${m}`)
  }
  return out
}

export function computeRecipeStats(
  recipes: StatsRecipeInput[],
  mealPlan: MealPlan,
  now = new Date(),
): RecipeStats {
  const lastCookedByPath = new Map<string, string>()
  const countsByMonth = new Map<string, number>()

  for (const entry of mealPlan.entries) {
    const prev = lastCookedByPath.get(entry.recipePath)
    if (!prev || entry.date > prev) lastCookedByPath.set(entry.recipePath, entry.date)
    const month = entry.date.slice(0, 7)
    countsByMonth.set(month, (countsByMonth.get(month) ?? 0) + 1)
  }

  const recipeByPath = new Map(recipes.map((r) => [r.path, r]))
  const nonDrafts = recipes.filter((r) => !isDraft(r.doc))
  const draftCount = recipes.length - nonDrafts.length

  const items: RecipeStatItem[] = nonDrafts.map((r) => {
    const prepMinutes = parseDurationMinutes(getMeta(r.doc, 'prepTime'))
    const cookMinutes = parseDurationMinutes(getMeta(r.doc, 'cookTime'))
    const waitMinutes = parseDurationMinutes(getMeta(r.doc, 'waitTime'))
    const totalMinutes =
      prepMinutes !== undefined || cookMinutes !== undefined
        ? (prepMinutes ?? 0) + (cookMinutes ?? 0)
        : undefined
    return {
      path: r.path,
      title: r.doc.title,
      cookCount: r.cookCount,
      lastCooked: lastCookedByPath.get(r.path),
      prepMinutes,
      cookMinutes,
      waitMinutes,
      totalMinutes,
      servings: servingsNumber(r.doc),
    }
  })

  const mostCooked = items
    .filter((i) => i.cookCount > 0)
    .sort((a, b) => b.cookCount - a.cookCount || a.title.localeCompare(b.title))
    .slice(0, 10)

  const neverCooked = items
    .filter((i) => i.cookCount === 0)
    .sort((a, b) => a.title.localeCompare(b.title))

  const recentlyCooked: RecentCookEntry[] = [...mealPlan.entries]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 10)
    .map((e) => ({
      id: e.id,
      date: e.date,
      path: e.recipePath,
      title: recipeByPath.get(e.recipePath)?.doc.title ?? e.recipePath.replace(/\.md$/i, ''),
      servings: e.servings,
    }))

  const monthlyActivity: MonthlyActivity[] = recentMonths(now, 6).map((month) => ({
    month,
    count: countsByMonth.get(month) ?? 0,
  }))

  const withTime = items.filter((i): i is RecipeStatItem & { totalMinutes: number } => i.totalMinutes !== undefined)
  const fastestRecipes = [...withTime]
    .sort((a, b) => a.totalMinutes - b.totalMinutes || a.title.localeCompare(b.title))
    .slice(0, 5)
  const longestRecipes = [...withTime]
    .sort((a, b) => b.totalMinutes - a.totalMinutes || a.title.localeCompare(b.title))
    .slice(0, 5)

  const tagMap = new Map<string, TagStat>()
  for (const r of nonDrafts) {
    for (const tag of getTags(r.doc)) {
      const existing = tagMap.get(tag) ?? { tag, recipeCount: 0, cookCount: 0 }
      existing.recipeCount += 1
      existing.cookCount += r.cookCount
      tagMap.set(tag, existing)
    }
  }
  const topTags = [...tagMap.values()]
    .sort((a, b) => b.recipeCount - a.recipeCount || b.cookCount - a.cookCount || a.tag.localeCompare(b.tag))
    .slice(0, 10)

  return {
    totalRecipes: nonDrafts.length,
    draftCount,
    totalPlanned: mealPlan.entries.length,
    uniqueCooked: items.filter((i) => i.cookCount > 0).length,
    neverCooked,
    mostCooked,
    recentlyCooked,
    monthlyActivity,
    avgPrepMinutes: average(items.map((i) => i.prepMinutes).filter((n): n is number => n !== undefined)),
    avgCookMinutes: average(items.map((i) => i.cookMinutes).filter((n): n is number => n !== undefined)),
    avgWaitMinutes: average(items.map((i) => i.waitMinutes).filter((n): n is number => n !== undefined)),
    avgTotalMinutes: average(withTime.map((i) => i.totalMinutes)),
    avgServings: average(items.map((i) => i.servings).filter((n): n is number => n !== undefined)),
    fastestRecipes,
    longestRecipes,
    topTags,
  }
}
