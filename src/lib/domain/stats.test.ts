import { describe, expect, it } from 'vitest'
import { parseRecipe } from './recipe'
import { computeRecipeStats } from './stats'

describe('computeRecipeStats', () => {
  it('computes total recipes, cooked vs planned, last 6 months, top 10 most cooked, and top 10 oldest cooked in days', () => {
    const pasta = parseRecipe(`# Pasta`, 'Pasta.md')
    const stew = parseRecipe(`# Eintopf`, 'Eintopf.md')
    const curry = parseRecipe(`# Curry`, 'Curry.md')
    const draft = parseRecipe(`<!--\ndraft: true\n-->\n# Idee`, 'Idee.md')

    const stats = computeRecipeStats(
      [
        { path: 'Pasta.md', doc: pasta, cookCount: 3 },
        { path: 'Eintopf.md', doc: stew, cookCount: 1 },
        { path: 'Curry.md', doc: curry, cookCount: 1 },
        { path: 'Idee.md', doc: draft, cookCount: 0 },
      ],
      {
        entries: [
          { id: '1', date: '2026-05-01', recipePath: 'Eintopf.md', servings: 4 }, // older than 6 months
          { id: '2', date: '2026-11-10', recipePath: 'Pasta.md', servings: 2 },
          { id: '3', date: '2026-12-10', recipePath: 'Pasta.md', servings: 3 },
          { id: '4', date: '2026-12-22', recipePath: 'Pasta.md', servings: 2 }, // future planned
          { id: '5', date: '2026-12-25', recipePath: 'Curry.md', servings: 2 }, // future planned
        ],
      },
      new Date(2026, 11, 20), // 2026-12-20
    )

    // 1. How many recipes do we have?
    expect(stats.totalRecipes).toBe(3)
    expect(stats.draftCount).toBe(1)

    // 2. Already cooked vs already planned
    expect(stats.cookedRecipes.map((r) => r.title)).toEqual(['Pasta', 'Eintopf'])
    expect(stats.plannedRecipes).toEqual([
      { path: 'Pasta.md', title: 'Pasta', nextDate: '2026-12-22', plannedCount: 1 },
      { path: 'Curry.md', title: 'Curry', nextDate: '2026-12-25', plannedCount: 1 },
    ])

    // 3. Cooked in the last 6 months (Jul..Dec 2026; excludes May and future Dec 22/25)
    expect(stats.cookedLast6Months).toBe(2)
    expect(stats.monthlyActivity).toHaveLength(6)
    expect(stats.monthlyActivity[4]).toEqual({ month: '2026-11', count: 1 })
    expect(stats.monthlyActivity[5]).toEqual({ month: '2026-12', count: 1 })

    // 4. Top 10 most cooked (cooked entries only, excluding future planned)
    expect(stats.mostCooked.map((r) => [r.title, r.cookCount])).toEqual([
      ['Pasta', 2],
      ['Eintopf', 1],
    ])

    // 5. Top 10 oldest cooked in days
    expect(stats.oldestCooked.map((r) => [r.title, r.daysSinceLastCooked])).toEqual([
      ['Eintopf', 233],
      ['Pasta', 10],
    ])
  })

  it('caps mostCooked and oldestCooked at 10 items', () => {
    const recipes = Array.from({ length: 12 }, (_, i) => {
      const name = `Recipe ${String(i + 1).padStart(2, '0')}`
      return { path: `${name}.md`, doc: parseRecipe(`# ${name}`, `${name}.md`), cookCount: i + 1 }
    })
    const entries = recipes.map((r, i) => ({
      id: String(i),
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      recipePath: r.path,
      servings: 2,
    }))

    const stats = computeRecipeStats(recipes, { entries }, new Date(2026, 11, 20))
    expect(stats.mostCooked).toHaveLength(10)
    expect(stats.oldestCooked).toHaveLength(10)
    expect(stats.oldestCooked[0].title).toBe('Recipe 01')
    expect(stats.oldestCooked[0].daysSinceLastCooked).toBe(19)
  })
})
