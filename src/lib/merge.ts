// Three-way merge of the synced app documents (meal plan, shopping list, settings).
// `base` is the version both sides started from (the last synced one); without it
// the merge falls back to a union in which local changes win.

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

type Doc = Record<string, unknown>
const asDoc = (d: unknown): Doc => (d && typeof d === 'object' && !Array.isArray(d) ? (d as Doc) : {})
type Item = { id: string }
const asArray = <T = Item>(a: unknown): T[] => (Array.isArray(a) ? (a as T[]) : [])

/** Merges lists of objects by `id`: additions from both sides are kept, deletions win, changed items win over unchanged ones. */
export function mergeById<T extends { id: string }>(base: T[] | undefined, local: T[], remote: T[]): T[] {
  const b = new Map(base?.map((x) => [x.id, x]))
  const l = new Map(local.map((x) => [x.id, x]))
  const r = new Map(remote.map((x) => [x.id, x]))
  const pick = (id: string): T | undefined => {
    const lx = l.get(id)
    const rx = r.get(id)
    const bx = b.get(id)
    if (!base || !bx) return lx ?? rx
    if (!lx || !rx) return undefined
    return same(lx, bx) ? rx : lx
  }
  const ids = [...new Set([...l.keys(), ...r.keys()])]
  return ids.map(pick).filter((x): x is T => x !== undefined)
}

function mergeShoppingItems(base: Item[] | undefined, local: Item[], remote: Item[]): Item[] {
  const b = new Map(base?.map((item) => [item.id, item]))
  const r = new Map(remote.map((item) => [item.id, item]))
  for (const item of local) {
    const other = r.get(item.id)
    const original = b.get(item.id)
    if (!original) {
      if (other && !same(item, other)) throw new Error(`Shopping list conflict: ${item.id}`)
    } else if ((!other && !same(item, original)) ||
               (other && !same(item, original) && !same(other, original) && !same(item, other))) {
      throw new Error(`Shopping list conflict: ${item.id}`)
    }
  }
  for (const item of remote) {
    const original = b.get(item.id)
    if (original && !local.some((x) => x.id === item.id) && !same(item, original)) {
      throw new Error(`Shopping list conflict: ${item.id}`)
    }
  }
  return mergeById(base, local, remote)
}

/** Merges string sets: additions and removals of both sides are applied. */
export function mergeSet(base: string[] | undefined, local: string[], remote: string[]): string[] {
  return mergeById(
    base?.map((id) => ({ id })),
    local.map((id) => ({ id })),
    remote.map((id) => ({ id })),
  ).map((x) => x.id)
}

/** Merges each field separately: a field changed locally wins, otherwise the remote value is taken. */
function mergeFields(base: Doc | undefined, local: Doc, remote: Doc): Doc {
  const out: Doc = { ...remote }
  for (const k of Object.keys(local)) if (!base || !same(local[k], base[k])) out[k] = local[k]
  return out
}

export function mergeDoc(name: string, base: unknown, local: unknown, remote: unknown): unknown {
  const b = base === undefined ? undefined : asDoc(base)
  const l = asDoc(local)
  const r = asDoc(remote)
  switch (name) {
    case 'mealplan':
      return { ...r, ...l, entries: mergeById(b && asArray(b.entries), asArray(l.entries), asArray(r.entries)) }
    case 'shopping': {
      const out: Doc = { ...r, ...l, items: mergeShoppingItems(b && asArray(b.items), asArray(l.items), asArray(r.items)) }
      if (l.addedEntries || r.addedEntries)
        out.addedEntries = mergeSet(b && asArray<string>(b.addedEntries), asArray<string>(l.addedEntries), asArray<string>(r.addedEntries))
      return out
    }
    case 'settings':
      return mergeFields(b, l, r)
    default:
      return local
  }
}
