import baseCss from '../../styles/base.css?raw'
import controlsCss from '../../styles/controls.css?raw'
import recipesCss from '../../styles/recipes.css?raw'
import { fontCss } from './shareFonts'
import { isExternalUrl, resolvePath } from '../domain/paths'

const css = `${baseCss}\n${controlsCss}\n${recipesCss}`

export interface RecipeViewSource {
  element: HTMLElement
  baseDir: string
  language: string
  getImageUrl: (path: string) => Promise<string | null>
}

async function imageData(src: string, source: RecipeViewSource) {
  const url = isExternalUrl(src) ? src : await source.getImageUrl(resolvePath(source.baseDir, src))
  if (!url) throw new Error('Image not found')
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const blob = await response.blob()
  if (blob.type === 'image/png' || blob.type === 'image/jpeg') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  }
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image conversion unavailable')
    ctx.drawImage(bitmap, 0, 0)
    return canvas.toDataURL('image/png')
  } finally { bitmap.close() }
}

async function snapshot(source: RecipeViewSource) {
  const { element } = source
  const article = document.createElement('article')
  article.className = 'page recipe'
  // An inert document prevents cloned image elements from starting new network loads.
  const inert = document.implementation.createHTMLDocument('')
  const copy = inert.importNode(element, true)
  const originals = element.querySelectorAll<HTMLElement>('*')
  const clones = copy.querySelectorAll<HTMLElement>('*')
  const images = new Map<string, HTMLImageElement[]>()
  for (const [i, node] of originals.entries()) {
    const clone = clones[i]
    if (node.tagName === 'A' && !/^(?:https?:\/\/|mailto:)/i.test(node.getAttribute('href') ?? '')) clone.removeAttribute('href')
    const src = node.dataset.recipeImage
    if (!src) continue
    const img = inert.createElement('img')
    img.alt = node.getAttribute('alt') ?? node.getAttribute('aria-label') ?? ''
    img.className = node.className.replace(/\bimg-placeholder\b/, '').trim()
    const copies = images.get(src)
    if (copies) copies.push(img)
    else images.set(src, [img])
    clone.replaceWith(img)
  }
  const queue = images.entries()
  await Promise.all(Array.from({ length: Math.min(4, images.size) }, async () => {
    for (const [src, copies] of queue) {
      try {
        const data = await imageData(src, source)
        for (const img of copies) img.src = data
      } catch (e) {
        throw new Error(`Cannot export image "${src.slice(0, 120)}": ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }))
  article.append(...Array.from(copy.childNodes))
  return article
}

export async function recipeHtml(title: string, source: RecipeViewSource) {
  const article = await snapshot(source)
  const doc = document.implementation.createHTMLDocument(title)
  doc.documentElement.lang = source.language
  doc.documentElement.className = 'recipe-export'
  const charset = doc.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  const viewport = doc.createElement('meta')
  viewport.name = 'viewport'
  viewport.content = 'width=device-width, initial-scale=1'
  const style = doc.createElement('style')
  style.textContent = `${fontCss}\n${css}`
  const policy = doc.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  doc.head.prepend(charset, policy, viewport)
  doc.head.append(style)
  const main = doc.createElement('main')
  main.className = 'content'
  main.append(article)
  doc.body.append(main)
  return `<!doctype html>\n${doc.documentElement.outerHTML}`
}
