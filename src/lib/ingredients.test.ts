import { describe, expect, it } from 'vitest'
import { aggregateIngredients, formatItem, parseIngredient, parseIngredientList, stripParentheses } from './ingredients'

describe('parseIngredient', () => {
  it.each([
    ['6 Eier', 6, undefined, 'Eier'],
    ['100ml Sojasauce', 100, 'ml', 'Sojasauce'],
    ['1 EL Ingwer', 1, 'EL', 'Ingwer'],
    ['1 kleine Knoblauchzehe', 1, undefined, 'kleine Knoblauchzehe'],
    ['1/2 TL Salz', 0.5, 'TL', 'Salz'],
    ['1 1/2 cups flour', 1.5, 'Tasse', 'flour'],
    ['½ Zitrone', 0.5, undefined, 'Zitrone'],
    ['1,5 kg Mehl', 1.5, 'kg', 'Mehl'],
    ['2-3 Tomaten', 3, undefined, 'Tomaten'],
    ['Salz und Pfeffer', undefined, undefined, 'Salz und Pfeffer'],
  ])('%s', (line, quantity, unit, name) => {
    expect(parseIngredient(line)).toMatchObject({ quantity, unit, name })
  })

  it('extracts list items only', () => {
    const list = parseIngredientList('### Teig\n- 200 g Mehl\n* 1 Ei\nText\n- [x] **2 EL** Zucker')
    expect(list.map((i) => i.name)).toEqual(['Mehl', 'Ei', 'Zucker'])
  })
})

describe('aggregateIngredients', () => {
  it('sums compatible units, scales and keeps sources', () => {
    const items = aggregateIngredients([
      { ingredient: parseIngredient('500 g Mehl'), factor: 1, source: 'Brot' },
      { ingredient: parseIngredient('0,25 kg mehl'), factor: 2, source: 'Kuchen' },
      { ingredient: parseIngredient('Salz'), factor: 1, source: 'Brot' },
      { ingredient: parseIngredient('Salz'), factor: 1, source: 'Kuchen' },
      { ingredient: parseIngredient('2 Eier'), factor: 1.5, source: 'Kuchen' },
    ])
    expect(items.map((i) => formatItem(i))).toEqual(['3 Eier', '1 kg Mehl', 'Salz'])
    expect(items.find((i) => i.name === 'Salz')?.sources).toEqual(['Brot', 'Kuchen'])
  })
})

describe('stripParentheses', () => {
  it.each([
    ['2 Eier (Größe M)', '2 Eier'],
    ['1 (große) Zwiebel (ca. 200 g (geschält)), gewürfelt', '1 Zwiebel, gewürfelt'],
    ['(optional)', ''],
  ])('%s', (line, expected) => {
    expect(stripParentheses(line)).toBe(expected)
  })
})
