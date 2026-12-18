import { stripLinks } from './links'

export interface Ingredient {
  raw: string
  quantity?: number
  unit?: string
  name: string
}

export interface AggregatedItem {
  key: string
  name: string
  quantity?: number
  unit?: string
  sources: string[]
}

const UNICODE_FRACTIONS: Record<string, number> = {
  '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅛': 0.125,
}

// Canonical unit -> aliases (lowercase)
const UNITS: Record<string, string[]> = {
  g: ['g', 'gr', 'gramm', 'gram', 'grams'],
  kg: ['kg', 'kilo', 'kilogramm'],
  mg: ['mg'],
  ml: ['ml'],
  cl: ['cl'],
  dl: ['dl'],
  l: ['l', 'liter', 'litre', 'liters'],
  EL: ['el', 'essl.', 'esslöffel', 'tbsp', 'tablespoon', 'tablespoons'],
  TL: ['tl', 'teel.', 'teelöffel', 'tsp', 'teaspoon', 'teaspoons'],
  Prise: ['prise', 'prisen', 'pinch', 'pinches'],
  Stk: ['stk', 'stk.', 'stück', 'piece', 'pieces', 'pc', 'pcs'],
  Bund: ['bund', 'bunch', 'bunches'],
  Dose: ['dose', 'dosen', 'can', 'cans', 'tin', 'tins'],
  Pck: ['pck', 'pck.', 'pkg', 'packung', 'packungen', 'päckchen', 'pack', 'packs', 'package'],
  Tasse: ['tasse', 'tassen', 'cup', 'cups'],
  Becher: ['becher'],
  Scheibe: ['scheibe', 'scheiben', 'slice', 'slices'],
  Zehe: ['zehe', 'zehen', 'clove', 'cloves'],
  Handvoll: ['handvoll', 'handful'],
  Glas: ['glas', 'gläser', 'jar', 'jars'],
  Msp: ['msp', 'msp.', 'messerspitze'],
  oz: ['oz'],
  lb: ['lb', 'lbs'],
}

const UNIT_LOOKUP = new Map<string, string>()
for (const [canon, aliases] of Object.entries(UNITS)) for (const a of aliases) UNIT_LOOKUP.set(a, canon)

// Units that can be converted to a base unit for summing
const CONVERSIONS: Record<string, { base: string; factor: number }> = {
  mg: { base: 'g', factor: 0.001 },
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  cl: { base: 'ml', factor: 10 },
  dl: { base: 'ml', factor: 100 },
  l: { base: 'ml', factor: 1000 },
}

function parseNumber(s: string): number | undefined {
  s = s.trim()
  const uni = s.match(/^(\d+)?\s*([½⅓⅔¼¾⅕⅛])$/)
  if (uni) return (uni[1] ? parseInt(uni[1]) : 0) + UNICODE_FRACTIONS[uni[2]]
  let total = 0
  let matched = false
  for (const part of s.split(/\s+/)) {
    const frac = part.match(/^(\d+)\/(\d+)$/)
    if (frac) total += parseInt(frac[1]) / parseInt(frac[2])
    else if (/^\d+(?:[.,]\d+)?$/.test(part)) total += parseFloat(part.replace(',', '.'))
    else return undefined
    matched = true
  }
  return matched ? total : undefined
}

const NUM = String.raw`(?:\d*\s*[½⅓⅔¼¾⅕⅛]|\d+\/\d+|\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?)`
const QTY_RE = new RegExp(String.raw`^(${NUM})(?:\s*[-–]\s*(${NUM}))?\s*`)

export function parseIngredient(line: string): Ingredient {
  const raw = line.trim()
  let rest = raw
  let quantity: number | undefined
  let unit: string | undefined

  const q = rest.match(QTY_RE)
  if (q) {
    // For ranges like "2-3" the upper value is used for shopping.
    quantity = parseNumber(q[2] ?? q[1])
    rest = rest.slice(q[0].length)
  }
  const u = rest.match(/^([^\s\d,()]+)(?=\s|$)/)
  if (u) {
    const canon = UNIT_LOOKUP.get(u[1].toLowerCase())
    if (canon) {
      unit = canon
      rest = rest.slice(u[0].length).trim()
    }
  }
  rest = rest.replace(/^of\s+/i, '').trim()
  return { raw, quantity, unit, name: rest || raw }
}

