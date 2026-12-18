import { describe, expect, it } from 'vitest'
import { matchesTags, tagRows, type TagCluster } from './tags'

const clusters: TagCluster[] = [
  { id: 'course', name: 'Gang', tags: ['Hauptgericht', 'Dessert'] },
  { id: 'cuisine', name: 'Küche', tags: ['Italienisch', 'Japanisch'] },
]

describe('matchesTags', () => {
  it('ORs tags within a cluster and ANDs across clusters', () => {
    expect(matchesTags(['Dessert', 'Italienisch'], ['Hauptgericht', 'Dessert'], clusters)).toBe(true)
    expect(matchesTags(['Dessert', 'Japanisch'], ['Dessert', 'Italienisch'], clusters)).toBe(false)
  })

  it('requires all unclustered tags', () => {
    expect(matchesTags(['Vegan', 'Dessert'], ['Vegan', 'Schnell'], clusters)).toBe(false)
    expect(matchesTags(['Vegan', 'Schnell', 'Dessert'], ['Vegan', 'Schnell', 'Dessert'], clusters)).toBe(true)
  })
})

describe('tagRows', () => {
  it('groups tags by cluster, skips empty clusters and puts the rest last', () => {
    const rows = tagRows(['Dessert', 'Vegan', 'Hauptgericht'], clusters)
    expect(rows).toEqual([{ cluster: clusters[0], tags: ['Dessert', 'Hauptgericht'] }, { tags: ['Vegan'] }])
  })
})
