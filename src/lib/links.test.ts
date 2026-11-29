import { describe, expect, it } from 'vitest'
import { normalizeWikiLinks, resolveLink, stripLinks } from './links'

const recipes = [
  { path: 'Basis/Pizzateig.md', doc: { title: 'Pizzateig' } },
  { path: 'Italienisch/Pizza.md', doc: { title: 'Pizza Margherita' } },
  { path: 'Italienisch/Pizzateig.md', doc: { title: 'Pizzateig (italienisch)' } },
]

describe('links', () => {
  it('turns wiki links into recipe links but leaves image embeds alone', () => {
    expect(normalizeWikiLinks('[[Pizzateig]] und [[Pizza|die Pizza]] ![[foto.jpg]]')).toBe(
      '[Pizzateig](<recipe:Pizzateig>) und [die Pizza](<recipe:Pizza>) ![[foto.jpg]]',
    )
  })

  it('resolves wiki links by file name or title, preferring the same folder', () => {
    expect(resolveLink('recipe:Pizzateig', 'Italienisch', recipes)).toEqual({ kind: 'recipe', recipe: recipes[2] })
    expect(resolveLink('recipe:pizza margherita', '', recipes)).toEqual({ kind: 'recipe', recipe: recipes[1] })
    expect(resolveLink('recipe:Basis/Pizzateig', 'Italienisch', recipes)).toEqual({ kind: 'recipe', recipe: recipes[0] })
    expect(resolveLink('recipe:Lasagne', '', recipes)).toEqual({ kind: 'recipe', recipe: undefined })
  })

  it('resolves relative markdown links and treats URLs and other files as external', () => {
    expect(resolveLink('../Basis/Pizzateig.md', 'Italienisch', recipes)).toEqual({ kind: 'recipe', recipe: recipes[0] })
    expect(resolveLink('Pizza', 'Italienisch', recipes)).toEqual({ kind: 'recipe', recipe: recipes[1] })
    expect(resolveLink('https://example.com/a.md', '', recipes)).toEqual({ kind: 'external' })
    expect(resolveLink('plan.pdf', '', recipes)).toEqual({ kind: 'external' })
  })

  it('strips links to their text', () => {
    expect(stripLinks('1 [[Pizzateig]], [Soße](Sosse.md), [[X|Y]], [web](https://a.b)')).toBe(
      '1 Pizzateig, Soße, Y, [web](https://a.b)',
    )
  })
})