/** The raw text of the list items in an ingredients markdown section. */
export function ingredientLines(markdown: string): string[] {
  const out: string[] = []
  for (const line of markdown.split('\n')) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/)
    if (m) out.push(m[1])
  }
  return out
}

/** Extract ingredient lines (list items) from an ingredients markdown section. */
export function parseIngredientList(markdown: string): Ingredient[] {
  return ingredientLines(markdown).map((line) => parseIngredient(stripLinks(line).replace(/\*\*|__/g, '')))
}

/** Removes everything in round brackets, e.g. `2 Eier (Größe M)` -> `2 Eier`. */
export function stripParentheses(text: string): string {
  let prev
  do {
    prev = text
    text = text.replace(/\([^()]*\)/g, ' ')
  } while (text !== prev)
  return text.replace(/\s+/g, ' ').replace(/\s+([,;.])/g, '$1').replace(/^[,;.\s]+|[,;\s]+$/g, '').trim()
}

/** Converts metric quantities to their base unit (g or ml) so they can be summed. */
export function toBaseUnit(quantity: number | undefined, unit: string | undefined): { quantity?: number; unit?: string } {
  const trimmed = unit?.trim()
  const canon = trimmed ? (UNIT_LOOKUP.get(trimmed.toLowerCase()) ?? trimmed) : undefined
  const conv = canon ? CONVERSIONS[canon] : undefined
  if (!conv) return { quantity, unit: trimmed || undefined }
  return { quantity: quantity !== undefined ? quantity * conv.factor : undefined, unit: conv.base }
}

export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/,.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function aggregateIngredients(
  items: { ingredient: Ingredient; factor: number; source: string }[],
): AggregatedItem[] {
  const map = new Map<string, AggregatedItem>()
  for (const { ingredient, factor, source } of items) {
    const conv = ingredient.unit ? CONVERSIONS[ingredient.unit] : undefined
    const unit = conv ? conv.base : ingredient.unit
    const qty = ingredient.quantity !== undefined ? ingredient.quantity * factor * (conv?.factor ?? 1) : undefined
    const key = `${nameKey(ingredient.name)}|${unit ?? ''}|${qty === undefined ? 'n' : 'q'}`
    const existing = map.get(key)
    if (existing) {
      if (qty !== undefined) existing.quantity = (existing.quantity ?? 0) + qty
      if (!existing.sources.includes(source)) existing.sources.push(source)
    } else {
      map.set(key, { key, name: ingredient.name, quantity: qty, unit, sources: [source] })
    }
  }
  return [...map.values()].map(prettifyUnit).sort((a, b) => a.name.localeCompare(b.name))
}

/** Shows large g/ml amounts as kg/l. */
export function prettifyUnit<T extends { quantity?: number; unit?: string }>(item: T): T {
  if (item.quantity === undefined) return item
  if (item.unit === 'g' && item.quantity >= 1000) return { ...item, quantity: item.quantity / 1000, unit: 'kg' }
  if (item.unit === 'ml' && item.quantity >= 1000) return { ...item, quantity: item.quantity / 1000, unit: 'l' }
  return item
}

export function formatQuantity(q: number | undefined, decimalSeparator = ','): string {
  if (q === undefined) return ''
  const rounded = Math.round(q * 100) / 100
  const whole = Math.floor(rounded)
  const frac = rounded - whole
  const fracs: [number, string][] = [[0.25, '¼'], [0.5, '½'], [0.75, '¾'], [1 / 3, '⅓'], [2 / 3, '⅔']]
  for (const [v, s] of fracs) if (Math.abs(frac - v) < 0.01) return whole ? `${whole}${s}` : s
  return String(rounded).replace('.', decimalSeparator)
}

export function formatItem(item: { quantity?: number; unit?: string; name: string }, decimalSeparator = ','): string {
  return [formatQuantity(item.quantity, decimalSeparator), item.unit, item.name].filter(Boolean).join(' ')
}
