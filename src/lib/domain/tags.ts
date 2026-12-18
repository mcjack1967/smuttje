export interface TagCluster {
  id: string
  name: string
  tags: string[]
}

/**
 * Tag filter with clusters: selected tags of the same cluster are OR-ed
 * (e.g. "Hauptgericht" or "Dessert"), clusters are AND-ed with each other,
 * and selected tags outside any cluster must all match.
 */
export function matchesTags(recipeTags: string[], selected: string[], clusters: TagCluster[]): boolean {
  const byCluster = new Map<string, string[]>()
  for (const tag of selected) {
    const cluster = clusters.find((c) => c.tags.includes(tag))
    if (!cluster) {
      if (!recipeTags.includes(tag)) return false
      continue
    }
    byCluster.set(cluster.id, [...(byCluster.get(cluster.id) ?? []), tag])
  }
  return [...byCluster.values()].every((tags) => tags.some((tag) => recipeTags.includes(tag)))
}

/** Rows of filter chips: one per cluster (in order), then the unclustered tags. */
export function tagRows(allTags: string[], clusters: TagCluster[]): { cluster?: TagCluster; tags: string[] }[] {
  const clustered = new Set(clusters.flatMap((c) => c.tags))
  const rows: { cluster?: TagCluster; tags: string[] }[] = clusters
    .map((cluster) => ({ cluster, tags: allTags.filter((tag) => cluster.tags.includes(tag)) }))
    .filter((row) => row.tags.length > 0)
  const rest = allTags.filter((tag) => !clustered.has(tag))
  if (rest.length > 0) rows.push({ tags: rest })
  return rows
}
