import { toISODate, type MealPlan } from './plan'
import { isDraft, type RecipeDoc } from './recipe'

export interface StatsRecipeInput {
  path: string
  doc: RecipeDoc
  cookCount: number
}

export interface CookedRecipeStat {
  path: string
  title: string
  cookCount: number
  lastCooked: string
  daysSinceLastCooked: number
}

export interface PlannedRecipeStat {
  path: string
  title: string
  nextDate: string
  plannedCount: number
}

export interface MonthlyActivity {
  month: string // YYYY-MM
  count: number
}

export interface RecipeStats {
  totalRecipes: number
  draftCount: number
  cookedRecipes: CookedRecipeStat[]
  plannedRecipes: PlannedRecipeStat[]
  cookedLast6Months: number
  monthlyActivity: MonthlyActivity[]
  mostCooked: CookedRecipeStat[]
  oldestCooked: CookedRecipeStat[]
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

function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number)
  const [ty, tm, td] = toIso.split('-').map(Number)
  const ms = Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)
  return Math.max(0, Math.round(ms / 86_400_000))
}

export function computeRecipeStats(
  recipes: StatsRecipeInput[],
  mealPlan: MealPlan,
  now = new Date(),
): RecipeStats {
  const today = toISODate(now)
  const cookedCountByPath = new Map<string, number>()
  const lastCookedByPath = new Map<string, string>()
  const plannedCountByPath = new Map<string, number>()
  const nextPlannedByPath = new Map<string, string>()
  const cookedByMonth = new Map<string, number>()

  for (const entry of mealPlan.entries) {
    if (entry.date <= today) {
      cookedCountByPath.set(entry.recipePath, (cookedCountByPath.get(entry.recipePath) ?? 0) + 1)
      const prev = lastCookedByPath.get(entry.recipePath)
      if (!prev || entry.date > prev) lastCookedByPath.set(entry.recipePath, entry.date)
      const month = entry.date.slice(0, 7)
      cookedByMonth.set(month, (cookedByMonth.get(month) ?? 0) + 1)
    } else {
      plannedCountByPath.set(entry.recipePath, (plannedCountByPath.get(entry.recipePath) ?? 0) + 1)
      const prev = nextPlannedByPath.get(entry.recipePath)
      if (!prev || entry.date < prev) nextPlannedByPath.set(entry.recipePath, entry.date)
    }
  }

  const nonDrafts = recipes.filter((r) => !isDraft(r.doc))
  const draftCount = recipes.length - nonDrafts.length

  const cookedRecipes: CookedRecipeStat[] = []
  const plannedRecipes: PlannedRecipeStat[] = []

  for (const r of nonDrafts) {
    const cookedCount = cookedCountByPath.get(r.path) ?? 0
    const lastCooked = lastCookedByPath.get(r.path)
    if (cookedCount > 0 && lastCooked) {
      cookedRecipes.push({
        path: r.path,
        title: r.doc.title,
        cookCount: cookedCount,
        lastCooked,
        daysSinceLastCooked: daysBetween(lastCooked, today),
      })
    }

    const plannedCount = plannedCountByPath.get(r.path) ?? 0
    const nextDate = nextPlannedByPath.get(r.path)
    if (plannedCount > 0 && nextDate) {
      plannedRecipes.push({
        path: r.path,
        title: r.doc.title,
        nextDate,
        plannedCount,
      })
    }
  }

  cookedRecipes.sort((a, b) => b.lastCooked.localeCompare(a.lastCooked) || a.title.localeCompare(b.title))
  plannedRecipes.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.title.localeCompare(b.title))

  const mostCooked = [...cookedRecipes]
    .sort((a, b) => b.cookCount - a.cookCount || a.title.localeCompare(b.title))
    .slice(0, 10)

  const oldestCooked = [...cookedRecipes]
    .sort((a, b) => b.daysSinceLastCooked - a.daysSinceLastCooked || a.title.localeCompare(b.title))
    .slice(0, 10)

  const monthlyActivity: MonthlyActivity[] = recentMonths(now, 6).map((month) => ({
    month,
    count: cookedByMonth.get(month) ?? 0,
  }))
  const cookedLast6Months = monthlyActivity.reduce((sum, m) => sum + m.count, 0)

  return {
    totalRecipes: nonDrafts.length,
    draftCount,
    cookedRecipes,
    plannedRecipes,
    cookedLast6Months,
    monthlyActivity,
    mostCooked,
    oldestCooked,
  }
}
