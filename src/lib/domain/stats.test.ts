import { describe, expect, it } from 'vitest'
import { parseRecipe } from './recipe'
import { computeRecipeStats, formatDuration, parseDurationMinutes } from './stats'

describe('parseDurationMinutes', () => {
  it('parses German and English duration formats', () => {
    expect(parseDurationMinutes('15 min')).toBe(15)
    expect(parseDurationMinutes('1 h 30 min')).toBe(90)
    expect(parseDurationMinutes('1,5 Std.')).toBe(90)
    expect(parseDurationMinutes('45m')).toBe(45)
    expect(parseDurationMinutes('20')).toBe(20)
    expect(parseDurationMinutes('0')).toBeUndefined()
    expect(parseDurationMinutes('')).toBeUndefined()
  })

  it('formats minutes cleanly', () => {
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(60)).toBe('1 h')
    expect(formatDuration(95)).toBe('1 h 35 min')
  })
})

describe('computeRecipeStats', () => {
  it('aggregates cooked counts, times, servings, tags, and monthly activity', () => {
    const pasta = parseRecipe(
      `<!--\ntags: [Schnell, Pasta]\nserves: 2\npreperation_time: 10 min\ncooking_time: 15 min\n-->\n# Pasta`,
      'Pasta.md',
    )
    const stew = parseRecipe(
      `<!--\ntags: [Eintopf]\nserves: 4\npreperation_time: 20 min\ncooking_time: 1 h 10 min\n-->\n# Eintopf`,
      'Eintopf.md',
    )
    const draft = parseRecipe(`<!--\ndraft: true\n-->\n# Idee`, 'Idee.md')

    const stats = computeRecipeStats(
      [
        { path: 'Pasta.md', doc: pasta, cookCount: 2 },
        { path: 'Eintopf.md', doc: stew, cookCount: 0 },
        { path: 'Idee.md', doc: draft, cookCount: 0 },
      ],
      {
        entries: [
          { id: '1', date: '2026-11-10', recipePath: 'Pasta.md', servings: 2 },
          { id: '2', date: '2026-12-05', recipePath: 'Pasta.md', servings: 3 },
        ],
      },
      new Date(2026, 11, 18),
    )

    expect(stats.totalRecipes).toBe(2)
    expect(stats.draftCount).toBe(1)
    expect(stats.totalPlanned).toBe(2)
    expect(stats.uniqueCooked).toBe(1)
    expect(stats.mostCooked.map((r) => r.title)).toEqual(['Pasta'])
    expect(stats.mostCooked[0].lastCooked).toBe('2026-12-05')
    expect(stats.neverCooked.map((r) => r.title)).toEqual(['Eintopf'])
    expect(stats.avgPrepMinutes).toBe(15)
    expect(stats.avgCookMinutes).toBe(42.5)
    expect(stats.avgTotalMinutes).toBe(57.5)
    expect(stats.avgServings).toBe(3)
    expect(stats.fastestRecipes[0].title).toBe('Pasta')
    expect(stats.longestRecipes[0].title).toBe('Eintopf')
    expect(stats.monthlyActivity).toHaveLength(6)
    expect(stats.monthlyActivity[4]).toEqual({ month: '2026-11', count: 1 })
    expect(stats.monthlyActivity[5]).toEqual({ month: '2026-12', count: 1 })
    expect(stats.topTags[0]).toEqual({ tag: 'Pasta', recipeCount: 1, cookCount: 2 })
  })
})
