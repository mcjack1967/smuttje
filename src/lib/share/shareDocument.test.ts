// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { recipeFile, share } from './share'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
function fixture() {
  const element = document.createElement('div')
  element.innerHTML = `<h1>Soup</h1><span class="img-placeholder recipe-hero" data-recipe-image="../soup.png"></span>
    <div class="recipe-body"><section class="section-ingredients"><h2>Ingredients</h2>
    <div class="markdown"><ul><li><strong>Salt</strong></li></ul>
    <img alt="Finished dish" data-recipe-image="../soup.png"><a href="#/recipes/local">Stock</a></div></section></div>`
  document.body.append(element)
  const source = { element, baseDir: 'Recipes/Soup', language: 'en', getImageUrl: vi.fn(async () => 'blob:example') }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(
    [Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }) })))
  return source
}
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })

async function text(blob: Blob) {
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

it('embeds hero and inline images, the view CSS and fonts in standalone HTML', async () => {
  const source = fixture()
  const html = await text(await recipeFile('<Soup>', '', 'html', source))
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect(doc.title).toBe('<Soup>')
  expect(doc.documentElement.classList.contains('recipe-export')).toBe(true)
  expect(doc.querySelector('style')?.textContent).toContain('.recipe .section-ingredients h2')
  expect(doc.querySelector('style')?.textContent).toMatch(/url\("data:/)
  expect([...doc.images].map(img => img.src)).toEqual(Array(2).fill(`data:image/png;base64,${png}`))
  expect(doc.querySelector('article.recipe img.recipe-hero')).not.toBeNull()
  expect(doc.querySelector('a')?.hasAttribute('href')).toBe(false)
  expect(source.getImageUrl.mock.calls).toEqual([['Recipes/soup.png']])
  expect(source.element.querySelector('.img-placeholder')).not.toBeNull()
})

it('prints the same standalone light HTML on desktop rather than reconstructing a PDF layout', async () => {
  const source = fixture()
  const html = await text(await recipeFile('Soup', '', 'html', source))
  const printRecipe = vi.fn(async () => Uint8Array.of(1))
  vi.stubGlobal('desktop', { printRecipe })
  vi.stubGlobal('navigator', { canShare: () => true, share: vi.fn() })
  await share('Soup', '', 'pdf', source)
  expect(printRecipe).toHaveBeenCalledWith(html)
  expect(navigator.share).toHaveBeenCalledWith({ title: 'Soup', files: [expect.objectContaining({ name: 'Soup.pdf', type: 'application/pdf' })] })
})

it('identifies an unavailable image instead of sharing an incomplete document', async () => {
  const source = fixture()
  await expect(recipeFile('Soup', '', 'html', { ...source, getImageUrl: async () => null })).rejects.toThrow('../soup.png')
})
